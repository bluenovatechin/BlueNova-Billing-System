/**
 * @file server/routes/data.js
 * Excel (.xlsx) / CSV import and export for Items (with batches / sizes), Customers and Suppliers.
 *
 *   GET  /api/data/export/:entity?storeId=...        -> .xlsx with all records
 *   GET  /api/data/template/:entity?storeId=...      -> empty .xlsx with headers, an example row and help
 *   POST /api/data/import/:entity { storeId, fileName, fileBase64, dryRun, updateExisting }
 *
 * Import rules (safe to repeat):
 *   - rows are checked first; with dryRun nothing is written and every problem is listed with its row number
 *   - an item that already exists (same name) is never given stock again; only its details are updated
 *     when "update existing" is ticked
 *   - several rows with the same item name = several batches (or sizes) of that item
 */
const express = require('express');
const ExcelJS = require('exceljs');
const { Readable } = require('stream');
const router = express.Router();
const { Store, Product, Customer, Supplier } = require('../models');
const { getProfile, GST_RATES } = require('../../shared/industry');
const { validateGSTIN, resolveStateCode, STATE_GST_CODES } = require('../../shared/gst');
const { StockBatchJob } = require('../services/stockService');
const { requireRole, recordAudit } = require('../middleware/rbac');
const { handle, httpError, escapeRegex } = require('../utils/http');
const { cleanSupplier } = require('./suppliers');

// ---------------------------------------------------------------- column definitions
const COLUMNS = {
  items: [
    { key: 'name', header: 'Item Name', required: true, width: 32, aliases: ['name', 'medicine name', 'product name', 'item'] },
    { key: 'hsn', header: 'HSN Code', width: 12, aliases: ['hsn', 'hsn/sac'] },
    { key: 'gstRate', header: 'GST %', width: 8, aliases: ['gst', 'gst rate', 'tax %'] },
    { key: 'unit', header: 'Unit', width: 9 },
    { key: 'packSize', header: 'Pack', width: 12, aliases: ['pack size', 'packing', 'packaging'] },
    { key: 'manufacturer', header: 'Manufacturer / Brand', width: 22, aliases: ['manufacturer', 'mfg', 'brand', 'company'] },
    { key: 'composition', header: 'Composition', width: 30, aliases: ['salt', 'composition / salt'] },
    { key: 'drugCategory', header: 'Drug Category', width: 14, aliases: ['schedule', 'category'] },
    { key: 'mrp', header: 'MRP', width: 10 },
    { key: 'purchaseRate', header: 'Purchase Rate', width: 13, aliases: ['purchase', 'ptr', 'cost'] },
    { key: 'price', header: 'Sale Rate', required: true, width: 11, aliases: ['sale rate', 'sales rate', 'rate', 's.rate', 'selling price'] },
    { key: 'taxInclusive', header: 'Rate Includes GST (Y/N)', width: 12, aliases: ['tax inclusive', 'incl gst'] },
    { key: 'minStock', header: 'Min Stock', width: 10, aliases: ['low stock alert', 'reorder level'] },
    { key: 'rackLocation', header: 'Rack', width: 10, aliases: ['rack location', 'location'] },
    { key: 'barcode', header: 'Barcode', width: 16 },
    { key: 'sku', header: 'SKU', width: 12 },
    { key: 'batchNo', header: 'Batch No', width: 12, aliases: ['batch'] },
    { key: 'expiryDate', header: 'Expiry (MM/YY)', width: 12, aliases: ['expiry', 'exp', 'expiry date'] },
    { key: 'size', header: 'Size', width: 8 },
    { key: 'color', header: 'Colour', width: 10, aliases: ['color'] },
    { key: 'qty', header: 'Stock Qty', width: 10, aliases: ['qty', 'quantity', 'opening stock', 'stock'] },
    { key: 'status', header: 'Status (Active/Inactive)', width: 12, aliases: ['status', 'active'] }
  ],
  customers: [
    { key: 'name', header: 'Name', required: true, width: 32, aliases: ['customer name', 'buyer name', 'store name', 'party name'] },
    { key: 'buyerId', header: 'Code', width: 10, aliases: ['buyer id', 'customer code', 'buyer code'] },
    { key: 'area', header: 'Area', width: 16 },
    { key: 'phone', header: 'Phone', width: 14, aliases: ['mobile', 'phone no'] },
    { key: 'gstin', header: 'GSTIN', width: 18, aliases: ['gst number', 'gst no'] },
    { key: 'state', header: 'State', width: 14 },
    { key: 'address', header: 'Address', width: 40 },
    { key: 'dlNumber', header: 'Drug Licence No', width: 22, aliases: ['dl no', 'drug license no', 'dl number'] },
    { key: 'openingBalance', header: 'Opening Balance', width: 14, aliases: ['opening', 'balance', 'outstanding', 'closing balance'] },
    { key: 'creditLimit', header: 'Credit Limit', width: 12, aliases: ['limit'] },
    { key: 'creditDays', header: 'Credit Days', width: 11, aliases: ['due days'] }
  ],
  suppliers: [
    { key: 'name', header: 'Name', required: true, width: 32, aliases: ['supplier name', 'company'] },
    { key: 'supplierCode', header: 'Code', width: 10, aliases: ['supplier code'] },
    { key: 'contactPerson', header: 'Contact Person', width: 18, aliases: ['contact'] },
    { key: 'phone', header: 'Phone', width: 14, aliases: ['mobile'] },
    { key: 'email', header: 'Email', width: 22 },
    { key: 'gstin', header: 'GSTIN', width: 18, aliases: ['gst number', 'gst no'] },
    { key: 'state', header: 'State', width: 14 },
    { key: 'address', header: 'Address', width: 40 },
    { key: 'dlNumber', header: 'Drug Licence No', width: 22, aliases: ['dl no', 'drug license no'] },
    { key: 'fssaiNo', header: 'FSSAI No', width: 16, aliases: ['fssai'] },
    { key: 'paymentTermsDays', header: 'Payment Days', width: 12, aliases: ['credit days', 'payment terms'] },
    { key: 'openingBalance', header: 'Opening Balance', width: 14, aliases: ['opening', 'balance', 'outstanding', 'closing balance'] }
  ]
};

