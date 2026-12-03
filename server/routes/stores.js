const express = require('express');
const router = express.Router();
const { Store, TallyLedgerMap, Invoice, PurchaseBill, Counter, StoreAsset } = require('../models');
const { validateGSTIN, resolveStateCode, STATE_GST_CODES, getFinancialYear, formatStoreInvoiceNumber, parseDocumentSeq } = require('../../shared/gst');
const { getProfile, BUSINESS_TYPES, GST_RATES } = require('../../shared/industry');
const { requireRole, recordAudit } = require('../middleware/rbac');
const { ymd, handle, httpError, pick } = require('../utils/http');
const { cleanPrefixes } = require('../utils/docNumbers');
const assets = require('../services/assetService');

const EDITABLE = [
  'name', 'address', 'state', 'stateCode', 'gstin', 'panNo', 'dlNo20B', 'dlNo21B', 'fssaiNo', 'phone', 'email',
  'jurisdiction', 'tallyCompanyName', 'invoicePrefix', 'invoiceNumberFormat', 'tallyMode', 'tallySendBatches', 'tallyKeepCancelled', 'lockDate', 'businessType', 'allowNegativeStock',
  'printFormat', 'logoUrl', 'themeColor', 'themeMode', 'invoiceConfig', 'bankName', 'bankAccountNo', 'bankIfsc',
  'bankBranch', 'upiId', 'pharmacistName', 'pharmacistRegNo', 'expiryReturnCredit', 'creditLimitAction',
  'appName', 'docPrefixes', 'menuConfig', 'billDefaults', 'messageTemplates', 'customFields'
];

// What "Export settings" copies to another store: look, print layout and rules — never GSTIN, PINs or data
const DESIGN_FIELDS = [
  'appName', 'themeColor', 'themeMode', 'printFormat', 'invoiceConfig', 'docPrefixes', 'menuConfig',
  'expiryReturnCredit', 'creditLimitAction', 'allowNegativeStock', 'jurisdiction',
  'billDefaults', 'messageTemplates', 'customFields'
];
const FONTS = ['Arial', 'Segoe UI', 'Calibri', 'Verdana', 'Tahoma', 'Times New Roman', 'Georgia', 'Nirmala UI'];
const DATE_FORMATS = ['dd/mm/yyyy', 'dd-mm-yyyy', 'dd-mmm-yyyy', 'yyyy-mm-dd'];
const slugKey = (label) => String(label || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30);

function cleanBillDefaults(d) {
  const out = {};
  if (d.gstRate !== undefined) {
    if (d.gstRate === null || d.gstRate === '') out.gstRate = null;
    else if (!GST_RATES.includes(Number(d.gstRate))) throw httpError(400, `Default GST must be one of ${GST_RATES.join(', ')}%`);
    else out.gstRate = Number(d.gstRate);
  }
  if (d.unit !== undefined) out.unit = short(d.unit, 20);
  if (d.dueDays !== undefined) {
    const n = Number(d.dueDays);
    if (!(n >= 0 && n <= 365)) throw httpError(400, 'Due days must be 0 to 365');
    out.dueDays = Math.round(n);
  }
  if (d.billMode !== undefined) {
    if (!['Cash', 'Credit'].includes(d.billMode)) throw httpError(400, 'Default bill type must be Cash or Credit');
    out.billMode = d.billMode;
  }
  if (d.printCopies !== undefined) {
    const n = Math.round(Number(d.printCopies));
    if (!(n >= 1 && n <= 3)) throw httpError(400, 'Copies to print must be 1 to 3');
    out.printCopies = n;
  }
  return out;
}

function cleanCustomFieldList(list, what) {
  if (!Array.isArray(list)) return [];
  if (list.length > 6) throw httpError(400, `Up to 6 extra fields for ${what}`);
  const out = [];
  for (const f of list) {
    const label = short(f && f.label, 30);
    if (!label) continue;
    const key = f.key && /^[a-z0-9_]{1,30}$/.test(f.key) ? f.key : slugKey(label);
    if (!key) throw httpError(400, `Field name "${label}" needs letters or numbers`);
    if (out.some(x => x.key === key)) throw httpError(400, `Two ${what} fields are both called "${label}"`);
    out.push({ key, label, showOnBill: Boolean(f.showOnBill) });
  }
  return out;
}
const COLUMN_SHOW = ['auto', 'always', 'never'];
const short = (v, n) => String(v ?? '').trim().slice(0, n);

