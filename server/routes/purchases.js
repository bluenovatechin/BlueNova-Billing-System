const express = require('express');
const router = express.Router();
const { Store, PurchaseBill, Product, Counter, Supplier, ReturnNote, VoucherEntry } = require('../models');
const { calculateGstInvoice, getFinancialYear, formatInvoiceNumber, validateGSTIN, resolveStateCode, round2 } = require('../../shared/gst');
const { getProfile } = require('../../shared/industry');
const { StockBatchJob, withStockRetry } = require('../services/stockService');
const { requireRole, recordAudit } = require('../middleware/rbac');
const { handle, httpError, escapeRegex, documentDate, dateRangeFilter, assertPeriodOpen } = require('../utils/http');
const { docPrefix } = require('../utils/docNumbers');
const { releaseFromDoc } = require('../services/accountService');
const { findSupplier } = require('./suppliers');

// GET all purchase bills for a store
router.get('/', requireRole('owner', 'ca'), handle(async (req, res) => {
  const { storeId, from, to, supplierId } = req.query;
  const query = storeId ? { storeId } : {};
  if (supplierId) query.supplierId = supplierId;
  const range = dateRangeFilter(from, to);
  if (range) query.date = range;
  res.json(await PurchaseBill.find(query).sort({ date: -1, createdAt: -1 }).lean());
}));

router.get('/:id', requireRole('owner', 'ca'), handle(async (req, res) => {
  const bill = await PurchaseBill.findById(req.params.id);
  if (!bill) throw httpError(404, 'Purchase bill not found');
  res.json(bill);
}));

// POST create a multi-item purchase bill (stock inward + batches, ITC, Tally Purchase voucher)
router.post('/', requireRole('owner'), handle(async (req, res) => {
  const pay = paymentInput(req.body.payment); // checked before anything is saved
  const bill = await withStockRetry(() => savePurchase(req.body, req.actor, null));
  if (!pay) return res.status(201).json(bill);

  // Paid now (full or part): a Payment voucher against this bill, exactly as from Payments & Udhaar
  let payment = null;
  let paymentError = '';
  const total = Number(bill.totals.grandTotal || 0);
  try {
    const { createVoucher } = require('./vouchers');
    payment = await createVoucher({
      storeId: bill.storeId,
      voucherType: 'Payment',
      linkedPurchaseId: bill._id,
      amount: pay.full ? total : Math.min(pay.amount, total),
      paymentMode: pay.mode,
      referenceNo: pay.referenceNo,
      date: pay.date || bill.date,
      narration: `Paid against ${bill.supplierName} bill ${bill.supplierBillNo} (${bill.billNo})`
    }, req.actor);
  } catch (err) {
    paymentError = err.message; // the bill is saved; the payment can be recorded again from the list
  }
  const fresh = await PurchaseBill.findById(bill._id);
  res.status(201).json({ ...fresh.toObject(), payment, paymentError });
}));

const PAY_MODES = ['cash', 'upi', 'card', 'bank', 'cheque'];
/** { status: 'pending' | 'paid' | 'partial', amount, mode, referenceNo, date } -> what to record, or null */
function paymentInput(p) {
  if (!p || !p.status || p.status === 'pending') return null;
  if (!['paid', 'partial'].includes(p.status)) throw httpError(400, 'Payment status must be pending, paid or partial');
  const mode = PAY_MODES.includes(p.mode) ? p.mode : 'cash';
  const out = { full: p.status === 'paid', mode, referenceNo: String(p.referenceNo || '').trim().slice(0, 60), date: p.date || undefined };
  if (p.status === 'partial') {
    const amount = Math.round(Number(p.amount) * 100) / 100;
    if (!(amount > 0)) throw httpError(400, 'Enter the amount paid now');
    out.amount = amount;
  }
  return out;
}

// PUT edit a purchase bill (old stock taken back out of the same batches, new stock added)
router.put('/:id', requireRole('owner'), handle(async (req, res) => {
  const bill = await withStockRetry(() => savePurchase(req.body, req.actor, req.params.id));
  res.json(bill);
}));

// POST cancel a purchase bill
router.post('/:id/cancel', requireRole('owner'), handle(async (req, res) => {
  const bill = await withStockRetry(() => cancelPurchase(req.params.id, req.body?.reason, req.actor));
  res.json(bill);
}));