const EXAMPLES = {
  items: [
    { name: 'PNCURE-D CAPSULES', hsn: '30049039', gstRate: 5, unit: 'Strip', packSize: '10', manufacturer: 'TALENT HEALTHCARE', composition: 'Pantoprazole 40mg + Domperidone 30mg', drugCategory: 'Schedule H', mrp: 90, purchaseRate: 11, price: 25, taxInclusive: 'N', minStock: 100, rackLocation: 'A-01', batchNo: 'N2605135', expiryDate: '04/28', qty: 500 },
    { name: 'PNCURE-D CAPSULES', batchNo: 'N2605136', expiryDate: '09/28', qty: 300, mrp: 90 }
  ],
  customers: [{ name: 'DHYAN MEDICAL STORES, MODASA', buyerId: 'A1', area: 'MODASA', phone: '9426645925', gstin: '24EEHPP3990F1Z8', state: 'Gujarat', address: 'First Floor, Shamlaji Road', dlNumber: '20 198026, 21 198027' }],
  suppliers: [{ name: 'ABC PHARMA DISTRIBUTORS', supplierCode: 'S1', contactPerson: 'Mr. Shah', phone: '9800000000', gstin: '24AAACC1206D1ZM', state: 'Gujarat', address: 'Ahmedabad', dlNumber: '20B-123, 21B-124', paymentTermsDays: 30 }]
};

const HELP = {
  items: [
    'One row = one item. If an item has several batches (or sizes), repeat the item name on one row per batch with its Batch No, Expiry and Stock Qty.',
    'Only "Item Name" and "Sale Rate" are required. Leave other cells empty if you do not have them.',
    'GST % must be one of: ' + GST_RATES.join(', ') + '.',
    'Expiry can be written as 04/28, 04-2028 or 2028-04.',
    'Stock Qty is used ONLY when the item is new. Items that already exist never get stock from an import (so importing twice cannot double your stock). Use Purchase Bills or Adjust Stock for those.',
    'Tick "Update existing items" to refresh rates, HSN, GST etc. of items that already exist.',
    'Status: Active or Inactive. Items deleted earlier (kept as Inactive) become Active again when you import them with "Update existing items" ticked, unless the Status column says Inactive.'
  ],
  customers: ['Only "Name" is required. With a GSTIN the state is filled automatically.', 'Opening Balance = what the buyer owed in your old software on the day you start. Credit Limit 0 = no limit.', 'Existing customers (same GSTIN or same name) are skipped unless "Update existing" is ticked.'],
  suppliers: ['Only "Name" is required. With a GSTIN the state is filled automatically.', 'Opening Balance = what you owed this supplier in your old software on the day you start.', 'Existing suppliers (same GSTIN or same name) are skipped unless "Update existing" is ticked.']
};

