const express = require('express');
const router = express.Router();
const { Store, PurchaseBill, Product, Counter } = require('../models');
const { calculateGstInvoice, getFinancialYear, formatInvoiceNumber, validateGSTIN, resolveStateCode, round2 } = require('../../shared/gst');
const { getProfile } = require('../../shared/industry');
const { StockBatchJob, withStockRetry } = require('../services/stockService');
const { requireRole, recordAudit } = require('../middleware/rbac');
const { handle, httpError, escapeRegex, documentDate, dateRangeFilter } = require('../utils/http');

// GET all purchase bills for a store
router.get('/', handle(async (req, res) => {
  const { storeId, from, to } = req.query;
  const query = storeId ? { storeId } : {};
  const range = dateRangeFilter(from, to);
  if (range) query.date = range;
  res.json(await PurchaseBill.find(query).sort({ date: -1, createdAt: -1 }));
}));

// POST create a multi-item purchase bill (stock inward + batches, ITC, Tally Purchase voucher)
router.post('/', requireRole('owner'), handle(async (req, res) => {
  const bill = await withStockRetry(() => createPurchase(req.body, req.actor));
  res.status(201).json(bill);
}));

async function createPurchase(body, actor) {
  const { storeId, supplierBillNo, date, dueDate, supplierGstin, supplierPhone, supplierAddress, lines } = body;
  const supplierName = String(body.supplierName || '').trim();
  if (!storeId) throw httpError(400, 'storeId is required');
  if (!supplierName || !String(supplierBillNo || '').trim()) throw httpError(400, 'Supplier name and supplier bill number are required');
  if (!Array.isArray(lines) || lines.length === 0) throw httpError(400, 'At least one purchase line item is required');

  const store = await Store.findById(storeId);
  if (!store) throw httpError(404, 'Store not found');
  const profile = getProfile(store.businessType);
  const strictBatch = profile.features.batch && profile.features.drugCategory; // medicines: batch + expiry mandatory

  let resolvedState = body.supplierState || store.state;
  let gstin = String(supplierGstin || '').trim().toUpperCase();
  if (gstin) {
    const check = validateGSTIN(gstin);
    if (!check.valid) throw httpError(400, `Invalid supplier GSTIN: ${check.error}`);
    resolvedState = check.stateName;
  }

  const billDate = documentDate(date);
  const financialYear = getFinancialYear(billDate);

  const duplicate = await PurchaseBill.findOne({
    storeId,
    financialYear,
    supplierBillNo: String(supplierBillNo).trim(),
    supplierName: { $regex: `^${escapeRegex(supplierName)}$`, $options: 'i' }
  });
  if (duplicate) throw httpError(409, `Bill ${supplierBillNo} from ${supplierName} is already entered (${duplicate.billNo})`);

  // 1. Plan stock
  const job = new StockBatchJob({ storeId, actor, date: billDate, allowNegative: true });
  const enrichedLines = [];
  for (const [i, raw] of lines.entries()) {
    const n = i + 1;
    const qty = Number(raw.qty || 0);
    const free = Number(raw.free || 0);
    const rate = Number(raw.rate || 0);
    if (!(qty > 0)) throw httpError(400, `Line ${n}: quantity must be more than 0`);
    if (rate < 0 || free < 0) throw httpError(400, `Line ${n}: rate / free quantity cannot be negative`);
    const discountPercent = Number(raw.discountPercent || 0);
    const discount = discountPercent > 0 ? round2(qty * rate * (discountPercent / 100)) : round2(Number(raw.discount || 0));
    const batchNo = String(raw.batchNo || '').trim().toUpperCase();
    const expiryDate = String(raw.expiryDate || '').trim();
    if (strictBatch && (!batchNo || !expiryDate)) throw httpError(400, `Line ${n}: batch number and expiry date are required for medicines`);

    let product;
    if (raw.productId) {
      product = await job.load(raw.productId);
    } else {
      const name = String(raw.name || '').trim();
      if (!name) throw httpError(400, `Line ${n}: choose an item or type a new item name`);
      product = await Product.findOne({ storeId, name: { $regex: `^${escapeRegex(name)}$`, $options: 'i' } });
      if (product) {
        product = await job.load(product._id);
      } else {
        product = new Product({
          storeId,
          name,
          hsn: raw.hsn || profile.defaults.hsn,
          gstRate: raw.gstRate ?? profile.defaults.gstRate,
          unit: raw.unit || profile.defaults.unit,
          minStock: profile.defaults.minStock,
          manufacturer: raw.mfg || '',
          mrp: Number(raw.mrp || 0),
          purchaseRate: rate,
          price: Number(raw.saleRate || raw.mrp || 0),
          currentStock: 0
        });
        job.adopt(product);
      }
    }

    job.move(product, qty + free, {
      type: 'Purchase Inward',
      batchNo: profile.features.batch ? (batchNo || '') : '',
      expiryDate,
      variantLabel: raw.variantLabel,
      mrp: raw.mrp,
      purchaseRate: rate,
      saleRate: raw.saleRate,
      note: `Purchased from ${supplierName}${free > 0 ? ` (+${free} free)` : ''}`
    });
    if (rate > 0) product.purchaseRate = rate;
    if (Number(raw.mrp) > 0) product.mrp = Number(raw.mrp);
    if (Number(raw.saleRate) > 0) product.price = Number(raw.saleRate);
    if (product.status === 'inactive') product.status = 'active';

    enrichedLines.push({
      productId: product._id,
      name: product.name,
      hsn: raw.hsn || product.hsn || '',
      unit: raw.unit || product.unit || 'Nos',
      variantLabel: raw.variantLabel || '',
      batchNo,
      expiryDate,
      qty,
      free,
      mrp: Number(raw.mrp || 0),
      rate,
      discountPercent,
      discount,
      gstRate: Number(raw.gstRate ?? product.gstRate ?? 0),
      taxInclusive: false
    });
  }

  // 2. GST (input tax credit)
  const gstResult = calculateGstInvoice({
    store: { state: store.state, stateCode: store.stateCode, gstin: store.gstin },
    customer: { state: resolvedState, stateCode: resolveStateCode(resolvedState), gstin, walkIn: false },
    lines: enrichedLines
  });

  // 3. Number + save
  const counter = await Counter.findOneAndUpdate(
    { storeId, financialYear: `PUR-${financialYear}` },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  const billNo = formatInvoiceNumber('PUR', financialYear, counter.seq);
  job.setReference(`${billNo} (${supplierBillNo})`);

  try {
    await job.commit();
    const bill = new PurchaseBill({
      storeId,
      billNo,
      supplierBillNo: String(supplierBillNo).trim(),
      financialYear,
      date: billDate,
      dueDate: dueDate ? documentDate(dueDate) : new Date(billDate.getTime() + 30 * 24 * 60 * 60 * 1000),
      supplierName,
      supplierGstin: gstin,
      supplierState: resolvedState,
      supplierPhone: supplierPhone || '',
      supplierAddress: supplierAddress || '',
      isInterState: gstResult.isInterState,
      lines: gstResult.lines,
      totals: gstResult.totals,
      tally: { status: 'pending', attempts: 0 }
    });
    bill.tally.remoteId = `crm-pur-${bill._id.toString()}`;
    await bill.save();
    await recordAudit({ storeId, actor, action: 'purchase.create', entityType: 'PurchaseBill', entityId: bill._id, summary: `Purchase ${billNo} from ${supplierName} (₹${bill.totals.grandTotal})` });
    return bill;
  } catch (err) {
    await job.rollback();
    await Counter.updateOne({ storeId, financialYear: `PUR-${financialYear}`, seq: counter.seq }, { $inc: { seq: -1 } }).catch(() => {});
    throw err;
  }
}

router.post('/:id/retry', requireRole('owner', 'ca'), handle(async (req, res) => {
  const bill = await PurchaseBill.findByIdAndUpdate(
    req.params.id,
    { $set: { 'tally.status': 'pending', 'tally.error': '' } },
    { new: true }
  );
  if (!bill) throw httpError(404, 'Purchase bill not found');
  res.json(bill);
}));

module.exports = router;
