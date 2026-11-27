/**
 * @file server/services/invoiceService.js
 * Sales invoice lifecycle: preview, create, edit, cancel, Tally retry.
 *
 * Order of work in createInvoice (all-or-nothing without Mongo transactions):
 *   validate + plan stock in memory  ->  calculate GST  ->  take next invoice number
 *   ->  save stock + stock register  ->  save invoice  ->  receipt voucher (if paid)
 * Any failure after the number was taken undoes the stock, deletes what was written and
 * hands the number back, so GST Rule 46 numbering stays gap-free.
 */
const mongoose = require('mongoose');
const { Store, Customer, Invoice, Counter, TallyLedgerMap, Product, VoucherEntry } = require('../models');
const {
  calculateGstInvoice,
  getFinancialYear,
  formatInvoiceNumber,
  validateGSTIN,
  resolveStateCode,
  supplyTypeFromTaxSystem,
  round2
} = require('../../shared/gst');
const { getProfile } = require('../../shared/industry');
const { StockBatchJob, withStockRetry } = require('./stockService');
const { httpError, documentDate } = require('../utils/http');
const { recordAudit } = require('../middleware/rbac');

const dbReady = () => mongoose.connection.readyState === 1;
const INSTANT_MODES = ['cash', 'upi', 'card'];

// ---------------------------------------------------------------- helpers

function normalizeMode(invoiceMode, paymentMode) {
  const m = String(paymentMode || invoiceMode || 'credit').toLowerCase();
  return ['cash', 'upi', 'card', 'credit'].includes(m) ? m : 'credit';
}

function modeLabel(mode) {
  return { cash: 'Cash', upi: 'UPI', card: 'Card', credit: 'Credit' }[mode] || 'Credit';
}

async function resolveCustomer(store, input) {
  let customer = null;
  let details = {
    walkIn: Boolean(input.walkIn) || !input.customerId,
    buyerId: input.buyerId || '',
    name: String(input.customerName || '').trim() || 'Walk-in Customer',
    area: input.area || '',
    phone: input.customerPhone || '',
    address: input.customerAddress || '',
    state: input.customerState || store.state,
    stateCode: input.customerStateCode || resolveStateCode(input.customerState || '') || store.stateCode,
    gstin: String(input.customerGstin || '').trim().toUpperCase(),
    dlNumber: input.customerDlNumber || ''
  };

  if (input.customerId) {
    customer = await Customer.findOne({ _id: input.customerId, storeId: store._id });
    if (!customer) throw httpError(404, 'Customer not found for this store');
    details = {
      walkIn: false,
      buyerId: customer.buyerId || '',
      name: customer.name,
      area: customer.area || '',
      phone: customer.phone || '',
      address: customer.address || '',
      state: customer.state,
      stateCode: customer.stateCode || resolveStateCode(customer.state),
      gstin: customer.gstin || '',
      dlNumber: customer.dlNumber || ''
    };
  }

  if (details.gstin) {
    const check = validateGSTIN(details.gstin);
    if (!check.valid) throw httpError(400, `Invalid customer GSTIN: ${check.error}`);
    details.stateCode = check.stateCode;
    details.state = check.stateName;
    // A registered business is never a walk-in for GST purposes
    details.walkIn = false;
  }
  return { customer, details };
}

/**
 * Fills each bill line from the item master (where the bill left a field empty) and validates it.
 * Returns [{ line, product }]
 */