/** The fixed columns plus the store's own extra fields (Settings → custom fields) for items / customers. */
function columnsFor(entity, store) {
  const extra = entity === 'items' ? store?.customFields?.items : entity === 'customers' ? store?.customFields?.customers : null;
  return [...COLUMNS[entity], ...(extra || []).map(f => ({ key: `cf_${f.key}`, header: f.label, width: 16, custom: f.key }))];
}
/** Values of the extra fields in an import row, or undefined when the file has none of those columns. */
function customValues(rows, store, entity) {
  const defs = (entity === 'items' ? store?.customFields?.items : store?.customFields?.customers) || [];
  let seen = false;
  const out = {};
  for (const f of defs) {
    const r = rows.find(x => x[`cf_${f.key}`] !== undefined);
    if (!r) continue;
    seen = true;
    const v = String(r[`cf_${f.key}`] ?? '').trim().slice(0, 100);
    if (v) out[f.key] = v;
  }
  return seen ? out : undefined;
}

function entityOf(req) {
  const e = req.params.entity;
  if (!COLUMNS[e]) throw httpError(404, 'Unknown data type. Use items, customers or suppliers.');
  return e;
}

// ---------------------------------------------------------------- helpers
function expiryToStore(v) {
  if (v === undefined || v === null || v === '') return '';
  if (v instanceof Date && !isNaN(v)) {
    // Excel turns a typed "04/28" (month/year) into 28 April of the current year. A day from 24 to 31
    // in the current year is read back as that month/year (medicine expiry is always a month).
    const thisYear = new Date().getFullYear();
    const day = v.getDate();
    if (day >= 24 && day <= 31 && v.getFullYear() === thisYear && day !== thisYear % 100) {
      return `${2000 + day}-${String(v.getMonth() + 1).padStart(2, '0')}`;
    }
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}`;
  }
  const s = String(v).trim();
  let m = /^(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?$/.exec(s);
  if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}`;
  m = /^(\d{1,2})[-/.](\d{2}|\d{4})$/.exec(s);
  if (m) {
    const year = m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2]);
    const month = Number(m[1]);
    if (month >= 1 && month <= 12) return `${year}-${String(month).padStart(2, '0')}`;
  }
  return null; // invalid
}

function expiryToSheet(v) {
  const s = String(v || '');
  const m = /^(\d{4})-(\d{2})/.exec(s);
  return m ? `${m[2]}/${m[1].slice(2)}` : s;
}

function cellValue(cell) {
  const v = cell.value;
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map(t => t.text).join('');
    if (v.text !== undefined) return v.text;
    if (v.result !== undefined) return v.result;
    if (v.hyperlink) return v.text || v.hyperlink;
  }
  return v;
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9%/]+/g, ' ').trim();

async function readRows(entity, fileName, base64, store) {
  if (!base64) throw httpError(400, 'Choose an Excel (.xlsx) or CSV file');
  const buffer = Buffer.from(String(base64).replace(/^data:[^,]*,/, ''), 'base64');
  if (buffer.length > 15 * 1024 * 1024) throw httpError(400, 'The file is too large (max 15 MB)');
  const wb = new ExcelJS.Workbook();
  try {
    if (/\.csv$/i.test(fileName || '')) await wb.csv.read(Readable.from(buffer));
    else await wb.xlsx.load(buffer);
  } catch {
    throw httpError(400, 'Could not read the file. Save it from Excel as .xlsx (or .csv) and try again.');
  }
  const ws = wb.worksheets[0];
  if (!ws) throw httpError(400, 'The file has no sheet');

  // Map header cells to our keys
  const cols = columnsFor(entity, store);
  const headerRow = ws.getRow(1);
  const map = {};
  headerRow.eachCell((cell, colNo) => {
    const h = norm(cellValue(cell));
    const col = cols.find(c => norm(c.header) === h || norm(c.key) === h || (c.aliases || []).some(a => norm(a) === h));
    if (col && !Object.values(map).includes(col.key)) map[colNo] = col.key;
  });
  const missing = cols.filter(c => c.required && !Object.values(map).includes(c.key));
  if (missing.length) throw httpError(400, `Column(s) not found: ${missing.map(c => c.header).join(', ')}. Download the template to see the expected columns.`);

  const rows = [];
  ws.eachRow({ includeEmpty: false }, (row, rowNo) => {
    if (rowNo === 1) return;
    const obj = { _row: rowNo };
    let any = false;
    for (const [colNo, key] of Object.entries(map)) {
      let v = cellValue(row.getCell(Number(colNo)));
      if (typeof v === 'string') v = v.trim();
      if (v !== '' && v !== null && v !== undefined) any = true;
      obj[key] = v;
    }
    if (any) rows.push(obj);
  });
  if (rows.length > 20000) throw httpError(400, 'Too many rows (max 20,000 per file)');
  return rows;
}

