const express = require('express');
const router = express.Router();
const { Product, Store, StockTransaction, Invoice } = require('../models');
const { getProfile, GST_RATES } = require('../../shared/industry');
const { StockBatchJob, withStockRetry, variantLabelOf } = require('../services/stockService');
const { requireRole, sanitizeProductForRole, recordAudit } = require('../middleware/rbac');
const { handle, escapeRegex, httpError, pick, documentDate } = require('../utils/http');

const DETAIL_FIELDS = [
  'name', 'sku', 'barcode', 'status', 'composition', 'manufacturer', 'hsn', 'gstRate', 'unit',
  'packSize', 'mrp', 'purchaseRate', 'price', 'taxInclusive', 'minStock', 'drugCategory',
  'rackLocation', 'storageCondition', 'warrantyMonths'
];

function cleanDetails(body, profile) {
  const d = pick(body, DETAIL_FIELDS);
  if (body.mfg !== undefined && d.manufacturer === undefined) d.manufacturer = body.mfg;
  if (body.pack !== undefined && d.packSize === undefined) d.packSize = body.pack;
  if (body.saleRate !== undefined && d.price === undefined) d.price = body.saleRate;
  if (d.name !== undefined) d.name = String(d.name).trim();
  if (d.sku !== undefined) d.sku = String(d.sku).trim().toUpperCase();
  for (const k of ['mrp', 'purchaseRate', 'price', 'minStock', 'warrantyMonths']) {
    if (d[k] !== undefined) {
      d[k] = Number(d[k] || 0);
      if (d[k] < 0) throw httpError(400, `${k} cannot be negative`);
    }
  }
  if (d.gstRate !== undefined) {
    d.gstRate = Number(d.gstRate);
    if (!GST_RATES.includes(d.gstRate)) throw httpError(400, `GST rate must be one of ${GST_RATES.join(', ')}%`);
  }
  if (d.taxInclusive !== undefined) d.taxInclusive = Boolean(d.taxInclusive);
  if (profile && !profile.features.drugCategory) delete d.drugCategory;
  return d;
}

function cleanVariant(v) {
  return {
    size: String(v.size || '').trim(),
    color: String(v.color || '').trim(),
    sku: String(v.sku || '').trim().toUpperCase(),
    barcode: String(v.barcode || '').trim(),
    mrp: Number(v.mrp || 0),
    purchaseRate: Number(v.purchaseRate || 0),
    saleRate: Number(v.saleRate || 0),
    qty: 0
  };
}

async function assertUniqueName(storeId, name, exceptId) {
  const clash = await Product.findOne({
    storeId,
    name: { $regex: `^${escapeRegex(name)}$`, $options: 'i' },
    ...(exceptId ? { _id: { $ne: exceptId } } : {})
  });
  if (clash) throw httpError(409, `An item named "${clash.name}" already exists${clash.status === 'inactive' ? ' (inactive — reactivate it instead)' : ''}`);
}

// GET products for a store (search, lowStock, active)
router.get('/', handle(async (req, res) => {
  const { storeId, search, category, lowStock, active } = req.query;
  const query = {};
  if (storeId) query.storeId = storeId;
  if (category) query.drugCategory = category;
  if (active === 'true') query.status = { $ne: 'inactive' };
  if (search) {
    const rx = { $regex: escapeRegex(search), $options: 'i' };
    query.$or = [{ name: rx }, { composition: rx }, { batchNo: rx }, { hsn: rx }, { sku: rx }, { barcode: rx }, { manufacturer: rx }];
  }
  let products = await Product.find(query).sort({ name: 1 });
  if (lowStock === 'true') products = products.filter(p => p.currentStock <= p.minStock);
  const role = req.actor?.role || 'owner';
  res.json(products.map(p => sanitizeProductForRole(p, role)));
}));

// GET product by ID
router.get('/:id', handle(async (req, res) => {
  const product = await Product.findById(req.params.id);
  if (!product) throw httpError(404, 'Item not found');
  res.json(sanitizeProductForRole(product, req.actor?.role));
}));

