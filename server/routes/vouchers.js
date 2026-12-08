const express = require('express');
const router = express.Router();
const { Store, VoucherEntry, Invoice, PurchaseBill, Counter } = require('../models');
const { getFinancialYear, formatInvoiceNumber, round2 } = require('../../shared/gst');
const { requireRole, recordAudit } = require('../middleware/rbac');
const { handle, httpError, documentDate, dateRangeFilter, assertPeriodOpen } = require('../utils/http');
const { docPrefix, VOUCHER_TYPE } = require('../utils/docNumbers');
const { allocateAmount, undoAllocations, findParty } = require('../services/accountService');

const MODES = ['cash', 'upi', 'card', 'bank', 'cheque'];

// GET all receipts, payments, and expenses
router.get('/', requireRole('owner', 'ca'), handle(async (req, res) => {
  const { storeId, voucherType, from, to } = req.query;
  const query = {};
  if (storeId) query.storeId = storeId;
  if (voucherType) query.voucherType = voucherType;
  const range = dateRangeFilter(from, to);
  if (range) query.date = range;
  res.json(await VoucherEntry.find(query).sort({ date: -1, createdAt: -1 }).lean());
}));

function balanceOf(doc, creditField) {
  return round2(Number(doc.totals?.grandTotal || 0) - Number(doc.paidAmount || 0) - Number(doc[creditField] || 0));
}

// POST create a Receipt (from customer), Payment (to supplier), or Expense (petty cash)
router.post('/', requireRole('owner'), handle(async (req, res) => {
  res.status(201).json(await createVoucher(req.body, req.actor));
}));

/** Creates a receipt / payment / expense voucher (also used when a purchase bill is saved as paid). */
async function createVoucher(body, actor) {
  const req = { body, actor };
  const { storeId, voucherType, date, partyId, ledgerName, referenceNo, narration, linkedInvoiceId, linkedPurchaseId } = req.body;
  let partyName = String(req.body.partyName || '').trim();
  if (!storeId) throw httpError(400, 'storeId is required');
  if (!['Receipt', 'Payment', 'Expense'].includes(voucherType)) throw httpError(400, 'voucherType must be Receipt, Payment, or Expense');
  const amount = round2(Number(req.body.amount || 0));
  if (!(amount > 0)) throw httpError(400, 'Amount must be greater than 0');
  const paymentMode = MODES.includes(req.body.paymentMode) ? req.body.paymentMode : 'cash';

  const store = await Store.findById(storeId);
  if (!store) throw httpError(404, 'Store not found');

  // Validate the linked bill / party BEFORE writing anything
  let invoice = null;
  let purchase = null;
  let party = null;
  let partyType = '';
  if (voucherType === 'Receipt' && linkedInvoiceId) {
    invoice = await Invoice.findOne({ _id: linkedInvoiceId, storeId });
    if (!invoice) throw httpError(404, 'Linked invoice not found');
    if (invoice.isCancelled) throw httpError(400, `Invoice ${invoice.invoiceNo} is cancelled`);
    const balance = balanceOf(invoice, 'creditedAmount');
    if (amount > balance + 0.5) throw httpError(400, `Amount ₹${amount} is more than the balance due ₹${balance} on ${invoice.invoiceNo}`);
    partyName = invoice.customerName;
    if (invoice.customerId) partyType = 'customer';
  }
  if (voucherType === 'Payment' && linkedPurchaseId) {
    purchase = await PurchaseBill.findOne({ _id: linkedPurchaseId, storeId });
    if (!purchase) throw httpError(404, 'Linked purchase bill not found');
    if (purchase.isCancelled) throw httpError(400, `Purchase ${purchase.billNo} is cancelled`);
    const balance = balanceOf(purchase, 'debitedAmount');
    if (amount > balance + 0.5) throw httpError(400, `Amount ₹${amount} is more than the balance payable ₹${balance} on ${purchase.billNo}`);
    partyName = purchase.supplierName;
    if (purchase.supplierId) partyType = 'supplier';
  }
  // Lump sum from / to a party: adjusted against its oldest dues, the rest kept as advance
  if (!invoice && !purchase && partyId && voucherType !== 'Expense') {
    partyType = voucherType === 'Receipt' ? 'customer' : 'supplier';
    party = await findParty(storeId, partyType, partyId);
    partyName = party.name;
  }
  if (voucherType !== 'Expense' && !partyName) throw httpError(400, 'Party name is required');

  const vDate = documentDate(date);
  assertPeriodOpen(store, vDate, 'This entry');
  const financialYear = getFinancialYear(vDate);
  const prefix = voucherType === 'Receipt' ? 'REC' : voucherType === 'Payment' ? 'PAY' : 'EXP';
  const counter = await Counter.findOneAndUpdate(
    { storeId, financialYear: `${prefix}-${financialYear}` },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );

  const entry = new VoucherEntry({
    storeId,
    voucherNo: formatInvoiceNumber(docPrefix(store, VOUCHER_TYPE[voucherType]), financialYear, counter.seq),
    voucherType,
    financialYear,
    date: vDate,
    partyName: partyName || ledgerName || 'Indirect Expenses',
    partyId: party?._id || invoice?.customerId || purchase?.supplierId || undefined,
    partyType,
    ledgerName: ledgerName || partyName || 'Indirect Expenses',
    paymentMode,
    referenceNo: referenceNo || '',
    narration: narration || `${voucherType} entry`,
    amount,
    linkedInvoiceId: invoice?._id,
    linkedPurchaseId: purchase?._id,
    linkedDocNo: invoice?.invoiceNo || purchase?.billNo || '',
    tally: { status: 'pending', attempts: 0 }
  });
  entry.tally.remoteId = `crm-vch-${entry._id.toString()}`;

  let applied = null;
  try {
    await entry.save();
    if (invoice || purchase) {
      // Against one bill (amount already checked against its balance)
      applied = await allocateAmount({ storeId, partyType: invoice ? 'customer' : 'supplier', party: null, amount, kind: 'pay', firstDoc: invoice || purchase });
    } else if (party) {
      applied = req.body.allocate === false
        ? { allocations: [], onAccount: amount }
        : await allocateAmount({ storeId, partyType, party, amount, kind: 'pay' });
    }
    if (applied) {
      entry.allocations = applied.allocations;
      entry.onAccount = applied.onAccount;
      await entry.save();
    }
  } catch (err) {
    if (applied) await undoAllocations({ partyType: invoice ? 'customer' : purchase ? 'supplier' : partyType, partyId: party?._id, allocations: applied.allocations, kind: 'pay' }).catch(() => {});
    await VoucherEntry.deleteOne({ _id: entry._id }).catch(() => {});
    await Counter.updateOne({ storeId, financialYear: `${prefix}-${financialYear}`, seq: counter.seq }, { $inc: { seq: -1 } }).catch(() => {});
    throw err;
  }

  await recordAudit({ storeId, actor: req.actor, action: `voucher.${voucherType.toLowerCase()}`, entityType: 'VoucherEntry', entityId: entry._id, summary: `${entry.voucherNo} ${entry.partyName} ₹${amount}` });
  return entry;
}