async function prepareLines(store, rawLines, { loadProduct } = {}) {
  if (!Array.isArray(rawLines) || rawLines.length === 0) throw httpError(400, 'Add at least one item to the bill');
  const out = [];
  for (const [i, raw] of rawLines.entries()) {
    const n = i + 1;
    const line = { ...raw };
    let product = null;
    if (line.productId) {
      product = loadProduct ? await loadProduct(line.productId) : await Product.findById(line.productId);
      if (!product) throw httpError(404, `Line ${n}: item not found (it may have been deleted)`);
      if (product.storeId && String(product.storeId) !== String(store._id)) throw httpError(400, `Line ${n}: item belongs to another store`);
      const blank = (v) => v === undefined || v === null || v === '';
      if (blank(line.name)) line.name = product.name;
      if (blank(line.hsn)) line.hsn = product.hsn || '';
      if (blank(line.unit)) line.unit = product.unit || 'Nos';
      if (blank(line.mfg)) line.mfg = product.manufacturer || product.mfg || '';
      if (blank(line.pack)) line.pack = product.packSize || product.pack || '';
      if (blank(line.mrp)) line.mrp = product.mrp || 0;
      if (blank(line.rate)) line.rate = product.price ?? product.saleRate ?? 0;
      if (blank(line.gstRate)) line.gstRate = product.gstRate;
      if (line.taxInclusive === undefined) line.taxInclusive = Boolean(product.taxInclusive);
      line.composition = product.composition || '';
      line.drugCategory = product.drugCategory || '';
    }
    line.name = String(line.name || '').trim();
    if (!line.name) throw httpError(400, `Line ${n}: item name is required`);
    line.qty = Number(line.qty);
    line.free = Number(line.free || 0);
    line.rate = Number(line.rate || 0);
    line.mrp = Number(line.mrp || 0);
    line.gstRate = Number(line.gstRate ?? 0);
    line.unit = line.unit || 'Nos';
    line.hsn = String(line.hsn || '').trim();
    line.batchNo = String(line.batchNo || '').trim().toUpperCase();
    line.variantLabel = String(line.variantLabel || '').trim();
    line.serialNo = String(line.serialNo || '').trim();
    line.warrantyMonths = Number(line.warrantyMonths || 0);
    if (!(line.qty > 0)) throw httpError(400, `Line ${n} (${line.name}): quantity must be more than 0`);
    if (line.free < 0) throw httpError(400, `Line ${n} (${line.name}): free quantity cannot be negative`);
    if (line.rate < 0) throw httpError(400, `Line ${n} (${line.name}): rate cannot be negative`);

    const discountPercent = Number(line.discountPercent ?? line.diPercent ?? 0);
    if (discountPercent < 0 || discountPercent > 100) throw httpError(400, `Line ${n} (${line.name}): discount % must be between 0 and 100`);
    line.discountPercent = discountPercent;
    line.discount = discountPercent > 0
      ? round2(line.qty * line.rate * (discountPercent / 100))
      : round2(Number(line.discount || 0));
    delete line.diPercent;
    delete line._id;
    out.push({ line, product });
  }
  return out;
}

function computeTotals(store, details, lines, taxSystem) {
  const gst = calculateGstInvoice({
    store: { state: store.state, stateCode: store.stateCode, gstin: store.gstin },
    customer: details,
    lines,
    supplyType: supplyTypeFromTaxSystem(taxSystem)
  });
  const grossAmount = round2(lines.reduce((s, l) => s + l.qty * l.rate, 0));
  const totalDiscount = round2(lines.reduce((s, l) => s + Number(l.discount || 0), 0));
  return { gst, totals: { ...gst.totals, grossAmount, totalDiscount } };
}

function paymentFigures(grandTotal, mode, paidNowInput) {
  const paidNow = paidNowInput === undefined || paidNowInput === null || paidNowInput === ''
    ? undefined
    : Number(paidNowInput);
  if (paidNow !== undefined && (isNaN(paidNow) || paidNow < 0)) throw httpError(400, 'Paid amount cannot be negative');
  const paidAmount = round2(paidNow !== undefined
    ? Math.min(grandTotal, paidNow)
    : (INSTANT_MODES.includes(mode) ? grandTotal : 0));
  const paymentStatus = paidAmount >= grandTotal - 0.5 ? 'paid' : (paidAmount > 0 ? 'partial' : 'unpaid');
  return { paidAmount, paymentStatus };
}

async function getLedgerMap(storeId) {
  let map = await TallyLedgerMap.findOne({ storeId });
  if (!map && dbReady()) map = await TallyLedgerMap.create({ storeId });
  return map || {};
}