/** Supplier from the master (by id, GSTIN or name); a new one is created automatically. */
async function resolveSupplier(storeId, body) {
  let supplier = null;
  if (body.supplierId) {
    supplier = await Supplier.findOne({ _id: body.supplierId, storeId });
    if (!supplier) throw httpError(404, 'Supplier not found');
    return supplier;
  }
  const name = String(body.supplierName || '').trim();
  const gstin = String(body.supplierGstin || '').trim().toUpperCase();
  supplier = await findSupplier(storeId, { gstin, name });
  if (supplier) return supplier;
  if (!name) throw httpError(400, 'Supplier name is required');
  let state = body.supplierState || '';
  let stateCode = resolveStateCode(state) || '';
  if (gstin) {
    const check = validateGSTIN(gstin);
    if (!check.valid) throw httpError(400, `Invalid supplier GSTIN: ${check.error}`);
    state = check.stateName;
    stateCode = check.stateCode;
  }
  return new Supplier({
    storeId,
    name,
    gstin,
    state,
    stateCode,
    phone: body.supplierPhone || '',
    address: body.supplierAddress || '',
    dlNumber: body.supplierDlNumber || ''
  });
}

/** Puts the stock of a saved purchase line back out of the exact batch it came into. */
async function reverseLines(job, bill, type, note) {
  for (const l of bill.lines || []) {
    if (!l.productId) continue;
    const product = await job.load(l.productId).catch(() => null);
    if (!product) continue;
    job.move(product, -(Number(l.qty || 0) + Number(l.free || 0)), {
      type,
      batchNo: l.batchNo,
      exactBatch: Boolean(l.batchNo),
      variantLabel: l.variantLabel,
      note
    });
  }
}

