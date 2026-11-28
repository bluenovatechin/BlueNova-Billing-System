/**
 * @file server/services/auditPack.js
 * "Audit / Year-end pack": ONE Excel file with every register a CA, GST officer or drug inspector asks for,
 * for any period (a month, a quarter, a financial year — or several years back).
 *
 * Sheets: Summary · Sales register · Credit notes · GST rate-wise (sales) · Purchase register · Debit notes ·
 * GST rate-wise (ITC) · HSN summary · Document series (GSTR-1 Table 13) · Stock summary · Batch stock ·
 * Schedule H (pharma) · Cash & bank book · Outstanding · Expiry write-offs · Activity log.
 * Everything is read inside the request's business scope, so only this business's records appear.
 */
const ExcelJS = require('exceljs');
const { Store, Invoice, PurchaseBill, ReturnNote, VoucherEntry, Product, AuditLog } = require('../models');
const { dateRangeFilter, httpError, round2 } = require('../utils/http');
const { salesRegister, purchaseRegister, heading, body, INR, dmy } = require('./registerExport');
const { periodSummary } = require('../routes/stockRegister');
const { computeBalances } = require('./accountService');
const { unitCost } = require('../utils/cost');
const { getProfile } = require('../../shared/industry');

const sum = (list, f) => round2(list.reduce((s, x) => s + Number(f(x) || 0), 0));

/** GSTR-1 Table 13: number range, total, cancelled, net issued per document type. */
function seriesRows(label, docs, noField) {
  const byFy = new Map();
  for (const d of docs) {
    const k = d.financialYear || '';
    if (!byFy.has(k)) byFy.set(k, []);
    byFy.get(k).push(d);
  }
  const rows = [];
  for (const [fy, list] of byFy) {
    const nos = list.map(d => d[noField]).sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
    const cancelled = list.filter(d => d.isCancelled).length;
    rows.push([label, fy, nos[0] || '', nos[nos.length - 1] || '', list.length, cancelled, list.length - cancelled]);
  }
  return rows;
}

