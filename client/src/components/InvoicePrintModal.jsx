import React, { useState } from 'react';
import StoreImg from './StoreImg';
import { Printer, X } from 'lucide-react';
import { numberToWordsINR } from '../utils/words';
import { inr } from '../utils/format';
import { stateByName } from '../utils/industry';
import { printKit } from '../utils/printFormat';
import UpiQr from './UpiQr';

const n2 = (v) => Number(v || 0).toFixed(2);
const fmt = (d) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' });
const cell = { padding: '4px 5px', borderBottom: '1px solid #e2e8f0', verticalAlign: 'top' };
const head = { padding: '5px', textAlign: 'left', fontWeight: 700, fontSize: '0.72rem', borderBottom: '1.5px solid #0f172a', whiteSpace: 'nowrap' };

function rateSummary(lines, inter) {
  const m = new Map();
  for (const l of lines) {
    const s = m.get(l.gstRate) || { rate: l.gstRate, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    s.taxable += l.taxable; s.cgst += l.cgst; s.sgst += l.sgst; s.igst += l.igst;
    m.set(l.gstRate, s);
  }
  return [...m.values()].sort((a, b) => a.rate - b.rate).map(s => ({ ...s, inter }));
}

/**
 * Columns each A4 layout can print. Settings lets a store show a column always / only when used (auto) /
 * never, and rename it. `fixed` columns can be renamed but not hidden.
 */
export const PRINT_COLUMNS = {
  pharma_a4: [
    { key: 'hsn', label: 'HSN Code' }, { key: 'name', label: 'Item Name', fixed: true }, { key: 'mfg', label: 'MFG' },
    { key: 'pack', label: 'Pack' }, { key: 'batch', label: 'Batch No' }, { key: 'exp', label: 'Exp' },
    { key: 'qty', label: 'Qty', fixed: true }, { key: 'free', label: 'Free' }, { key: 'sch', label: 'Sch %' },
    { key: 'mrp', label: 'MRP' }, { key: 'rate', label: 'S.Rate', fixed: true }, { key: 'disc', label: 'Disc %' },
    { key: 'net', label: 'Net Rate' }, { key: 'taxable', label: 'Taxable Amt' }, { key: 'gst', label: 'CGST+SGST %' },
    { key: 'gstamt', label: 'GST Amt' }, { key: 'amount', label: 'Amount', fixed: true }
  ],
  standard_a4: [
    { key: 'sr', label: '#' }, { key: 'name', label: 'Description', fixed: true }, { key: 'hsn', label: 'HSN' },
    { key: 'mfg', label: 'MFG' }, { key: 'pack', label: 'Pack' }, { key: 'variant', label: 'Size/Colour' },
    { key: 'batch', label: 'Batch' }, { key: 'exp', label: 'Exp' }, { key: 'qty', label: 'Qty', fixed: true },
    { key: 'free', label: 'Free' }, { key: 'mrp', label: 'MRP' }, { key: 'rate', label: 'Rate', fixed: true },
    { key: 'disc', label: 'Disc' }, { key: 'taxable', label: 'Taxable' }, { key: 'gst', label: 'GST' },
    { key: 'tax', label: 'CGST / SGST' }, { key: 'amount', label: 'Amount', fixed: true }
  ]
};

/** A realistic bill for the design preview in Settings (nothing is saved). */
export function sampleInvoice(store, profile) {
  const f = profile.features;
  const now = new Date();
  const exp = (m) => { const d = new Date(now.getFullYear(), now.getMonth() + m, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const raw = [
    { name: f.drugCategory ? 'Paracetamol 650 Tablets' : 'Sample Item A', hsn: f.drugCategory ? '30049099' : '4820', mfg: f.mfg ? 'MICRO LABS' : '', pack: f.pack ? '15' : '', batchNo: f.batch ? 'PC2401' : '', expiryDate: f.expiry ? exp(18) : '', variantLabel: f.variants ? 'M / Blue' : '', qty: 20, free: f.batch ? 2 : 0, rate: 28, mrp: 34, schemePercent: f.drugCategory ? 5 : 0, discountPercent: 0, gstRate: 5 },
    { name: f.drugCategory ? 'Cough Syrup 100ml' : 'Sample Item B', hsn: f.drugCategory ? '30049011' : '9608', mfg: f.mfg ? 'ALEMBIC' : '', pack: f.pack ? '1' : '', batchNo: f.batch ? 'CS7781' : '', expiryDate: f.expiry ? exp(11) : '', variantLabel: f.variants ? 'L / Black' : '', qty: 5, free: 0, rate: 82, mrp: 110, schemePercent: 0, discountPercent: 2, gstRate: 12 }
  ];
  const lines = raw.map(l => {
    const gross = l.qty * l.rate;
    const kept = (1 - l.schemePercent / 100) * (1 - l.discountPercent / 100);
    const taxable = Math.round(gross * kept * 100) / 100;
    const half = Math.round(taxable * l.gstRate / 2) / 100;
    return { ...l, unit: 'Nos', discount: Math.round((gross - taxable) * 100) / 100, taxable, cgst: half, sgst: half, igst: 0, lineTotal: Math.round((taxable + 2 * half) * 100) / 100 };
  });
  const sum = (k) => Math.round(lines.reduce((a, l) => a + l[k], 0) * 100) / 100;
  const before = sum('lineTotal');
  const grand = Math.round(before);
  return {
    invoiceNo: store.invoiceNumberFormat === 'seq_fy' ? '0044/2026-27' : `${store.invoicePrefix || 'INV'}/2026-27/0044`,
    date: now, createdAt: now, dueDate: new Date(now.getTime() + 21 * 864e5),
    customerName: 'SAMPLE MEDICAL STORES', customerAddress: 'Shop 4, Station Road', customerState: store.state, customerPhone: '9800000000',
    customerGstin: '24BBBCD3407E1ZN', customerDlNumber: f.customerDl ? '20B-12345, 21B-12346' : '', area: 'MAIN MARKET',
    transporterName: 'DIRECT', paymentMode: 'credit', paymentStatus: 'unpaid', paidAmount: 0, isInterState: false,
    lines,
    totals: { grossAmount: lines.reduce((a, l) => a + l.qty * l.rate, 0), totalDiscount: sum('discount'), taxable: sum('taxable'), cgst: sum('cgst'), sgst: sum('sgst'), igst: 0, roundOff: Math.round((grand - before) * 100) / 100, grandTotal: grand }
  };
}

export const COPIES = ['ORIGINAL FOR RECIPIENT', 'DUPLICATE FOR TRANSPORTER', 'TRIPLICATE FOR SUPPLIER'];

/** Class of the printed area for a layout (the CSS uses it to size the page). */
export const printAreaClass = (format) => `print-area ${format === 'thermal_80mm' || format === 'thermal_58mm' ? 'thermal' : ''} ${format === 'pharma_a4' ? 'a4-full' : ''}`;

/** Page size and margins from the store's settings, applied only while printing. */
export function PrintPageStyle({ format, cfg = {} }) {
  if (format === 'thermal_80mm' || format === 'thermal_58mm' || format === 'labels') return null;
  const m = Number(cfg.marginMm) >= 3 ? Number(cfg.marginMm) : 8;
  const size = format === 'a5' ? 'A5' : 'A4';
  return <style>{`@media print { @page { size: ${size}; margin: ${m}mm; } .print-area.a4-full .pharma-sheet { height: ${297 - 2 * m - 2}mm !important; } .print-copy { break-after: page; page-break-after: always; } .print-copy:last-child { break-after: auto; page-break-after: auto; } }`}</style>;
}

/** The bill itself, in one layout. Used by the print window and by the live preview in Settings. */
export function PrintDocument({ invoice, store, profile, format, copy = COPIES[0], preview = false, bare = false, onEditPart }) {
  if (!invoice) return null;

  const f = profile.features;
  const cfg = store?.invoiceConfig || {};
  const { fmt, n2, L, font, gu } = printKit(cfg); // the store's date / number format and print language
  const on = (k) => cfg[k] !== false;
  const colCfg = (layout) => (cfg.columns && cfg.columns[layout]) || {};
  const titleText = (cfg.titleText || '').trim() || L(store?.gstin ? 'Tax Invoice' : 'Bill of Supply');
  // The store's own copy names; the standard English names are translated with the print language
  const STD_COPY = { original: 'Original Copy', duplicate: 'Duplicate Copy', triplicate: 'Triplicate Copy' };
  const copyNames = Object.fromEntries(Object.entries(STD_COPY).map(([k, def]) => {
    const own = String(cfg.copyLabels?.[k] || '').trim();
    return [k, own && own !== def ? own : L(def)];
  }));
  const copyText = { [COPIES[0]]: copyNames.original, [COPIES[1]]: copyNames.duplicate, [COPIES[2]]: copyNames.triplicate }[copy] || copy;
  const extraFooter = String(cfg.extraFooter || '').split('\n').map(x => x.trim()).filter(Boolean);
  const marginMm = Number(cfg.marginMm) >= 3 ? Number(cfg.marginMm) : 8;
  // Applies the store's column settings: always / auto (shown when used) / never, and its own label
  const applyColumns = (layout, all) => {
    const cc = colCfg(layout);
    return all.filter(c => {
      const mode = c.fixed ? 'always' : (cc[c.key]?.show || 'auto');
      return mode === 'always' ? true : mode === 'never' ? false : c.show !== false;
    }).map(c => {
      const label = (cc[c.key]?.label || '').trim();
      if (!label) return c;
      const words = label.split(/\s+/);
      return { ...c, head: words.length > 1 && label.length > 8 ? [words.slice(0, Math.ceil(words.length / 2)).join(' '), words.slice(Math.ceil(words.length / 2)).join(' ')] : [label], label };
    });
  };
  const Signature = ({ align = 'right' }) => (
    <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: align === 'right' ? 'flex-end' : 'flex-start', gap: 6, minHeight: cfg.signatureUrl || cfg.stampUrl ? 44 : 0 }}>
      {cfg.stampUrl && <StoreImg src={cfg.stampUrl} alt="" style={{ height: 44, maxWidth: 90, objectFit: 'contain', opacity: 0.9 }} />}
      {cfg.signatureUrl && <StoreImg src={cfg.signatureUrl} alt="" style={{ height: 36, maxWidth: 120, objectFit: 'contain' }} />}
    </div>
  );
  const accent = cfg.accentColor || '#0f172a';
  const headerBg = cfg.headerBgColor || '#f8fafc';
  const showLogo = cfg.showLogo !== false && Boolean(store?.logoUrl);
  const showWords = cfg.showAmountInWords !== false;
  const showSign = cfg.showSignature !== false;
  const showLicences = cfg.showLicenseNumbers !== false;
  const inter = invoice.isInterState;
  const t = invoice.totals;
  const lines = invoice.lines || [];
  const words = numberToWordsINR(t.grandTotal);
  const storeStateCode = store?.stateCode || stateByName(store?.state)?.code || '';
  const posCode = invoice.customerStateCode || stateByName(invoice.customerState)?.code || '';
  const scheduled = lines.some(l => /schedule\s*(h|h1|x)\b/i.test(l.drugCategory || ''));
  const balance = Math.max(0, t.grandTotal - Number(invoice.paidAmount || 0) - Number(invoice.creditedAmount || 0));
  const licences = [
    store?.dlNo20B || store?.dlNo21B ? `D.L. No: ${[store.dlNo20B, store.dlNo21B].filter(Boolean).join(', ')}` : '',
    store?.fssaiNo ? `FSSAI: ${store.fssaiNo}` : ''
  ].filter(Boolean);
  const bankAll = [store?.bankName && `${store.bankName}${store.bankBranch ? `, ${store.bankBranch}` : ''}`, store?.bankAccountNo && `A/c: ${store.bankAccountNo}`, store?.bankIfsc && `IFSC: ${store.bankIfsc}`, store?.upiId && `UPI: ${store.upiId}`].filter(Boolean);
  const bank = on('showBank') ? bankAll : [];
  const slabs = rateSummary(lines, inter);
  // The store's own extra fields marked "print on bill"
  const itemExtra = (l) => (store?.customFields?.items || []).filter(x => x.showOnBill && l.customFields?.[x.key]).map(x => `${x.label}: ${l.customFields[x.key]}`).join(' · ');
  const custExtra = (store?.customFields?.customers || []).filter(x => x.showOnBill && invoice.customerCustomFields?.[x.key]).map(x => `${x.label}: ${invoice.customerCustomFields[x.key]}`);
  // Scan-to-pay QR for what is still due
  const qr = on('showUpiQr') && store?.upiId && balance > 0.5 && !invoice.isCancelled
    ? <UpiQr store={store} amount={balance} note={invoice.invoiceNo} label={L('Scan to pay')} />
    : null;

  const Cancelled = () => (
    <>
      {invoice.isCancelled && (
        <div style={{ position: 'absolute', top: '40%', left: 0, right: 0, textAlign: 'center', fontSize: '4rem', fontWeight: 900, color: 'rgba(220,38,38,0.18)', transform: 'rotate(-18deg)', pointerEvents: 'none', zIndex: 2 }}>CANCELLED</div>
      )}
      {!invoice.isCancelled && cfg.showPaidStamp && balance <= 0.5 && t.grandTotal > 0 && (
        <div style={{ position: 'absolute', top: '42%', left: 0, right: 0, textAlign: 'center', fontSize: '3.6rem', fontWeight: 900, color: 'rgba(22,163,74,0.14)', transform: 'rotate(-18deg)', pointerEvents: 'none', zIndex: 2 }}>PAID</div>
      )}
      {cfg.showWatermark && showLogo && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none', opacity: 0.06, zIndex: 1 }}>
          <StoreImg src={store.logoUrl} alt="" style={{ width: 220, height: 220, objectFit: 'contain' }} />
        </div>
      )}
    </>
  );
  const logoPx = (compact) => {
    const base = cfg.logoSize === 'sm' ? 36 : cfg.logoSize === 'lg' ? 72 : 54;
    return compact ? Math.round(base * 0.78) : base;
  };
  const scaleSize = (compact) => {
    if (compact) return '0.66rem';
    if (cfg.fontSize === 'compact') return '0.7rem';
    if (cfg.fontSize === 'large') return '0.86rem';
    return '0.78rem';
  };
  const mrpSavings = lines.reduce((sum, l) => {
    const mrp = Number(l.mrp || 0), rate = Number(l.rate || 0), qty = Number(l.qty || 0);
    return mrp > rate ? sum + (mrp - rate) * qty : sum;
  }, 0);
  const totalQty = lines.reduce((sum, l) => sum + Number(l.qty || 0) + Number(l.free || 0), 0);
  const clickPart = (part) => (onEditPart ? { className: 'design-clickable', onClick: (e) => { e.stopPropagation(); onEditPart(part); }, title: 'Click to edit' } : {});

  // ---------------------------------------------------------------- A4 (pharma / standard)
  const anyLine = (fn) => lines.some(l => { const v = fn(l); return v !== undefined && v !== null && v !== '' && v !== 0; });
  const stdCols = applyColumns('standard_a4', [
    { key: 'sr', head: ['#'], cell: (l, i) => i + 1 },
    { key: 'name', fixed: true, head: ['Description'], cell: l => <><div style={{ fontWeight: 700 }}>{l.name}</div>{itemExtra(l) && <div style={{ fontSize: '0.66rem', color: '#475569' }}>{itemExtra(l)}</div>}{l.composition && <div style={{ fontSize: '0.66rem', color: '#475569' }}>{l.composition}</div>}{l.serialNo && <div style={{ fontSize: '0.66rem' }}>S/N: {l.serialNo}</div>}{l.warrantyMonths > 0 && <div style={{ fontSize: '0.66rem' }}>Warranty: {l.warrantyMonths} months</div>}</> },
    { key: 'hsn', head: ['HSN'], cell: l => l.hsn },
    { key: 'mfg', head: [profile.mfgLabel || 'MFG'], show: Boolean(f.mfg) && anyLine(l => l.mfg), cell: l => l.mfg || '—' },
    { key: 'pack', head: ['Pack'], show: Boolean(f.pack) && anyLine(l => l.pack), cell: l => l.pack || '—' },
    { key: 'variant', head: ['Size/Colour'], show: Boolean(f.variants) && anyLine(l => l.variantLabel), cell: l => l.variantLabel || '—' },
    { key: 'batch', head: ['Batch'], mono: true, show: Boolean(f.batch) && anyLine(l => l.batchNo), cell: l => l.batchNo || '—' },
    { key: 'exp', head: ['Exp'], show: Boolean(f.expiry) && anyLine(l => l.expiryDate), cell: l => l.expiryDate || '—' },
    { key: 'qty', fixed: true, right: true, head: ['Qty'], cell: l => `${l.qty} ${l.unit || ''}` },
    { key: 'free', right: true, head: ['Free'], show: anyLine(l => Number(l.free || 0)), cell: l => l.free || '' },
    { key: 'mrp', right: true, head: ['MRP'], show: anyLine(l => Number(l.mrp || 0)), cell: l => (l.mrp ? n2(l.mrp) : '') },
    { key: 'rate', fixed: true, right: true, head: ['Rate'], cell: l => `${n2(l.rate)}${l.taxInclusive ? '*' : ''}` },
    { key: 'disc', right: true, head: ['Disc'], show: anyLine(l => Number(l.discount || 0)), cell: l => (l.discount ? n2(l.discount) : '') },
    { key: 'taxable', right: true, head: ['Taxable'], cell: l => n2(l.taxable) },
    { key: 'gst', right: true, head: ['GST'], cell: l => `${l.gstRate}%` },
    { key: 'tax', right: true, head: [inter ? 'IGST' : 'CGST / SGST'], cell: l => (inter ? n2(l.igst) : `${n2(l.cgst)} / ${n2(l.sgst)}`) },
    { key: 'amount', fixed: true, right: true, head: ['Amount'], cell: l => n2(l.lineTotal) }
  ]);

  const A4 = ({ pharma, compact }) => {
    const preset = cfg.layoutPreset || 'classic';
    const isModern = preset === 'modern';
    const isCompact = compact || preset === 'compact';
    const isBold = preset === 'bold';
    const align = cfg.logoAlign || 'left';
    const lpx = logoPx(isCompact);
    const boxPad = isCompact ? '0.6rem' : '1.25rem';
    return (
    <div className="print-sheet" style={{ position: 'relative', border: isModern ? `1px solid #cbd5e1` : `${isBold ? 2.5 : 1.5}px solid ${accent}`, padding: boxPad, fontSize: scaleSize(isCompact), fontFamily: font }}>
      <Cancelled />
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.68rem', fontWeight: 700, color: '#475569', marginBottom: 4 }}>
        <span {...clickPart('title')} style={{ textTransform: 'uppercase' }}>{titleText}{pharma ? ' (FORM 20-B / 21-B)' : ''}</span>
        <span {...clickPart('copies')} style={{ textTransform: 'uppercase' }}>{copyText}</span>
      </div>
      <div style={{
        display: 'flex',
        flexDirection: align === 'center' ? 'column' : 'row',
        alignItems: align === 'center' ? 'center' : 'stretch',
        justifyContent: 'space-between',
        gap: '1rem',
        background: headerBg,
        borderBottom: `${isBold ? 3 : 2}px solid ${accent}`,
        padding: isCompact ? '0.5rem' : '0.75rem',
        margin: isCompact ? '0 -0.6rem 0.5rem' : '0 -1.25rem 0.75rem',
        textAlign: align === 'center' ? 'center' : 'left'
      }}>
        <div style={{ display: 'flex', flexDirection: align === 'center' ? 'column' : align === 'right' ? 'row-reverse' : 'row', gap: '0.75rem', alignItems: 'center' }}>
          {showLogo && <span {...clickPart('logo')}><StoreImg src={store.logoUrl} alt="" style={{ width: lpx, height: lpx, objectFit: 'contain' }} /></span>}
          <div>
            <div style={{ fontSize: isCompact ? '1rem' : isBold ? '1.45rem' : '1.3rem', fontWeight: 800, color: accent, textTransform: 'uppercase' }}>{store.name}</div>
            {cfg.tagline && <div {...clickPart('tagline')} style={{ fontStyle: 'italic', color: '#475569' }}>{cfg.tagline}</div>}
            <div>{store.address}</div>
            <div>
              {store.phone && <>Ph: {store.phone} · </>}
              {store.email && <>{store.email} · </>}
              State: {store.state} ({storeStateCode})
            </div>
            <div style={{ fontWeight: 700 }}>
              {store.gstin ? `GSTIN: ${store.gstin}` : 'Unregistered under GST'}
              {store.panNo ? ` · PAN: ${store.panNo}` : ''}
            </div>
            {showLicences && licences.length > 0 && <div>{licences.join(' · ')}</div>}
          </div>
        </div>
        <div style={{ textAlign: align === 'center' ? 'center' : 'right', minWidth: 190 }}>
          <div {...clickPart('title')} style={{ fontSize: '1rem', fontWeight: 800, color: accent, textTransform: 'uppercase' }}>{titleText}</div>
          <div>{L('Invoice No')}: <strong>{invoice.invoiceNo}</strong></div>
          <div>{L('Date')}: <strong>{fmt(invoice.date)}</strong></div>
          {invoice.dueDate && invoice.paymentStatus !== 'paid' && <div>{L('Due')}: {fmt(invoice.dueDate)}</div>}
          <div>{L('Payment')}: <strong style={{ textTransform: 'uppercase' }}>{invoice.paymentMode}</strong></div>
          {invoice.transporterName && invoice.transporterName !== 'DIRECT' && <div>Transport: {invoice.transporterName}{invoice.lrNumber ? ` · LR ${invoice.lrNumber}` : ''}</div>}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 0.7fr', gap: '1rem', marginBottom: '0.75rem' }}>
        <div>
          <div style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>{L('Bill To')}</div>
          <div style={{ fontSize: '0.95rem', fontWeight: 700 }}>{invoice.customerName}</div>
          {invoice.customerAddress && <div>{invoice.customerAddress}</div>}
          {invoice.customerPhone && <div>Ph: {invoice.customerPhone}</div>}
          <div>{invoice.customerGstin ? <strong>GSTIN: {invoice.customerGstin}</strong> : 'Unregistered (B2C)'}</div>
          {invoice.customerDlNumber && <div>D.L. No: {invoice.customerDlNumber}</div>}
          {custExtra.map((x, i) => <div key={i}>{x}</div>)}
        </div>
        <div style={{ border: '1px solid #e2e8f0', borderRadius: 4, padding: '0.5rem' }}>
          <div>{L('Place of supply')}: <strong>{invoice.customerState || store.state} ({posCode || storeStateCode})</strong></div>
          <div>{L('Supply type')}: <strong>{inter ? 'Inter-state (IGST)' : 'Intra-state (CGST+SGST)'}</strong></div>
          {invoice.notes && <div>Note: {invoice.notes}</div>}
        </div>
      </div>

      <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '0.75rem' }}>
        <thead>
          <tr style={{ background: headerBg }}>
            {stdCols.map(c => <th key={c.key} style={{ ...head, textAlign: c.right ? 'right' : 'left' }}>{c.label || L(c.head.join(' '))}</th>)}
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              {stdCols.map(c => <td key={c.key} style={{ ...cell, textAlign: c.right ? 'right' : 'left', fontFamily: c.mono ? 'Consolas, monospace' : undefined, fontWeight: c.key === 'amount' ? 700 : undefined }}>{c.cell(l, i)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {lines.some(l => l.taxInclusive) && <div style={{ fontSize: '0.66rem', color: '#475569', marginTop: -6, marginBottom: 6 }}>* rate includes GST</div>}

      {pharma && scheduled && (
        <div style={{ border: '1px solid #be123c', color: '#9f1239', padding: '0.4rem 0.6rem', borderRadius: 4, marginBottom: '0.75rem', fontSize: '0.72rem' }}>
          <strong>Schedule H / H1 drug:</strong> To be sold by retail on the prescription of a Registered Medical Practitioner only.
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1.25fr 0.75fr', gap: '1.25rem', borderTop: `1.5px solid ${accent}`, paddingTop: '0.6rem' }}>
        <div>
          {cfg.showGstTable !== false && (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.7rem', marginBottom: '0.5rem' }}>
              <thead><tr><th style={head}>GST %</th><th style={{ ...head, textAlign: 'right' }}>{L('Taxable')}</th>{inter ? <th style={{ ...head, textAlign: 'right' }}>IGST</th> : <><th style={{ ...head, textAlign: 'right' }}>CGST</th><th style={{ ...head, textAlign: 'right' }}>SGST</th></>}<th style={{ ...head, textAlign: 'right' }}>{L('Total tax')}</th></tr></thead>
              <tbody>
                {slabs.map(s => (
                  <tr key={s.rate}>
                    <td style={cell}>{s.rate}%{!inter && s.rate ? ` (${s.rate / 2}% + ${s.rate / 2}%)` : ''}</td>
                    <td style={{ ...cell, textAlign: 'right' }}>{n2(s.taxable)}</td>
                    {inter ? <td style={{ ...cell, textAlign: 'right' }}>{n2(s.igst)}</td> : <><td style={{ ...cell, textAlign: 'right' }}>{n2(s.cgst)}</td><td style={{ ...cell, textAlign: 'right' }}>{n2(s.sgst)}</td></>}
                    <td style={{ ...cell, textAlign: 'right' }}>{n2(s.cgst + s.sgst + s.igst)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {showWords && <div><strong>{L('Amount in words')}:</strong> {words}</div>}
          {bank.length > 0 && <div style={{ marginTop: 4 }}><strong>{L('Bank details')}:</strong> {bank.join(' · ')}</div>}
          {qr && <div style={{ marginTop: 6 }}>{qr}</div>}
          {on('showTerms') && cfg.termsText && <div {...clickPart('terms')} style={{ marginTop: 4, color: '#475569' }}><strong>{L('Terms')}:</strong> {cfg.termsText}</div>}
          {extraFooter.map((x, i) => <div key={i} style={{ color: '#475569' }}>{x}</div>)}
          {store.jurisdiction && <div style={{ color: '#475569' }}>{store.jurisdiction}</div>}
          {cfg.showItemCount !== false && <div style={{ marginTop: 3, color: '#475569' }}>Items: <strong>{lines.length}</strong> · Qty: <strong>{totalQty}</strong></div>}
          {cfg.showMrpSavings && mrpSavings > 0.5 && <div style={{ color: '#15803d', fontWeight: 700 }}>You saved ₹{n2(mrpSavings)} on MRP!</div>}
        </div>
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{L('Gross')}</span><span>{n2(t.grossAmount ?? t.taxable)}</span></div>
          {Number(t.totalDiscount) > 0 && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{L('Discount')}</span><span>- {n2(t.totalDiscount)}</span></div>}
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{L('Taxable value')}</span><span>{n2(t.taxable)}</span></div>
          {inter ? <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>IGST</span><span>{n2(t.igst)}</span></div> : <>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>CGST</span><span>{n2(t.cgst)}</span></div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>SGST</span><span>{n2(t.sgst)}</span></div>
          </>}
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{L('Round off')}</span><span>{t.roundOff >= 0 ? '+' : ''}{n2(t.roundOff)}</span></div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.05rem', fontWeight: 800, borderTop: `2px solid ${accent}`, marginTop: 4, paddingTop: 4, color: accent }}>
            <span>{L('Grand Total')}</span><span>₹{n2(t.grandTotal)}</span>
          </div>
          {invoice.paymentStatus !== 'paid' && !invoice.isCancelled && (
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 3 }}><span>{L('Received')} ₹{n2(invoice.paidAmount)}</span><strong>{L('Balance')} ₹{n2(balance)}</strong></div>
          )}
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: '1.75rem', fontSize: '0.74rem' }}>
        <div>
          {pharma && f.pharmacist && on('showPharmacist') && (store.pharmacistName || store.pharmacistRegNo) && (
            <div>Registered Pharmacist: {store.pharmacistName}{store.pharmacistRegNo ? ` (Reg. ${store.pharmacistRegNo})` : ''}</div>
          )}
          {on('showFooterNote') && cfg.footerNote && <div {...clickPart('footer')} style={{ fontWeight: 700, color: accent }}>{cfg.footerNote}</div>}
          {on('showCustomerSignature') && <div style={{ color: '#94a3b8', fontSize: '0.64rem' }}>{L("Customer's signature")}</div>}
        </div>
        {showSign && <div {...clickPart('signature')} style={{ textAlign: 'right' }}><div>{L('For')} <strong>{store.name}</strong></div>{(cfg.signatureUrl || cfg.stampUrl) ? <Signature /> : <div style={{ marginTop: '1.75rem' }} />}<div>{L('Authorised Signatory')}</div></div>}
      </div>
    </div>
    );
  };

  // ---------------------------------------------------------------- pharma A4 (distributor layout)
  const PharmaA4 = () => {
    const B = '1px solid #000';
    const td = { border: B, padding: '2px 3px', verticalAlign: 'top', fontSize: '7.8pt', overflowWrap: 'anywhere' };
    const nw = { whiteSpace: 'nowrap', overflow: 'hidden' };
    const th = { border: B, padding: '3px 1px', fontWeight: 700, textAlign: 'center', verticalAlign: 'middle', background: headerBg, fontSize: '7.2pt', lineHeight: 1.2 };
    const num = { textAlign: 'right' };
    const fmtExp = (e) => {
      const s = String(e || '');
      const m = /^(\d{4})-(\d{2})/.exec(s);
      return m ? `${m[2]}-${m[1].slice(2)}` : s;
    };
    const time = new Date(invoice.createdAt || invoice.date).toLocaleTimeString('en-GB');
    const words = `RUPEES ${numberToWordsINR(t.grandTotal).replace(/ Rupees/, '').replace(/ Only$/, '').replace(/^Zero$/, 'ZERO').toUpperCase()} ONLY`;
    const slabRates = [...new Set([0, 5, 12, 18, 28, ...lines.map(l => l.gstRate)])].sort((a, b) => a - b);
    const bySlab = new Map(slabs.map(s => [s.rate, s]));
    const netRate = (l) => Number(l.rate) * (1 - Number(l.schemePercent || 0) / 100) * (1 - Number(l.discountPercent || 0) / 100);
    const copyLabel = copyText;
    // Columns of the item table. Pharma-only columns drop out when no line on this bill uses them,
    // so a bill of plain goods is not full of empty columns; the item name takes the freed width.
    const has = (f) => lines.some(l => { const v = f(l); return v !== undefined && v !== null && v !== '' && v !== 0; });
    const hasDisc = has(l => Number(l.schemePercent || 0)) || has(l => Number(l.discountPercent || 0));
    const R = { ...num, ...nw };
    const ALL = [
      { key: 'hsn', w: 7.2, head: ['HSN', 'Code'], style: nw, cell: l => l.hsn },
      { key: 'name', fixed: true, head: ['Item Name'], style: { fontWeight: 700, textTransform: 'uppercase' }, cell: l => <>{l.name}{l.variantLabel ? ` (${l.variantLabel})` : ''}{l.serialNo && <div style={{ fontWeight: 400 }}>S/N: {l.serialNo}</div>}{itemExtra(l) && <div style={{ fontWeight: 400, fontSize: '6.6pt', textTransform: 'none' }}>{itemExtra(l)}</div>}</> },
      { key: 'mfg', w: 8, head: ['MFG'], show: has(l => l.mfg), style: { textTransform: 'uppercase', fontSize: '6.1pt', padding: '2px 2px', overflowWrap: 'normal', wordBreak: 'normal', overflow: 'hidden' }, cell: l => l.mfg },
      { key: 'pack', w: 3.8, head: ['Pack'], show: has(l => l.pack), style: { textAlign: 'center', ...nw }, cell: l => l.pack },
      { key: 'batch', w: 7.6, head: ['Batch', 'No'], show: has(l => l.batchNo), style: { textAlign: 'center', fontSize: '7.4pt', ...nw }, cell: l => l.batchNo },
      { key: 'exp', w: 4.8, head: ['Exp'], show: has(l => l.expiryDate), style: { textAlign: 'center', ...nw }, cell: l => fmtExp(l.expiryDate) },
      { key: 'qty', fixed: true, w: 4, head: ['Qty'], style: R, cell: l => l.qty },
      { key: 'free', w: 3.6, head: ['Free'], show: has(l => Number(l.free || 0)), style: R, cell: l => l.free || '' },
      { key: 'sch', w: 3.4, head: ['Sch', '%'], show: has(l => Number(l.schemePercent || 0)), style: R, cell: l => (l.schemePercent ? l.schemePercent : '') },
      { key: 'mrp', w: 5.4, head: ['MRP'], show: has(l => Number(l.mrp || 0)), style: R, cell: l => (l.mrp ? n2(l.mrp) : '') },
      { key: 'rate', fixed: true, w: 5.2, head: ['S.Rate'], style: R, cell: l => n2(l.rate) },
      { key: 'disc', w: 3.6, head: ['Disc', '%'], show: has(l => Number(l.discountPercent || 0)), style: R, cell: l => (l.discountPercent ? l.discountPercent : '') },
      { key: 'net', w: 5.4, head: ['Net', 'Rate'], show: hasDisc, style: R, cell: l => netRate(l).toFixed(3) },
      { key: 'taxable', w: 6.2, head: ['Taxable', 'Amt'], style: R, cell: l => n2(l.taxable) },
      { key: 'gst', w: 5.6, head: inter ? ['IGST', '%'] : ['CGST+', 'SGST %'], style: { textAlign: 'center', ...nw }, cell: l => (inter ? l.gstRate : `${l.gstRate / 2}+${l.gstRate / 2}`) },
      { key: 'gstamt', w: 5.6, head: ['GST', 'Amt'], style: R, cell: l => n2(Number(l.cgst) + Number(l.sgst) + Number(l.igst)) },
      { key: 'amount', fixed: true, w: 6.4, head: ['Amount'], style: { ...R, fontWeight: 700 }, cell: l => n2(Number(l.qty) * Number(l.rate)) }
    ];
    const cols = applyColumns('pharma_a4', ALL);
    const nameWidth = Math.max(14, 100 - cols.filter(c => c.key !== 'name').reduce((a, c) => a + c.w, 0));

    const kv = (k, v, bold) => (
      <tr><td style={{ padding: '0 4px', whiteSpace: 'nowrap', width: '1%' }}>{L(k)}</td><td style={{ padding: '0 4px', fontWeight: bold ? 700 : 400 }}>: {v || ''}</td></tr>
    );

    return (
      <div className="print-sheet pharma-sheet" style={{ position: 'relative', fontFamily: font, fontSize: '8.4pt', color: '#000', display: 'flex', flexDirection: 'column', border: B }}>
        <Cancelled />
        {/* ---- header */}
        <div style={{ display: 'grid', gridTemplateColumns: '1.55fr 1fr 0.85fr', borderBottom: B }}>
          <div style={{ padding: '6px 8px', borderRight: B, display: 'flex', gap: 8, alignItems: 'center' }}>
            {showLogo && <StoreImg src={store.logoUrl} alt="" style={{ width: 46, height: 46, objectFit: 'contain' }} />}
            <div>
              <div style={{ fontSize: '14pt', fontWeight: 800, textTransform: 'uppercase', lineHeight: 1.15, color: accent }}>{store.name}</div>
              {cfg.tagline && <div style={{ fontStyle: 'italic' }}>{cfg.tagline}</div>}
              <div style={{ textTransform: 'uppercase' }}>{store.address}</div>
              <div>State: <strong style={{ textTransform: 'uppercase' }}>{store.state}-{storeStateCode}</strong>{store.phone ? <> Phone : {store.phone}</> : null} FOOD LIC. NO {showLicences ? store.fssaiNo : ''}</div>
            </div>
          </div>
          <div style={{ padding: '4px 2px', borderRight: B }}>
            <table style={{ borderCollapse: 'collapse', width: '100%' }}><tbody>
              {kv('PAN No', store.panNo)}
              {kv('GST No', store.gstin)}
              {kv('DL No', showLicences ? store.dlNo20B : '')}
              {kv('', showLicences ? store.dlNo21B : '')}
              {kv('FSSAI No', showLicences ? store.fssaiNo : '')}
            </tbody></table>
          </div>
          <div style={{ padding: '6px 8px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: '11pt', fontWeight: 800, color: accent }}>{titleText}</div>
              <div style={{ fontWeight: 700 }}>{invoice.paymentMode === 'credit' ? 'Credit' : invoice.paymentMode === 'cash' ? 'Cash' : String(invoice.paymentMode || '').toUpperCase()}</div>
            </div>
            {on('showTime') ? <div>{L('Time')} <span style={{ marginLeft: 24 }}>: {time}</span></div> : <div />}
          </div>
        </div>

        {/* ---- party + invoice details */}
        <div style={{ display: 'grid', gridTemplateColumns: '1.65fr 1fr', borderBottom: B }}>
          <div style={{ padding: '4px 8px', borderRight: B }}>
            <div>{L('To,')}</div>
            <div style={{ fontSize: '10pt', fontWeight: 800, textTransform: 'uppercase' }}>{invoice.customerName}</div>
            {invoice.customerAddress && <div style={{ textTransform: 'uppercase' }}>{invoice.customerAddress}</div>}
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>{L('State')}: <strong style={{ textTransform: 'uppercase' }}>{invoice.customerState || store.state}</strong></span>
              {invoice.area && <span>{L('Area')}: <strong style={{ textTransform: 'uppercase' }}>{invoice.area}</strong></span>}
            </div>
            {invoice.customerPhone && <div>{L('Phone')}: {invoice.customerPhone}</div>}
            {invoice.customerDlNumber && <div>{L('DL No.')}: {invoice.customerDlNumber}</div>}
            {custExtra.length > 0 && <div>{custExtra.join(' · ')}</div>}
          </div>
          <div style={{ padding: '4px 2px' }}>
            <table style={{ borderCollapse: 'collapse', width: '100%' }}><tbody>
              {kv('Invoice No.', invoice.invoiceNo, true)}
              {kv('Date', fmt(invoice.date))}
              {kv('Due Date', invoice.dueDate ? fmt(invoice.dueDate) : '')}
              {kv('Transporter', invoice.transporterName || 'DIRECT')}
              {kv('LR No. / Date', [invoice.lrNumber, invoice.lrDate].filter(Boolean).join(' / '))}
              {kv('GST No.', invoice.customerGstin)}
            </tbody></table>
          </div>
        </div>

        {/* ---- items: column lines run down to the footer */}
        <div style={{ flex: 1, display: 'flex' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', height: '100%', tableLayout: 'fixed' }}>
            <colgroup>
              {cols.map(c => <col key={c.key} style={{ width: `${c.key === 'name' ? nameWidth : c.w}%` }} />)}
            </colgroup>
            <thead>
              <tr>{cols.map(c => { const whole = c.head.join(' '); const tr = c.label ? null : L(whole); const parts = tr && tr !== whole ? [tr] : c.head; return <th key={c.key} style={th}>{parts.map((h, k) => <div key={k} style={{ whiteSpace: tr && tr !== whole ? 'normal' : 'nowrap', overflow: 'hidden' }}>{h}</div>)}</th>; })}</tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i} style={{ height: 1 }}>
                  {cols.map(c => <td key={c.key} style={{ ...td, ...c.style, borderBottom: 'none', borderTop: 'none' }}>{c.cell(l)}</td>)}
                </tr>
              ))}
              <tr>{cols.map(c => <td key={c.key} style={{ ...td, borderTop: 'none' }} />)}</tr>
            </tbody>
          </table>
        </div>

        {/* ---- tax slabs + totals */}
        <div style={{ display: 'grid', gridTemplateColumns: '1.65fr 1fr', borderTop: B }}>
          <div style={{ borderRight: B }}>
            {cfg.showGstTable !== false && <table style={{ borderCollapse: 'collapse', width: '100%' }}>
              <thead><tr>
                <th style={{ ...th, borderTop: 'none', borderLeft: 'none' }}>{L('Tax Slab')}</th><th style={{ ...th, borderTop: 'none' }}>{L('Taxable Amt')}</th>
                <th style={{ ...th, borderTop: 'none' }}>{L('CGST Amt')}</th><th style={{ ...th, borderTop: 'none' }}>{L('SGST Amt')}</th><th style={{ ...th, borderTop: 'none', borderRight: 'none' }}>{L('IGST Amt')}</th>
              </tr></thead>
              <tbody>
                {slabRates.map(r => {
                  const s = bySlab.get(r);
                  return (
                    <tr key={r}>
                      <td style={{ ...td, borderLeft: 'none', textAlign: 'right' }}>{r}%</td>
                      <td style={{ ...td, ...num }}>{s ? n2(s.taxable) : ''}</td>
                      <td style={{ ...td, ...num }}>{s && s.cgst ? n2(s.cgst) : ''}</td>
                      <td style={{ ...td, ...num }}>{s && s.sgst ? n2(s.sgst) : ''}</td>
                      <td style={{ ...td, ...num, borderRight: 'none' }}>{s && s.igst ? n2(s.igst) : ''}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>}
            {bank.length > 0 && <div style={{ padding: '3px 6px', borderTop: cfg.showGstTable !== false ? B : 'none' }}><strong>Bank:</strong> {bank.join(' · ')}</div>}
          </div>
          <table style={{ borderCollapse: 'collapse', width: '100%' }}>
            <tbody>
              {[
                ['Gross Amount', t.grossAmount ?? t.taxable],
                ['Discount', t.totalDiscount || 0],
                ['Net Taxable Amt', t.taxable],
                ['CGST Amt', t.cgst],
                ['SGST Amt', t.sgst],
                ['IGST Amt', t.igst],
                ['Other Adj. / Rounding', t.roundOff]
              ].map(([k, v]) => (
                <tr key={k}><td style={{ ...td, borderLeft: 'none', borderTop: 'none' }}>{L(k)}</td><td style={{ ...td, ...num, borderRight: 'none', borderTop: 'none' }}>₹{n2(v)}</td></tr>
              ))}
              <tr>
                <td style={{ ...td, borderLeft: 'none', fontWeight: 800, fontSize: '10pt', color: accent }}>{L('Net Payable')}</td>
                <td style={{ ...td, ...num, borderRight: 'none', fontWeight: 800, fontSize: '10pt', color: accent }}>₹{n2(t.grandTotal)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* ---- words, message, signature */}
        <div style={{ display: 'grid', gridTemplateColumns: '1.65fr 1fr', borderTop: B, minHeight: '18mm' }}>
          <div style={{ padding: '4px 8px', borderRight: B, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div>
              {on('showFooterNote') && cfg.footerNote && <div>{L('Message')} : {cfg.footerNote}</div>}
              {showWords && <div>{L('Words')}: <strong>{words}</strong></div>}
              {invoice.notes && <div>{L('Note')} : {invoice.notes}</div>}
              {invoice.paymentStatus !== 'paid' && !invoice.isCancelled && Number(invoice.paidAmount) > 0 && (
                <div>{L('Received')} ₹{n2(invoice.paidAmount)} · {L('Balance')} ₹{n2(balance)}</div>
              )}
              {on('showTerms') && cfg.termsText && <div style={{ fontSize: '7.4pt' }}>{cfg.termsText}</div>}
              {extraFooter.map((x, i) => <div key={i} style={{ fontSize: '7.4pt' }}>{x}</div>)}
              {f.pharmacist && on('showPharmacist') && store.pharmacistName && <div style={{ fontSize: '7.4pt' }}>{L('Pharmacist')}: {store.pharmacistName}{store.pharmacistRegNo ? ` (Reg. ${store.pharmacistRegNo})` : ''}</div>}
            </div>
            <div style={{ fontStyle: 'italic', marginTop: 4 }}>{copyLabel}</div>
          </div>
          <div style={{ padding: '4px 8px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', textAlign: 'right' }}>
            <div>{L('For')} <strong style={{ textTransform: 'uppercase' }}>{store.name}</strong></div>
            {qr && <div style={{ display: 'flex', justifyContent: 'center' }}>{qr}</div>}
            {showSign && <Signature />}
            {showSign && <div style={{ borderTop: '1px dotted #000', paddingTop: 2, fontStyle: 'italic' }}>{L('Authorised Signatory')}</div>}
          </div>
        </div>
        <div style={{ borderTop: B, padding: '3px 8px', fontWeight: 700, textTransform: 'uppercase' }}>
          {store.jurisdiction || (store.address ? '' : '')}
        </div>
      </div>
    );
  };

  // ---------------------------------------------------------------- thermal 80mm / 58mm
  const Thermal = ({ narrow = false }) => {
    const tCompact = Boolean(cfg.thermalCompact);
    return (
    <div className="print-sheet" style={{ width: narrow ? '52mm' : '72mm', margin: '0 auto', padding: narrow ? '1.5mm' : '2mm', fontFamily: gu ? font : 'Consolas, monospace', fontSize: narrow ? '10px' : '11px', position: 'relative' }}>
      <Cancelled />
      {showLogo && <div {...clickPart('logo')} style={{ textAlign: 'center' }}><StoreImg src={store.logoUrl} alt="" style={{ height: narrow ? 30 : 40, maxWidth: narrow ? '44mm' : '60mm', objectFit: 'contain' }} /></div>}
      <div style={{ textAlign: 'center', fontWeight: 700, fontSize: narrow ? '12px' : '13px' }}>{store.name}</div>
      {cfg.tagline && !tCompact && <div style={{ textAlign: 'center', fontSize: '10px', fontStyle: 'italic' }}>{cfg.tagline}</div>}
      {!tCompact && <div style={{ textAlign: 'center', fontSize: '10px' }}>{store.address}</div>}
      {store.phone && <div style={{ textAlign: 'center', fontSize: '10px' }}>Ph: {store.phone}</div>}
      {store.gstin && <div style={{ textAlign: 'center', fontSize: '10px' }}>GSTIN: {store.gstin}</div>}
      {showLicences && !tCompact && store.fssaiNo && <div style={{ textAlign: 'center', fontSize: '10px' }}>FSSAI: {store.fssaiNo}</div>}
      <div {...clickPart('title')} style={{ textAlign: 'center', fontWeight: 700, margin: '3px 0', textTransform: 'uppercase' }}>{titleText}</div>
      <div style={{ borderTop: '1px dashed #000', margin: '3px 0' }} />
      <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{invoice.invoiceNo}</span><span>{fmt(invoice.date)}</span></div>
      <div>To: {invoice.customerName}{invoice.customerGstin ? ` (${invoice.customerGstin})` : ''}</div>
      <div style={{ borderTop: '1px dashed #000', margin: '3px 0' }} />
      {lines.map((l, i) => (
        <div key={i} style={{ marginBottom: 2 }}>
          <div>{l.name}{l.variantLabel ? ` (${l.variantLabel})` : ''}{l.batchNo ? ` B:${l.batchNo}` : ''}</div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>{l.qty}{l.free ? `+${l.free}` : ''} x {n2(l.rate)}{tCompact ? '' : ` @${l.gstRate}%`}</span><span>{n2(l.lineTotal)}</span>
          </div>
        </div>
      ))}
      <div style={{ borderTop: '1px dashed #000', margin: '3px 0' }} />
      {!tCompact && (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Taxable</span><span>{n2(t.taxable)}</span></div>
          {inter ? <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>IGST</span><span>{n2(t.igst)}</span></div> : <>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>CGST</span><span>{n2(t.cgst)}</span></div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>SGST</span><span>{n2(t.sgst)}</span></div>
          </>}
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Round off</span><span>{n2(t.roundOff)}</span></div>
        </>
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: narrow ? '12px' : '13px' }}><span>{L('Total').toUpperCase()}</span><span>₹{n2(t.grandTotal)}</span></div>
      {cfg.showItemCount !== false && <div style={{ fontSize: '10px' }}>Items: {lines.length} · Qty: {totalQty}</div>}
      {cfg.showMrpSavings && mrpSavings > 0.5 && <div style={{ fontSize: '10px', fontWeight: 700 }}>Saved ₹{n2(mrpSavings)} on MRP</div>}
      {invoice.paymentStatus !== 'paid' && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Paid {n2(invoice.paidAmount)}</span><span>Due {n2(balance)}</span></div>}
      <div style={{ textAlign: 'center', marginTop: 4 }}>{invoice.paymentMode.toUpperCase()}</div>
      {qr ? <div style={{ textAlign: 'center', marginTop: 4 }}>{qr}</div> : (store.upiId && <div style={{ textAlign: 'center', fontSize: '10px' }}>UPI: {store.upiId}</div>)}
      {on('showTerms') && !tCompact && cfg.termsText && <div {...clickPart('terms')} style={{ textAlign: 'center', marginTop: 4, fontSize: '9px' }}>{cfg.termsText}</div>}
      {!tCompact && extraFooter.map((x, i) => <div key={i} style={{ textAlign: 'center', fontSize: '9px' }}>{x}</div>)}
      {on('showFooterNote') && <div {...clickPart('footer')} style={{ textAlign: 'center', marginTop: 6, fontSize: '10px' }}>{cfg.footerNote || 'Thank you!'}</div>}
    </div>
    );
  };

  // ---------------------------------------------------------------- labels
  const Labels = () => (
    <div className="print-sheet" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '4mm' }}>
      {lines.map((l, i) => (
        <div key={i} style={{ border: '1px solid #0f172a', padding: '3mm', textAlign: 'center', fontSize: '0.72rem' }}>
          <div style={{ fontWeight: 700, color: '#475569' }}>{store.name}</div>
          <div style={{ fontWeight: 800, fontSize: '0.85rem' }}>{l.name}</div>
          {l.variantLabel && <div>{l.variantLabel}</div>}
          {l.batchNo && <div>Batch {l.batchNo}{l.expiryDate ? ` · Exp ${l.expiryDate}` : ''}</div>}
          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, marginTop: 3 }}>
            <span>MRP {inr(l.mrp || l.rate)}</span><span>Rate {inr(l.rate)}</span>
          </div>
        </div>
      ))}
    </div>
  );

  const body = (
    <>
      {format === 'pharma_a4' && <PharmaA4 />}
      {format === 'standard_a4' && <A4 pharma={false} />}
      {format === 'a5' && <A4 pharma={false} compact />}
      {format === 'thermal_80mm' && <Thermal />}
      {format === 'thermal_58mm' && <Thermal narrow />}
      {format === 'labels' && <Labels />}
    </>
  );
  if (bare) return body;
  return (
    <>
      {!preview && <PrintPageStyle format={format} cfg={cfg} />}
      <div className={preview ? '' : printAreaClass(format)}>{body}</div>
    </>
  );
}

export default function InvoicePrintModal({ invoice, store, profile, onClose }) {
  const [format, setFormat] = useState(() => {
    const preferred = store?.printFormat || profile.defaults.printFormat;
    return preferred === 'pharma_a4' && !profile.features.drugLicense ? 'standard_a4' : preferred;
  });
  const [copy, setCopy] = useState(COPIES[0]);
  const [copies, setCopies] = useState(() => Math.min(3, Math.max(1, Number(store?.billDefaults?.printCopies) || 1)));
  if (!invoice) return null;
  const f = profile.features;
  const paged = format.endsWith('a4') || format === 'a5';
  const copyList = paged && copies > 1 ? COPIES.slice(0, copies) : [copy];
  const labels = { original: 'Original Copy', duplicate: 'Duplicate Copy', triplicate: 'Triplicate Copy', ...Object.fromEntries(Object.entries(store?.invoiceConfig?.copyLabels || {}).filter(([, v]) => v)) };
  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: format === 'thermal_80mm' || format === 'thermal_58mm' ? 460 : 960 }}>
        <div className="no-print" style={{ padding: '0.9rem 1.25rem', borderBottom: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <div className="strong">{invoice.invoiceNo} · {invoice.customerName}</div>
          <div className="toolbar-group">
            <select className="form-input" style={{ width: 'auto' }} value={format} onChange={e => setFormat(e.target.value)}>
              {f.drugLicense && <option value="pharma_a4">Pharma A4 (20-B/21-B)</option>}
              <option value="standard_a4">GST Invoice A4</option>
              <option value="a5">GST Invoice A5 (half page)</option>
              <option value="thermal_80mm">Thermal receipt 80mm</option>
              <option value="thermal_58mm">Thermal receipt 58mm</option>
              <option value="labels">Price labels</option>
            </select>
            {paged && (
              <select className="form-input" style={{ width: 'auto' }} value={copies} onChange={e => setCopies(Number(e.target.value))} title="Copies to print">
                <option value={1}>1 copy</option>
                <option value={2}>2 copies</option>
                <option value={3}>3 copies</option>
              </select>
            )}
            {paged && copies === 1 && (
              <select className="form-input" style={{ width: 'auto' }} value={copy} onChange={e => setCopy(e.target.value)}>
                <option value={COPIES[0]}>{labels.original}</option>
                <option value={COPIES[1]}>{labels.duplicate}</option>
                <option value={COPIES[2]}>{labels.triplicate}</option>
              </select>
            )}
            <button className="btn-action btn-blue" onClick={() => window.print()}><Printer size={15} /> Print / Save PDF</button>
            <button className="btn-action btn-light" onClick={onClose}><X size={15} /> Close</button>
          </div>
        </div>
        <div style={{ padding: '1.25rem', background: '#fff' }}>
          <PrintPageStyle format={format} cfg={store?.invoiceConfig || {}} />
          <div className={printAreaClass(format)}>
            {copyList.map((c, i) => (
              <div key={c} className="print-copy" style={{ marginBottom: i < copyList.length - 1 ? 16 : 0 }}>
                <PrintDocument invoice={invoice} store={store} profile={profile} format={format} copy={c} bare />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
