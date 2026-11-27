const express = require('express');
const router = express.Router();
const { Customer, Invoice } = require('../models');
const { validateGSTIN, resolveStateCode, STATE_GST_CODES } = require('../../shared/gst');
const { requireRole, recordAudit } = require('../middleware/rbac');
const { handle, escapeRegex, httpError, pick } = require('../utils/http');

const FIELDS = ['name', 'buyerId', 'area', 'phone', 'address', 'state', 'stateCode', 'gstin', 'dlNumber'];

/** Validates GSTIN / state and returns a clean customer payload. */
function clean(body, { partial = false } = {}) {
  const c = pick(body, FIELDS);
  for (const k of Object.keys(c)) if (typeof c[k] === 'string') c[k] = c[k].trim();
  if (!partial && !c.name) throw httpError(400, 'Customer name is required');
  if (c.gstin) {
    const check = validateGSTIN(c.gstin);
    if (!check.valid) throw httpError(400, `Invalid GSTIN: ${check.error}`);
    c.gstin = c.gstin.toUpperCase();
    c.stateCode = check.stateCode;
    if (!c.state) c.state = check.stateName;
  } else if (c.state !== undefined) {
    const code = c.stateCode && STATE_GST_CODES[c.stateCode] ? c.stateCode : resolveStateCode(c.state);
    if (c.state && !code) throw httpError(400, `Unknown state "${c.state}". Choose a state from the list.`);
    c.stateCode = code || '';
  }
  return c;
}

// GET customers for a store
router.get('/', handle(async (req, res) => {
  const { storeId, search } = req.query;
  const query = {};
  if (storeId) query.storeId = storeId;
  if (search) {
    const rx = { $regex: escapeRegex(search), $options: 'i' };
    query.$or = [{ name: rx }, { phone: rx }, { gstin: rx }, { area: rx }, { buyerId: rx }];
  }
  res.json(await Customer.find(query).sort({ name: 1 }));
}));

// GET customer by ID
router.get('/:id', handle(async (req, res) => {
  const customer = await Customer.findById(req.params.id);
  if (!customer) throw httpError(404, 'Customer not found');
  res.json(customer);
}));

// CREATE customer
router.post('/', requireRole('owner', 'salesperson'), handle(async (req, res) => {
  if (!req.body.storeId) throw httpError(400, 'storeId is required');
  const data = clean(req.body);
  if (!data.state) throw httpError(400, 'State is required (it decides CGST+SGST or IGST)');
  if (data.gstin) {
    const dup = await Customer.findOne({ storeId: req.body.storeId, gstin: data.gstin });
    if (dup) throw httpError(409, `A customer with GSTIN ${data.gstin} already exists: ${dup.name}`);
  }
  const customer = await Customer.create({ storeId: req.body.storeId, ...data });
  await recordAudit({ storeId: customer.storeId, actor: req.actor, action: 'customer.create', entityType: 'Customer', entityId: customer._id, summary: `Added customer ${customer.name}` });
  res.status(201).json(customer);
}));

// UPDATE customer
router.put('/:id', requireRole('owner', 'salesperson'), handle(async (req, res) => {
  const customer = await Customer.findById(req.params.id);
  if (!customer) throw httpError(404, 'Customer not found');
  const data = clean(req.body, { partial: true });
  if (data.name === '') throw httpError(400, 'Customer name is required');
  if (req.body.gstin === '') { data.gstin = ''; }
  customer.set(data);
  await customer.save();
  res.json(customer);
}));

// DELETE customer (Owner). Their old invoices keep a full copy of the buyer details.
router.delete('/:id', requireRole('owner'), handle(async (req, res) => {
  const customer = await Customer.findById(req.params.id);
  if (!customer) throw httpError(404, 'Customer not found');
  const open = await Invoice.findOne({ customerId: customer._id, isCancelled: false, paymentStatus: { $ne: 'paid' } });
  if (open) throw httpError(400, `${customer.name} still has unpaid invoice ${open.invoiceNo}. Settle it before deleting.`);
  await Customer.deleteOne({ _id: customer._id });
  await recordAudit({ storeId: customer.storeId, actor: req.actor, action: 'customer.delete', entityType: 'Customer', entityId: customer._id, summary: `Deleted customer ${customer.name}` });
  res.json({ message: 'Customer deleted successfully' });
}));

module.exports = router;
