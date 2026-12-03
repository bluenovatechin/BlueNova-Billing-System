const express = require('express');
const router = express.Router();
const { Invoice, PurchaseBill, ReturnNote, Product, Customer, Supplier, VoucherEntry } = require('../models');
const { requireRole } = require('../middleware/rbac');
const { handle, dateRangeFilter, round2, httpError, escapeRegex } = require('../utils/http');
const { parseExpirySortable } = require('../../shared/batchFefo');
const { unitCost: costOf } = require('../utils/cost');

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
  const invoices = await Invoice.find({ storeId, isCancelled: false }).sort({ date: -1 }).lean();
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
      customerId: inv.customerId,
      customerPhone: inv.customerPhone,
      grandTotal: total,
      paidAmount: paid,
      creditedAmount: credited,
      balance,
      daysOverdue
    });
  }

  const purchases = await PurchaseBill.find({ storeId, isCancelled: { $ne: true } }).sort({ date: -1 });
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
      supplierId: pur.supplierId,
      grandTotal: total,
      paidAmount: paid,
      debitedAmount: debited,
      balance
    });
  }

  // Balances brought over from the old software, shown as one "Opening" row per party
  for (const c of await Customer.find({ storeId, $expr: { $gt: ['$openingBalance', { $add: ['$openingPaid', 0.5] }] } })) {
    const balance = round2(c.openingBalance - (c.openingPaid || 0));
    const daysOverdue = Math.max(0, Math.floor((now - new Date(c.createdAt)) / 86400000));
    aging[daysOverdue <= 30 ? 'days30' : daysOverdue <= 60 ? 'days60' : 'days90Plus'] += balance;
    receivables.push({ _id: `opening-${c._id}`, isOpening: true, invoiceNo: 'OPENING', date: c.createdAt, customerName: c.name, customerId: c._id, customerPhone: c.phone, grandTotal: c.openingBalance, paidAmount: c.openingPaid || 0, creditedAmount: 0, balance, daysOverdue });
  }
  for (const sp of await Supplier.find({ storeId, $expr: { $gt: ['$openingBalance', { $add: ['$openingPaid', 0.5] }] } })) {
    payables.push({ _id: `opening-${sp._id}`, isOpening: true, billNo: 'OPENING', supplierBillNo: '', date: sp.createdAt, supplierName: sp.name, supplierId: sp._id, grandTotal: sp.openingBalance, paidAmount: sp.openingPaid || 0, debitedAmount: 0, balance: round2(sp.openingBalance - (sp.openingPaid || 0)) });
  }
  // Advances: received / paid but not yet adjusted against any bill
  const adv = async (Model, extra) => round2((await Model.find({ storeId, isCancelled: { $ne: true }, onAccount: { $gt: 0.005 }, ...extra })).reduce((t, d) => t + Number(d.onAccount || 0), 0));
  const advances = {
    customers: round2(await adv(VoucherEntry, { voucherType: 'Receipt' }) + await adv(ReturnNote, { noteType: 'credit_note' })),
    suppliers: round2(await adv(VoucherEntry, { voucherType: 'Payment' }) + await adv(ReturnNote, { noteType: 'debit_note' }))
  };

  for (const k of Object.keys(aging)) aging[k] = round2(aging[k]);
  res.json({
    totalReceivable: round2(receivables.reduce((s, r) => s + r.balance, 0) - advances.customers),
    totalPayable: round2(payables.reduce((s, p) => s + p.balance, 0) - advances.suppliers),
    advances,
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
    PurchaseBill.find({ ...filter, isCancelled: { $ne: true } }),
    ReturnNote.find({ ...filter, isCancelled: { $ne: true } })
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
  const products = await Product.find({ storeId: filter.storeId }).lean();
  const catMap = new Map(products.map(p => [p._id.toString(), p.drugCategory || '']));
  const invoices = await Invoice.find(filter).sort({ date: -1 }).lean();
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
  const products = await Product.find({ storeId: filter.storeId }).lean();
  const prodMap = new Map(products.map(p => [p._id.toString(), p]));
  // Real cost per unit (net of free goods and scheme/discount), falling back to the bill rate
  const unitCost = (line) => {
    if (Number(line.unitCost) > 0) return Number(line.unitCost);
    const p = line.productId ? prodMap.get(line.productId.toString()) : null;
    return costOf(p, { batchNo: line.batchAllocations?.[0]?.batchNo || line.batchNo, variantLabel: line.variantLabel });
  };

  const [invoices, creditNotes, writeOffs, expenses] = await Promise.all([
    Invoice.find({ ...filter, isCancelled: false }).lean(),
    ReturnNote.find({ ...filter, noteType: 'credit_note', isCancelled: { $ne: true } }).lean(),
    ReturnNote.find({ ...filter, noteType: 'expiry_writeoff', isCancelled: { $ne: true } }).lean(),
    VoucherEntry.find({ ...filter, voucherType: 'Expense', isCancelled: { $ne: true } }).lean()
  ]);
  const itemStats = new Map();
  let grossRevenue = 0;
  let returnsRevenue = 0;
  let totalRevenue = 0;
  let totalCost = 0;
  let writeOffLoss = 0;

  const bump = (line, sign) => {
    const lineTaxable = Number(line.taxable || 0);
    const revenue = sign * lineTaxable;
    const unitsOut = sign * (Number(line.qty || 0) + Number(line.free || 0));
    const cost = unitCost(line) * unitsOut;
    if (sign > 0) grossRevenue += lineTaxable;
    else returnsRevenue += lineTaxable;
    totalRevenue += revenue;
    totalCost += cost;
    const prev = itemStats.get(line.name) || { name: line.name, soldQty: 0, returnedQty: 0, returnedValue: 0, freeQty: 0, revenue: 0, cost: 0, profit: 0, missingCost: false };
    if (sign > 0) {
      prev.soldQty += Number(line.qty || 0);
      prev.freeQty += Number(line.free || 0);
    } else {
      prev.returnedQty += Number(line.qty || 0);
      prev.returnedValue += lineTaxable;
    }
    prev.revenue += revenue;
    prev.cost += cost;
    prev.profit = prev.revenue - prev.cost;
    if (!unitCost(line)) prev.missingCost = true;
    itemStats.set(line.name, prev);
  };
  for (const inv of invoices) for (const line of inv.lines || []) bump(line, 1);
  for (const n of creditNotes) for (const line of n.lines || []) bump(line, -1);
  for (const w of writeOffs) {
    for (const line of w.lines || []) {
      const c = unitCost(line) || Number(line.rate || 0);
      writeOffLoss += c * Number(line.qty || 0);
    }
  }
  const totalExpenses = expenses.reduce((s, e) => s + Number(e.amount || 0), 0);

  const items = [...itemStats.values()].map(it => ({
    ...it,
    returnedValue: round2(it.returnedValue),
    revenue: round2(it.revenue),
    cost: round2(it.cost),
    profit: round2(it.profit),
    marginPercent: it.revenue > 0 ? Math.round((it.profit / it.revenue) * 1000) / 10 : 0
  })).sort((a, b) => b.profit - a.profit);

  const grossProfit = totalRevenue - totalCost;
  const netProfit = grossProfit - writeOffLoss - totalExpenses;

  res.json({
    grossRevenue: round2(grossRevenue),
    returnsRevenue: round2(returnsRevenue),
    totalRevenue: round2(totalRevenue),
    totalCost: round2(totalCost),
    totalProfit: round2(grossProfit),
    writeOffLoss: round2(writeOffLoss),
    totalExpenses: round2(totalExpenses),
    netProfit: round2(netProfit),
    overallMarginPercent: totalRevenue > 0 ? Math.round((grossProfit / totalRevenue) * 1000) / 10 : 0,
    itemsWithoutCost: items.filter(i => i.missingCost).length,
    items
  });
}));

