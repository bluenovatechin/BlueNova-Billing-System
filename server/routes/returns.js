const express = require('express');
const router = express.Router();
const { Store, ReturnNote, Counter, Invoice, PurchaseBill } = require('../models');
const { calculateGstInvoice, getFinancialYear, formatInvoiceNumber, resolveStateCode, validateGSTIN, round2 } = require('../../shared/gst');
const { StockBatchJob, withStockRetry } = require('../services/stockService');
const { requireRole, recordAudit } = require('../middleware/rbac');
const { handle, httpError, documentDate, dateRangeFilter } = require('../utils/http');

const REASONS = ['Expiry', 'Damaged', 'Unsold Return', 'Wrong Item', 'Rate Difference', 'Other'];
const keyOf = (productId, variantLabel) => `${productId}|${String(variantLabel || '').toLowerCase()}`;

// GET all returns / credit & debit notes
router.get('/', handle(async (req, res) => {
  const { storeId, noteType, linkedInvoiceId, from, to } = req.query;
  const query = {};
  if (storeId) query.storeId = storeId;
  if (noteType) query.noteType = noteType;
  if (linkedInvoiceId) query.linkedInvoiceId = linkedInvoiceId;
  const range = dateRangeFilter(from, to);
  if (range) query.date = range;
  res.json(await ReturnNote.find(query).sort({ date: -1, createdAt: -1 }));
}));

/** Quantity of each item already returned against an invoice / purchase bill. */
async function alreadyReturned(filter) {
  const notes = await ReturnNote.find(filter);
  const map = new Map();
  for (const n of notes) {
    for (const l of n.lines) {
      if (!l.productId) continue;
      const k = keyOf(l.productId, l.variantLabel);
      map.set(k, (map.get(k) || 0) + Number(l.qty || 0));
    }
  }
  return map;
}

// POST Sales Return (Credit Note) / Purchase & Expiry Return (Debit Note) / Expiry Write-off
router.post('/', requireRole('owner', 'salesperson'), handle(async (req, res) => {
  const { noteType } = req.body;
  if (noteType !== 'credit_note' && req.actor.role !== 'owner') {
    throw httpError(403, 'Only the Owner can record supplier returns and write-offs');
  }
  const note = await withStockRetry(() => createReturn(req.body, req.actor));
  res.status(201).json(note);
}));

