const express = require('express');
const router = express.Router();
const { Invoice, PurchaseBill, ReturnNote, Product } = require('../models');
const { requireRole } = require('../middleware/rbac');
const { handle, dateRangeFilter, round2, httpError } = require('../utils/http');

const OWNER_CA = requireRole('owner', 'ca');
// Inter-state B2C invoices above this value are reported invoice-wise (B2CL) in GSTR-1
const B2CL_LIMIT = 100000;

function baseFilter(req) {
  const { storeId, from, to } = req.query;
  if (!storeId) throw httpError(400, 'storeId is required');
  const filter = { storeId };
  const range = dateRangeFilter(from, to);
  if (range) filter.date = range;
  return filter;
}

function invoicePaid(inv) {
  // Invoices created before paidAmount existed: instant-mode bills were fully paid
  if (Number(inv.paidAmount || 0) > 0) return Number(inv.paidAmount);
  return ['cash', 'upi', 'card'].includes(inv.paymentMode) ? Number(inv.totals?.grandTotal || 0) : 0;
}

// GET Customer Receivables (Outstanding & Aging) + Supplier Payables
router.get('/outstanding', OWNER_CA, handle(async (req, res) => {
  const { storeId } = req.query;
  if (!storeId) throw httpError(400, 'storeId is required');
  const invoices = await Invoice.find({ storeId, isCancelled: false }).sort({ date: -1 });
  const now = new Date();
  const receivables = [];
  const aging = { current: 0, days30: 0, days60: 0, days90Plus: 0 };

  for (const inv of invoices) {
    const total = Number(inv.totals?.grandTotal || 0);
    const paid = invoicePaid(inv);
    const credited = Number(inv.creditedAmount || 0);
    const balance = round2(total - paid - credited);
    if (balance <= 0.5) continue;

    const refDate = inv.dueDate ? new Date(inv.dueDate) : new Date(inv.date);
    const daysOverdue = Math.max(0, Math.floor((now - refDate) / 86400000));
    if (daysOverdue === 0) aging.current += balance;
    else if (daysOverdue <= 30) aging.days30 += balance;
    else if (daysOverdue <= 60) aging.days60 += balance;
    else aging.days90Plus += balance;

    receivables.push({
      _id: inv._id,
      invoiceNo: inv.invoiceNo,
      date: inv.date,
      dueDate: inv.dueDate,
      customerName: inv.customerName,
      customerPhone: inv.customerPhone,
      grandTotal: total,
      paidAmount: paid,
      creditedAmount: credited,
      balance,
      daysOverdue
    });
  }

  const purchases = await PurchaseBill.find({ storeId }).sort({ date: -1 });
  const payables = [];
  for (const pur of purchases) {
    const total = Number(pur.totals?.grandTotal || 0);
    const paid = Number(pur.paidAmount || 0);
    const debited = Number(pur.debitedAmount || 0);
    const balance = round2(total - paid - debited);
    if (balance <= 0.5) continue;
    payables.push({
      _id: pur._id,
      billNo: pur.billNo,
      supplierBillNo: pur.supplierBillNo,
      date: pur.date,
      dueDate: pur.dueDate,
      supplierName: pur.supplierName,
      grandTotal: total,
      paidAmount: paid,
      debitedAmount: debited,
      balance
    });
  }

  for (const k of Object.keys(aging)) aging[k] = round2(aging[k]);
  res.json({
    totalReceivable: round2(receivables.reduce((s, r) => s + r.balance, 0)),
    totalPayable: round2(payables.reduce((s, p) => s + p.balance, 0)),
    aging,
    receivables,
    payables
  });
}));

const emptyTax = () => ({ taxable: 0, cgst: 0, sgst: 0, igst: 0 });
function addTax(acc, t, sign = 1) {
  acc.taxable += sign * Number(t?.taxable || 0);
  acc.cgst += sign * Number(t?.cgst || 0);
  acc.sgst += sign * Number(t?.sgst || 0);
  acc.igst += sign * Number(t?.igst || 0);
  return acc;
}
function roundTax(t) {
  const out = {};
  for (const k of Object.keys(t)) out[k] = typeof t[k] === 'number' ? round2(t[k]) : t[k];
  return out;
}