// CREATE product (opening stock is recorded in the Stock Register)
router.post('/', requireRole('owner', 'salesperson'), handle(async (req, res) => {
  const { storeId } = req.body;
  const store = await Store.findById(storeId);
  if (!store) throw httpError(404, 'Store not found');
  const profile = getProfile(store.businessType);
  const details = cleanDetails(req.body, profile);
  if (!details.name) throw httpError(400, 'Item name is required');
  await assertUniqueName(storeId, details.name);

  const variantsIn = profile.features.variants && Array.isArray(req.body.variants) ? req.body.variants : [];
  const product = new Product({
    storeId,
    hsn: profile.defaults.hsn,
    gstRate: profile.defaults.gstRate,
    unit: profile.defaults.unit,
    minStock: profile.defaults.minStock,
    price: 0,
    ...details,
    status: details.status || 'active',
    currentStock: 0,
    batches: [],
    variants: variantsIn.map(cleanVariant).filter(v => v.size || v.color)
  });
  if (!(product.price >= 0)) throw httpError(400, 'Sale rate is required');

  const job = new StockBatchJob({ storeId, actor: req.actor, date: documentDate(req.body.importDate), reference: 'OPENING', allowNegative: true });
  job.adopt(product);
  const openingNote = 'Opening stock';

  if (product.variants.length) {
    for (const v of variantsIn) {
      const label = variantLabelOf(cleanVariant(v));
      if (label && Number(v.qty) > 0) job.move(product, Number(v.qty), { type: 'Opening Stock', variantLabel: label, note: openingNote });
    }
  } else if (Array.isArray(req.body.batches) && req.body.batches.length) {
    for (const b of req.body.batches) {
      if (Number(b.qty) > 0) {
        job.move(product, Number(b.qty), { type: 'Opening Stock', batchNo: b.batchNo, expiryDate: b.expiryDate, mrp: b.mrp || product.mrp, purchaseRate: b.purchaseRate || product.purchaseRate, saleRate: product.price, note: openingNote });
      }
    }
  } else if (Number(req.body.currentStock) > 0) {
    const batchNo = profile.features.batch ? String(req.body.batchNo || '').trim().toUpperCase() : '';
    job.move(product, Number(req.body.currentStock), {
      type: 'Opening Stock',
      batchNo,
      expiryDate: req.body.expiryDate || '',
      mrp: product.mrp,
      purchaseRate: product.purchaseRate,
      saleRate: product.price,
      note: openingNote
    });
    if (!batchNo && req.body.expiryDate) product.expiryDate = req.body.expiryDate;
  }
  if (!product.currentStock && profile.features.batch) {
    product.batchNo = String(req.body.batchNo || '').toUpperCase();
    product.expiryDate = req.body.expiryDate || '';
  }

  await job.commit();
  await recordAudit({ storeId, actor: req.actor, action: 'product.create', entityType: 'Product', entityId: product._id, summary: `Added item ${product.name} (opening stock ${product.currentStock})` });
  res.status(201).json(product);
}));

// UPDATE product details (stock quantities are NOT editable here — use adjust-stock)
router.put('/:id', requireRole('owner'), handle(async (req, res) => {
  await withStockRetry(async () => {
    const product = await Product.findById(req.params.id);
    if (!product) throw httpError(404, 'Item not found');
    const store = await Store.findById(product.storeId);
    const profile = getProfile(store?.businessType);
    const details = cleanDetails(req.body, profile);
    if (details.name !== undefined && !details.name) throw httpError(400, 'Item name is required');
    if (details.name && details.name.toLowerCase() !== product.name.toLowerCase()) {
      await assertUniqueName(product.storeId, details.name, product._id);
    }
    product.set(details);

    // Size/colour rows: keep stock of existing rows, add new rows (opening qty logged), refuse removing rows with stock
    let job = null;
    if (profile.features.variants && Array.isArray(req.body.variants)) {
      const existing = (product.variants || []).map(v => v.toObject());
      const incoming = req.body.variants.map(v => ({ ...cleanVariant(v), openingQty: Number(v.qty || 0) })).filter(v => v.size || v.color);
      const next = [];
      const newWithStock = [];
      for (const v of incoming) {
        const label = variantLabelOf(v).toLowerCase();
        const match = existing.find(e => variantLabelOf(e).toLowerCase() === label);
        if (match) next.push({ ...match, sku: v.sku, barcode: v.barcode, mrp: v.mrp, purchaseRate: v.purchaseRate, saleRate: v.saleRate });
        else {
          next.push({ ...v, qty: 0 });
          if (v.openingQty > 0) newWithStock.push(v);
        }
      }
      for (const e of existing) {
        const stillThere = next.some(n => variantLabelOf(n).toLowerCase() === variantLabelOf(e).toLowerCase());
        if (!stillThere && Number(e.qty || 0) !== 0) {
          throw httpError(400, `Size/colour "${variantLabelOf(e)}" still has ${e.qty} in stock. Adjust its stock to 0 before removing it.`);
        }
      }
      next.forEach(v => delete v.openingQty);
      product.variants = next;
      product.currentStock = next.reduce((s, v) => s + Number(v.qty || 0), 0);
      if (newWithStock.length) {
        job = new StockBatchJob({ storeId: product.storeId, actor: req.actor, reference: 'OPENING', allowNegative: true });
        job.products.set(String(product._id), { doc: product, before: null });
        for (const v of newWithStock) job.move(product, v.openingQty, { type: 'Opening Stock', variantLabel: variantLabelOf(v), note: 'Opening stock (new size/colour)' });
      }
    }

    if (job) {
      // job.commit saves the product too
      job.products.get(String(product._id)).before = null;
      await job.commit();
    } else {
      await product.save();
    }
    await recordAudit({ storeId: product.storeId, actor: req.actor, action: 'product.update', entityType: 'Product', entityId: product._id, summary: `Updated item ${product.name}` });
    res.json(product);
  });
}));

