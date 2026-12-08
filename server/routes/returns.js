const express = require('express');
const router = express.Router();
const { Store, ReturnNote, Counter, Invoice, PurchaseBill } = require('../models');
const { calculateGstInvoice, getFinancialYear, formatInvoiceNumber, resolveStateCode, validateGSTIN, round2 } = require('../../shared/gst');
const { StockBatchJob, withStockRetry } = require('../services/stockService');
const { requireRole, recordAudit } = require('../middleware/rbac');
const { handle, httpError, documentDate, dateRangeFilter, assertPeriodOpen } = require('../utils/http');
const { docPrefix } = require('../utils/docNumbers');
const { allocateAmount, undoAllocations, findParty } = require('../services/accountService');

const REASONS = ['Expiry', 'Damaged', 'Unsold Return', 'Wrong Item', 'Rate Difference', 'Other'];
const keyOf = (productId, variantLabel, batchNo = '') => `${productId}|${String(variantLabel || '').toLowerCase()}|${String(batchNo || '').toUpperCase()}`;
const EXPIRY_REASONS = ['Expiry', 'Damaged'];
const BASIS_LABEL = { bill_rate: 'bill rate', purchase_rate: 'purchase rate', mrp: 'MRP' };

/**
 * Rate credited for goods a buyer returns EXPIRED / BROKEN (they go to expiry stock).
 * Store setting: basis (bill rate / purchase rate / MRP) x percent. MRP includes GST, so it is taken out.
 */
function expiryCreditRate(store, { billRate, product, batchNo, gstRate }) {
  const cfg = store.expiryReturnCredit || {};
  const basis = BASIS_LABEL[cfg.basis] ? cfg.basis : 'bill_rate';
  const pct = Math.min(100, Math.max(0, Number(cfg.percent ?? 100)));
  if (basis === 'bill_rate' && pct === 100) return { rate: billRate, rateBasis: '' };
  const b = product && (product.batches || []).find(x => String(x.batchNo).toUpperCase() === String(batchNo || '').toUpperCase());
  let base = billRate;
  if (basis === 'purchase_rate') base = Number(b?.purchaseRate || product?.purchaseRate || 0);
  if (basis === 'mrp') base = Number(b?.mrp || product?.mrp || 0) / (1 + Number(gstRate || 0) / 100);
  return { rate: round2(base * pct / 100), rateBasis: `${pct}% of ${BASIS_LABEL[basis]}` };
}

const lineBatch = (l) => (l.batchAllocations?.length === 1 ? l.batchAllocations[0].batchNo : (String(l.batchNo || '').includes(',') ? '' : l.batchNo)) || '';

// GET all returns / credit & debit notes
router.get('/', handle(async (req, res) => {
  const { storeId, noteType, linkedInvoiceId, from, to } = req.query;
  const query = {};
  if (storeId) query.storeId = storeId;
  if (noteType) query.noteType = noteType;
  if (linkedInvoiceId) query.linkedInvoiceId = linkedInvoiceId;
  const range = dateRangeFilter(from, to);
  if (range) query.date = range;
  res.json(await ReturnNote.find(query).sort({ date: -1, createdAt: -1 }).lean());
}));