const num = (v) => (v === '' || v === undefined || v === null ? undefined : Number(String(v).replace(/[₹,\s]/g, '')));
const yes = (v) => /^(y|yes|true|1)$/i.test(String(v || '').trim());

// ---------------------------------------------------------------- import: items
async function importItems(store, rows, { dryRun, updateExisting, actor }) {
  const profile = getProfile(store.businessType);
  const result = { created: 0, updated: 0, skipped: 0, stockRows: 0, errors: [] };
  const groups = new Map();
  for (const r of rows) {
    const name = String(r.name || '').trim();
    if (!name) {
      result.errors.push({ row: r._row, message: 'Item name is empty' });
      continue;
    }
    const k = name.toLowerCase();
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }

  for (const group of groups.values()) {
    const first = group[0];
    const rowErrors = [];
    // ---- details from the first row that has them
    const pickVal = (key) => {
      const r = group.find(x => x[key] !== undefined && x[key] !== '');
      return r ? r[key] : undefined;
    };
    const details = { name: String(first.name).trim() };
    const text = (key, target = key) => { const v = pickVal(key); if (v !== undefined) details[target] = String(v).trim(); };
    ['hsn', 'unit', 'packSize', 'manufacturer', 'composition', 'drugCategory', 'rackLocation', 'barcode', 'sku'].forEach(k => text(k));
    for (const k of ['mrp', 'purchaseRate', 'price', 'minStock']) {
      const v = num(pickVal(k));
      if (v !== undefined) {
        if (isNaN(v) || v < 0) rowErrors.push({ row: first._row, message: `${k === 'price' ? 'Sale Rate' : k} must be a number 0 or more` });
        else details[k] = v;
      }
    }
    const gst = num(pickVal('gstRate'));
    if (gst !== undefined) {
      if (!GST_RATES.includes(gst)) rowErrors.push({ row: first._row, message: `GST % ${pickVal('gstRate')} is not a valid slab (${GST_RATES.join(', ')})` });
      else details.gstRate = gst;
    }
    if (pickVal('taxInclusive') !== undefined) details.taxInclusive = yes(pickVal('taxInclusive'));
    const cf = customValues(group, store, 'items');
    if (cf) details.customFields = cf;
    const st = String(pickVal('status') ?? '').trim().toLowerCase();
    if (st) {
      if (/^(inactive|no|n|0|false|hidden)$/.test(st)) details.status = 'inactive';
      else if (/^(active|yes|y|1|true)$/.test(st)) details.status = 'active';
      else rowErrors.push({ row: first._row, message: `Status "${pickVal('status')}" should be Active or Inactive` });
    }
    if (details.sku) details.sku = details.sku.toUpperCase();
    if (!profile.features.drugCategory) delete details.drugCategory;

    const existing = await Product.findOne({ storeId: store._id, name: { $regex: `^${escapeRegex(details.name)}$`, $options: 'i' } });
    const isMedicine = Boolean(profile.features.batch && profile.features.drugCategory && details.drugCategory);

    // ---- stock rows (only for a NEW item: an existing item never takes stock from a file)
    const stock = [];
    for (const r of existing ? [] : group) {
      const q = num(r.qty);
      if (q === undefined || q === 0) continue;
      if (isNaN(q) || q < 0) { rowErrors.push({ row: r._row, message: 'Stock Qty must be a positive number' }); continue; }
      const exp = expiryToStore(r.expiryDate);
      if (exp === null) { rowErrors.push({ row: r._row, message: `Expiry "${r.expiryDate}" is not a date like 04/28` }); continue; }
      const batchNo = String(r.batchNo || '').trim().toUpperCase();
      if (isMedicine && (!batchNo || !exp)) {
        rowErrors.push({ row: r._row, message: `${details.name}: medicine stock needs a Batch No and Expiry (or leave Stock Qty empty)` });
        continue;
      }
      stock.push({ row: r._row, qty: q, batchNo, expiryDate: exp, size: String(r.size || '').trim(), color: String(r.color || '').trim(), mrp: num(r.mrp), purchaseRate: num(r.purchaseRate) });
    }

    if (existing && details.price === undefined) delete details.price;
    if (!existing && details.price === undefined) rowErrors.push({ row: first._row, message: 'Sale Rate is required for a new item' });
    if (rowErrors.length) {
      result.errors.push(...rowErrors);
      continue;
    }

    if (existing) {
      if (!updateExisting) {
        result.skipped++;
        if (existing.status === 'inactive') result.skippedInactive = (result.skippedInactive || 0) + 1;
        continue;
      }
      // An item that was deleted earlier (kept as inactive) comes back when the file updates it,
      // unless the file itself says Inactive
      if (!details.status && existing.status === 'inactive') details.status = 'active';
      if (details.status === 'active' && existing.status === 'inactive') result.reactivated = (result.reactivated || 0) + 1;
      if (!dryRun) {
        delete details.name;
        if (details.customFields) details.customFields = { ...(existing.customFields || {}), ...details.customFields };
        existing.set(details);
        await existing.save();
      }
      result.updated++;
      continue;
    }

    result.created++;
    result.stockRows += stock.length;
    if (dryRun) continue;

    const variants = profile.features.variants
      ? stock.filter(s => s.size || s.color).map(s => ({ size: s.size, color: s.color, qty: 0 }))
      : [];
    const product = new Product({
      storeId: store._id,
      hsn: profile.defaults.hsn,
      gstRate: profile.defaults.gstRate,
      unit: profile.defaults.unit,
      minStock: profile.defaults.minStock,
      ...details,
      status: details.status || 'active',
      currentStock: 0,
      batches: [],
      variants
    });
    const job = new StockBatchJob({ storeId: store._id, actor, reference: 'EXCEL IMPORT', allowNegative: true });
    job.adopt(product);
    try {
      for (const s of stock) {
        const label = [s.size, s.color].filter(Boolean).join(' / ');
        job.move(product, s.qty, {
          type: 'Opening Stock',
          batchNo: profile.features.batch ? s.batchNo : '',
          expiryDate: s.expiryDate,
          variantLabel: variants.length ? label : '',
          mrp: s.mrp ?? product.mrp,
          purchaseRate: s.purchaseRate ?? product.purchaseRate,
          saleRate: product.price,
          note: 'Opening stock (Excel import)'
        });
      }
      await job.commit();
    } catch (err) {
      result.created--;
      result.stockRows -= stock.length;
      result.errors.push({ row: first._row, message: `${details.name}: ${err.message}` });
    }
  }
  return result;
}