// POST cancel a receipt / payment / expense (the bill's paid amount is reduced again)
router.post('/:id/cancel', requireRole('owner'), handle(async (req, res) => {
  const entry = await VoucherEntry.findById(req.params.id);
  if (!entry) throw httpError(404, 'Voucher not found');
  if (entry.isCancelled) throw httpError(400, 'This voucher is already cancelled');
  const reason = String(req.body?.reason || '').trim();
  if (!reason) throw httpError(400, 'Please enter a reason for cancelling');
  assertPeriodOpen(await Store.findById(entry.storeId), entry.date, `Entry ${entry.voucherNo}`);

  const undo = async (Model, id, creditField) => {
    const doc = id && await Model.findById(id);
    if (!doc) return;
    doc.paidAmount = round2(Math.max(0, Number(doc.paidAmount || 0) - entry.amount));
    const settled = doc.paidAmount + Number(doc[creditField] || 0);
    doc.paymentStatus = settled >= doc.totals.grandTotal - 0.5 ? 'paid' : (settled > 0 ? 'partial' : 'unpaid');
    await doc.save();
  };
  if (entry.allocations?.length) {
    await undoAllocations({ partyType: entry.voucherType === 'Receipt' ? 'customer' : 'supplier', partyId: entry.partyId, allocations: entry.allocations, kind: 'pay' });
    entry.onAccount = 0;
  } else {
    // vouchers made before bill-wise allocation was recorded
    if (entry.voucherType === 'Receipt') await undo(Invoice, entry.linkedInvoiceId, 'creditedAmount');
    if (entry.voucherType === 'Payment') await undo(PurchaseBill, entry.linkedPurchaseId, 'debitedAmount');
  }
  entry.onAccount = 0;

  entry.isCancelled = true;
  entry.cancelledAt = new Date();
  entry.cancelReason = reason;
  const wasSynced = Boolean(entry.tally?.syncedAt) || entry.tally?.status === 'synced';
  entry.tally.status = wasSynced ? 'pending' : 'skipped';
  entry.tally.action = wasSynced ? 'Cancel' : entry.tally.action;
  entry.tally.error = '';
  await entry.save();
  await recordAudit({ storeId: entry.storeId, actor: req.actor, action: 'voucher.cancel', entityType: 'VoucherEntry', entityId: entry._id, summary: `Cancelled ${entry.voucherNo} (₹${entry.amount}): ${reason}` });
  res.json(entry);
}));

router.post('/:id/retry', requireRole('owner', 'ca'), handle(async (req, res) => {
  const entry = await VoucherEntry.findByIdAndUpdate(req.params.id, { $set: { 'tally.status': 'pending', 'tally.error': '' } }, { new: true });
  if (!entry) throw httpError(404, 'Voucher not found');
  res.json(entry);
}));

module.exports = router;
module.exports.createVoucher = createVoucher;
module.exports.MODES = MODES;
