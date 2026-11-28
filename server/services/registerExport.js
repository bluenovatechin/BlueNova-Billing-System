/**
 * @file server/services/registerExport.js
 * "Sales Tax Register Datewise" / "Purchase Tax Register Datewise" as a print-ready Excel file,
 * laid out like the registers shopkeepers and CAs already know (store name, GSTIN, period on top,
 * one row per bill, totals at the bottom) plus Credit/Debit note and GST rate-wise sheets.
 * Data is read inside the request's business scope (tenant plugin), so only this store's bills appear.
 */
const ExcelJS = require('exceljs');
const { Store, Invoice, PurchaseBill, ReturnNote } = require('../models');
const { dateRangeFilter, httpError, round2 } = require('../utils/http');

// Indian grouping: 12,34,567.89
const INR = '[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00';
const dmy = (d) => {
  if (!d) return '';
  const x = new Date(d);
  return `${String(x.getDate()).padStart(2, '0')}/${String(x.getMonth() + 1).padStart(2, '0')}/${x.getFullYear()}`;
};
const ymdToDmy = (s) => (s ? s.split('-').reverse().join('/') : '');
const thin = { style: 'thin', color: { argb: 'FF9CA3AF' } };

/** Store heading + title + period, then the column header row. Returns the header row number. */
function heading(ws, store, title, from, to, columns) {
  const last = columns.length;
  const put = (row, text, font, height) => {
    ws.mergeCells(row, 1, row, last);
    const c = ws.getCell(row, 1);
    c.value = text;
    c.font = font;
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    if (height) ws.getRow(row).height = height;
  };
  put(1, String(store.name || '').toUpperCase(), { bold: true, size: 14 }, 22);
  put(2, [store.address, store.state].filter(Boolean).join(', '), { size: 9, color: { argb: 'FF4B5563' } });
  put(3, store.gstin ? `GSTIN : ${store.gstin}` : 'GSTIN : —', { bold: true, size: 10 });
  ws.mergeCells(4, 1, 4, last);
  const t = ws.getCell(4, 1);
  t.value = title;
  t.font = { bold: true, size: 11 };
  t.border = { top: { style: 'medium' }, bottom: { style: 'medium' }, left: { style: 'medium' }, right: { style: 'medium' } };
  ws.getCell(5, 1).value = `From : ${ymdToDmy(from) || 'beginning'}  To : ${ymdToDmy(to) || dmy(new Date())}`;
  ws.getCell(5, 1).font = { bold: true, size: 10 };
  ws.mergeCells(5, 1, 5, Math.min(5, last));

  const hr = 6;
  const row = ws.getRow(hr);
  columns.forEach((col, i) => {
    const c = row.getCell(i + 1);
    c.value = col.header;
    c.font = { bold: true, size: 10 };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } };
    c.border = { top: thin, bottom: thin, left: thin, right: thin };
    c.alignment = { horizontal: col.num ? 'right' : 'left', vertical: 'middle', wrapText: true };
    ws.getColumn(i + 1).width = col.width;
    if (col.num) ws.getColumn(i + 1).numFmt = INR;
  });
  row.height = 20;
  ws.views = [{ state: 'frozen', ySplit: hr }];
  ws.pageSetup = {
    paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
    printTitlesRow: `1:${hr}`, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 }
  };
  ws.headerFooter.oddFooter = '&L&8BlueNova Billing&R&8Page &P of &N';
  return hr;
}

/** Adds data rows (values in column order) and a bold totals row for the numeric columns. */
function body(ws, hr, columns, rows, { greyRow } = {}) {
  rows.forEach((vals, i) => {
    const r = ws.getRow(hr + 1 + i);
    vals.forEach((v, j) => {
      const c = r.getCell(j + 1);
      c.value = v;
      c.border = { left: thin, right: thin, bottom: { style: 'hair', color: { argb: 'FFD1D5DB' } } };
      if (columns[j].num) c.alignment = { horizontal: 'right' };
    });
    if (greyRow && greyRow(i)) r.font = { italic: true, color: { argb: 'FF9CA3AF' } };
  });
  const tr = ws.getRow(hr + 1 + rows.length);
  tr.getCell(1).value = 'TOTAL';
  columns.forEach((col, j) => {
    const c = tr.getCell(j + 1);
    if (col.num && col.sum !== false) {
      c.value = round2(rows.reduce((s, r) => s + (typeof r[j] === 'number' ? r[j] : 0), 0));
      c.alignment = { horizontal: 'right' };
    }
    c.font = { bold: true };
    c.border = { top: { style: 'medium' }, bottom: { style: 'medium' }, left: thin, right: thin };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } };
  });
  return hr + 1 + rows.length;
}