// ---------------------------------------------------------------- import: customers / suppliers
function cleanCustomerRow(r, store) {
  const c = {};
  for (const k of ['name', 'buyerId', 'area', 'phone', 'gstin', 'state', 'address', 'dlNumber']) {
    if (r[k] !== undefined && r[k] !== '') c[k] = String(r[k]).trim();
  }
  if (!c.name) throw new Error('Name is empty');
  const cf = customValues([r], store, 'customers');
  if (cf) c.customFields = cf;
  for (const k of ['openingBalance', 'creditLimit', 'creditDays']) {
    if (r[k] === undefined || r[k] === '') continue;
    const n = Number(String(r[k]).replace(/[₹,\s]/g, ''));
    if (isNaN(n) || n < 0) throw new Error(`${k === 'openingBalance' ? 'Opening Balance' : k === 'creditLimit' ? 'Credit Limit' : 'Credit Days'} must be a number 0 or more`);
    c[k] = Math.round(n * 100) / 100;
  }
  if (c.gstin) {
    const check = validateGSTIN(c.gstin);
    if (!check.valid) throw new Error(`GSTIN ${c.gstin}: ${check.error}`);
    c.gstin = c.gstin.toUpperCase();
    c.stateCode = check.stateCode;
    c.state = check.stateName;
  } else if (c.state) {
    const code = resolveStateCode(c.state);
    if (!code) throw new Error(`Unknown state "${c.state}"`);
    c.stateCode = code;
    c.state = STATE_GST_CODES[code];
  }
  return c;
}

