const express = require('express');
const router = express.Router();
const { Store, VoucherEntry, Invoice, PurchaseBill, Counter } = require('../models');
const { getFinancialYear, formatInvoiceNumber, round2 } = require('../../shared/gst');
const { requireRole, recordAudit } = require('../middleware/rbac');
const { handle, httpError, documentDate, dateRangeFilter } = require('../utils/http');

const MODES = ['cash', 'upi', 'card', 'bank', 'cheque'];

// GET all receipts, payments, and expenses
router.get('/', handle(async (req, res) => {
  const { storeId, voucherType, from, to } = req.query;
  const query = {};
  if (storeId) query.storeId = storeId;
  if (voucherType) query.voucherType = voucherType;
  const range = dateRangeFilter(from, to);
  if (range) query.date = range;
  res.json(await VoucherEntry.find(query).sort({ date: -1, createdAt: -1 }));
}));

function balanceOf(doc, creditField) {
  return round2(Number(doc.totals?.grandTotal || 0) - Number(doc.paidAmount || 0) - Number(doc[creditField] || 0));
}

// POST create a Receipt (from customer), Payment (to supplier), or Expense (petty cash)
router.post('/', requireRole('owner'), handle(async (req, res) => {
  const { storeId, voucherType, date, partyId, ledgerName, referenceNo, narration, linkedInvoiceId, linkedPurchaseId } = req.body;
  let partyName = String(req.body.partyName || '').trim();
  if (!storeId) throw httpError(400, 'storeId is required');
  if (!['Receipt', 'Payment', 'Expense'].includes(voucherType)) throw httpError(400, 'voucherType must be Receipt, Payment, or Expense');
  const amount = round2(Number(req.body.amount || 0));
  if (!(amount > 0)) throw httpError(400, 'Amount must be greater than 0');
  const paymentMode = MODES.includes(req.body.paymentMode) ? req.body.paymentMode : 'cash';

  const store = await Store.findById(storeId);
  if (!store) throw httpError(404, 'Store not found');

  // Validate the linked bill BEFORE writing anything
  let invoice = null;
  let purchase = null;
  if (voucherType === 'Receipt' && linkedInvoiceId) {
    invoice = await Invoice.findOne({ _id: linkedInvoiceId, storeId });
    if (!invoice) throw httpError(404, 'Linked invoice not found');
    if (invoice.isCancelled) throw httpError(400, `Invoice ${invoice.invoiceNo} is cancelled`);
    const balance = balanceOf(invoice, 'creditedAmount');
    if (amount > balance + 0.5) throw httpError(400, `Amount ₹${amount} is more than the balance due ₹${balance} on ${invoice.invoiceNo}`);
    partyName = invoice.customerName;
  }
  if (voucherType === 'Payment' && linkedPurchaseId) {
    purchase = await PurchaseBill.findOne({ _id: linkedPurchaseId, storeId });
    if (!purchase) throw httpError(404, 'Linked purchase bill not found');
    const balance = balanceOf(purchase, 'debitedAmount');
    if (amount > balance + 0.5) throw httpError(400, `Amount ₹${amount} is more than the balance payable ₹${balance} on ${purchase.billNo}`);
    partyName = purchase.supplierName;
  }
  if (voucherType !== 'Expense' && !partyName) throw httpError(400, 'Party name is required');

  const vDate = documentDate(date);
  const financialYear = getFinancialYear(vDate);
  const prefix = voucherType === 'Receipt' ? 'REC' : voucherType === 'Payment' ? 'PAY' : 'EXP';
  const counter = await Counter.findOneAndUpdate(
    { storeId, financialYear: `${prefix}-${financialYear}` },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );

  const entry = new VoucherEntry({
    storeId,
    voucherNo: formatInvoiceNumber(prefix, financialYear, counter.seq),
    voucherType,
    financialYear,
    date: vDate,
    partyName: partyName || ledgerName || 'Indirect Expenses',
    partyId: partyId || undefined,
    ledgerName: ledgerName || partyName || 'Indirect Expenses',
    paymentMode,
    referenceNo: referenceNo || '',
    narration: narration || `${voucherType} entry`,
    amount,
    linkedInvoiceId: invoice?._id,
    linkedPurchaseId: purchase?._id,
    tally: { status: 'pending', attempts: 0 }
  });
  entry.tally.remoteId = `crm-vch-${entry._id.toString()}`;

  try {
    await entry.save();
    if (invoice) {
      invoice.paidAmount = round2(Math.min(invoice.totals.grandTotal, Number(invoice.paidAmount || 0) + amount));
      const settled = invoice.paidAmount + Number(invoice.creditedAmount || 0);
      invoice.paymentStatus = settled >= invoice.totals.grandTotal - 0.5 ? 'paid' : 'partial';
      await invoice.save();
    }
    if (purchase) {
      purchase.paidAmount = round2(Math.min(purchase.totals.grandTotal, Number(purchase.paidAmount || 0) + amount));
      const settled = purchase.paidAmount + Number(purchase.debitedAmount || 0);
      purchase.paymentStatus = settled >= purchase.totals.grandTotal - 0.5 ? 'paid' : 'partial';
      await purchase.save();
    }
  } catch (err) {
    await VoucherEntry.deleteOne({ _id: entry._id }).catch(() => {});
    await Counter.updateOne({ storeId, financialYear: `${prefix}-${financialYear}`, seq: counter.seq }, { $inc: { seq: -1 } }).catch(() => {});
    throw err;
  }

  await recordAudit({ storeId, actor: req.actor, action: `voucher.${voucherType.toLowerCase()}`, entityType: 'VoucherEntry', entityId: entry._id, summary: `${entry.voucherNo} ${entry.partyName} ₹${amount}` });
  res.status(201).json(entry);
}));

router.post('/:id/retry', requireRole('owner', 'ca'), handle(async (req, res) => {
  const entry = await VoucherEntry.findByIdAndUpdate(req.params.id, { $set: { 'tally.status': 'pending', 'tally.error': '' } }, { new: true });
  if (!entry) throw httpError(404, 'Voucher not found');
  res.json(entry);
}));

module.exports = router;