async function createReturn(body, actor) {
  const { storeId, noteType, date, lines } = body;
  if (!storeId) throw httpError(400, 'storeId is required');
  if (!['credit_note', 'debit_note', 'expiry_writeoff'].includes(noteType)) throw httpError(400, 'Invalid note type');
  if (!Array.isArray(lines) || lines.length === 0) throw httpError(400, 'At least one return line is required');
  const reason = REASONS.includes(body.reason) ? body.reason : 'Other';

  const store = await Store.findById(storeId);
  if (!store) throw httpError(404, 'Store not found');

  const noteDate = documentDate(date);
  const financialYear = getFinancialYear(noteDate);
  const isCredit = noteType === 'credit_note';
  const isDebit = noteType === 'debit_note';

  // ---- Party & linked document
  let party = {
    name: String(body.partyName || '').trim(),
    gstin: String(body.partyGstin || '').trim().toUpperCase(),
    state: body.partyState || store.state,
    walkIn: false
  };
  let invoice = null;
  let purchase = null;
  let supplyType = 'auto';
  let sourceLines = [];
  let returnedSoFar = new Map();

  if (isCredit && body.linkedInvoiceId) {
    invoice = await Invoice.findOne({ _id: body.linkedInvoiceId, storeId });
    if (!invoice) throw httpError(404, 'Original invoice not found');
    if (invoice.isCancelled) throw httpError(400, `Invoice ${invoice.invoiceNo} is cancelled`);
    party = { name: invoice.customerName, gstin: invoice.customerGstin || '', state: invoice.customerState, walkIn: invoice.walkIn };
    supplyType = invoice.isInterState ? 'inter' : 'intra';
    sourceLines = invoice.lines;
    returnedSoFar = await alreadyReturned({ linkedInvoiceId: invoice._id, noteType: 'credit_note' });
  }
  if (isDebit && body.linkedPurchaseId) {
    purchase = await PurchaseBill.findOne({ _id: body.linkedPurchaseId, storeId });
    if (!purchase) throw httpError(404, 'Original purchase bill not found');
    party = { name: purchase.supplierName, gstin: purchase.supplierGstin || '', state: purchase.supplierState, walkIn: false };
    supplyType = purchase.isInterState ? 'inter' : 'intra';
    sourceLines = purchase.lines;
    returnedSoFar = await alreadyReturned({ linkedPurchaseId: purchase._id, noteType: 'debit_note' });
  }
  if (noteType === 'expiry_writeoff') {
    party = { name: party.name || 'Internal Expiry / Breakage Write-Off', gstin: '', state: store.state, walkIn: true };
  }
  if (!party.name) throw httpError(400, isCredit ? 'Customer name is required' : 'Supplier name is required');
  if (party.gstin) {
    const check = validateGSTIN(party.gstin);
    if (!check.valid) throw httpError(400, `Invalid GSTIN: ${check.error}`);
    party.state = check.stateName;
  }

  // ---- Lines + stock
  const job = new StockBatchJob({
    storeId,
    actor,
    date: noteDate,
    allowNegative: isCredit ? true : Boolean(store.allowNegativeStock)
  });
  const enriched = [];
  const requestedPerItem = new Map();

  for (const [i, raw] of lines.entries()) {
    const n = i + 1;
    const qty = Number(raw.qty || 0);
    if (!(qty > 0)) throw httpError(400, `Line ${n}: quantity must be more than 0`);
    let rate = raw.rate === undefined || raw.rate === '' ? undefined : Number(raw.rate);
    let gstRate = raw.gstRate === undefined || raw.gstRate === '' ? undefined : Number(raw.gstRate);
    let batchNo = String(raw.batchNo || '').trim().toUpperCase();
    let expiryDate = raw.expiryDate || '';
    let batchAllocations;
    let product = null;
    if (raw.productId) product = await job.load(raw.productId);

    // Linked to an invoice / bill: qty limits, rate and tax come from the original document
    if ((invoice || purchase) && product) {
      const src = sourceLines.find(l => l.productId && String(l.productId) === String(product._id)
        && String(l.variantLabel || '').toLowerCase() === String(raw.variantLabel || '').toLowerCase());
      if (!src) throw httpError(400, `Line ${n}: "${product.name}" is not on ${invoice ? invoice.invoiceNo : purchase.billNo}`);
      const k = keyOf(product._id, raw.variantLabel);
      const sold = Number(src.qty || 0) + Number(src.free || 0);
      const before = returnedSoFar.get(k) || 0;
      const now = (requestedPerItem.get(k) || 0) + qty;
      if (before + now > sold + 0.0001) {
        throw httpError(400, `Line ${n}: only ${round2(sold - before)} of "${product.name}" can still be returned against this document`);
      }
      requestedPerItem.set(k, now);
      if (rate === undefined) rate = round2(Number(src.taxable || 0) / Number(src.qty || 1)); // net of discount
      if (gstRate === undefined) gstRate = Number(src.gstRate || 0);
      if (!batchNo && src.batchAllocations?.length) {
        batchNo = src.batchAllocations[0].batchNo;
        expiryDate = src.batchAllocations[0].expiryDate || expiryDate;
        if (isCredit) batchAllocations = [{ batchNo, expiryDate, qty }];
      } else if (!batchNo && src.batchNo && !String(src.batchNo).includes(',')) {
        batchNo = src.batchNo;
        expiryDate = src.expiryDate || expiryDate;
      }
    }

    if (product) {
      if (rate === undefined) rate = isCredit ? Number(product.price || 0) : Number(product.purchaseRate || product.price || 0);
      if (gstRate === undefined) gstRate = Number(product.gstRate || 0);
      job.move(product, isCredit ? qty : -qty, {
        type: isCredit ? 'Sales Return' : (isDebit ? 'Purchase/Expiry Return' : 'Expiry Write-Off'),
        batchNo,
        expiryDate,
        variantLabel: raw.variantLabel,
        batchAllocations,
        note: `${reason} — ${party.name}`
      });
    }
    if (rate === undefined || rate < 0) throw httpError(400, `Line ${n}: rate is required`);
    enriched.push({
      productId: product?._id,
      name: product?.name || String(raw.name || '').trim(),
      hsn: raw.hsn || product?.hsn || '',
      unit: raw.unit || product?.unit || 'Nos',
      variantLabel: raw.variantLabel || '',
      batchNo,
      expiryDate,
      qty,
      rate,
      discount: 0,
      gstRate: gstRate ?? 0,
      taxInclusive: false
    });
    if (!enriched[enriched.length - 1].name) throw httpError(400, `Line ${n}: choose an item`);
  }

  const resolvedState = party.state || store.state;
  const gstResult = calculateGstInvoice({
    store: { state: store.state, stateCode: store.stateCode, gstin: store.gstin },
    customer: { state: resolvedState, stateCode: resolveStateCode(resolvedState), gstin: party.gstin, walkIn: party.walkIn },
    lines: enriched,
    supplyType
  });

  const prefix = isCredit ? 'CN' : isDebit ? 'DN' : 'WO';
  const counter = await Counter.findOneAndUpdate(
    { storeId, financialYear: `${prefix}-${financialYear}` },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  const noteNo = formatInvoiceNumber(prefix, financialYear, counter.seq);
  job.setReference(noteNo);

  let note;
  try {
    await job.commit();
    note = new ReturnNote({
      storeId,
      noteNo,
      noteType,
      financialYear,
      date: noteDate,
      partyName: party.name,
      partyGstin: party.gstin,
      partyState: resolvedState,
      originalInvoiceNo: invoice?.invoiceNo || purchase?.supplierBillNo || body.originalInvoiceNo || '',
      linkedInvoiceId: invoice?._id,
      linkedPurchaseId: purchase?._id,
      reason,
      isInterState: gstResult.isInterState,
      lines: gstResult.lines,
      totals: gstResult.totals,
      tally: {
        // An internal write-off is not a GST voucher; the CA posts the ITC reversal from the GST report
        status: noteType === 'expiry_writeoff' ? 'skipped' : 'pending',
        attempts: 0
      }
    });
    note.tally.remoteId = `crm-ret-${note._id.toString()}`;
    await note.save();

    // Reduce what the customer owes / what we owe the supplier
    if (invoice) {
      invoice.creditedAmount = round2(Number(invoice.creditedAmount || 0) + note.totals.grandTotal);
      const settled = Number(invoice.paidAmount || 0) + invoice.creditedAmount;
      invoice.paymentStatus = settled >= invoice.totals.grandTotal - 0.5 ? 'paid' : (settled > 0 ? 'partial' : 'unpaid');
      await invoice.save();
    }
    if (purchase) {
      purchase.debitedAmount = round2(Number(purchase.debitedAmount || 0) + note.totals.grandTotal);
      const settled = Number(purchase.paidAmount || 0) + purchase.debitedAmount;
      purchase.paymentStatus = settled >= purchase.totals.grandTotal - 0.5 ? 'paid' : (settled > 0 ? 'partial' : 'unpaid');
      await purchase.save();
    }
  } catch (err) {
    if (note && !note.isNew) await ReturnNote.deleteOne({ _id: note._id }).catch(() => {});
    await job.rollback();
    await Counter.updateOne({ storeId, financialYear: `${prefix}-${financialYear}`, seq: counter.seq }, { $inc: { seq: -1 } }).catch(() => {});
    throw err;
  }

  await recordAudit({
    storeId,
    actor,
    action: `return.${noteType}`,
    entityType: 'ReturnNote',
    entityId: note._id,
    summary: `${noteNo} ${party.name} (₹${note.totals.grandTotal})`
  });
  return note;
}

router.post('/:id/retry', requireRole('owner', 'ca'), handle(async (req, res) => {
  const note = await ReturnNote.findById(req.params.id);
  if (!note) throw httpError(404, 'Note not found');
  if (note.tally.status !== 'skipped') {
    note.tally.status = 'pending';
    note.tally.error = '';
    await note.save();
  }
  res.json(note);
}));

module.exports = router;
