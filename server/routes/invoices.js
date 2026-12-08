const express = require('express');
const router = express.Router();
const { Invoice, Store, TallyLedgerMap } = require('../models');
const {
  previewInvoice,
  peekNextInvoiceNumber,
  createInvoice,
  updateInvoice,
  cancelInvoice,
  retryInvoiceSync
} = require('../services/invoiceService');
const { buildVoucherXml, importEnvelope } = require('../../agent/tallyXml');
const { requireRole } = require('../middleware/rbac');
const { handle, dateRangeFilter, escapeRegex, httpError } = require('../utils/http');

const SELLERS = requireRole('owner', 'salesperson');

function listQuery(q) {
  const { storeId, status, from, to, search, includeCancelled } = q;
  const query = {};
  if (storeId) query.storeId = storeId;
  if (status === 'cancelled') query.isCancelled = true;
  else if (status) query['tally.status'] = status;
  if (includeCancelled === 'false') query.isCancelled = false;
  const range = dateRangeFilter(from, to);
  if (range) query.date = range;
  if (search) {
    const rx = { $regex: escapeRegex(search), $options: 'i' };
    query.$or = [{ invoiceNo: rx }, { customerName: rx }, { customerPhone: rx }, { customerGstin: rx }];
  }
  return query;
}

// GET invoices (filters: storeId, status, from, to, search)
router.get('/', handle(async (req, res) => {
  const invoices = await Invoice.find(listQuery(req.query)).sort({ date: -1, createdAt: -1 }).lean();
  res.json(invoices);
}));

// GET the number the next invoice will get (not reserved)
router.get('/next-number', handle(async (req, res) => {
  if (!req.query.storeId) throw httpError(400, 'storeId is required');
  res.json({ invoiceNo: await peekNextInvoiceNumber(req.query.storeId, req.query.date) });
}));

// POST calculate a bill exactly as the server would save it (no stock change, no number used)
router.post('/preview', handle(async (req, res) => {
  res.json(await previewInvoice(req.body));
}));

async function ledgerMapFor(storeId) {
  let ledgerMap = await TallyLedgerMap.findOne({ storeId });
  if (!ledgerMap) ledgerMap = await TallyLedgerMap.create({ storeId });
  return ledgerMap.toObject({ flattenMaps: true });
}

// GET bulk Tally XML export for a date range / store
router.get('/tally-xml', requireRole('owner', 'ca'), handle(async (req, res) => {
  const query = { ...listQuery(req.query), isCancelled: false };
  if (!query.storeId) throw httpError(400, 'storeId is required');
  const invoices = await Invoice.find(query).sort({ date: 1, invoiceNo: 1 });
  if (invoices.length === 0) throw httpError(404, 'No invoices found for the selected filter');

  const store = await Store.findById(query.storeId);
  if (!store) throw httpError(404, 'Store not found');
  const ledgerMap = await ledgerMapFor(store._id);

  const voucherXmls = invoices.map(inv => {
    const fullXml = buildVoucherXml({ store, ledgerMap, invoice: inv, action: 'Create' });
    const match = fullXml.match(/<VOUCHER[\s\S]*?<\/VOUCHER>/);
    return match ? match[0] : '';
  }).filter(Boolean);

  const bulkXml = importEnvelope(store.tallyCompanyName || store.name, 'Vouchers', voucherXmls);
  const safePrefix = (store.invoicePrefix || 'tally').toLowerCase().replace(/[^a-z0-9-]/g, '');
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${safePrefix}-invoices-export.xml"`);
  res.send(bulkXml);
}));

// GET single invoice Tally XML export
router.get('/:id/tally-xml', requireRole('owner', 'ca'), handle(async (req, res) => {
  const invoice = await Invoice.findById(req.params.id);
  if (!invoice) throw httpError(404, 'Invoice not found');
  const store = await Store.findById(invoice.storeId);
  if (!store) throw httpError(404, 'Store not found');
  const ledgerMap = await ledgerMapFor(store._id);

  const action = invoice.isCancelled ? 'Cancel' : (invoice.tally && invoice.tally.syncedAt ? 'Alter' : 'Create');
  const xml = buildVoucherXml({ store, ledgerMap, invoice, action });
  const safeNo = invoice.invoiceNo.replace(/[/\\?%*:|"<>]/g, '-');
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="tally-${safeNo}.xml"`);
  res.send(xml);
}));

// GET single invoice
router.get('/:id', handle(async (req, res) => {
  const invoice = await Invoice.findById(req.params.id);
  if (!invoice) throw httpError(404, 'Invoice not found');
  res.json(invoice);
}));

// POST create invoice
router.post('/', SELLERS, handle(async (req, res) => {
  const invoice = await createInvoice({ ...req.body, _actor: req.actor });
  res.status(201).json(invoice);
}));

// PUT edit invoice (stock is re-balanced, Tally gets an Alter)
router.put('/:id', requireRole('owner'), handle(async (req, res) => {
  const invoice = await updateInvoice(req.params.id, req.body, req.actor);
  res.json(invoice);
}));

// POST cancel invoice (stock returned, Tally gets a Cancel if it was already synced)
router.post('/:id/cancel', requireRole('owner'), handle(async (req, res) => {
  const moneyAction = ['refund', 'advance'].includes(req.body?.moneyAction) ? req.body.moneyAction : undefined;
  const invoice = await cancelInvoice(req.params.id, req.body?.reason, req.actor, { moneyAction });
  res.json({ ...invoice.toObject(), money: invoice._moneyResult || [] });
}));

// POST retry invoice sync
router.post('/:id/retry', requireRole('owner', 'ca'), handle(async (req, res) => {
  const invoice = await retryInvoiceSync(req.params.id);
  res.json({ message: 'Sync queued for retry', invoice });
}));

module.exports = router;