// GET GSTR-1 / GSTR-3B summary, HSN summary, rate-wise summary and documents issued
router.get('/gst', OWNER_CA, handle(async (req, res) => {
  const filter = baseFilter(req);
  const [allInvoices, purchases, returns] = await Promise.all([
    Invoice.find(filter).sort({ date: 1, invoiceNo: 1 }),
    PurchaseBill.find(filter),
    ReturnNote.find(filter)
  ]);
  const invoices = allInvoices.filter(i => !i.isCancelled);
  const creditNotes = returns.filter(r => r.noteType === 'credit_note');
  const debitNotes = returns.filter(r => r.noteType === 'debit_note');
  const writeOffs = returns.filter(r => r.noteType === 'expiry_writeoff');

  const hsnMap = new Map();
  const rateMap = new Map();
  const b2b = [];
  const b2cl = [];
  const b2cs = [];
  const grossOutward = { ...emptyTax(), total: 0 };

  const addLines = (lines, sign) => {
    for (const line of lines || []) {
      const hsnKey = `${line.hsn || 'NA'}|${line.gstRate}`;
      const h = hsnMap.get(hsnKey) || { hsn: line.hsn || '', gstRate: line.gstRate, unit: line.unit || '', qty: 0, ...emptyTax() };
      h.qty += sign * Number(line.qty || 0);
      addTax(h, line, sign);
      hsnMap.set(hsnKey, h);
      const r = rateMap.get(line.gstRate) || { gstRate: line.gstRate, ...emptyTax() };
      addTax(r, line, sign);
      rateMap.set(line.gstRate, r);
    }
  };

  for (const inv of invoices) {
    addTax(grossOutward, inv.totals);
    grossOutward.total += Number(inv.totals?.grandTotal || 0);
    const row = {
      invoiceNo: inv.invoiceNo,
      date: inv.date,
      customerName: inv.customerName,
      gstin: inv.customerGstin || '',
      state: inv.customerState,
      isInterState: inv.isInterState,
      taxable: inv.totals?.taxable || 0,
      cgst: inv.totals?.cgst || 0,
      sgst: inv.totals?.sgst || 0,
      igst: inv.totals?.igst || 0,
      grandTotal: inv.totals?.grandTotal || 0
    };
    if (inv.customerGstin) b2b.push(row);
    else if (inv.isInterState && row.grandTotal > B2CL_LIMIT) b2cl.push(row);
    else b2cs.push(row);
    addLines(inv.lines, 1);
  }

  const creditNoteTax = creditNotes.reduce((acc, n) => addTax(acc, n.totals), emptyTax());
  for (const n of creditNotes) addLines(n.lines, -1);

  const outwardTax = addTax(addTax(emptyTax(), grossOutward), creditNoteTax, -1);
  outwardTax.total = grossOutward.total - creditNotes.reduce((s, n) => s + Number(n.totals?.grandTotal || 0), 0);

  // ITC is available only on bills from GST-registered suppliers
  const eligible = purchases.filter(p => p.supplierGstin);
  const ineligible = purchases.filter(p => !p.supplierGstin);
  const grossItc = eligible.reduce((acc, p) => addTax(acc, p.totals), emptyTax());
  const debitNoteTax = debitNotes.filter(d => d.partyGstin).reduce((acc, n) => addTax(acc, n.totals), emptyTax());
  // Goods destroyed / written off: ITC taken on them must be reversed (CGST Act s.17(5)(h))
  const itcReversal = writeOffs.reduce((acc, n) => addTax(acc, n.totals), emptyTax());
  const inputTaxCredit = addTax(addTax(addTax(emptyTax(), grossItc), debitNoteTax, -1), itcReversal, -1);

  const numbers = allInvoices.map(i => i.invoiceNo);
  res.json({
    outwardTax: roundTax(outwardTax),
    grossOutward: roundTax(grossOutward),
    creditNoteTax: roundTax(creditNoteTax),
    inputTaxCredit: roundTax(inputTaxCredit),
    grossItc: roundTax(grossItc),
    debitNoteTax: roundTax(debitNoteTax),
    itcReversal: roundTax(itcReversal),
    unregisteredPurchases: { count: ineligible.length, value: round2(ineligible.reduce((s, p) => s + Number(p.totals?.grandTotal || 0), 0)) },
    netGstPayable: {
      cgst: round2(outwardTax.cgst - inputTaxCredit.cgst),
      sgst: round2(outwardTax.sgst - inputTaxCredit.sgst),
      igst: round2(outwardTax.igst - inputTaxCredit.igst)
    },
    b2bCount: b2b.length,
    b2clCount: b2cl.length,
    b2cCount: b2cs.length + b2cl.length,
    b2csCount: b2cs.length,
    b2b,
    b2cl,
    b2c: [...b2cl, ...b2cs],
    creditNotesCount: creditNotes.length,
    debitNotesCount: debitNotes.length,
    writeOffCount: writeOffs.length,
    documentsIssued: {
      from: numbers[0] || '',
      to: numbers[numbers.length - 1] || '',
      total: allInvoices.length,
      cancelled: allInvoices.length - invoices.length
    },
    hsnSummary: [...hsnMap.values()].map(roundTax).sort((a, b) => String(a.hsn).localeCompare(String(b.hsn))),
    rateSummary: [...rateMap.values()].map(roundTax).sort((a, b) => a.gstRate - b.gstRate)
  });
}));