/** Lines that move stock, grouped per item so one item on two lines is checked against its total. */
function stockLines(prepared) {
  return prepared.filter(p => p.product);
}

// ---------------------------------------------------------------- preview

async function previewInvoice(input) {
  const store = await Store.findById(input.storeId);
  if (!store) throw httpError(404, 'Store not found');
  const { details } = await resolveCustomer(store, input);
  const prepared = await prepareLines(store, input.lines);
  const lines = prepared.map(p => p.line);
  const { gst, totals } = computeTotals(store, details, lines, input.taxSystem);

  // Stock warnings (preview never blocks; the real save does)
  const need = new Map();
  for (const { line, product } of stockLines(prepared)) {
    const key = `${product._id}|${line.variantLabel.toLowerCase()}`;
    const prev = need.get(key) || { product, label: line.variantLabel, qty: 0 };
    prev.qty += line.qty + line.free;
    need.set(key, prev);
  }
  const warnings = [];
  for (const { product, label, qty } of need.values()) {
    let available = Number(product.currentStock || 0);
    if (label && Array.isArray(product.variants) && product.variants.length) {
      const v = product.variants.find(x => [x.size, x.color].filter(Boolean).join(' / ').toLowerCase() === label.toLowerCase());
      available = v ? Number(v.qty || 0) : 0;
    }
    if (available < qty) warnings.push(`${product.name}${label ? ` (${label})` : ''}: only ${available} in stock, billing ${qty}`);
  }
  return { isInterState: gst.isInterState, lines: gst.lines, totals, warnings, customerState: details.state };
}

async function peekNextInvoiceNumber(storeId, dateInput) {
  const store = await Store.findById(storeId);
  if (!store) throw httpError(404, 'Store not found');
  const fy = getFinancialYear(dateInput ? documentDate(dateInput) : new Date());
  const counter = await Counter.findOne({ storeId, financialYear: fy });
  return formatInvoiceNumber(store.invoicePrefix, fy, (counter?.seq || 0) + 1);
}

// ---------------------------------------------------------------- create

async function createInvoice(invoiceInput) {
  return withStockRetry(() => createInvoiceOnce(invoiceInput));
}