// ADJUST STOCK (+/-) with a reason, logged in the Stock Register
router.post('/:id/adjust-stock', requireRole('owner'), handle(async (req, res) => {
  const delta = Number(req.body.qty ?? req.body.quantityAdded ?? 0);
  if (!delta) throw httpError(400, 'Enter a quantity to add (+) or remove (-)');
  const reason = String(req.body.reason || req.body.notes || '').trim();
  if (!reason) throw httpError(400, 'Please enter a reason for the stock adjustment');

  const product = await withStockRetry(async () => {
    const existing = await Product.findById(req.params.id);
    if (!existing) throw httpError(404, 'Item not found');
    const store = await Store.findById(existing.storeId);
    const job = new StockBatchJob({
      storeId: existing.storeId,
      actor: req.actor,
      reference: 'ADJUSTMENT',
      allowNegative: Boolean(store?.allowNegativeStock)
    });
    const doc = await job.load(existing._id);
    job.move(doc, delta, {
      type: 'Stock Adjustment',
      batchNo: req.body.batchNo,
      expiryDate: req.body.expiryDate,
      variantLabel: req.body.variantLabel,
      mrp: req.body.mrp,
      purchaseRate: req.body.purchaseRate,
      note: reason
    });
    await job.commit();
    return doc;
  });
  await recordAudit({ storeId: product.storeId, actor: req.actor, action: 'stock.adjust', entityType: 'Product', entityId: product._id, summary: `Adjusted ${product.name} by ${delta > 0 ? '+' : ''}${delta}: ${reason}` });
  res.json({ message: 'Stock updated successfully', product });
}));

// DELETE product (Owner only). Items with history are deactivated instead, so old bills & registers stay intact.
router.delete('/:id', requireRole('owner'), handle(async (req, res) => {
  const product = await Product.findById(req.params.id);
  if (!product) throw httpError(404, 'Item not found');
  const hasHistory = await StockTransaction.exists({ productId: product._id, type: { $ne: 'Opening Stock' } })
    || await Invoice.exists({ 'lines.productId': product._id });

  if (hasHistory) {
    product.status = 'inactive';
    await product.save();
    await recordAudit({ storeId: product.storeId, actor: req.actor, action: 'product.deactivate', entityType: 'Product', entityId: product._id, summary: `Deactivated item ${product.name}` });
    return res.json({ message: `"${product.name}" has bills or stock history, so it was marked inactive instead of deleted.`, deactivated: true });
  }

  await Product.deleteOne({ _id: product._id });
  await StockTransaction.deleteMany({ productId: product._id });
  await recordAudit({ storeId: product.storeId, actor: req.actor, action: 'product.delete', entityType: 'Product', entityId: product._id, summary: `Deleted item ${product.name}` });
  res.json({ message: 'Item deleted' });
}));

module.exports = router;