/** GST rate-wise summary from document lines (taxable and tax per slab). */
function rateSheet(wb, store, title, from, to, docs, minus = [], sheetName = 'GST rate-wise') {
  const ws = wb.addWorksheet(sheetName);
  const cols = [
    { header: 'GST %', width: 9, num: false }, { header: 'Taxable', width: 15, num: true },
    { header: 'CGST', width: 13, num: true }, { header: 'SGST', width: 13, num: true },
    { header: 'IGST', width: 13, num: true }, { header: 'Total tax', width: 14, num: true }
  ];
  const hr = heading(ws, store, title, from, to, cols);
  const map = new Map();
  const add = (d, sign) => (d.lines || []).forEach(l => {
    const k = Number(l.gstRate || 0);
    const m = map.get(k) || { taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    m.taxable += sign * Number(l.taxable || 0); m.cgst += sign * Number(l.cgst || 0);
    m.sgst += sign * Number(l.sgst || 0); m.igst += sign * Number(l.igst || 0);
    map.set(k, m);
  });
  docs.forEach(d => add(d, 1));
  minus.forEach(d => add(d, -1));
  const rows = [...map.entries()].sort((a, b) => a[0] - b[0]).map(([rate, m]) => [
    `${rate}%`, round2(m.taxable), round2(m.cgst), round2(m.sgst), round2(m.igst), round2(m.cgst + m.sgst + m.igst)
  ]);
  body(ws, hr, cols, rows);
  if (minus.length) {
    const n = ws.getCell(hr + rows.length + 3, 1);
    n.value = 'Net of returns (credit / debit notes are subtracted).';
    n.font = { italic: true, size: 9 };
  }
}

/** Sales Tax Register: invoices (cancelled ones kept in the series with zero values) + credit notes + rate summary. */
async function salesRegister({ storeId, from, to, wb: into }) {
  const store = await Store.findById(storeId);
  if (!store) throw httpError(404, 'Store not found');
  const range = dateRangeFilter(from, to);
  const q = { storeId, ...(range ? { date: range } : {}) };
  const [invoices, notes] = await Promise.all([
    Invoice.find(q).sort({ date: 1, createdAt: 1 }),
    ReturnNote.find({ ...q, noteType: 'credit_note', isCancelled: { $ne: true } }).sort({ date: 1, createdAt: 1 })
  ]);

  const wb = into || new ExcelJS.Workbook();
  wb.creator = 'BlueNova Billing';
  const ws = wb.addWorksheet('Sales register');
  const cols = [
    { header: 'Sr', width: 6 }, { header: 'Bill No', width: 16 }, { header: 'Bill Date', width: 11 },
    { header: 'Party Name', width: 30 }, { header: 'GST Tin', width: 17 },
    { header: 'Gross', width: 12, num: true }, { header: 'Disc', width: 10, num: true }, { header: 'BaseAmt', width: 12, num: true },
    { header: 'Taxable', width: 12, num: true }, { header: 'CGST', width: 10, num: true }, { header: 'SGST', width: 10, num: true },
    { header: 'IGST', width: 10, num: true }, { header: 'Roff', width: 7, num: true }, { header: 'Amount', width: 13, num: true },
    { header: 'Payment', width: 9 }
  ];
  const hr = heading(ws, store, 'Sales Tax register Datewise', from, to, cols);
  const rows = invoices.map((inv, i) => {
    const t = inv.totals || {};
    if (inv.isCancelled) return [i + 1, inv.invoiceNo, dmy(inv.date), `CANCELLED${inv.cancelReason ? ` — ${inv.cancelReason}` : ''}`, '', 0, 0, 0, 0, 0, 0, 0, 0, 0, ''];
    const gross = round2(Number(t.grossAmount ?? (t.taxable + Number(t.totalDiscount || t.discount || 0))));
    const disc = round2(Number(t.totalDiscount ?? t.discount ?? 0));
    return [
      i + 1, inv.invoiceNo, dmy(inv.date), inv.customerName, inv.customerGstin || '',
      gross, disc, round2(gross - disc), round2(t.taxable), round2(t.cgst), round2(t.sgst), round2(t.igst),
      round2(t.roundOff), round2(t.grandTotal), String(inv.paymentMode || '').toUpperCase()
    ];
  });
  const last = body(ws, hr, cols, rows, { greyRow: (i) => invoices[i].isCancelled });

  // Summary under the register
  const live = invoices.filter(i => !i.isCancelled);
  const sum = (list, k) => round2(list.reduce((s, d) => s + Number(d.totals?.[k] || 0), 0));
  const summary = [
    ['Bills', `${live.length} (${invoices.length - live.length} cancelled)`],
    ['B2B bills (with GSTIN)', live.filter(i => i.customerGstin).length],
    ['Total sales (Amount)', sum(live, 'grandTotal')],
    ['Less: credit notes / returns', -sum(notes, 'grandTotal')],
    ['Net sales', round2(sum(live, 'grandTotal') - sum(notes, 'grandTotal'))],
    ['Net taxable', round2(sum(live, 'taxable') - sum(notes, 'taxable'))],
    ['Net GST (CGST + SGST + IGST)', round2(sum(live, 'cgst') + sum(live, 'sgst') + sum(live, 'igst') - sum(notes, 'cgst') - sum(notes, 'sgst') - sum(notes, 'igst'))]
  ];
  summary.forEach(([k, v], i) => {
    const r = ws.getRow(last + 2 + i);
    r.getCell(4).value = k;
    r.getCell(4).font = { bold: i === 4 };
    r.getCell(6).value = v;
    r.getCell(6).font = { bold: i === 4 };
    if (typeof v === 'number') r.getCell(6).numFmt = INR;
  });

  // Credit notes
  const ns = wb.addWorksheet('Credit notes');
  const ncols = [
    { header: 'Sr', width: 6 }, { header: 'Note No', width: 16 }, { header: 'Date', width: 11 }, { header: 'Party Name', width: 30 },
    { header: 'GST Tin', width: 17 }, { header: 'Against Bill', width: 16 }, { header: 'Reason', width: 16 },
    { header: 'Taxable', width: 12, num: true }, { header: 'CGST', width: 10, num: true }, { header: 'SGST', width: 10, num: true },
    { header: 'IGST', width: 10, num: true }, { header: 'Roff', width: 7, num: true }, { header: 'Amount', width: 13, num: true }
  ];
  const nhr = heading(ns, store, 'Sales Return (Credit Note) register', from, to, ncols);
  body(ns, nhr, ncols, notes.map((n, i) => [
    i + 1, n.noteNo, dmy(n.date), n.partyName, n.partyGstin || '', n.originalInvoiceNo || '', n.reason || '',
    round2(n.totals?.taxable), round2(n.totals?.cgst), round2(n.totals?.sgst), round2(n.totals?.igst), round2(n.totals?.roundOff), round2(n.totals?.grandTotal)
  ]));

  rateSheet(wb, store, 'Sales — GST rate-wise summary', from, to, live, notes, into ? 'GST rate-wise (sales)' : 'GST rate-wise');
  return { wb, name: `Sales-Tax-Register-${from || 'all'}-to-${to || 'today'}.xlsx` };
}

/** Purchase Tax Register: purchase bills + debit notes (returns to supplier) + rate summary (ITC). */
async function purchaseRegister({ storeId, from, to, wb: into }) {
  const store = await Store.findById(storeId);
  if (!store) throw httpError(404, 'Store not found');
  const range = dateRangeFilter(from, to);
  const q = { storeId, ...(range ? { date: range } : {}) };
  const [bills, notes] = await Promise.all([
    PurchaseBill.find(q).sort({ date: 1, createdAt: 1 }),
    ReturnNote.find({ ...q, noteType: 'debit_note', isCancelled: { $ne: true } }).sort({ date: 1, createdAt: 1 })
  ]);

  const wb = into || new ExcelJS.Workbook();
  wb.creator = 'BlueNova Billing';
  const ws = wb.addWorksheet('Purchase register');
  const cols = [
    { header: 'Sr', width: 6 }, { header: 'Our No', width: 16 }, { header: 'Supplier Bill No', width: 15 }, { header: 'Bill Date', width: 11 },
    { header: 'Supplier Name', width: 30 }, { header: 'GST Tin', width: 17 },
    { header: 'Disc', width: 10, num: true }, { header: 'Taxable', width: 12, num: true }, { header: 'CGST', width: 10, num: true },
    { header: 'SGST', width: 10, num: true }, { header: 'IGST', width: 10, num: true }, { header: 'Roff', width: 7, num: true },
    { header: 'Amount', width: 13, num: true }, { header: 'Paid', width: 12, num: true }
  ];
  const hr = heading(ws, store, 'Purchase Tax register Datewise', from, to, cols);
  const rows = bills.map((b, i) => {
    const t = b.totals || {};
    if (b.isCancelled) return [i + 1, b.billNo, b.supplierBillNo, dmy(b.date), `CANCELLED${b.cancelReason ? ` — ${b.cancelReason}` : ''}`, '', 0, 0, 0, 0, 0, 0, 0, 0];
    return [
      i + 1, b.billNo, b.supplierBillNo, dmy(b.date), b.supplierName, b.supplierGstin || '',
      round2(t.discount), round2(t.taxable), round2(t.cgst), round2(t.sgst), round2(t.igst), round2(t.roundOff), round2(t.grandTotal), round2(b.paidAmount)
    ];
  });
  const last = body(ws, hr, cols, rows, { greyRow: (i) => bills[i].isCancelled });
  const live = bills.filter(b => !b.isCancelled);
  const sum = (list, k) => round2(list.reduce((s, d) => s + Number(d.totals?.[k] || 0), 0));
  const itc = (list) => round2(sum(list, 'cgst') + sum(list, 'sgst') + sum(list, 'igst'));
  [
    ['Bills', `${live.length} (${bills.length - live.length} cancelled)`],
    ['Total purchases (Amount)', sum(live, 'grandTotal')],
    ['Less: debit notes / returns', -sum(notes, 'grandTotal')],
    ['Net purchases', round2(sum(live, 'grandTotal') - sum(notes, 'grandTotal'))],
    ['Input tax credit (ITC) net', round2(itc(live) - itc(notes))]
  ].forEach(([k, v], i) => {
    const r = ws.getRow(last + 2 + i);
    r.getCell(5).value = k;
    r.getCell(5).font = { bold: i === 3 };
    r.getCell(7).value = v;
    r.getCell(7).font = { bold: i === 3 };
    if (typeof v === 'number') r.getCell(7).numFmt = INR;
  });

  const ns = wb.addWorksheet('Debit notes');
  const ncols = [
    { header: 'Sr', width: 6 }, { header: 'Note No', width: 16 }, { header: 'Date', width: 11 }, { header: 'Supplier Name', width: 30 },
    { header: 'GST Tin', width: 17 }, { header: 'Against Bill', width: 16 }, { header: 'Reason', width: 16 },
    { header: 'Taxable', width: 12, num: true }, { header: 'CGST', width: 10, num: true }, { header: 'SGST', width: 10, num: true },
    { header: 'IGST', width: 10, num: true }, { header: 'Roff', width: 7, num: true }, { header: 'Amount', width: 13, num: true }
  ];
  const nhr = heading(ns, store, 'Purchase Return (Debit Note) register', from, to, ncols);
  body(ns, nhr, ncols, notes.map((n, i) => [
    i + 1, n.noteNo, dmy(n.date), n.partyName, n.partyGstin || '', n.originalInvoiceNo || n.originalBillNo || '', n.reason || '',
    round2(n.totals?.taxable), round2(n.totals?.cgst), round2(n.totals?.sgst), round2(n.totals?.igst), round2(n.totals?.roundOff), round2(n.totals?.grandTotal)
  ]));

  rateSheet(wb, store, 'Purchases — GST rate-wise summary (ITC)', from, to, live, notes, into ? 'GST rate-wise (ITC)' : 'GST rate-wise');
  return { wb, name: `Purchase-Tax-Register-${from || 'all'}-to-${to || 'today'}.xlsx` };
}

module.exports = { salesRegister, purchaseRegister, heading, body, INR, dmy };