// GET Low-stock reorder list grouped by manufacturer / brand
router.get('/reorder', OWNER_CA, handle(async (req, res) => {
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

/**
 * Expiry report: batches already expired or expiring within `months`, plus everything in
 * expiry / breakage stock, with the company and the supplier it came from (what to send back to whom).
 */
router.get('/expiry', OWNER_CA, handle(async (req, res) => {
  const { storeId } = req.query;
  if (!storeId) throw httpError(400, 'storeId is required');
  const months = Math.max(0, Math.min(24, Number(req.query.months ?? 3)));
  const now = new Date();
  const thisYm = now.getFullYear() * 100 + now.getMonth() + 1;
  const limit = new Date(now.getFullYear(), now.getMonth() + months, 1);
  const limitYm = limit.getFullYear() * 100 + limit.getMonth() + 1;
  const monthsLeft = (ym) => (Math.floor(ym / 100) - now.getFullYear()) * 12 + (ym % 100) - (now.getMonth() + 1);

  const products = await Product.find({ storeId, $or: [{ 'batches.qty': { $gt: 0 } }, { damagedStock: { $gt: 0 } }] });
  // Last supplier of each item + batch (from purchase bills)
  const purchases = await PurchaseBill.find({ storeId, isCancelled: { $ne: true } }).sort({ date: 1 }).select('supplierName supplierId date billNo lines.productId lines.batchNo');
  const supplierOf = new Map();
  for (const pb of purchases) {
    for (const l of pb.lines || []) {
      if (!l.productId) continue;
      const v = { supplierName: pb.supplierName, supplierId: pb.supplierId, billNo: pb.billNo };
      supplierOf.set(`${l.productId}|${String(l.batchNo || '').toUpperCase()}`, v);
      supplierOf.set(`${l.productId}|`, v);
    }
  }
  const rows = [];
  for (const p of products) {
    const company = p.manufacturer || p.mfg || '';
    const push = (b, kind) => {
      const ym = parseExpirySortable(b.expiryDate);
      const sup = supplierOf.get(`${p._id}|${String(b.batchNo || '').toUpperCase()}`) || supplierOf.get(`${p._id}|`) || {};
      const rate = Number(b.purchaseRate || p.purchaseRate || 0);
      rows.push({
        productId: p._id,
        name: p.name,
        packSize: p.packSize || p.pack || '',
        company,
        supplierName: sup.supplierName || '',
        supplierId: sup.supplierId || null,
        batchNo: b.batchNo,
        expiryDate: b.expiryDate || '',
        monthsLeft: ym === 999912 ? null : monthsLeft(ym),
        stock: kind,
        status: kind === 'damaged' ? 'In expiry stock' : (ym < thisYm ? 'Expired' : 'Expiring'),
        qty: round2(b.qty),
        mrp: Number(b.mrp || p.mrp || 0),
        purchaseRate: rate,
        gstRate: p.gstRate,
        value: round2(Number(b.qty) * rate)
      });
    };
    for (const b of p.batches || []) {
      if (!(Number(b.qty) > 0) || !b.expiryDate) continue;
      if (parseExpirySortable(b.expiryDate) < limitYm) push(b, 'saleable');
    }
    for (const b of p.damagedBatches || []) if (Number(b.qty) > 0) push(b, 'damaged');
  }
  rows.sort((a, b) => a.company.localeCompare(b.company) || a.name.localeCompare(b.name) || String(a.expiryDate).localeCompare(String(b.expiryDate)));
  const sum = (f) => round2(rows.filter(f).reduce((t, r) => t + r.value, 0));
  res.json({
    months,
    rows,
    totals: {
      expired: sum(r => r.status === 'Expired'),
      expiring: sum(r => r.status === 'Expiring'),
      damaged: sum(r => r.stock === 'damaged')
    }
  });
}));

// GET Sales / Purchase Tax Register (Datewise) as a print-ready Excel file — like the register CAs know
const { salesRegister, purchaseRegister } = require('../services/registerExport');
router.get('/register/:kind.xlsx', OWNER_CA, handle(async (req, res) => {
  const { storeId, from, to } = req.query;
  if (!storeId) throw httpError(400, 'storeId is required');
  const make = req.params.kind === 'sales' ? salesRegister : req.params.kind === 'purchase' ? purchaseRegister : null;
  if (!make) throw httpError(404, 'Unknown register');
  const { wb, name } = await make({ storeId, from, to });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.end(Buffer.from(await wb.xlsx.writeBuffer()));
}));

// GET Audit / Year-end pack: every register in one Excel file (any period, years back)
router.get('/audit-pack.xlsx', OWNER_CA, handle(async (req, res) => {
  const { storeId, from, to } = req.query;
  if (!storeId) throw httpError(400, 'storeId is required');
  const { wb, name } = await require('../services/auditPack').auditPack({ storeId, from, to, actorName: req.actor?.name });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.end(Buffer.from(await wb.xlsx.writeBuffer()));
}));

// GET Batch trace: for one batch number — which supplier it came from, which customers bought it, returns, and stock left.
// Used for a drug recall or an inspector's question ("who did you sell batch X to?").
router.get('/batch-trace', OWNER_CA, handle(async (req, res) => {
  const { storeId } = req.query;
  const batch = String(req.query.batch || '').trim().toUpperCase();
  if (!storeId) throw httpError(400, 'storeId is required');
  if (!batch) throw httpError(400, 'Enter a batch number');
  const rx = new RegExp(`^${escapeRegex(batch)}$`, 'i');
  const item = String(req.query.item || '').trim().toLowerCase();
  const itemOk = (name) => !item || String(name || '').toLowerCase().includes(item);
  const [purchases, invoices, notes, products] = await Promise.all([
    PurchaseBill.find({ storeId, 'lines.batchNo': rx }).sort({ date: 1 }),
    Invoice.find({ storeId, $or: [{ 'lines.batchNo': rx }, { 'lines.batchAllocations.batchNo': rx }] }).sort({ date: 1 }),
    ReturnNote.find({ storeId, 'lines.batchNo': rx }).sort({ date: 1 }),
    Product.find({ storeId, $or: [{ 'batches.batchNo': rx }, { 'damagedBatches.batchNo': rx }] })
  ]);
  const inRows = [];
  for (const b of purchases) for (const l of b.lines || []) {
    if (!rx.test(l.batchNo || '') || !itemOk(l.name)) continue;
    inRows.push({ date: b.date, docNo: b.billNo, supplierBillNo: b.supplierBillNo, party: b.supplierName, gstin: b.supplierGstin || '', item: l.name, expiry: l.expiryDate, qty: Number(l.qty || 0), free: Number(l.free || 0), rate: l.rate, cancelled: b.isCancelled });
  }
  const outRows = [];
  for (const inv of invoices) for (const l of inv.lines || []) {
    if (!itemOk(l.name)) continue;
    const allocs = (l.batchAllocations || []).filter(a => rx.test(a.batchNo || ''));
    const qty = allocs.length ? allocs.reduce((s, a) => s + Number(a.qty || 0), 0) : (rx.test(l.batchNo || '') ? Number(l.qty || 0) + Number(l.free || 0) : 0);
    if (!qty) continue;
    outRows.push({ date: inv.date, docNo: inv.invoiceNo, party: inv.customerName, phone: inv.customerPhone || '', dl: inv.customerDlNumber || '', address: inv.customerAddress || '', item: l.name, qty, cancelled: inv.isCancelled });
  }
  const retRows = [];
  for (const n of notes) for (const l of n.lines || []) {
    if (!rx.test(l.batchNo || '') || !itemOk(l.name)) continue;
    retRows.push({ date: n.date, docNo: n.noteNo, type: n.noteType, party: n.partyName, item: l.name, qty: Number(l.qty || 0), reason: n.reason, cancelled: n.isCancelled });
  }
  const stock = [];
  for (const p of products) {
    if (!itemOk(p.name)) continue;
    const s1 = (p.batches || []).filter(b => rx.test(b.batchNo)).reduce((s, b) => s + Number(b.qty || 0), 0);
    const s2 = (p.damagedBatches || []).filter(b => rx.test(b.batchNo)).reduce((s, b) => s + Number(b.qty || 0), 0);
    const exp = [...(p.batches || []), ...(p.damagedBatches || [])].find(b => rx.test(b.batchNo))?.expiryDate || '';
    stock.push({ item: p.name, manufacturer: p.manufacturer || '', expiry: exp, saleable: s1, expiryStock: s2 });
  }
  res.json({ batch, purchases: inRows, sales: outRows, returns: retRows, stock });
}));

// GET Staff Activity report (bills, collections, cancellations per staff member)
router.get('/staff-activity', OWNER_CA, handle(async (req, res) => {
  const filter = baseFilter(req);
  const [invoices, vouchers, returns] = await Promise.all([
    Invoice.find(filter).lean(),
    VoucherEntry.find({ ...filter, voucherType: 'Receipt', isCancelled: { $ne: true } }).lean(),
    ReturnNote.find({ ...filter, isCancelled: { $ne: true } }).lean()
  ]);

  const map = new Map();
  const rowOf = (name, role) => {
    const k = name || 'Owner';
    if (!map.has(k)) map.set(k, { name: k, role: role || 'owner', bills: 0, cancelled: 0, salesTotal: 0, collected: 0, returnsCount: 0 });
    return map.get(k);
  };

  for (const inv of invoices) {
    const r = rowOf(inv.createdBy || 'Owner', inv.createdByRole);
    if (inv.isCancelled) { r.cancelled += 1; continue; }
    r.bills += 1;
    r.salesTotal += Number(inv.totals?.grandTotal || 0);
    const paid = Number(inv.paidAmount) > 0
      ? Number(inv.paidAmount)
      : (['cash', 'upi', 'card'].includes(inv.paymentMode) ? Number(inv.totals?.grandTotal || 0) : 0);
    r.collected += paid;
  }
  for (const v of vouchers) {
    if (v.linkedInvoiceId) continue; // instant/partial invoice receipts already counted above; count standalone receipts
    const r = rowOf(v.createdBy || 'Owner', 'staff');
    r.collected += Number(v.amount || 0);
  }
  for (const n of returns) {
    const r = rowOf(n.createdBy || 'Owner', 'staff');
    r.returnsCount += 1;
  }

  const rows = [...map.values()].map(r => ({
    ...r,
    salesTotal: round2(r.salesTotal),
    collected: round2(r.collected)
  })).sort((a, b) => b.salesTotal - a.salesTotal);

  res.json({ rows });
}));

// GET Payment Collections breakdown by method & date
router.get('/collections', OWNER_CA, handle(async (req, res) => {
  const filter = baseFilter(req);
  const [invoices, receipts] = await Promise.all([
    Invoice.find({ ...filter, isCancelled: false }),
    VoucherEntry.find({ ...filter, voucherType: 'Receipt', isCancelled: { $ne: true } })
  ]);

  const byMethod = {};
  const rows = [];
  for (const inv of invoices) {
    const amt = Number(inv.paidAmount) > 0
      ? Number(inv.paidAmount)
      : (['cash', 'upi', 'card'].includes(inv.paymentMode) ? Number(inv.totals?.grandTotal || 0) : 0);
    if (!(amt > 0)) continue;
    const m = (inv.paymentMode || 'cash').toLowerCase();
    byMethod[m] = round2((byMethod[m] || 0) + amt);
    rows.push({ date: inv.date, ref: inv.invoiceNo, party: inv.customerName, method: m, amount: round2(amt), kind: 'Sale checkout' });
  }
  for (const r of receipts) {
    if (r.linkedInvoiceId) continue;
    const m = (r.paymentMode || 'cash').toLowerCase();
    byMethod[m] = round2((byMethod[m] || 0) + Number(r.amount || 0));
    rows.push({ date: r.date, ref: r.voucherNo, party: r.partyName, method: m, amount: round2(r.amount), kind: 'Receipt voucher' });
  }
  rows.sort((a, b) => new Date(b.date) - new Date(a.date));
  const total = round2(Object.values(byMethod).reduce((s, v) => s + v, 0));
  res.json({ total, byMethod, rows });
}));

module.exports = router;
