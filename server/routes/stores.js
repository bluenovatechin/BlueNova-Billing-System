const express = require('express');
const router = express.Router();
const { Store, TallyLedgerMap, Invoice, PurchaseBill } = require('../models');
const { validateGSTIN, resolveStateCode, STATE_GST_CODES, getFinancialYear } = require('../../shared/gst');
const { getProfile, BUSINESS_TYPES } = require('../../shared/industry');
const { requireRole, recordAudit } = require('../middleware/rbac');
const { handle, httpError, pick } = require('../utils/http');

const EDITABLE = [
  'name', 'address', 'state', 'stateCode', 'gstin', 'panNo', 'dlNo20B', 'dlNo21B', 'fssaiNo', 'phone', 'email',
  'jurisdiction', 'tallyCompanyName', 'invoicePrefix', 'tallyMode', 'businessType', 'allowNegativeStock',
  'printFormat', 'logoUrl', 'themeColor', 'themeMode', 'invoiceConfig', 'bankName', 'bankAccountNo', 'bankIfsc',
  'bankBranch', 'upiId', 'pharmacistName', 'pharmacistRegNo'
];

/** Never send PIN hashes to the browser. */
function publicStore(store) {
  const o = store.toObject ? store.toObject() : { ...store };
  o.hasOwnerPin = Boolean(o.rolePins?.owner);
  o.hasCaPin = Boolean(o.rolePins?.ca);
  delete o.rolePins;
  return o;
}

function clean(body) {
  const d = pick(body, EDITABLE);
  for (const k of Object.keys(d)) if (typeof d[k] === 'string') d[k] = d[k].trim();
  if (d.name !== undefined && !d.name) throw httpError(400, 'Store name is required');
  if (d.gstin) {
    const check = validateGSTIN(d.gstin);
    if (!check.valid) throw httpError(400, `Invalid store GSTIN: ${check.error}`);
    d.gstin = d.gstin.toUpperCase();
    d.stateCode = check.stateCode;
    d.state = check.stateName;
  } else if (d.state !== undefined || d.stateCode !== undefined) {
    const code = (d.stateCode && STATE_GST_CODES[d.stateCode]) ? d.stateCode : resolveStateCode(d.state || '');
    if (!code) throw httpError(400, 'Choose a valid state (it decides CGST+SGST vs IGST)');
    d.stateCode = code;
    d.state = d.state || STATE_GST_CODES[code];
  }
  if (d.businessType !== undefined && !BUSINESS_TYPES.includes(d.businessType)) throw httpError(400, 'Unknown store industry type');
  if (d.invoicePrefix !== undefined) {
    d.invoicePrefix = String(d.invoicePrefix).toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 8);
    if (!d.invoicePrefix) throw httpError(400, 'Invoice prefix may only contain letters, numbers and "-"');
  }
  if (d.logoUrl && d.logoUrl.length > 1.5 * 1024 * 1024) throw httpError(400, 'Logo is too large. Please use an image under 1 MB.');
  return d;
}

// GET all stores
router.get('/', handle(async (req, res) => {
  const stores = await Store.find().sort({ createdAt: 1 });
  res.json(stores.map(publicStore));
}));

// GET store by ID
router.get('/:id', handle(async (req, res) => {
  const store = await Store.findById(req.params.id);
  if (!store) throw httpError(404, 'Store not found');
  res.json(publicStore(store));
}));

// CREATE store (first-run setup is open; afterwards Owner only)
router.post('/', handle(async (req, res) => {
  const count = await Store.countDocuments();
  if (count > 0 && req.actor?.role !== 'owner') throw httpError(403, 'Only the Owner can add another store');
  const d = clean(req.body);
  if (!d.name) throw httpError(400, 'Store name is required');
  if (!d.stateCode) throw httpError(400, 'State is required');
  const profile = getProfile(d.businessType || 'general');
  const store = await Store.create({
    ...d,
    businessType: d.businessType || 'general',
    tallyCompanyName: d.tallyCompanyName || d.name,
    invoicePrefix: d.invoicePrefix || 'INV',
    tallyMode: d.tallyMode || 'item',
    printFormat: d.printFormat || profile.defaults.printFormat
  });
  await TallyLedgerMap.create({ storeId: store._id });
  await recordAudit({ storeId: store._id, actor: req.actor, action: 'store.create', entityType: 'Store', entityId: store._id, summary: `Created store ${store.name}` });
  res.status(201).json(publicStore(store));
}));

// UPDATE store settings (Owner)
router.put('/:id', requireRole('owner'), handle(async (req, res) => {
  const store = await Store.findById(req.params.id);
  if (!store) throw httpError(404, 'Store not found');
  const d = clean(req.body);

  if (d.invoicePrefix && d.invoicePrefix !== store.invoicePrefix) {
    const fy = getFinancialYear(new Date());
    const used = await Invoice.exists({ storeId: store._id, financialYear: fy });
    if (used) throw httpError(400, `Invoice prefix cannot change in the middle of FY ${fy} (bills already issued as ${store.invoicePrefix}/...). Change it at the start of the next financial year.`);
  }
  if (d.invoiceConfig) d.invoiceConfig = { ...(store.invoiceConfig?.toObject ? store.invoiceConfig.toObject() : store.invoiceConfig), ...d.invoiceConfig };

  const changedType = d.businessType && d.businessType !== store.businessType;
  store.set(d);
  await store.save();
  await recordAudit({
    storeId: store._id,
    actor: req.actor,
    action: 'store.update',
    entityType: 'Store',
    entityId: store._id,
    summary: changedType ? `Changed store industry to ${getProfile(store.businessType).label}` : 'Updated store settings'
  });
  res.json(publicStore(store));
}));

// DELETE store (Owner, only if it has no bills)
router.delete('/:id', requireRole('owner'), handle(async (req, res) => {
  const store = await Store.findById(req.params.id);
  if (!store) throw httpError(404, 'Store not found');
  if (await Invoice.exists({ storeId: store._id }) || await PurchaseBill.exists({ storeId: store._id })) {
    throw httpError(400, 'This store has bills and cannot be deleted. Take a backup and keep it for your records.');
  }
  await Store.deleteOne({ _id: store._id });
  await TallyLedgerMap.deleteOne({ storeId: store._id });
  res.json({ message: 'Store deleted successfully' });
}));

module.exports = router;
module.exports.publicStore = publicStore;