/** Quantity of each item already returned against an invoice / purchase bill. */
async function alreadyReturned(filter) {
  const notes = await ReturnNote.find({ ...filter, isCancelled: { $ne: true } });
  const map = new Map();
  for (const n of notes) {
    for (const l of n.lines) {
      if (!l.productId) continue;
      const k = keyOf(l.productId, l.variantLabel, l.batchNo);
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
  // A credit note without a bill adds stock and lowers what the customer owes with nothing to check it
  // against, so only the Owner may record one. A Salesman returns goods against the original bill
  // (limited to what that bill sold).
  if (noteType === 'credit_note' && !req.body.linkedInvoiceId && req.actor.role !== 'owner') {
    throw httpError(403, 'A return without a bill needs the Owner. Pick the original bill, or ask the Owner to record it.');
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
  assertPeriodOpen(store, noteDate, 'This note');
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
  let partyType = '';
  let partyDoc = null;
  let sourceLines = [];
  let returnedSoFar = new Map();

  if (isCredit && body.linkedInvoiceId) {
    invoice = await Invoice.findOne({ _id: body.linkedInvoiceId, storeId });
    if (!invoice) throw httpError(404, 'Original invoice not found');
    if (invoice.isCancelled) throw httpError(400, `Invoice ${invoice.invoiceNo} is cancelled`);
    party = { name: invoice.customerName, gstin: invoice.customerGstin || '', state: invoice.customerState, walkIn: invoice.walkIn };
    if (invoice.customerId) partyDoc = await findParty(storeId, 'customer', invoice.customerId).catch(() => null);
    supplyType = invoice.isInterState ? 'inter' : 'intra';
    sourceLines = invoice.lines;
    returnedSoFar = await alreadyReturned({ linkedInvoiceId: invoice._id, noteType: 'credit_note' });
  }
  if (isDebit && body.linkedPurchaseId) {
    purchase = await PurchaseBill.findOne({ _id: body.linkedPurchaseId, storeId });
    if (!purchase) throw httpError(404, 'Original purchase bill not found');
    if (purchase.isCancelled) throw httpError(400, `Purchase ${purchase.billNo} is cancelled`);
    party = { name: purchase.supplierName, gstin: purchase.supplierGstin || '', state: purchase.supplierState, walkIn: false };
    if (purchase.supplierId) partyDoc = await findParty(storeId, 'supplier', purchase.supplierId).catch(() => null);
    supplyType = purchase.isInterState ? 'inter' : 'intra';
    sourceLines = purchase.lines;
    returnedSoFar = await alreadyReturned({ linkedPurchaseId: purchase._id, noteType: 'debit_note' });
  }
  // Without a bill: a buyer / supplier picked from the list (their balance gets adjusted)
  if (!invoice && !purchase && body.partyId && noteType !== 'expiry_writeoff') {
    partyDoc = await findParty(storeId, isCredit ? 'customer' : 'supplier', body.partyId);
    party = { name: partyDoc.name, gstin: partyDoc.gstin || '', state: partyDoc.state || store.state, walkIn: false };
  }
  if (partyDoc) partyType = isCredit ? 'customer' : 'supplier';
  // A note without a bill must belong to a saved customer / supplier, so it always shows in their account
  if (!invoice && !purchase && noteType !== 'expiry_writeoff' && !partyDoc) {
    throw httpError(400, isCredit
      ? 'Pick the customer from the list (or add them as a new customer) so the return is adjusted in their account'
      : 'Pick the supplier from the list (or add them as a new supplier) so the return is adjusted in their account');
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
    const userRate = rate;
    // saleable = normal stock; damaged = the separate expiry / breakage stock
    const bucket = raw.bucket === 'damaged' || raw.bucket === 'saleable'
      ? raw.bucket
      : (isCredit && EXPIRY_REASONS.includes(reason) ? 'damaged' : 'saleable');
    let rateBasis = '';

    // Linked to an invoice / bill: qty limits, rate and tax come from the original document
    if ((invoice || purchase) && product) {
      // The bill may have one line per batch: match the batch when one is given
      const wantBatch = String(raw.batchNo || '').trim().toUpperCase();
      const candidates = sourceLines.filter(l => l.productId && String(l.productId) === String(product._id)
        && String(l.variantLabel || '').toLowerCase() === String(raw.variantLabel || '').toLowerCase()
        && (!wantBatch || String(lineBatch(l)).toUpperCase() === wantBatch));
      if (!candidates.length) throw httpError(400, `Line ${n}: "${product.name}"${wantBatch ? ` batch ${wantBatch}` : ''} is not on ${invoice ? invoice.invoiceNo : purchase.billNo}`);
      const src = candidates[0];
      const srcBatch = wantBatch || (candidates.length === 1 ? String(lineBatch(src)).toUpperCase() : '');
      const k = keyOf(product._id, raw.variantLabel, srcBatch);
      const sold = candidates.reduce((s, l) => s + Number(l.qty || 0) + Number(l.free || 0), 0);
      const before = srcBatch ? (returnedSoFar.get(k) || 0)
        : [...returnedSoFar.entries()].filter(([key]) => key.startsWith(keyOf(product._id, raw.variantLabel, ''))).reduce((s, [, v]) => s + v, 0);
      const now = (requestedPerItem.get(k) || 0) + qty;
      if (before + now > sold + 0.0001) {
        throw httpError(400, `Line ${n}: only ${round2(sold - before)} of "${product.name}" can still be returned against this document`);
      }
      requestedPerItem.set(k, now);
      if (rate === undefined) rate = round2(Number(src.taxable || 0) / Number(src.qty || 1)); // net of discount
      if (gstRate === undefined) gstRate = Number(src.gstRate || 0);
      if (!batchNo && lineBatch(src)) {
        batchNo = String(lineBatch(src)).toUpperCase();
        expiryDate = src.expiryDate || src.batchAllocations?.[0]?.expiryDate || expiryDate;
      }
      if (isCredit && batchNo && bucket === 'saleable') batchAllocations = [{ batchNo, expiryDate, qty }];
      if (!isCredit && batchNo) raw.exactBatch = true;
    }

    if (product) {
      // where the goods come from: outward from expiry stock reads that batch; everything else the saleable batch
      const srcBatch = ((!isCredit && bucket === 'damaged' ? product.damagedBatches : product.batches) || [])
        .find(b => batchNo && String(b.batchNo).toUpperCase() === batchNo);
      if (!expiryDate && srcBatch?.expiryDate) expiryDate = srcBatch.expiryDate;
      if (rate === undefined) {
        if (isCredit) rate = Number((product.batches || []).find(b => batchNo && String(b.batchNo).toUpperCase() === batchNo)?.saleRate || product.price || 0);
        else rate = Number(srcBatch?.purchaseRate || product.purchaseRate || product.price || 0);
      }
      if (gstRate === undefined) gstRate = Number(product.gstRate || 0);
      if (isCredit && bucket === 'damaged' && userRate === undefined) {
        ({ rate, rateBasis } = expiryCreditRate(store, { billRate: rate, product, batchNo, gstRate }));
      }
      const saleBatch = (product.batches || []).find(b => batchNo && String(b.batchNo).toUpperCase() === batchNo);
      job.move(product, isCredit ? qty : -qty, {
        type: isCredit ? 'Sales Return' : (isDebit ? 'Purchase/Expiry Return' : 'Expiry Write-Off'),
        bucket,
        batchNo,
        expiryDate,
        variantLabel: raw.variantLabel,
        batchAllocations,
        exactBatch: Boolean(raw.exactBatch),
        // goods coming into expiry stock keep their purchase rate / MRP for the claim to the company
        ...(isCredit && bucket === 'damaged' ? {
          mrp: saleBatch?.mrp || product.mrp,
          purchaseRate: saleBatch?.purchaseRate || product.purchaseRate,
          netCost: saleBatch?.netCost || product.netCost,
          saleRate: saleBatch?.saleRate || product.price
        } : {}),
        note: `${reason} — ${party.name}${bucket === 'damaged' ? ' (expiry / breakage stock)' : ''}`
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
      bucket,
      rateBasis,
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
  const noteNo = formatInvoiceNumber(docPrefix(store, noteType), financialYear, counter.seq);
  job.setReference(noteNo);

  let note;
  let settled = null;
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
      partyType,
      partyId: partyDoc?._id,
      onAccount: 0,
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

    // Reduce what the customer owes / what we owe the supplier: the linked bill first,
    // then the party's oldest dues; anything left stays as an advance for later bills
    if (noteType !== 'expiry_writeoff' && (invoice || purchase || partyDoc)) {
      settled = await allocateAmount({
        storeId,
        partyType: invoice ? 'customer' : purchase ? 'supplier' : partyType,
        party: partyDoc,
        amount: note.totals.grandTotal,
        kind: 'note',
        firstDoc: invoice || purchase
      });
      note.allocations = settled.allocations;
      note.onAccount = settled.onAccount;
      await note.save();
    } else if (noteType !== 'expiry_writeoff') {
      note.onAccount = note.totals.grandTotal; // typed-in party: nothing to adjust against
      await note.save();
    }
  } catch (err) {
    if (settled) await undoAllocations({ partyType: invoice ? 'customer' : purchase ? 'supplier' : partyType, partyId: partyDoc?._id, allocations: settled.allocations, kind: 'note' }).catch(() => {});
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

// POST cancel a note: stock and the linked bill's balance are put back
router.post('/:id/cancel', requireRole('owner'), handle(async (req, res) => {
  const note = await withStockRetry(() => cancelReturn(req.params.id, req.body?.reason, req.actor));
  res.json(note);
}));

async function cancelReturn(id, reason, actor) {
  const note = await ReturnNote.findById(id);
  if (!note) throw httpError(404, 'Note not found');
  if (note.isCancelled) throw httpError(400, 'This note is already cancelled');
  if (!String(reason || '').trim()) throw httpError(400, 'Please enter a reason for cancelling');
  const store = await Store.findById(note.storeId);
  assertPeriodOpen(store, note.date, `Note ${note.noteNo}`);
  const isCredit = note.noteType === 'credit_note';
  const job = new StockBatchJob({ storeId: note.storeId, actor, date: new Date(), reference: note.noteNo, allowNegative: Boolean(store?.allowNegativeStock) });
  for (const l of note.lines || []) {
    if (!l.productId) continue;
    const product = await job.load(l.productId).catch(() => null);
    if (!product) continue;
    // A credit note had put stock in -> take it out of the same batch; debit note / write-off had taken it out -> put it back
    job.move(product, isCredit ? -Number(l.qty) : Number(l.qty), {
      type: 'Return Cancelled',
      bucket: l.bucket === 'damaged' ? 'damaged' : 'saleable',
      batchNo: l.batchNo,
      exactBatch: isCredit && Boolean(l.batchNo),
      expiryDate: l.expiryDate,
      variantLabel: l.variantLabel,
      note: `Cancelled ${note.noteNo}: ${reason}`
    });
  }

  note.isCancelled = true;
  note.cancelledAt = new Date();
  note.cancelReason = String(reason).trim();
  const wasSynced = Boolean(note.tally?.syncedAt) || note.tally?.status === 'synced';
  if (note.noteType === 'expiry_writeoff') note.tally.status = 'skipped';
  else {
    note.tally.status = (wasSynced || store?.tallyKeepCancelled) ? 'pending' : 'skipped';
    note.tally.action = (wasSynced || store?.tallyKeepCancelled) ? 'Cancel' : note.tally.action;
  }
  note.tally.error = '';

  await job.commit();
  try {
    await note.save();
    if (note.onAccount !== undefined && note.onAccount !== null) {
      await undoAllocations({ partyType: isCredit ? 'customer' : 'supplier', partyId: note.partyId, allocations: note.allocations, kind: 'note' });
      note.onAccount = 0;
      await note.save();
    } else if (note.linkedInvoiceId) {
      // notes made before bill-wise allocation was recorded
      const inv = await Invoice.findById(note.linkedInvoiceId);
      if (inv) {
        inv.creditedAmount = round2(Math.max(0, Number(inv.creditedAmount || 0) - note.totals.grandTotal));
        const settled = Number(inv.paidAmount || 0) + inv.creditedAmount;
        inv.paymentStatus = settled >= inv.totals.grandTotal - 0.5 ? 'paid' : (settled > 0 ? 'partial' : 'unpaid');
        await inv.save();
      }
    }
    if ((note.onAccount === undefined || note.onAccount === null) && note.linkedPurchaseId) {
      const pur = await PurchaseBill.findById(note.linkedPurchaseId);
      if (pur) {
        pur.debitedAmount = round2(Math.max(0, Number(pur.debitedAmount || 0) - note.totals.grandTotal));
        const settled = Number(pur.paidAmount || 0) + pur.debitedAmount;
        pur.paymentStatus = settled >= pur.totals.grandTotal - 0.5 ? 'paid' : (settled > 0 ? 'partial' : 'unpaid');
        await pur.save();
      }
    }
  } catch (err) {
    await job.rollback();
    throw err;
  }
  await recordAudit({ storeId: note.storeId, actor, action: 'return.cancel', entityType: 'ReturnNote', entityId: note._id, summary: `Cancelled ${note.noteNo}: ${note.cancelReason}` });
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
