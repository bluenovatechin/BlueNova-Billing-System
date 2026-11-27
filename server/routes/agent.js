const express = require('express');
const router = express.Router();
const { CA, Store, Invoice, TallyLedgerMap, PurchaseBill, ReturnNote, VoucherEntry } = require('../models');
const { hashToken } = require('./ca');

// Heartbeats per CA (in memory; an agent sends one every poll)
const heartbeats = new Map(); // caId -> { tallyRunning, openCompanies, lastHeartbeat, caEmail }
const ONLINE_WINDOW_MS = 90000;

function statusFor(caId) {
  const hb = caId ? heartbeats.get(String(caId)) : null;
  if (!hb) return { tallyRunning: false, openCompanies: [], lastHeartbeat: null, isOnline: false, agentConnected: false };
  const fresh = hb.lastHeartbeat && Date.now() - new Date(hb.lastHeartbeat).getTime() < ONLINE_WINDOW_MS;
  return { ...hb, agentConnected: Boolean(fresh), isOnline: Boolean(fresh && hb.tallyRunning) };
}

// GET agent status for a store (UI polling). Without storeId: any agent online.
router.get('/heartbeat-status', async (req, res) => {
  try {
    if (req.query.storeId) {
      const store = await Store.findById(req.query.storeId).select('caId tallyCompanyName');
      const st = statusFor(store?.caId);
      st.companyOpen = Boolean(store && st.openCompanies?.includes(store.tallyCompanyName));
      return res.json(st);
    }
    const any = [...heartbeats.keys()].map(statusFor).find(s => s.isOnline);
    res.json(any || statusFor(null));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Authenticates the local Tally Agent using the raw token issued by POST /api/ca.
async function agentAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const raw = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!raw) return res.status(401).json({ error: 'Missing agent token' });
    const ca = await CA.findOne({ agentToken: hashToken(raw) });
    if (!ca) return res.status(401).json({ error: 'Invalid agent token' });
    req.ca = ca;
    next();
  } catch (err) {
    next(err);
  }
}

router.use(agentAuth);

// POST heartbeat from agent
router.post('/heartbeat', (req, res) => {
  const { tallyRunning, openCompanies } = req.body;
  const hb = {
    tallyRunning: !!tallyRunning,
    openCompanies: Array.isArray(openCompanies) ? openCompanies : [],
    lastHeartbeat: new Date(),
    caEmail: req.ca?.email
  };
  heartbeats.set(String(req.ca._id), hb);
  res.json({ ok: true, heartbeat: hb });
});

// GET configuration: stores and ledger maps for this CA
router.get('/config', async (req, res) => {
  try {
    const stores = await Store.find({ caId: req.ca._id }).select('-rolePins -logoUrl');
    const ledgerMaps = await TallyLedgerMap.find({ storeId: { $in: stores.map(s => s._id) } });
    res.json({ stores, ledgerMaps });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET pending (or failed, with ?includeFailed=1) documents for every store this CA manages,
// bundled with the store and its ledger map so the agent needs one call per poll.
router.get('/pending', async (req, res) => {
  try {
    const stores = await Store.find({ caId: req.ca._id }).select('-rolePins -logoUrl');
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 500);
    const out = [];
    for (const store of stores) {
      let ledgerMap = await TallyLedgerMap.findOne({ storeId: store._id });
      if (!ledgerMap) ledgerMap = await TallyLedgerMap.create({ storeId: store._id });
      // Failed documents are retried automatically, but give up after 10 attempts (fix + "Retry" in the app)
      const tallyFilter = req.query.includeFailed
        ? { storeId: store._id, $or: [{ 'tally.status': 'pending' }, { 'tally.status': 'failed', 'tally.attempts': { $lt: 10 } }] }
        : { storeId: store._id, 'tally.status': 'pending' };

      // Cancelled invoices are included only when Tally must be told to cancel them
      const invoices = await Invoice.find({
        $and: [tallyFilter, { $or: [{ isCancelled: false }, { isCancelled: true, 'tally.action': 'Cancel' }] }]
      }).sort({ date: 1, invoiceNo: 1 }).limit(limit);

      const liveOrCancel = { $or: [{ isCancelled: { $ne: true } }, { isCancelled: true, 'tally.action': 'Cancel' }] };
      const purchaseBills = await PurchaseBill.find({ $and: [tallyFilter, liveOrCancel] }).sort({ date: 1 }).limit(limit);
      const returnNotes = await ReturnNote.find({ $and: [tallyFilter, liveOrCancel, { noteType: { $in: ['credit_note', 'debit_note'] } }] }).sort({ date: 1 }).limit(limit);
      const voucherEntries = await VoucherEntry.find({ $and: [tallyFilter, liveOrCancel] }).sort({ date: 1 }).limit(limit);

      if (invoices.length || purchaseBills.length || returnNotes.length || voucherEntries.length) {
        out.push({
          store,
          ledgerMap: ledgerMap.toObject({ flattenMaps: true }),
          invoices,
          purchaseBills,
          returnNotes,
          voucherEntries
        });
      }
    }
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Sync outcome handler used by both /ack and /invoices/:id/result
async function handleResult(req, res, docId, status, error, response, docType = 'invoice') {
  if (!['synced', 'failed'].includes(status)) {
    return res.status(400).json({ error: "status must be 'synced' or 'failed'" });
  }
  const Model = docType === 'purchase' ? PurchaseBill
    : docType === 'return' ? ReturnNote
      : docType === 'voucher' ? VoucherEntry
        : Invoice;

  const doc = await Model.findById(docId);
  if (!doc) return res.status(404).json({ error: `${docType} not found` });
  const store = await Store.findOne({ _id: doc.storeId, caId: req.ca._id });
  if (!store) return res.status(403).json({ error: 'Document does not belong to this agent' });

  doc.tally.status = status;
  doc.tally.error = status === 'failed' ? String(error || 'Unknown error') : '';
  doc.tally.attempts = (doc.tally.attempts || 0) + 1;
  doc.tally.lastResponse = String(response || '').slice(0, 4000);
  if (status === 'synced') {
    doc.tally.syncedAt = new Date();
    if (doc.tally.action !== undefined && doc.tally.action !== 'Cancel') doc.tally.action = 'Alter';
  }
  await doc.save();
  return res.json({ ok: true });
}

router.post('/ack', async (req, res) => {
  try {
    const { invoiceId, docId, docType, status, error, tallyResponse } = req.body;
    return await handleResult(req, res, docId || invoiceId, status, error, tallyResponse, docType || 'invoice');
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Legacy alias
router.post('/invoices/:id/result', async (req, res) => {
  try {
    const { status, error, response } = req.body;
    return await handleResult(req, res, req.params.id, status, error, response);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