async function importParties(entity, store, rows, { dryRun, updateExisting, actor }) {
  const Model = entity === 'customers' ? Customer : Supplier;
  const result = { created: 0, updated: 0, skipped: 0, errors: [] };
  const seen = new Set();
  for (const r of rows) {
    let data;
    try {
      data = entity === 'customers' ? cleanCustomerRow(r, store) : cleanSupplier({ ...r, gstin: r.gstin ? String(r.gstin) : undefined, phone: r.phone !== undefined ? String(r.phone) : undefined });
    } catch (err) {
      result.errors.push({ row: r._row, message: err.message });
      continue;
    }
    if (entity === 'customers' && !data.state) {
      data.state = store.state;
      data.stateCode = store.stateCode;
    }
    const key = (data.gstin || data.name).toLowerCase();
    if (seen.has(key)) {
      result.errors.push({ row: r._row, message: `${data.name} appears twice in the file` });
      continue;
    }
    seen.add(key);
    const existing = (data.gstin && await Model.findOne({ storeId: store._id, gstin: data.gstin }))
      || await Model.findOne({ storeId: store._id, name: { $regex: `^${escapeRegex(data.name)}$`, $options: 'i' } });
    if (existing) {
      if (!updateExisting) { result.skipped++; continue; }
      if (data.openingBalance !== undefined && data.openingBalance < Number(existing.openingPaid || 0) - 0.005) {
        result.errors.push({ row: r._row, message: `${data.name}: ₹${existing.openingPaid} of the opening balance was already received, so it cannot be lower than that` });
        continue;
      }
      if (data.customFields) data.customFields = { ...(existing.customFields || {}), ...data.customFields };
      if (!dryRun) { existing.set(data); await existing.save(); }
      result.updated++;
      continue;
    }
    if (!dryRun) await Model.create({ storeId: store._id, ...data });
    result.created++;
  }
  return result;
}

// ---------------------------------------------------------------- routes
router.post('/import/:entity', requireRole('owner'), handle(async (req, res) => {
  const entity = entityOf(req);
  const { storeId, fileName, fileBase64 } = req.body;
  const dryRun = req.body.dryRun !== false;
  const updateExisting = Boolean(req.body.updateExisting);
  const store = await Store.findById(storeId);
  if (!store) throw httpError(404, 'Store not found');
  const rows = await readRows(entity, fileName, fileBase64, store);
  if (!rows.length) throw httpError(400, 'The file has no data rows below the header row');

  const opts = { dryRun, updateExisting, actor: req.actor };
  const result = entity === 'items' ? await importItems(store, rows, opts) : await importParties(entity, store, rows, opts);
  result.rows = rows.length;
  result.dryRun = dryRun;
  if (!dryRun) {
    await recordAudit({ storeId, actor: req.actor, action: `import.${entity}`, entityType: 'Import', summary: `Excel import of ${entity}: ${result.created} new, ${result.updated} updated, ${result.skipped} skipped, ${result.errors.length} errors` });
  }
  res.json(result);
}));

const TEXT_COLUMNS = ['hsn', 'barcode', 'sku', 'batchNo', 'expiryDate', 'packSize', 'phone', 'gstin', 'buyerId', 'supplierCode', 'dlNumber', 'fssaiNo'];