async function savePurchase(body, actor, editId) {
  const { storeId, supplierBillNo, date, dueDate, lines } = body;
  let existing = null;
  if (editId) {
    existing = await PurchaseBill.findById(editId);
    if (!existing) throw httpError(404, 'Purchase bill not found');
    if (existing.isCancelled) throw httpError(400, 'A cancelled purchase bill cannot be edited');
    if (Number(existing.debitedAmount || 0) > 0) throw httpError(400, 'A supplier return (debit note) exists for this bill. Cancel the debit note first, then edit.');
  }
  const sid = existing ? existing.storeId : storeId;
  if (!sid) throw httpError(400, 'storeId is required');
  if (!String(supplierBillNo || '').trim()) throw httpError(400, 'Supplier bill number is required');
  if (!Array.isArray(lines) || lines.length === 0) throw httpError(400, 'At least one purchase line item is required');

  const store = await Store.findById(sid);
  if (!store) throw httpError(404, 'Store not found');
  const profile = getProfile(store.businessType);
  const strictBatch = profile.features.batch && profile.features.drugCategory; // medicines: batch + expiry mandatory

  const supplier = await resolveSupplier(sid, body);
  const resolvedState = supplier.state || store.state;
  const gstin = supplier.gstin || '';

  const billDate = documentDate(date || existing?.date);
  assertPeriodOpen(store, [billDate, existing?.date], existing ? `Purchase ${existing.billNo}` : 'This purchase bill');
  const financialYear = getFinancialYear(billDate);
  if (existing && financialYear !== existing.financialYear) throw httpError(400, 'The bill date can only change within the same financial year');

  const duplicate = await PurchaseBill.findOne({
    storeId: sid,
    financialYear,
    isCancelled: { $ne: true },
    supplierBillNo: String(supplierBillNo).trim(),
    supplierName: { $regex: `^${escapeRegex(supplier.name)}$`, $options: 'i' },
    ...(existing ? { _id: { $ne: existing._id } } : {})
  });
  if (duplicate) throw httpError(409, `Bill ${supplierBillNo} from ${supplier.name} is already entered (${duplicate.billNo})`);

  // 1. Plan stock
  const job = new StockBatchJob({ storeId: sid, actor, date: billDate, allowNegative: Boolean(store.allowNegativeStock) });
  const enrichedLines = [];
  for (const [i, raw] of lines.entries()) {
    const n = i + 1;
    const qty = Number(raw.qty || 0);
    const free = Number(raw.free || 0);
    const rate = Number(raw.rate || 0);
    if (!(qty > 0)) throw httpError(400, `Line ${n}: quantity must be more than 0`);
    if (rate < 0 || free < 0) throw httpError(400, `Line ${n}: rate / free quantity cannot be negative`);
    const discountPercent = Number(raw.discountPercent || 0);
    const schemePercent = Number(raw.schemePercent || 0);
    const kept = (1 - schemePercent / 100) * (1 - discountPercent / 100);
    const discount = (discountPercent > 0 || schemePercent > 0) ? round2(qty * rate * (1 - kept)) : round2(Number(raw.discount || 0));
    const batchNo = String(raw.batchNo || '').trim().toUpperCase();
    const expiryDate = String(raw.expiryDate || '').trim();
    if (strictBatch && (!batchNo || !expiryDate)) throw httpError(400, `Line ${n}: batch number and expiry date are required for medicines`);

    let product;
    if (raw.productId) {
      product = await job.load(raw.productId);
    } else {
      const name = String(raw.name || '').trim();
      if (!name) throw httpError(400, `Line ${n}: choose an item or type a new item name`);
      product = await Product.findOne({ storeId: sid, name: { $regex: `^${escapeRegex(name)}$`, $options: 'i' } });
      if (product) {
        product = await job.load(product._id);
      } else {
        product = new Product({
          storeId: sid,
          name,
          hsn: raw.hsn || profile.defaults.hsn,
          gstRate: raw.gstRate ?? profile.defaults.gstRate,
          unit: raw.unit || profile.defaults.unit,
          minStock: profile.defaults.minStock,
          manufacturer: raw.mfg || '',
          packSize: raw.pack || '',
          mrp: Number(raw.mrp || 0),
          purchaseRate: rate,
          price: Number(raw.saleRate || raw.mrp || 0),
          currentStock: 0
        });
        job.adopt(product);
      }
    }

    // Real cost per unit: free goods and scheme / discount make every unit cheaper than the bill rate
    const netCost = qty + free > 0 ? Math.round(((qty * rate - discount) / (qty + free)) * 10000) / 10000 : 0;
    job.move(product, qty + free, {
      type: existing ? 'Purchase Edited' : 'Purchase Inward',
      netCost,
      batchNo: profile.features.batch ? (batchNo || '') : '',
      expiryDate,
      variantLabel: raw.variantLabel,
      mrp: raw.mrp,
      purchaseRate: rate,
      saleRate: raw.saleRate,
      note: `${existing ? 'Edit: ' : ''}Purchased from ${supplier.name}${free > 0 ? ` (+${free} free)` : ''}`
    });
    if (rate > 0) product.purchaseRate = rate;
    if (netCost > 0) product.netCost = netCost;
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
      saleRate: Number(raw.saleRate || 0),
      schemePercent,
      discountPercent,
      discount,
      gstRate: Number(raw.gstRate ?? product.gstRate ?? 0),
      taxInclusive: false
    });
  }

  // New quantities are added first, then the old ones taken out, so correcting a rate or expiry
  // still works after part of the batch was sold.
  if (existing) await reverseLines(job, existing, 'Purchase Edited', 'Edit: previous purchase quantity removed');

  // 2. GST (input tax credit)
  const gstResult = calculateGstInvoice({
    store: { state: store.state, stateCode: store.stateCode, gstin: store.gstin },
    customer: { state: resolvedState, stateCode: supplier.stateCode || resolveStateCode(resolvedState), gstin, walkIn: false },
    lines: enrichedLines
  });

  // 3. Number (new bills only) + save
  let counter = null;
  let billNo = existing?.billNo;
  if (!existing) {
    counter = await Counter.findOneAndUpdate(
      { storeId: sid, financialYear: `PUR-${financialYear}` },
      { $inc: { seq: 1 } },
      { new: true, upsert: true }
    );
    billNo = formatInvoiceNumber(docPrefix(store, 'purchase'), financialYear, counter.seq);
  }
  job.setReference(`${billNo} (${supplierBillNo})`);

  const supplierIsNew = supplier.isNew;
  try {
    if (supplierIsNew) await supplier.save();
    await job.commit();
    const bill = existing || new PurchaseBill({ storeId: sid, billNo, financialYear, tally: { status: 'pending', attempts: 0 } });
    bill.set({
      supplierBillNo: String(supplierBillNo).trim(),
      date: billDate,
      dueDate: dueDate ? documentDate(dueDate) : new Date(billDate.getTime() + (supplier.paymentTermsDays ?? 30) * 24 * 60 * 60 * 1000),
      supplierId: supplier._id,
      supplierName: supplier.name,
      supplierGstin: gstin,
      supplierState: resolvedState,
      supplierPhone: supplier.phone || '',
      supplierAddress: supplier.address || '',
      supplierDlNumber: supplier.dlNumber || '',
      isInterState: gstResult.isInterState,
      lines: gstResult.lines,
      totals: gstResult.totals
    });
    if (existing) {
      await releaseFromDoc('supplier', bill, bill.totals.grandTotal - Number(bill.debitedAmount || 0));
      const settled = Number(bill.paidAmount || 0) + Number(bill.debitedAmount || 0);
      bill.paymentStatus = settled >= bill.totals.grandTotal - 0.5 ? 'paid' : (settled > 0 ? 'partial' : 'unpaid');
      const wasSynced = Boolean(bill.tally?.syncedAt) || bill.tally?.status === 'synced';
      bill.tally.status = 'pending';
      bill.tally.action = wasSynced ? 'Alter' : 'Create';
      bill.tally.error = '';
    } else {
      bill.tally.remoteId = `crm-pur-${bill._id.toString()}`;
    }
    await bill.save();
    await recordAudit({
      storeId: sid,
      actor,
      action: existing ? 'purchase.edit' : 'purchase.create',
      entityType: 'PurchaseBill',
      entityId: bill._id,
      summary: `${existing ? 'Edited' : 'Purchase'} ${billNo} from ${supplier.name} (₹${bill.totals.grandTotal})`
    });
    return bill;
  } catch (err) {
    await job.rollback();
    if (supplierIsNew && supplier._id) await Supplier.deleteOne({ _id: supplier._id }).catch(() => {});
    if (counter) await Counter.updateOne({ storeId: sid, financialYear: `PUR-${financialYear}`, seq: counter.seq }, { $inc: { seq: -1 } }).catch(() => {});
    throw err;
  }
}