async function auditPack({ storeId, from, to, actorName }) {
  const store = await Store.findById(storeId);
  if (!store) throw httpError(404, 'Store not found');
  const profile = getProfile(store.businessType);
  const range = dateRangeFilter(from, to);
  const q = { storeId: store._id, ...(range ? { date: range } : {}) };

  const wb = new ExcelJS.Workbook();
  wb.creator = 'BlueNova Billing';
  wb.created = new Date();

  // Summary first (filled in at the end), then the registers
  const summary = wb.addWorksheet('Summary');
  await salesRegister({ storeId: store._id, from, to, wb });
  await purchaseRegister({ storeId: store._id, from, to, wb });

  const [invoices, purchases, notes, vouchers, products] = await Promise.all([
    Invoice.find(q).sort({ date: 1, createdAt: 1 }),
    PurchaseBill.find(q).sort({ date: 1, createdAt: 1 }),
    ReturnNote.find(q).sort({ date: 1, createdAt: 1 }),
    VoucherEntry.find(q).sort({ date: 1, createdAt: 1 }),
    Product.find({ storeId: store._id }).sort({ name: 1 })
  ]);
  const liveInv = invoices.filter(i => !i.isCancelled);
  const livePur = purchases.filter(p => !p.isCancelled);
  const liveNotes = notes.filter(n => !n.isCancelled);
  const cn = liveNotes.filter(n => n.noteType === 'credit_note');
  const dn = liveNotes.filter(n => n.noteType === 'debit_note');
  const wo = liveNotes.filter(n => n.noteType === 'expiry_writeoff');
  const liveV = vouchers.filter(v => !v.isCancelled);

  // ---- HSN summary (net of credit notes) — GSTR-1 Table 12
  {
    const ws = wb.addWorksheet('HSN summary');
    const cols = [{ header: 'HSN', width: 11 }, { header: 'Unit', width: 9 }, { header: 'GST %', width: 8 }, { header: 'Qty', width: 10, num: true, sum: false },
      { header: 'Taxable', width: 14, num: true }, { header: 'IGST', width: 12, num: true }, { header: 'CGST', width: 12, num: true }, { header: 'SGST', width: 12, num: true }, { header: 'Total tax', width: 13, num: true }];
    const hr = heading(ws, store, 'HSN-wise summary of outward supplies (net of returns)', from, to, cols);
    const map = new Map();
    const add = (doc, sign) => (doc.lines || []).forEach(l => {
      const k = `${l.hsn || '—'}|${l.unit || ''}|${l.gstRate}`;
      const m = map.get(k) || { qty: 0, taxable: 0, igst: 0, cgst: 0, sgst: 0 };
      m.qty += sign * (Number(l.qty || 0) + Number(l.free || 0)); m.taxable += sign * Number(l.taxable || 0);
      m.igst += sign * Number(l.igst || 0); m.cgst += sign * Number(l.cgst || 0); m.sgst += sign * Number(l.sgst || 0);
      map.set(k, m);
    });
    liveInv.forEach(d => add(d, 1)); cn.forEach(d => add(d, -1));
    body(ws, hr, cols, [...map].sort().map(([k, m]) => {
      const [hsn, unit, rate] = k.split('|');
      return [hsn, unit, `${rate}%`, round2(m.qty), round2(m.taxable), round2(m.igst), round2(m.cgst), round2(m.sgst), round2(m.igst + m.cgst + m.sgst)];
    }));
  }

  // ---- Document series — GSTR-1 Table 13
  {
    const ws = wb.addWorksheet('Document series');
    const cols = [{ header: 'Document', width: 26 }, { header: 'Financial year', width: 13 }, { header: 'From No', width: 18 }, { header: 'To No', width: 18 },
      { header: 'Total', width: 9, num: true }, { header: 'Cancelled', width: 10, num: true }, { header: 'Net issued', width: 11, num: true }];
    const hr = heading(ws, store, 'Documents issued (GSTR-1 Table 13)', from, to, cols);
    ws.getColumn(5).numFmt = '0'; ws.getColumn(6).numFmt = '0'; ws.getColumn(7).numFmt = '0';
    body(ws, hr, cols, [
      ...seriesRows('Invoices for outward supply', invoices, 'invoiceNo'),
      ...seriesRows('Credit notes', notes.filter(n => n.noteType === 'credit_note'), 'noteNo'),
      ...seriesRows('Debit notes', notes.filter(n => n.noteType === 'debit_note'), 'noteNo'),
      ...seriesRows('Receipt vouchers', vouchers.filter(v => v.voucherType === 'Receipt'), 'voucherNo'),
      ...seriesRows('Payment vouchers', vouchers.filter(v => v.voucherType !== 'Receipt'), 'voucherNo')
    ]);
  }

  // ---- Stock summary for the period (saleable), with value at real cost
  const stock = await periodSummary(store._id, from, to);
  {
    const ws = wb.addWorksheet('Stock summary');
    const cols = [{ header: profile.itemSingular || 'Item', width: 32 }, { header: 'Unit', width: 8 }, { header: 'Opening', width: 11, num: true },
      { header: 'Inward', width: 11, num: true }, { header: 'Outward', width: 11, num: true }, { header: 'Closing', width: 11, num: true },
      { header: 'Expiry / damaged (apart)', width: 14, num: true }, { header: 'Value at cost', width: 14, num: true }];
    const hr = heading(ws, store, 'Stock summary (quantities; value at real cost)', from, to, cols);
    body(ws, hr, cols, stock.rows.map(r => [r.name, r.unit, r.opening, r.inward, r.outward, r.closing, r.damaged || 0, r.value]));
  }

  // ---- Batch-wise stock as on today (pharma inspection)
  {
    const ws = wb.addWorksheet('Batch stock');
    const cols = [{ header: profile.itemSingular || 'Item', width: 30 }, { header: 'Batch', width: 13 }, { header: 'Expiry', width: 10 }, { header: 'Qty', width: 9, num: true, sum: false },
      { header: 'MRP', width: 10, num: true, sum: false }, { header: 'Purchase rate', width: 12, num: true, sum: false }, { header: 'Net cost', width: 11, num: true, sum: false },
      { header: 'Value at cost', width: 14, num: true }, { header: 'Stock type', width: 16 }, { header: 'Mfg / Company', width: 20 }];
    const hr = heading(ws, store, `Batch-wise stock as on ${dmy(new Date())}`, '', '', cols);
    const rows = [];
    for (const p of products) {
      const put = (b, kind) => {
        if (!(Number(b.qty) > 0)) return;
        const cost = Number(b.netCost) > 0 ? Number(b.netCost) : (Number(b.purchaseRate) > 0 ? Number(b.purchaseRate) : unitCost(p));
        rows.push([p.name, b.batchNo, b.expiryDate || '', round2(b.qty), round2(b.mrp || p.mrp), round2(b.purchaseRate || p.purchaseRate), round2(cost), round2(b.qty * cost), kind, p.manufacturer || '']);
      };
      (p.batches || []).forEach(b => put(b, 'Saleable'));
      (p.damagedBatches || []).forEach(b => put(b, 'Expiry / damaged'));
      if (!(p.batches || []).length && Number(p.currentStock) > 0) put({ batchNo: '—', qty: p.currentStock }, 'Saleable');
    }
    body(ws, hr, cols, rows);
  }

  // ---- Schedule H / H1 / X register (pharma)
  if (profile.features?.drugCategory) {
    const ws = wb.addWorksheet('Schedule H');
    const cols = [{ header: 'Date', width: 11 }, { header: 'Bill No', width: 16 }, { header: 'Buyer', width: 28 }, { header: 'Buyer DL No', width: 20 },
      { header: 'Medicine', width: 28 }, { header: 'Schedule', width: 12 }, { header: 'Batch', width: 12 }, { header: 'Expiry', width: 9 }, { header: 'Qty', width: 8, num: true }];
    const hr = heading(ws, store, 'Schedule H / H1 / X drugs sold', from, to, cols);
    const cat = new Map(products.map(p => [String(p._id), p.drugCategory || '']));
    const rows = [];
    for (const inv of liveInv) {
      for (const l of inv.lines || []) {
        const c = l.drugCategory || (l.productId ? cat.get(String(l.productId)) : '') || '';
        if (!/schedule\s*(h|h1|x)\b/i.test(c)) continue;
        rows.push([dmy(inv.date), inv.invoiceNo, inv.customerName, inv.customerDlNumber || '', l.name, c, l.batchNo || (l.batchAllocations || []).map(a => a.batchNo).join(', '), l.expiryDate || '', Number(l.qty || 0) + Number(l.free || 0)]);
      }
    }
    body(ws, hr, cols, rows);
  }

  // ---- Cash & bank book (money in / out)
  {
    const ws = wb.addWorksheet('Cash & bank book');
    const cols = [{ header: 'Date', width: 11 }, { header: 'Voucher No', width: 17 }, { header: 'Type', width: 10 }, { header: 'Party / Expense', width: 28 },
      { header: 'Mode', width: 8 }, { header: 'Reference', width: 14 }, { header: 'Against bills', width: 26 }, { header: 'In', width: 12, num: true }, { header: 'Out', width: 12, num: true }];
    const hr = heading(ws, store, 'Cash & bank book (receipts, payments, expenses)', from, to, cols);
    body(ws, hr, cols, liveV.map(v => [dmy(v.date), v.voucherNo, v.voucherType, v.partyName || v.ledgerName, String(v.paymentMode || '').toUpperCase(), v.referenceNo || '',
      (v.allocations || []).map(a => a.docNo).join(', ') || v.linkedDocNo || (Number(v.onAccount) > 0 ? 'Advance' : ''),
      v.voucherType === 'Receipt' ? round2(v.amount) : 0, v.voucherType === 'Receipt' ? 0 : round2(v.amount)]));
  }

  // ---- Outstanding (as on today)
  const [recv, pay] = await Promise.all([computeBalances(store._id, 'customer'), computeBalances(store._id, 'supplier')]);
  {
    const ws = wb.addWorksheet('Outstanding');
    const cols = [{ header: 'Party', width: 32 }, { header: 'Type', width: 11 }, { header: 'Balance', width: 14, num: true }, { header: 'Overdue', width: 14, num: true }, { header: 'Advance', width: 13, num: true }];
    const hr = heading(ws, store, `Outstanding as on ${dmy(new Date())} (receivable + / payable)`, '', '', cols);
    const rows = [];
    for (const [type, map] of [['Customer', recv], ['Supplier', pay]]) {
      for (const r of map.values()) {
        if (Math.abs(Number(r.balance || 0)) < 0.005 && !(Number(r.advance) > 0)) continue;
        rows.push([r.name, type, round2(r.balance), round2(r.overdueAmount || 0), round2(r.advance || 0)]);
      }
    }
    body(ws, hr, cols, rows);
  }

  // ---- Expiry / breakage write-offs
  {
    const ws = wb.addWorksheet('Expiry write-offs');
    const cols = [{ header: 'Date', width: 11 }, { header: 'Note No', width: 16 }, { header: 'Item', width: 30 }, { header: 'Batch', width: 12 }, { header: 'Expiry', width: 9 },
      { header: 'Qty', width: 8, num: true }, { header: 'Value', width: 12, num: true }, { header: 'Reason', width: 16 }];
    const hr = heading(ws, store, 'Expired / broken goods destroyed (write-off)', from, to, cols);
    const rows = [];
    wo.forEach(n => (n.lines || []).forEach(l => rows.push([dmy(n.date), n.noteNo, l.name, l.batchNo || '', l.expiryDate || '', Number(l.qty || 0), round2(l.lineTotal || l.taxable || 0), n.reason || ''])));
    body(ws, hr, cols, rows);
  }

  // ---- Activity log (who did what)
  {
    const ws = wb.addWorksheet('Activity log');
    const cols = [{ header: 'Date & time', width: 18 }, { header: 'Who', width: 18 }, { header: 'Role', width: 11 }, { header: 'Action', width: 20 }, { header: 'Details', width: 60 }];
    const hr = heading(ws, store, 'Activity log', from, to, cols);
    const logs = await AuditLog.find({ storeId: store._id, ...(range ? { createdAt: range } : {}) }).sort({ createdAt: 1 }).limit(20000);
    body(ws, hr, cols, logs.map(l => [new Date(l.createdAt).toLocaleString('en-IN'), l.actorName, l.actorRole, l.action, l.summary]));
  }

  // ---- Summary sheet
  {
    const ws = summary;
    const cols = [{ header: 'Item', width: 42 }, { header: 'Value', width: 22 }];
    const hr = heading(ws, store, 'Audit / Year-end pack — summary', from, to, cols);
    ws.getColumn(2).numFmt = INR;
    const outGst = sum(liveInv, i => i.totals.cgst + i.totals.sgst + i.totals.igst) - sum(cn, n => n.totals.cgst + n.totals.sgst + n.totals.igst);
    const inGst = sum(livePur, p => p.totals.cgst + p.totals.sgst + p.totals.igst) - sum(dn, n => n.totals.cgst + n.totals.sgst + n.totals.igst);
    const rows = [
      ['Store', store.name],
      ['GSTIN', store.gstin || '—'],
      ['Address', [store.address, store.state].filter(Boolean).join(', ')],
      ...(store.dlNo20B || store.dlNo21B ? [['Drug licence (20B / 21B)', [store.dlNo20B, store.dlNo21B].filter(Boolean).join(' / ')]] : []),
      ...(store.fssaiNo ? [['FSSAI', store.fssaiNo]] : []),
      ['Period', `${from ? from.split('-').reverse().join('-') : 'beginning'} to ${to ? to.split('-').reverse().join('-') : dmy(new Date())}`],
      ['Sales bills (cancelled)', `${liveInv.length} (${invoices.length - liveInv.length})`],
      ['Sales value (incl. GST)', sum(liveInv, i => i.totals.grandTotal)],
      ['Less: credit notes', -sum(cn, n => n.totals.grandTotal)],
      ['Net sales', round2(sum(liveInv, i => i.totals.grandTotal) - sum(cn, n => n.totals.grandTotal))],
      ['Purchase bills (cancelled)', `${livePur.length} (${purchases.length - livePur.length})`],
      ['Purchase value (incl. GST)', sum(livePur, p => p.totals.grandTotal)],
      ['Less: debit notes', -sum(dn, n => n.totals.grandTotal)],
      ['Output GST (net of returns)', round2(outGst)],
      ['Input GST / ITC (net of returns)', round2(inGst)],
      ['GST payable before other adjustments', round2(outGst - inGst)],
      ['Money received', sum(liveV.filter(v => v.voucherType === 'Receipt'), v => v.amount)],
      ['Paid to suppliers', sum(liveV.filter(v => v.voucherType === 'Payment'), v => v.amount)],
      ['Shop expenses', sum(liveV.filter(v => v.voucherType === 'Expense'), v => v.amount)],
      ['Expiry / breakage written off', sum(wo, n => n.totals.grandTotal)],
      ['Closing stock value at cost (period end)', stock.totalValue],
      ['Books locked up to', store.lockDate ? store.lockDate.split('-').reverse().join('-') : 'not locked'],
      ['Prepared on', new Date().toLocaleString('en-IN')],
      ['Prepared by', actorName || '']
    ];
    rows.forEach(([k, v], i) => {
      const r = ws.getRow(hr + 1 + i);
      r.getCell(1).value = k;
      r.getCell(1).font = { bold: true };
      r.getCell(2).value = v;
      r.getCell(2).alignment = { horizontal: typeof v === 'number' ? 'right' : 'left' };
    });
    const note = ws.getRow(hr + rows.length + 3).getCell(1);
    note.value = 'Each sheet of this file is one register. Cancelled bills stay in the registers with zero value so the number series is complete.';
    note.font = { italic: true, size: 9 };
  }

  const name = `Audit-Pack-${String(store.name).replace(/[^a-z0-9]+/gi, '-')}-${from || 'all'}-to-${to || 'today'}.xlsx`;
  return { wb, name };
}

module.exports = { auditPack };
