const express = require('express');
const { unitCost, stockValue } = require('../utils/cost');
const mongoose = require('mongoose');
const router = express.Router();
const { StockTransaction, Product } = require('../models');
const { handle, httpError, escapeRegex, dateRangeFilter, parseLocalDate, round2 } = require('../utils/http');

// GET stock movements (Transaction Ledger)
router.get('/ledger', handle(async (req, res) => {
  const { storeId, search, type, from, to, productId } = req.query;
  if (!storeId) throw httpError(400, 'storeId is required');
  const query = { storeId };
  if (type && type !== 'all') query.type = type;
  if (productId) query.productId = productId;
  if (search) {
    const rx = { $regex: escapeRegex(search), $options: 'i' };
    query.$or = [{ medicineName: rx }, { batchNo: rx }, { reference: rx }, { note: rx }];
  }
  const range = dateRangeFilter(from, to);
  if (range) query.date = range;
  const transactions = await StockTransaction.find(query).sort({ date: -1, createdAt: -1 }).limit(5000);
  res.json(transactions);
}));

/**
 * Per-item Opening / Inward / Outward / Closing for a period, worked backwards from today's stock:
 *   closing(to)  = current stock - movements after `to`
 *   opening(from) = closing - inward + outward (within the period)
 */
async function periodSummary(storeId, from, to) {
  const products = await Product.find({ storeId }).sort({ name: 1 });
  const fromDate = from ? parseLocalDate(from) : null;
  const toDate = to ? parseLocalDate(to) : null;
  if (toDate) toDate.setHours(23, 59, 59, 999);

  const movements = await StockTransaction.aggregate([
    { $match: { storeId: new mongoose.Types.ObjectId(String(storeId)), productId: { $ne: null }, bucket: { $ne: 'damaged' } } },
    {
      $group: {
        _id: '$productId',
        inPeriodIn: { $sum: { $cond: [{ $and: [{ $gt: ['$qtyChange', 0] }, inRange(fromDate, toDate)] }, '$qtyChange', 0] } },
        inPeriodOut: { $sum: { $cond: [{ $and: [{ $lt: ['$qtyChange', 0] }, inRange(fromDate, toDate)] }, '$qtyChange', 0] } },
        afterPeriod: { $sum: { $cond: [toDate ? { $gt: ['$date', toDate] } : false, '$qtyChange', 0] } }
      }
    }
  ]);
  const byId = new Map(movements.map(m => [String(m._id), m]));

  const rows = products.map(p => {
    const m = byId.get(String(p._id)) || { inPeriodIn: 0, inPeriodOut: 0, afterPeriod: 0 };
    const closing = round2(Number(p.currentStock || 0) - m.afterPeriod);
    const inward = round2(m.inPeriodIn);
    const outward = round2(Math.abs(m.inPeriodOut));
    return {
      productId: p._id,
      name: p.name,
      unit: p.unit,
      status: p.status,
      batchNo: p.batchNo,
      opening: round2(closing - inward + outward),
      inward,
      outward,
      closing,
      damaged: round2(p.damagedStock || 0), // expiry / breakage stock, not part of closing
      // at real cost (net of free goods / scheme), batch-wise average for today's stock
      value: round2(closing * (Number(p.currentStock) > 0 ? stockValue(p) / Number(p.currentStock) : unitCost(p)))
    };
  });

  const totals = rows.reduce((t, r) => {
    t.totalOpening += r.opening;
    t.totalInward += r.inward;
    t.totalOutward += r.outward;
    t.totalClosing += r.closing;
    t.totalValue += r.value;
    return t;
  }, { totalOpening: 0, totalInward: 0, totalOutward: 0, totalClosing: 0, totalValue: 0 });
  for (const k of Object.keys(totals)) totals[k] = round2(totals[k]);
  return { ...totals, rows };
}

function inRange(fromDate, toDate) {
  const conds = [];
  if (fromDate) conds.push({ $gte: ['$date', fromDate] });
  if (toDate) conds.push({ $lte: ['$date', toDate] });
  if (!conds.length) return true;
  return conds.length === 1 ? conds[0] : { $and: conds };
}

// GET Stock Summary (period-wise per item + totals)
router.get('/summary', handle(async (req, res) => {
  const { storeId, from, to } = req.query;
  if (!storeId) throw httpError(400, 'storeId is required');
  const summary = await periodSummary(storeId, from, to);
  if (req.actor?.role === 'salesperson') {
    delete summary.totalValue;
    summary.rows = summary.rows.map(({ value, ...r }) => r);
  }
  res.json(summary);
}));

// The old quick "purchase entry" (no batches / GST / Tally) was replaced by Purchase Bills
router.post('/purchase-entry', (req, res) => {
  res.status(410).json({ error: 'Quick purchase entry was removed. Please use Purchase Bills so batches, GST and Tally stay correct.' });
});

module.exports = router;
module.exports.periodSummary = periodSummary;
