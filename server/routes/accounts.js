// Party accounts: balances, statements, lump-sum preview, applying advances.
const express = require('express');
const router = express.Router();
const { requireRole, recordAudit } = require('../middleware/rbac');
const { handle, httpError } = require('../utils/http');
const { round2 } = require('../../shared/gst');
const acc = require('../services/accountService');

const typeOf = (q) => {
  if (!q.storeId) throw httpError(400, 'storeId is required');
  if (!['customer', 'supplier'].includes(q.partyType)) throw httpError(400, 'partyType must be customer or supplier');
  return q.partyType;
};

// Salesman: customer balances only (shown while billing). Supplier payables are Owner / CA business.
router.use((req, res, next) => {
  if (req.actor?.role === 'salesperson' && req.query.partyType === 'supplier') {
    return res.status(403).json({ error: 'Access denied for role \'salesperson\'. Supplier accounts are for the Owner and CA.' });
  }
  next();
});

// GET balance of every customer / supplier
router.get('/balances', handle(async (req, res) => {
  const partyType = typeOf(req.query);
  const map = await acc.computeBalances(req.query.storeId, partyType);
  res.json([...map.values()]);
}));

// GET balance of one party (shown while billing)
router.get('/balance', handle(async (req, res) => {
  const partyType = typeOf(req.query);
  if (!req.query.partyId) throw httpError(400, 'partyId is required');
  const map = await acc.computeBalances(req.query.storeId, partyType, req.query.partyId);
  const row = map.get(String(req.query.partyId));
  if (!row) throw httpError(404, 'Party not found');
  res.json(row);
}));

// GET account statement
router.get('/statement', handle(async (req, res) => {
  const partyType = typeOf(req.query);
  if (!req.query.partyId) throw httpError(400, 'partyId is required');
  res.json(await acc.statement(req.query.storeId, partyType, req.query.partyId, req.query.from, req.query.to));
}));

// GET how a lump sum would be adjusted (nothing is saved)
router.get('/allocation-preview', requireRole('owner', 'ca'), handle(async (req, res) => {
  const partyType = typeOf(req.query);
  const party = await acc.findParty(req.query.storeId, partyType, req.query.partyId);
  let left = round2(Number(req.query.amount || 0));
  const rows = [];
  const openingDue = round2(Number(party.openingBalance || 0) - Number(party.openingPaid || 0));
  if (openingDue > 0.005) {
    const take = round2(Math.max(0, Math.min(left, openingDue)));
    rows.push({ docType: 'opening', docNo: 'Opening balance', date: party.createdAt, due: openingDue, take });
    left = round2(left - take);
  }
  for (const d of await acc.openDocs(req.query.storeId, partyType, party._id)) {
    const due = acc.docBalance(d, partyType);
    const take = round2(Math.max(0, Math.min(left, due)));
    rows.push({ docType: partyType === 'customer' ? 'invoice' : 'purchase', docId: d._id, docNo: d.invoiceNo || d.billNo, supplierBillNo: d.supplierBillNo, date: d.date, dueDate: d.dueDate, due, take });
    left = round2(left - take);
  }
  res.json({ rows, onAccount: Math.max(0, left) });
}));

// POST adjust the party's advances against its open bills (oldest first)
router.post('/apply-advance', requireRole('owner'), handle(async (req, res) => {
  const partyType = typeOf(req.body);
  const result = await acc.applyAdvances(req.body.storeId, partyType, req.body.partyId);
  if (result.applied > 0) {
    await recordAudit({ storeId: req.body.storeId, actor: req.actor, action: 'account.apply_advance', entityType: partyType === 'customer' ? 'Customer' : 'Supplier', entityId: req.body.partyId, summary: `Advance ₹${result.applied} adjusted against bills` });
  }
  res.json(result);
}));

module.exports = router;
