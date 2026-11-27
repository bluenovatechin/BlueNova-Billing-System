const express = require('express');
const router = express.Router();
const { Supplier, PurchaseBill } = require('../models');
const { validateGSTIN, resolveStateCode, STATE_GST_CODES } = require('../../shared/gst');
const { requireRole, recordAudit } = require('../middleware/rbac');
const { handle, escapeRegex, httpError, pick } = require('../utils/http');

const FIELDS = ['supplierCode', 'name', 'contactPerson', 'phone', 'email', 'address', 'state', 'stateCode', 'gstin', 'dlNumber', 'fssaiNo', 'paymentTermsDays', 'status', 'openingBalance'];

function clean(body, { partial = false } = {}) {
  const c = pick(body, FIELDS);
  for (const k of Object.keys(c)) if (typeof c[k] === 'string') c[k] = c[k].trim();
  if (!partial && !c.name) throw httpError(400, 'Supplier name is required');
  if (c.name === '') throw httpError(400, 'Supplier name is required');
  if (c.paymentTermsDays !== undefined) c.paymentTermsDays = Math.max(0, Number(c.paymentTermsDays) || 0);
  if (c.openingBalance !== undefined) {
    const n = c.openingBalance === '' || c.openingBalance === null ? 0 : Number(c.openingBalance);
    if (!(n >= 0)) throw httpError(400, 'Opening balance must be 0 or more');
    c.openingBalance = Math.round(n * 100) / 100;
  }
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

/** Finds a supplier by GSTIN or exact name (used by purchase bills and Excel import). */
async function findSupplier(storeId, { gstin, name }) {
  if (gstin) {
    const byGst = await Supplier.findOne({ storeId, gstin: String(gstin).toUpperCase() });
    if (byGst) return byGst;
  }
  if (name) return Supplier.findOne({ storeId, name: { $regex: `^${escapeRegex(String(name).trim())}$`, $options: 'i' } });
  return null;
}

router.get('/', handle(async (req, res) => {
  const { storeId, search } = req.query;
  if (!storeId) throw httpError(400, 'storeId is required');
  const query = { storeId };
  if (search) {
    const rx = { $regex: escapeRegex(search), $options: 'i' };
    query.$or = [{ name: rx }, { phone: rx }, { gstin: rx }, { supplierCode: rx }, { contactPerson: rx }];
  }
  res.json(await Supplier.find(query).sort({ name: 1 }));
}));

router.get('/:id', handle(async (req, res) => {
  const s = await Supplier.findById(req.params.id);
  if (!s) throw httpError(404, 'Supplier not found');
  res.json(s);
}));

router.post('/', requireRole('owner'), handle(async (req, res) => {
  if (!req.body.storeId) throw httpError(400, 'storeId is required');
  const data = clean(req.body);
  const dup = await findSupplier(req.body.storeId, { gstin: data.gstin, name: data.name });
  if (dup) throw httpError(409, `Supplier "${dup.name}" already exists`);
  const s = await Supplier.create({ storeId: req.body.storeId, ...data });
  await recordAudit({ storeId: s.storeId, actor: req.actor, action: 'supplier.create', entityType: 'Supplier', entityId: s._id, summary: `Added supplier ${s.name}` });
  res.status(201).json(s);
}));

router.put('/:id', requireRole('owner'), handle(async (req, res) => {
  const s = await Supplier.findById(req.params.id);
  if (!s) throw httpError(404, 'Supplier not found');
  const data = clean(req.body, { partial: true });
  if (req.body.gstin === '') data.gstin = '';
  s.set(data);
  await s.save();
  res.json(s);
}));

router.delete('/:id', requireRole('owner'), handle(async (req, res) => {
  const s = await Supplier.findById(req.params.id);
  if (!s) throw httpError(404, 'Supplier not found');
  const used = await PurchaseBill.exists({ storeId: s.storeId, $or: [{ supplierId: s._id }, { supplierName: s.name }] });
  if (used) {
    s.status = 'inactive';
    await s.save();
    return res.json({ message: `${s.name} has purchase bills, so it was marked inactive instead of deleted.`, deactivated: true });
  }
  await Supplier.deleteOne({ _id: s._id });
  await recordAudit({ storeId: s.storeId, actor: req.actor, action: 'supplier.delete', entityType: 'Supplier', entityId: s._id, summary: `Deleted supplier ${s.name}` });
  res.json({ message: 'Supplier deleted' });
}));

module.exports = router;
module.exports.findSupplier = findSupplier;
module.exports.cleanSupplier = clean;