async function sendWorkbook(res, entity, rows, fileName, { template = false, store = null } = {}) {
  const cols = columnsFor(entity, store);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'BlueNova Billing';
  const ws = wb.addWorksheet(entity.charAt(0).toUpperCase() + entity.slice(1), { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = cols.map(c => ({ header: c.header + (c.required ? ' *' : ''), key: c.key, width: c.width }));
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2563EB' } };
  // Codes and dates stay text when typed (HSN 0401, phone 098..., expiry 04/28 are not turned into numbers / dates)
  for (const c of cols) if (TEXT_COLUMNS.includes(c.key) || c.custom) ws.getColumn(c.key).numFmt = '@';
  if (template) {
    // Only the first sheet is read on import, so the examples can never be imported by accident
    const ex = wb.addWorksheet('Example', { views: [{ state: 'frozen', ySplit: 1 }] });
    ex.columns = cols.map(c => ({ header: c.header + (c.required ? ' *' : ''), key: c.key, width: c.width }));
    ex.getRow(1).font = { bold: true };
    rows.forEach(r => ex.addRow(r));
    const help = wb.addWorksheet('How to fill');
    help.getColumn(1).width = 120;
    help.addRow(['Fill your rows on the first sheet. The "Example" sheet shows filled rows and is never imported.']).font = { bold: true };
    HELP[entity].forEach(h => help.addRow([`• ${h}`]));
  } else {
    rows.forEach(r => ws.addRow(r));
  }
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  await wb.xlsx.write(res);
  res.end();
}

router.get('/template/:entity', requireRole('owner', 'ca'), handle(async (req, res) => {
  const entity = entityOf(req);
  const store = req.query.storeId ? await Store.findById(req.query.storeId) : null;
  await sendWorkbook(res, entity, EXAMPLES[entity], `bluenova-${entity}-template.xlsx`, { template: true, store });
}));

router.get('/export/:entity', requireRole('owner', 'ca'), handle(async (req, res) => {
  const entity = entityOf(req);
  const { storeId } = req.query;
  const store = await Store.findById(storeId);
  if (!store) throw httpError(404, 'Store not found');
  let rows = [];
  if (entity === 'items') {
    const products = await Product.find({ storeId }).sort({ name: 1 });
    for (const p of products) {
      const base = {
        name: p.name, hsn: p.hsn, gstRate: p.gstRate, unit: p.unit, packSize: p.packSize, manufacturer: p.manufacturer,
        composition: p.composition, drugCategory: p.drugCategory, mrp: p.mrp, purchaseRate: p.purchaseRate, price: p.price,
        taxInclusive: p.taxInclusive ? 'Y' : 'N', minStock: p.minStock, rackLocation: p.rackLocation, barcode: p.barcode, sku: p.sku,
        status: p.status === 'inactive' ? 'Inactive' : 'Active',
        ...Object.fromEntries((store.customFields?.items || []).map(f => [`cf_${f.key}`, p.customFields?.[f.key] || '']))
      };
      const stockRows = (p.variants || []).length
        ? p.variants.map(v => ({ size: v.size, color: v.color, qty: v.qty }))
        : (p.batches || []).length
          ? p.batches.map(b => ({ batchNo: b.batchNo, expiryDate: expiryToSheet(b.expiryDate), qty: b.qty, mrp: b.mrp || p.mrp }))
          : [{ batchNo: p.batchNo, expiryDate: expiryToSheet(p.expiryDate), qty: p.currentStock }];
      stockRows.forEach(sr => rows.push({ ...base, ...sr }));
    }
  } else if (entity === 'customers') {
    rows = (await Customer.find({ storeId }).sort({ name: 1 })).map(c => ({
      name: c.name, buyerId: c.buyerId, area: c.area, phone: c.phone, gstin: c.gstin, state: c.state, address: c.address, dlNumber: c.dlNumber,
      openingBalance: c.openingBalance || '', creditLimit: c.creditLimit || '', creditDays: c.creditDays || '',
      ...Object.fromEntries((store.customFields?.customers || []).map(f => [`cf_${f.key}`, c.customFields?.[f.key] || '']))
    }));
  } else {
    rows = (await Supplier.find({ storeId }).sort({ name: 1 })).map(s => ({
      name: s.name, supplierCode: s.supplierCode, contactPerson: s.contactPerson, phone: s.phone, email: s.email, gstin: s.gstin,
      state: s.state, address: s.address, dlNumber: s.dlNumber, fssaiNo: s.fssaiNo, paymentTermsDays: s.paymentTermsDays,
      openingBalance: s.openingBalance || ''
    }));
  }
  const date = new Date().toISOString().slice(0, 10);
  await sendWorkbook(res, entity, rows, `bluenova-${entity}-${date}.xlsx`, { store });
}));

module.exports = router;
module.exports.expiryToStore = expiryToStore;