async function createInvoiceOnce(invoiceInput) {
  const { storeId, date, dueDate, transporterName, lrNumber, lrDate, taxSystem } = invoiceInput;
  const actor = invoiceInput._actor;
  if (!storeId) throw httpError(400, 'storeId is required to generate an invoice');

  const store = await Store.findById(storeId);
  if (!store) throw httpError(404, 'Store not found');
  const profile = getProfile(store.businessType);
  const ledgerMap = await getLedgerMap(storeId);

  const { customer, details } = await resolveCustomer(store, invoiceInput);
  const invoiceDate = documentDate(date);
  const financialYear = getFinancialYear(invoiceDate);

  // 1. Plan stock in memory (throws on overselling / expired batch before anything is written)
  const job = new StockBatchJob({
    storeId,
    actor,
    date: invoiceDate,
    allowNegative: Boolean(store.allowNegativeStock),
    blockExpired: Boolean(profile.features.expiry)
  });
  const prepared = await prepareLines(store, invoiceInput.lines, { loadProduct: (id) => job.load(id) });
  for (const { line, product } of stockLines(prepared)) {
    const allocations = job.move(product, -(line.qty + line.free), {
      type: 'Sales Invoice',
      batchNo: line.batchNo,
      variantLabel: line.variantLabel,
      sale: true,
      note: `Sold to ${details.name}`
    });
    line.batchAllocations = allocations.filter(a => a.batchNo).map(a => ({ batchNo: a.batchNo, expiryDate: a.expiryDate || '', qty: a.qty }));
    if (!line.batchNo && line.batchAllocations.length) {
      line.batchNo = line.batchAllocations.map(a => a.batchNo).join(', ');
      line.expiryDate = line.batchAllocations[0].expiryDate || line.expiryDate || '';
    }
  }
  const lines = prepared.map(p => p.line);

  // 2. GST
  const { gst, totals } = computeTotals(store, details, lines, taxSystem);
  let mode = normalizeMode(invoiceInput.invoiceMode, invoiceInput.paymentMode);
  const { paidAmount, paymentStatus } = paymentFigures(totals.grandTotal, mode, invoiceInput.paidNow);
  // "Cash" bill where nothing was actually received is a credit (udhaar) bill
  if (paidAmount === 0 && mode !== 'credit') mode = 'credit';

  const settledInSaleVoucher = details.walkIn && paymentStatus === 'paid' && mode !== 'credit';
  const tallyPartyLedger = settledInSaleVoucher
    ? (mode === 'cash' ? (ledgerMap.cashLedger || 'Cash') : (ledgerMap.bankLedger || 'Bank Account'))
    : details.name;

  // 3. Number
  const counter = await Counter.findOneAndUpdate(
    { storeId, financialYear },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  const invoiceNo = formatInvoiceNumber(store.invoicePrefix, financialYear, counter.seq);
  job.setReference(invoiceNo);

  let invoiceSaved = null;
  let voucherSaved = null;
  try {
    // 4. Stock + stock register
    await job.commit();

    // 5. Invoice
    const invoice = new Invoice({
      storeId,
      invoiceNo,
      financialYear,
      date: invoiceDate,
      dueDate: dueDate ? documentDate(dueDate) : new Date(invoiceDate.getTime() + 21 * 24 * 60 * 60 * 1000),
      transporterName: transporterName || 'DIRECT',
      lrNumber: lrNumber || '',
      lrDate: lrDate || '',
      invoiceMode: modeLabel(mode),
      taxSystem: taxSystem || 'Auto (Based on GSTIN)',
      customerId: customer ? customer._id : undefined,
      walkIn: details.walkIn,
      buyerId: details.buyerId,
      customerName: details.name,
      area: details.area,
      customerPhone: details.phone,
      customerAddress: details.address,
      customerState: details.state,
      customerStateCode: details.stateCode,
      customerGstin: details.gstin,
      customerDlNumber: details.dlNumber,
      lines: gst.lines,
      totals,
      paymentMode: mode,
      paidAmount,
      paymentStatus,
      tallyPartyLedger,
      notes: invoiceInput.notes || '',
      isInterState: gst.isInterState,
      createdBy: actor?.name || '',
      tally: { status: 'pending', action: 'Create', attempts: 0 }
    });
    invoice.tally.remoteId = `crm-${invoice._id.toString()}`;
    await invoice.save();
    invoiceSaved = invoice;

    // 6. Money received at the counter from a named customer -> Receipt voucher (so Tally clears the debtor)
    if (paidAmount > 0 && !settledInSaleVoucher && dbReady()) {
      const recCounter = await Counter.findOneAndUpdate(
        { storeId, financialYear: `REC-${financialYear}` },
        { $inc: { seq: 1 } },
        { new: true, upsert: true }
      );
      const vch = new VoucherEntry({
        storeId,
        voucherNo: formatInvoiceNumber('REC', financialYear, recCounter.seq),
        voucherType: 'Receipt',
        financialYear,
        date: invoiceDate,
        partyName: details.name,
        partyId: customer?._id,
        paymentMode: mode === 'credit' ? 'cash' : mode,
        narration: `Received at billing against ${invoiceNo}`,
        amount: paidAmount,
        linkedInvoiceId: invoice._id,
        tally: { status: 'pending', attempts: 0 }
      });
      vch.tally.remoteId = `crm-vch-${vch._id.toString()}`;
      await vch.save();
      voucherSaved = vch;
    }
  } catch (err) {
    if (voucherSaved) await VoucherEntry.deleteOne({ _id: voucherSaved._id }).catch(() => {});
    if (invoiceSaved && dbReady()) await Invoice.deleteOne({ _id: invoiceSaved._id }).catch(() => {});
    await job.rollback();
    // Give the number back if nobody took the next one meanwhile (keeps the series gap-free)
    if (dbReady()) {
      await Counter.updateOne({ storeId, financialYear, seq: counter.seq }, { $inc: { seq: -1 } }).catch(() => {});
    }
    throw err;
  }

  await recordAudit({
    storeId,
    actor,
    action: 'invoice.create',
    entityType: 'Invoice',
    entityId: invoiceSaved._id,
    summary: `Created ${invoiceNo} for ${details.name} (₹${totals.grandTotal})`
  });

  return invoiceSaved;
}

// ---------------------------------------------------------------- edit

const EDITABLE_HEADER = ['dueDate', 'transporterName', 'lrNumber', 'lrDate', 'notes', 'taxSystem'];

async function updateInvoice(id, updateInput = {}, actor) {
  return withStockRetry(() => updateInvoiceOnce(id, updateInput, actor));
}

async function updateInvoiceOnce(id, updateInput, actor) {
  const invoice = await Invoice.findById(id);
  if (!invoice) throw httpError(404, 'Invoice not found');
  if (invoice.isCancelled) throw httpError(400, 'A cancelled invoice cannot be edited');
  if (Number(invoice.creditedAmount || 0) > 0 && updateInput.lines) {
    throw httpError(400, 'Items cannot be changed after a sales return was recorded against this invoice');
  }

  const store = await Store.findById(invoice.storeId);
  if (!store) throw httpError(404, 'Store not found');
  const profile = getProfile(store.businessType);

  if (updateInput.date) {
    const newDate = documentDate(updateInput.date);
    if (getFinancialYear(newDate) !== invoice.financialYear) {
      throw httpError(400, 'Invoice date can only be changed within the same financial year');
    }
    invoice.date = newDate;
  }
  for (const k of EDITABLE_HEADER) {
    if (updateInput[k] !== undefined) invoice[k] = k === 'dueDate' ? documentDate(updateInput[k]) : updateInput[k];
  }

  const details = {
    walkIn: invoice.walkIn,
    name: invoice.customerName,
    state: invoice.customerState,
    stateCode: invoice.customerStateCode,
    gstin: invoice.customerGstin
  };

  const job = new StockBatchJob({
    storeId: invoice.storeId,
    actor,
    date: new Date(),
    reference: invoice.invoiceNo,
    allowNegative: Boolean(store.allowNegativeStock),
    blockExpired: Boolean(profile.features.expiry)
  });

  let lines = (invoice.lines || []).map(l => (l.toObject ? l.toObject() : { ...l }));
  if (updateInput.lines) {
    // Put the old quantities back exactly where they came from, then take the new ones out
    for (const old of lines) {
      if (!old.productId) continue;
      const product = await job.load(old.productId).catch(() => null);
      if (!product) continue;
      job.move(product, Number(old.qty || 0) + Number(old.free || 0), {
        type: 'Invoice Edited',
        variantLabel: old.variantLabel,
        batchAllocations: old.batchAllocations?.length ? old.batchAllocations : (old.batchNo ? [{ batchNo: old.batchNo, expiryDate: old.expiryDate, qty: Number(old.qty || 0) + Number(old.free || 0) }] : undefined),
        note: 'Edit: previous quantity returned to stock'
      });
    }
    const prepared = await prepareLines(store, updateInput.lines, { loadProduct: (pid) => job.load(pid) });
    for (const { line, product } of stockLines(prepared)) {
      const allocations = job.move(product, -(line.qty + line.free), {
        type: 'Invoice Edited',
        batchNo: line.batchNo,
        variantLabel: line.variantLabel,
        sale: true,
        note: 'Edit: new quantity'
      });
      line.batchAllocations = allocations.filter(a => a.batchNo).map(a => ({ batchNo: a.batchNo, expiryDate: a.expiryDate || '', qty: a.qty }));
      if (line.batchAllocations.length) {
        line.batchNo = line.batchAllocations.map(a => a.batchNo).join(', ');
        line.expiryDate = line.batchAllocations[0].expiryDate || line.expiryDate || '';
      }
    }
    lines = prepared.map(p => p.line);
  }

  const { gst, totals } = computeTotals(store, details, lines, invoice.taxSystem);
  invoice.lines = gst.lines;
  invoice.totals = totals;
  invoice.isInterState = gst.isInterState;
  const paid = Number(invoice.paidAmount || 0) + Number(invoice.creditedAmount || 0);
  invoice.paymentStatus = paid >= totals.grandTotal - 0.5 ? 'paid' : (paid > 0 ? 'partial' : 'unpaid');
  invoice.updatedBy = actor?.name || '';

  const wasSynced = Boolean(invoice.tally?.syncedAt) || invoice.tally?.status === 'synced';
  invoice.tally.status = 'pending';
  invoice.tally.action = wasSynced ? 'Alter' : 'Create';
  invoice.tally.error = '';

  await job.commit();
  try {
    await invoice.save();
  } catch (err) {
    await job.rollback();
    throw err;
  }

  await recordAudit({
    storeId: invoice.storeId,
    actor,
    action: 'invoice.edit',
    entityType: 'Invoice',
    entityId: invoice._id,
    summary: `Edited ${invoice.invoiceNo} (new total ₹${totals.grandTotal})`
  });
  return invoice;
}

// ---------------------------------------------------------------- cancel

async function cancelInvoice(id, reason, actor) {
  return withStockRetry(async () => {
    const invoice = await Invoice.findById(id);
    if (!invoice) throw httpError(404, 'Invoice not found');
    if (invoice.isCancelled) throw httpError(400, 'Invoice is already cancelled');
    if (Number(invoice.creditedAmount || 0) > 0) {
      throw httpError(400, 'This invoice has a sales return (credit note). Cancel is not allowed; return the remaining items instead.');
    }
    if (!String(reason || '').trim()) throw httpError(400, 'Please enter a reason for cancelling');

    const job = new StockBatchJob({ storeId: invoice.storeId, actor, date: new Date(), reference: invoice.invoiceNo });
    for (const l of invoice.lines || []) {
      if (!l.productId) continue;
      const product = await job.load(l.productId).catch(() => null);
      if (!product) continue;
      const qty = Number(l.qty || 0) + Number(l.free || 0);
      job.move(product, qty, {
        type: 'Invoice Cancelled',
        variantLabel: l.variantLabel,
        batchAllocations: l.batchAllocations?.length ? l.batchAllocations : (l.batchNo ? [{ batchNo: l.batchNo, expiryDate: l.expiryDate, qty }] : undefined),
        note: `Cancelled: ${reason}`
      });
    }

    invoice.isCancelled = true;
    invoice.cancelledAt = new Date();
    invoice.cancelReason = String(reason).trim();
    invoice.updatedBy = actor?.name || '';
    const wasSynced = Boolean(invoice.tally?.syncedAt) || invoice.tally?.status === 'synced';
    invoice.tally.status = wasSynced ? 'pending' : 'skipped';
    invoice.tally.action = wasSynced ? 'Cancel' : invoice.tally.action;
    invoice.tally.error = '';

    await job.commit();
    try {
      await invoice.save();
    } catch (err) {
      await job.rollback();
      throw err;
    }

    await recordAudit({
      storeId: invoice.storeId,
      actor,
      action: 'invoice.cancel',
      entityType: 'Invoice',
      entityId: invoice._id,
      summary: `Cancelled ${invoice.invoiceNo}: ${invoice.cancelReason}`
    });
    return invoice;
  });
}

async function retryInvoiceSync(id) {
  const invoice = await Invoice.findById(id);
  if (!invoice) throw httpError(404, 'Invoice not found');
  if (invoice.tally.status === 'skipped') return invoice;
  invoice.tally.status = 'pending';
  invoice.tally.error = '';
  await invoice.save();
  return invoice;
}

module.exports = {
  previewInvoice,
  peekNextInvoiceNumber,
  createInvoice,
  updateInvoice,
  cancelInvoice,
  retryInvoiceSync
};