/** Keeps only known, sensible values in the invoice design settings. */
function cleanInvoiceConfig(c) {
  const out = { ...c };
  for (const k of ['tagline', 'footerNote', 'termsText', 'titleText']) if (out[k] !== undefined) out[k] = short(out[k], 200);
  if (out.extraFooter !== undefined) out.extraFooter = short(out.extraFooter, 500);
  for (const k of ['accentColor', 'headerBgColor']) {
    if (out[k] !== undefined && !/^#[0-9a-f]{6}$/i.test(String(out[k]))) throw httpError(400, 'Colours must look like #1a2b3c');
  }
  if (out.printLanguage !== undefined && !['en', 'gu'].includes(out.printLanguage)) throw httpError(400, 'Print language must be English or Gujarati');
  if (out.dateFormat !== undefined && !DATE_FORMATS.includes(out.dateFormat)) throw httpError(400, 'Unknown date format');
  if (out.numberFormat !== undefined && !['indian', 'plain'].includes(out.numberFormat)) throw httpError(400, 'Unknown number format');
  if (out.fontFamily !== undefined && !FONTS.includes(out.fontFamily)) throw httpError(400, 'Choose a font from the list');
  if (out.layoutPreset !== undefined && !['classic', 'modern', 'compact', 'bold'].includes(out.layoutPreset)) throw httpError(400, 'Unknown layout preset');
  if (out.fontSize !== undefined && !['compact', 'normal', 'large'].includes(out.fontSize)) throw httpError(400, 'Unknown font size');
  if (out.logoSize !== undefined && !['sm', 'md', 'lg'].includes(out.logoSize)) throw httpError(400, 'Unknown logo size');
  if (out.logoAlign !== undefined && !['left', 'center', 'right'].includes(out.logoAlign)) throw httpError(400, 'Unknown logo alignment');
  if (out.nonBillFooterNote !== undefined) out.nonBillFooterNote = short(out.nonBillFooterNote, 200);
  if (out.docTitles !== undefined) {
    const d = out.docTitles || {};
    out.docTitles = {};
    for (const k of ['credit_note', 'debit_note', 'receipt', 'payment', 'purchase', 'statement']) out.docTitles[k] = short(d[k], 40);
  }
  if (out.marginMm !== undefined) {
    const m = Number(out.marginMm);
    if (!(m >= 3 && m <= 20)) throw httpError(400, 'Page margin must be 3 to 20 mm');
    out.marginMm = m;
  }
  if (out.copyLabels !== undefined) {
    const l = out.copyLabels || {};
    out.copyLabels = { original: short(l.original, 40), duplicate: short(l.duplicate, 40), triplicate: short(l.triplicate, 40) };
  }
  if (out.columns !== undefined) {
    const cols = {};
    for (const [layout, map] of Object.entries(out.columns || {})) {
      if (!/^[a-z0-9_]{1,30}$/.test(layout) || typeof map !== 'object' || !map) continue;
      cols[layout] = {};
      for (const [key, v] of Object.entries(map)) {
        if (!/^[a-z0-9_]{1,30}$/i.test(key) || typeof v !== 'object' || !v) continue;
        cols[layout][key] = { show: COLUMN_SHOW.includes(v.show) ? v.show : 'auto', label: short(v.label, 30) };
      }
    }
    out.columns = cols;
  }
  // images are uploaded through /assets; a data: URL here is moved there on save
  for (const k of ['signatureUrl', 'stampUrl']) {
    if (out[k] !== undefined && out[k] && !String(out[k]).startsWith('/api/assets/') && !String(out[k]).startsWith('data:')) delete out[k];
  }
  return out;
}

function cleanMenu(m) {
  const out = {};
  for (const [id, v] of Object.entries(m || {})) {
    if (!/^[a-z0-9-]{1,40}$/.test(id) || typeof v !== 'object' || !v) continue;
    // Dashboard and Settings can never be hidden (or nobody could undo it)
    out[id] = { label: short(v.label, 30), hidden: Boolean(v.hidden) && !['dashboard', 'settings-backup'].includes(id) };
  }
  return out;
}

/** Never send PIN hashes to the browser. */
function publicStore(store) {
  const o = store.toObject ? store.toObject() : { ...store };
  o.hasOwnerPin = Boolean(o.rolePins?.owner);
  o.hasCaPin = Boolean(o.rolePins?.ca);
  delete o.rolePins;
  return o;
}

function clean(body, current = null) {
  const d = pick(body, EDITABLE);
  for (const k of Object.keys(d)) if (typeof d[k] === 'string') d[k] = d[k].trim();
  if (d.name !== undefined && !d.name) throw httpError(400, 'Store name is required');
  if (d.expiryReturnCredit !== undefined) {
    const e = d.expiryReturnCredit || {};
    if (!['bill_rate', 'purchase_rate', 'mrp'].includes(e.basis)) throw httpError(400, 'Expiry return credit: choose bill rate, purchase rate or MRP');
    const pct = Number(e.percent);
    if (!(pct >= 0 && pct <= 100)) throw httpError(400, 'Expiry return credit % must be between 0 and 100');
    d.expiryReturnCredit = { basis: e.basis, percent: pct };
  }
  if (d.creditLimitAction !== undefined && !['warn', 'block'].includes(d.creditLimitAction)) throw httpError(400, 'Credit limit action must be warn or block');
  if (d.appName !== undefined) d.appName = short(d.appName, 30);
  if (d.docPrefixes !== undefined) {
    try { d.docPrefixes = cleanPrefixes(d.docPrefixes, current?.docPrefixes); } catch (err) { throw httpError(400, err.message); }
  }
  if (d.menuConfig !== undefined) d.menuConfig = cleanMenu(d.menuConfig);
  if (d.billDefaults !== undefined) d.billDefaults = { ...(current?.billDefaults || {}), ...cleanBillDefaults(d.billDefaults || {}) };
  if (d.messageTemplates !== undefined) {
    const m = d.messageTemplates || {};
    d.messageTemplates = { invoice: short(m.invoice, 1000), statement: short(m.statement, 1000), reminder: short(m.reminder, 1000) };
  }
  if (d.customFields !== undefined) {
    const c = d.customFields || {};
    d.customFields = { items: cleanCustomFieldList(c.items, 'items'), customers: cleanCustomFieldList(c.customers, 'customers') };
  }
  if (d.printFormat !== undefined && !['pharma_a4', 'standard_a4', 'a5', 'thermal_80mm', 'thermal_58mm'].includes(d.printFormat)) throw httpError(400, 'Unknown print layout');
  if (d.invoiceConfig !== undefined) d.invoiceConfig = cleanInvoiceConfig(d.invoiceConfig || {});
  if (d.themeColor !== undefined && !/^#[0-9a-f]{6}$/i.test(d.themeColor)) throw httpError(400, 'Colours must look like #1a2b3c');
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
  if (d.logoUrl && !d.logoUrl.startsWith('/api/assets/') && !d.logoUrl.startsWith('data:')) delete d.logoUrl;
  return d;
}

// GET all stores
router.get('/', handle(async (req, res) => {
  await assets.migrateAll();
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
  if (req.actor?.role !== 'owner') throw httpError(403, 'Only the Owner can add a store');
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
  const d = clean(req.body, store.toObject());

  const prefixChanged = d.invoicePrefix && d.invoicePrefix !== store.invoicePrefix && store.invoiceNumberFormat !== 'seq_fy';
  const formatChanged = d.invoiceNumberFormat && d.invoiceNumberFormat !== store.invoiceNumberFormat;
  if (prefixChanged || formatChanged) {
    const fy = getFinancialYear(new Date());
    const used = await Invoice.exists({ storeId: store._id, financialYear: fy });
    if (used) throw httpError(400, `The invoice number style cannot change in the middle of FY ${fy} because bills are already issued. Change it at the start of the next financial year.`);
  }
  if (d.invoiceNumberFormat && !['prefix', 'seq_fy'].includes(d.invoiceNumberFormat)) throw httpError(400, 'Unknown invoice number style');
  if (d.invoiceConfig) d.invoiceConfig = { ...(store.invoiceConfig?.toObject ? store.invoiceConfig.toObject() : store.invoiceConfig), ...d.invoiceConfig };
  if (d.docPrefixes) d.docPrefixes = { ...(store.docPrefixes?.toObject ? store.docPrefixes.toObject() : store.docPrefixes), ...d.docPrefixes };

  if (d.lockDate !== undefined) {
    d.lockDate = String(d.lockDate || '').trim();
    if (d.lockDate && !/^\d{4}-\d{2}-\d{2}$/.test(d.lockDate)) throw httpError(400, 'Lock date must be a date (YYYY-MM-DD)');
    if (d.lockDate && d.lockDate > ymd(new Date())) throw httpError(400, 'The lock date cannot be in the future');
  }
  for (const k of ['tallySendBatches', 'tallyKeepCancelled']) if (d[k] !== undefined) d[k] = Boolean(d[k]);
  const lockChanged = d.lockDate !== undefined && d.lockDate !== (store.lockDate || '');
  const changedType = d.businessType && d.businessType !== store.businessType;
  store.set(d);
  await store.save();
  await assets.migrateInlineImages(store); // an image sent inline (older screens) is moved to the image store
  await recordAudit({
    storeId: store._id,
    actor: req.actor,
    action: 'store.update',
    entityType: 'Store',
    entityId: store._id,
    summary: changedType ? `Changed store industry to ${getProfile(store.businessType).label}` : 'Updated store settings'
  });
  if (lockChanged) {
    await recordAudit({ storeId: store._id, actor: req.actor, action: 'books.lock', entityType: 'Store', entityId: store._id,
      summary: store.lockDate ? `Books locked up to ${store.lockDate}` : 'Books unlocked (no lock date)' });
  }
  res.json(publicStore(store));
}));

// GET the invoice numbering status for the current financial year
router.get('/:id/invoice-number', handle(async (req, res) => {
  const store = await Store.findById(req.params.id);
  if (!store) throw httpError(404, 'Store not found');
  const fy = getFinancialYear(new Date());
  const counter = await Counter.findOne({ storeId: store._id, financialYear: fy });
  const highestUsed = await highestInvoiceSeq(store._id, fy);
  const next = (counter?.seq || 0) + 1;
  res.json({ financialYear: fy, next, nextInvoiceNo: formatStoreInvoiceNumber(store, fy, next), highestUsed });
}));

async function highestInvoiceSeq(storeId, financialYear) {
  const invoices = await Invoice.find({ storeId, financialYear }).select('invoiceNo');
  return invoices.reduce((m, i) => Math.max(m, parseDocumentSeq(i.invoiceNo)), 0);
}

/**
 * POST set the next invoice number for this financial year, e.g. 44 when moving over from
 * another billing program that already issued bills 1-43. It can never go back to a number
 * that was already used in this software (no duplicates).
 */
router.post('/:id/invoice-number', requireRole('owner'), handle(async (req, res) => {
  const store = await Store.findById(req.params.id);
  if (!store) throw httpError(404, 'Store not found');
  const next = Math.floor(Number(req.body.nextNumber));
  if (!(next >= 1) || next > 999999) throw httpError(400, 'Enter a valid next bill number');
  const fy = getFinancialYear(new Date());
  const highestUsed = await highestInvoiceSeq(store._id, fy);
  if (next <= highestUsed) {
    throw httpError(400, `Bill number ${highestUsed} is already used in FY ${fy}. The next number must be ${highestUsed + 1} or more.`);
  }
  await Counter.findOneAndUpdate({ storeId: store._id, financialYear: fy }, { $set: { seq: next - 1 } }, { upsert: true });
  await recordAudit({ storeId: store._id, actor: req.actor, action: 'store.invoice_number', entityType: 'Store', entityId: store._id, summary: `Next bill number for FY ${fy} set to ${formatStoreInvoiceNumber(store, fy, next)}` });
  res.json({ financialYear: fy, next, nextInvoiceNo: formatStoreInvoiceNumber(store, fy, next), highestUsed });
}));

// POST upload an image: logo | signature | stamp  { dataUrl }
router.post('/:id/assets/:kind', requireRole('owner'), handle(async (req, res) => {
  const store = await Store.findById(req.params.id);
  if (!store) throw httpError(404, 'Store not found');
  if (!assets.KINDS.includes(req.params.kind)) throw httpError(400, 'Unknown image type');
  assets.setField(store, req.params.kind, await assets.saveAsset(store._id, req.params.kind, req.body.dataUrl));
  await store.save();
  await recordAudit({ storeId: store._id, actor: req.actor, action: 'store.image', entityType: 'Store', entityId: store._id, summary: `Changed ${req.params.kind} image` });
  res.json(publicStore(store));
}));

// DELETE an image
router.delete('/:id/assets/:kind', requireRole('owner'), handle(async (req, res) => {
  const store = await Store.findById(req.params.id);
  if (!store) throw httpError(404, 'Store not found');
  if (!assets.KINDS.includes(req.params.kind)) throw httpError(400, 'Unknown image type');
  await assets.removeAsset(store._id, req.params.kind);
  assets.setField(store, req.params.kind, '');
  await store.save();
  res.json(publicStore(store));
}));

// GET design settings as a file (to copy to another store)
router.get('/:id/settings-export', requireRole('owner'), handle(async (req, res) => {
  const store = await Store.findById(req.params.id);
  if (!store) throw httpError(404, 'Store not found');
  const o = store.toObject();
  const settings = {};
  for (const k of DESIGN_FIELDS) if (o[k] !== undefined) settings[k] = o[k];
  const images = {};
  for (const a of await StoreAsset.find({ storeId: store._id })) images[a.kind] = `data:${a.mime};base64,${a.base64}`;
  res.json({ kind: 'bluenova-settings', version: 1, exportedAt: new Date().toISOString(), from: store.name, settings, images });
}));

// POST apply a settings file exported from another store
router.post('/:id/settings-import', requireRole('owner'), handle(async (req, res) => {
  const store = await Store.findById(req.params.id);
  if (!store) throw httpError(404, 'Store not found');
  const file = req.body || {};
  if (file.kind !== 'bluenova-settings' || typeof file.settings !== 'object') throw httpError(400, 'This is not a BlueNova settings file');
  const incoming = pick(file.settings, DESIGN_FIELDS);
  if (incoming.invoiceConfig) {
    delete incoming.invoiceConfig.signatureUrl; // images come from file.images below
    delete incoming.invoiceConfig.stampUrl;
  }
  const d = clean(incoming, store.toObject());
  if (d.invoiceConfig) d.invoiceConfig = { ...(store.invoiceConfig?.toObject ? store.invoiceConfig.toObject() : store.invoiceConfig), ...d.invoiceConfig };
  store.set(d);
  for (const kind of assets.KINDS) {
    if (file.images && file.images[kind]) assets.setField(store, kind, await assets.saveAsset(store._id, kind, file.images[kind]));
  }
  await store.save();
  await recordAudit({ storeId: store._id, actor: req.actor, action: 'store.settings_import', entityType: 'Store', entityId: store._id, summary: `Imported design settings from ${String(file.from || 'a file').slice(0, 60)}` });
  res.json(publicStore(store));
}));

// DELETE store (Owner, only if it has no bills)
router.delete('/:id', requireRole('owner'), handle(async (req, res) => {
  const store = await Store.findById(req.params.id);
  if (!store) throw httpError(404, 'Store not found');
  const { ReturnNote, VoucherEntry, StockTransaction } = require('../models');
  const has = await Invoice.exists({ storeId: store._id }) || await PurchaseBill.exists({ storeId: store._id })
    || await ReturnNote.exists({ storeId: store._id }) || await VoucherEntry.exists({ storeId: store._id })
    || await StockTransaction.exists({ storeId: store._id });
  if (has) {
    throw httpError(400, 'This store has bills, stock or payments and cannot be deleted — GST and drug rules require keeping records for years. Take a backup and keep it for your records.');
  }
  await Store.deleteOne({ _id: store._id });
  await TallyLedgerMap.deleteOne({ storeId: store._id });
  res.json({ message: 'Store deleted successfully' });
}));

module.exports = router;
module.exports.publicStore = publicStore;