async function cancelPurchase(id, reason, actor) {
  const bill = await PurchaseBill.findById(id);
  if (!bill) throw httpError(404, 'Purchase bill not found');
  if (bill.isCancelled) throw httpError(400, 'This purchase bill is already cancelled');
  if (!String(reason || '').trim()) throw httpError(400, 'Please enter a reason for cancelling');
  const payments = await VoucherEntry.countDocuments({ linkedPurchaseId: bill._id, isCancelled: { $ne: true } });
  if (payments || Number(bill.paidAmount || 0) > 0) throw httpError(400, 'A payment is recorded against this bill. Cancel that payment first.');
  const notes = await ReturnNote.countDocuments({ linkedPurchaseId: bill._id, isCancelled: { $ne: true } });
  if (notes) throw httpError(400, 'A supplier return (debit note) exists for this bill. Cancel the debit note first.');

  const store = await Store.findById(bill.storeId);
  assertPeriodOpen(store, bill.date, `Purchase ${bill.billNo}`);
  const job = new StockBatchJob({ storeId: bill.storeId, actor, date: new Date(), reference: `${bill.billNo} (${bill.supplierBillNo})`, allowNegative: Boolean(store?.allowNegativeStock) });
  await reverseLines(job, bill, 'Purchase Cancelled', `Cancelled: ${reason}`);

  bill.isCancelled = true;
  bill.cancelledAt = new Date();
  bill.cancelReason = String(reason).trim();
  const wasSynced = Boolean(bill.tally?.syncedAt) || bill.tally?.status === 'synced';
  bill.tally.status = wasSynced ? 'pending' : 'skipped';
  bill.tally.action = wasSynced ? 'Cancel' : bill.tally.action;
  bill.tally.error = '';

  await job.commit();
  try {
    await bill.save();
  } catch (err) {
    await job.rollback();
    throw err;
  }
  await recordAudit({ storeId: bill.storeId, actor, action: 'purchase.cancel', entityType: 'PurchaseBill', entityId: bill._id, summary: `Cancelled ${bill.billNo}: ${bill.cancelReason}` });
  return bill;
}

router.post('/:id/retry', requireRole('owner', 'ca'), handle(async (req, res) => {
  const bill = await PurchaseBill.findById(req.params.id);
  if (!bill) throw httpError(404, 'Purchase bill not found');
  if (bill.tally.status !== 'skipped') {
    bill.tally.status = 'pending';
    bill.tally.error = '';
    await bill.save();
  }
  res.json(bill);
}));

module.exports = router;