// GET Schedule H / H1 / X register (pharma)
router.get('/schedule-h', OWNER_CA, handle(async (req, res) => {
  const filter = { ...baseFilter(req), isCancelled: false };
  const products = await Product.find({ storeId: filter.storeId });
  const catMap = new Map(products.map(p => [p._id.toString(), p.drugCategory || '']));
  const invoices = await Invoice.find(filter).sort({ date: -1 });
  const rows = [];
  for (const inv of invoices) {
    for (const line of inv.lines || []) {
      const cat = line.drugCategory || (line.productId ? catMap.get(line.productId.toString()) : '') || '';
      if (!/schedule\s*(h|h1|x)\b/i.test(cat)) continue;
      rows.push({
        date: inv.date,
        invoiceNo: inv.invoiceNo,
        buyerName: inv.customerName,
        buyerDlNumber: inv.customerDlNumber || '',
        buyerAddress: inv.customerAddress || '',
        medicineName: line.name,
        drugCategory: cat,
        batchNo: line.batchNo,
        expiryDate: line.expiryDate,
        qty: Number(line.qty || 0) + Number(line.free || 0)
      });
    }
  }
  res.json(rows);
}));

// GET Profit margin & free-scheme analysis (net of sales returns)
router.get('/margins', OWNER_CA, handle(async (req, res) => {
  const filter = baseFilter(req);
  const products = await Product.find({ storeId: filter.storeId });
  const prodMap = new Map(products.map(p => [p._id.toString(), p]));
  const unitCost = (line) => {
    const p = line.productId ? prodMap.get(line.productId.toString()) : null;
    if (!p) return 0;
    const batchNo = line.batchAllocations?.[0]?.batchNo || line.batchNo;
    const batch = batchNo && (p.batches || []).find(b => b.batchNo === batchNo);
    if (batch && Number(batch.purchaseRate) > 0) return Number(batch.purchaseRate);
    if (line.variantLabel && p.variants?.length) {
      const v = p.variants.find(x => [x.size, x.color].filter(Boolean).join(' / ').toLowerCase() === line.variantLabel.toLowerCase());
      if (v && Number(v.purchaseRate) > 0) return Number(v.purchaseRate);
    }
    return Number(p.purchaseRate || 0);
  };

  const [invoices, creditNotes] = await Promise.all([
    Invoice.find({ ...filter, isCancelled: false }),
    ReturnNote.find({ ...filter, noteType: 'credit_note' })
  ]);
  const itemStats = new Map();
  let totalRevenue = 0;
  let totalCost = 0;
  const bump = (line, sign) => {
    const revenue = sign * Number(line.taxable || 0);
    const unitsOut = sign * (Number(line.qty || 0) + Number(line.free || 0));
    const cost = unitCost(line) * unitsOut;
    totalRevenue += revenue;
    totalCost += cost;
    const prev = itemStats.get(line.name) || { name: line.name, soldQty: 0, freeQty: 0, revenue: 0, cost: 0, profit: 0, missingCost: false };
    prev.soldQty += sign * Number(line.qty || 0);
    prev.freeQty += sign * Number(line.free || 0);
    prev.revenue += revenue;
    prev.cost += cost;
    prev.profit = prev.revenue - prev.cost;
    if (!unitCost(line)) prev.missingCost = true;
    itemStats.set(line.name, prev);
  };
  for (const inv of invoices) for (const line of inv.lines || []) bump(line, 1);
  for (const n of creditNotes) for (const line of n.lines || []) bump(line, -1);

  const items = [...itemStats.values()].map(it => ({
    ...it,
    revenue: round2(it.revenue),
    cost: round2(it.cost),
    profit: round2(it.profit),
    marginPercent: it.revenue > 0 ? Math.round((it.profit / it.revenue) * 1000) / 10 : 0
  })).sort((a, b) => b.profit - a.profit);

  res.json({
    totalRevenue: round2(totalRevenue),
    totalCost: round2(totalCost),
    totalProfit: round2(totalRevenue - totalCost),
    overallMarginPercent: totalRevenue > 0 ? Math.round(((totalRevenue - totalCost) / totalRevenue) * 1000) / 10 : 0,
    itemsWithoutCost: items.filter(i => i.missingCost).length,
    items
  });
}));

// GET Low-stock reorder list grouped by manufacturer / brand
router.get('/reorder', handle(async (req, res) => {
  const { storeId } = req.query;
  if (!storeId) throw httpError(400, 'storeId is required');
  const products = await Product.find({ storeId, status: { $ne: 'inactive' } }).sort({ name: 1 });
  const low = products.filter(p => Number(p.currentStock || 0) <= Number(p.minStock || 0));
  const grouped = {};
  for (const p of low) {
    const mfg = p.manufacturer || p.mfg || 'Other / Unspecified';
    const suggested = Math.max(1, Number(p.minStock || 0) * 2 - Number(p.currentStock || 0));
    (grouped[mfg] = grouped[mfg] || []).push({
      _id: p._id,
      name: p.name,
      hsn: p.hsn,
      unit: p.unit,
      currentStock: p.currentStock || 0,
      minStock: p.minStock || 0,
      suggestedOrderQty: suggested,
      purchaseRate: p.purchaseRate || 0,
      estimatedCost: round2(suggested * (p.purchaseRate || 0))
    });
  }
  res.json({ totalItems: low.length, byManufacturer: grouped });
}));

module.exports = router;
