// Tally by file (when the Tally agent cannot run, e.g. the CA's Tally is on another PC):
//   Step 1  GET /api/tally-export/masters.xml   → ledgers, stock items, units used in the period
//   Step 2  GET /api/tally-export/vouchers.xml  → sales, purchases, credit/debit notes, receipts, payments, expenses
// In TallyPrime: Import → Masters (step 1 file), then Import → Transactions (step 2 file).
// Same XML the agent sends, so a document imported by file and later by the agent is recognised (same REMOTEID).
const express = require('express');
const router = express.Router();
const { Store, Invoice, PurchaseBill, ReturnNote, VoucherEntry, TallyLedgerMap } = require('../models');
const { requireRole } = require('../middleware/rbac');
const { handle, httpError, dateRangeFilter } = require('../utils/http');
const {
  importEnvelope, buildMastersEnvelope, buildVoucherXml, buildPurchaseVoucherXml, buildReturnVoucherXml, buildPaymentReceiptXml
} = require('../../agent/tallyXml');

const KINDS = ['sales', 'purchase', 'notes', 'money'];

async function load(req) {
  const { storeId, from, to } = req.query;
  if (!storeId) throw httpError(400, 'storeId is required');
  const store = await Store.findById(storeId);
  if (!store) throw httpError(404, 'Store not found');
  const kinds = String(req.query.types || KINDS.join(',')).split(',').filter(k => KINDS.includes(k));
  const range = dateRangeFilter(from, to);
  const q = { storeId: store._id, isCancelled: { $ne: true }, ...(range ? { date: range } : {}) };
  const sort = { date: 1, createdAt: 1 };
  const [invoices, purchaseBills, returnNotes, voucherEntries, map] = await Promise.all([
    kinds.includes('sales') ? Invoice.find(q).sort(sort) : [],
    kinds.includes('purchase') ? PurchaseBill.find(q).sort(sort) : [],
    kinds.includes('notes') ? ReturnNote.find({ ...q, noteType: { $in: ['credit_note', 'debit_note'] } }).sort(sort) : [],
    kinds.includes('money') ? VoucherEntry.find(q).sort(sort) : [],
    TallyLedgerMap.findOne({ storeId: store._id })
  ]);
  const ledgerMap = map ? map.toObject({ flattenMaps: true }) : {};
  return { store, ledgerMap, invoices, purchaseBills, returnNotes, voucherEntries };
}

const fileName = (store, part, req) => `${String(store.name).replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-tally-${part}-${req.query.from || 'all'}-to-${req.query.to || 'today'}.xml`;
const send = (res, name, xml) => {
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(xml);
};
const voucherOnly = (xml) => (xml ? (xml.match(/<VOUCHER[\s\S]*?<\/VOUCHER>/) || [])[0] || '' : '');

router.get('/masters.xml', requireRole('owner', 'ca'), handle(async (req, res) => {
  const d = await load(req);
  const docs = d.invoices.length + d.purchaseBills.length + d.returnNotes.length + d.voucherEntries.length;
  if (!docs) throw httpError(404, 'Nothing to export for these dates');
  const company = d.store.tallyCompanyName || d.store.name;
  send(res, fileName(d.store, '1-masters', req), buildMastersEnvelope({ ...d, store: { ...d.store.toObject(), tallyCompanyName: company } }));
}));

router.get('/vouchers.xml', requireRole('owner', 'ca'), handle(async (req, res) => {
  const d = await load(req);
  const { store, ledgerMap } = d;
  // date order across all kinds, so Tally sees bills before the receipts that settle them
  const items = [
    ...d.invoices.map(doc => ({ date: doc.date, xml: () => buildVoucherXml({ store, ledgerMap, invoice: doc, action: 'Create' }) })),
    ...d.purchaseBills.map(doc => ({ date: doc.date, xml: () => buildPurchaseVoucherXml({ store, ledgerMap, bill: doc, action: 'Create' }) })),
    ...d.returnNotes.map(doc => ({ date: doc.date, xml: () => buildReturnVoucherXml({ store, ledgerMap, note: doc, action: 'Create' }) })),
    ...d.voucherEntries.map(doc => ({ date: doc.date, xml: () => buildPaymentReceiptXml({ store, ledgerMap, entry: doc, action: 'Create' }) }))
  ].sort((a, b) => new Date(a.date) - new Date(b.date));
  const vouchers = items.map(i => voucherOnly(i.xml())).filter(Boolean);
  if (!vouchers.length) throw httpError(404, 'Nothing to export for these dates');
  send(res, fileName(store, '2-vouchers', req), importEnvelope(store.tallyCompanyName || store.name, 'Vouchers', vouchers));
}));

module.exports = router;
