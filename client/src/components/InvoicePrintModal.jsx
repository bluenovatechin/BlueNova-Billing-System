import React, { useState } from 'react';
import { Printer, X } from 'lucide-react';
import { numberToWordsINR } from '../utils/words';
import { inr } from '../utils/format';
import { stateByName } from '../utils/industry';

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

export default function InvoicePrintModal({ invoice, store, profile, onClose }) {
  const [format, setFormat] = useState(() => {
    const preferred = store?.printFormat || profile.defaults.printFormat;
    return preferred === 'pharma_a4' && !profile.features.drugLicense ? 'standard_a4' : preferred;
  });
  const [copy, setCopy] = useState('ORIGINAL FOR RECIPIENT');
  if (!invoice) return null;

  const f = profile.features;
  const cfg = store?.invoiceConfig || {};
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
  const bank = [store?.bankName && `Bank: ${store.bankName}${store.bankBranch ? `, ${store.bankBranch}` : ''}`, store?.bankAccountNo && `A/c: ${store.bankAccountNo}`, store?.bankIfsc && `IFSC: ${store.bankIfsc}`, store?.upiId && `UPI: ${store.upiId}`].filter(Boolean);
  const slabs = rateSummary(lines, inter);

  const extraCols = [
    f.mfg ? { key: 'mfg', label: profile.mfgLabel, w: 70, get: l => l.mfg } : null,
    f.pack ? { key: 'pack', label: 'Pack', w: 45, get: l => l.pack } : null,
    f.variants ? { key: 'variant', label: 'Size/Colour', w: 70, get: l => l.variantLabel } : null,
    f.batch ? { key: 'batch', label: 'Batch', w: 70, get: l => l.batchNo, mono: true } : null,
    f.expiry ? { key: 'exp', label: 'Exp', w: 50, get: l => l.expiryDate } : null
  ].filter(c => c && lines.some(l => c.get(l)));

  const Cancelled = () => invoice.isCancelled ? (
    <div style={{ position: 'absolute', top: '40%', left: 0, right: 0, textAlign: 'center', fontSize: '4rem', fontWeight: 900, color: 'rgba(220,38,38,0.18)', transform: 'rotate(-18deg)', pointerEvents: 'none' }}>CANCELLED</div>
  ) : null;

  // ---------------------------------------------------------------- A4 (pharma / standard)
  const A4 = ({ pharma }) => (
    <div className="print-sheet" style={{ position: 'relative', border: `1.5px solid ${accent}`, padding: '1.25rem', fontSize: '0.78rem', fontFamily: 'Segoe UI, Arial, sans-serif' }}>
      <Cancelled />
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.68rem', fontWeight: 700, color: '#475569', marginBottom: 4 }}>
        <span>{pharma ? 'TAX INVOICE (FORM 20-B / 21-B)' : 'TAX INVOICE'}</span>
        <span>{copy}</span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', background: headerBg, borderBottom: `2px solid ${accent}`, padding: '0.75rem', margin: '0 -1.25rem 0.75rem' }}>
        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
          {showLogo && <img src={store.logoUrl} alt="" style={{ width: 58, height: 58, objectFit: 'contain' }} />}
          <div>
            <div style={{ fontSize: '1.3rem', fontWeight: 800, color: accent, textTransform: 'uppercase' }}>{store.name}</div>
            {cfg.tagline && <div style={{ fontStyle: 'italic', color: '#475569' }}>{cfg.tagline}</div>}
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
        <div style={{ textAlign: 'right', minWidth: 190 }}>
          <div style={{ fontSize: '1rem', fontWeight: 800, color: accent }}>{store.gstin ? 'TAX INVOICE' : 'BILL OF SUPPLY'}</div>
          <div>Invoice No: <strong>{invoice.invoiceNo}</strong></div>
          <div>Date: <strong>{fmt(invoice.date)}</strong></div>
          {invoice.dueDate && invoice.paymentStatus !== 'paid' && <div>Due: {fmt(invoice.dueDate)}</div>}
          <div>Payment: <strong style={{ textTransform: 'uppercase' }}>{invoice.paymentMode}</strong></div>
          {invoice.transporterName && invoice.transporterName !== 'DIRECT' && <div>Transport: {invoice.transporterName}{invoice.lrNumber ? ` · LR ${invoice.lrNumber}` : ''}</div>}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 0.7fr', gap: '1rem', marginBottom: '0.75rem' }}>
        <div>
          <div style={{ fontSize: '0.68rem', fontWeight: 700, color: '#64748b' }}>BILL TO</div>
          <div style={{ fontSize: '0.95rem', fontWeight: 700 }}>{invoice.customerName}</div>
          {invoice.customerAddress && <div>{invoice.customerAddress}</div>}
          {invoice.customerPhone && <div>Ph: {invoice.customerPhone}</div>}
          <div>{invoice.customerGstin ? <strong>GSTIN: {invoice.customerGstin}</strong> : 'Unregistered (B2C)'}</div>
          {invoice.customerDlNumber && <div>D.L. No: {invoice.customerDlNumber}</div>}
        </div>
        <div style={{ border: '1px solid #e2e8f0', borderRadius: 4, padding: '0.5rem' }}>
          <div>Place of supply: <strong>{invoice.customerState || store.state} ({posCode || storeStateCode})</strong></div>
          <div>Supply type: <strong>{inter ? 'Inter-state (IGST)' : 'Intra-state (CGST+SGST)'}</strong></div>
          {invoice.notes && <div>Note: {invoice.notes}</div>}
        </div>
      </div>

      <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '0.75rem' }}>
        <thead>
          <tr style={{ background: headerBg }}>
            <th style={head}>#</th>
            <th style={head}>Description</th>
            <th style={head}>HSN</th>
            {extraCols.map(c => <th key={c.key} style={head}>{c.label}</th>)}
            <th style={{ ...head, textAlign: 'right' }}>Qty</th>
            {lines.some(l => l.free) && <th style={{ ...head, textAlign: 'right' }}>Free</th>}
            {lines.some(l => l.mrp) && <th style={{ ...head, textAlign: 'right' }}>MRP</th>}
            <th style={{ ...head, textAlign: 'right' }}>Rate</th>
            {lines.some(l => l.discount) && <th style={{ ...head, textAlign: 'right' }}>Disc</th>}
            <th style={{ ...head, textAlign: 'right' }}>Taxable</th>
            <th style={{ ...head, textAlign: 'right' }}>GST</th>
            {inter ? <th style={{ ...head, textAlign: 'right' }}>IGST</th> : <><th style={{ ...head, textAlign: 'right' }}>CGST</th><th style={{ ...head, textAlign: 'right' }}>SGST</th></>}
            <th style={{ ...head, textAlign: 'right' }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td style={cell}>{i + 1}</td>
              <td style={cell}>
                <div style={{ fontWeight: 700 }}>{l.name}</div>
                {l.composition && <div style={{ fontSize: '0.66rem', color: '#475569' }}>{l.composition}</div>}
                {l.serialNo && <div style={{ fontSize: '0.66rem' }}>S/N: {l.serialNo}</div>}
                {l.warrantyMonths > 0 && <div style={{ fontSize: '0.66rem' }}>Warranty: {l.warrantyMonths} months</div>}
              </td>
              <td style={cell}>{l.hsn}</td>
              {extraCols.map(c => <td key={c.key} style={{ ...cell, fontFamily: c.mono ? 'Consolas, monospace' : undefined }}>{c.get(l) || '—'}</td>)}
              <td style={{ ...cell, textAlign: 'right' }}>{l.qty} {l.unit}</td>
              {lines.some(x => x.free) && <td style={{ ...cell, textAlign: 'right' }}>{l.free || ''}</td>}
              {lines.some(x => x.mrp) && <td style={{ ...cell, textAlign: 'right' }}>{l.mrp ? n2(l.mrp) : ''}</td>}
              <td style={{ ...cell, textAlign: 'right' }}>{n2(l.rate)}{l.taxInclusive ? '*' : ''}</td>
              {lines.some(x => x.discount) && <td style={{ ...cell, textAlign: 'right' }}>{l.discount ? n2(l.discount) : ''}</td>}
              <td style={{ ...cell, textAlign: 'right' }}>{n2(l.taxable)}</td>
              <td style={{ ...cell, textAlign: 'right' }}>{l.gstRate}%</td>
              {inter ? <td style={{ ...cell, textAlign: 'right' }}>{n2(l.igst)}</td> : <><td style={{ ...cell, textAlign: 'right' }}>{n2(l.cgst)}</td><td style={{ ...cell, textAlign: 'right' }}>{n2(l.sgst)}</td></>}
              <td style={{ ...cell, textAlign: 'right', fontWeight: 700 }}>{n2(l.lineTotal)}</td>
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
              <thead><tr><th style={head}>GST %</th><th style={{ ...head, textAlign: 'right' }}>Taxable</th>{inter ? <th style={{ ...head, textAlign: 'right' }}>IGST</th> : <><th style={{ ...head, textAlign: 'right' }}>CGST</th><th style={{ ...head, textAlign: 'right' }}>SGST</th></>}<th style={{ ...head, textAlign: 'right' }}>Total tax</th></tr></thead>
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
          {showWords && <div><strong>Amount in words:</strong> {words}</div>}
          {bank.length > 0 && <div style={{ marginTop: 4 }}><strong>Bank details:</strong> {bank.join(' · ')}</div>}
          {cfg.termsText && <div style={{ marginTop: 4, color: '#475569' }}><strong>Terms:</strong> {cfg.termsText}</div>}
          {store.jurisdiction && <div style={{ color: '#475569' }}>{store.jurisdiction}</div>}
        </div>
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Gross</span><span>{n2(t.grossAmount ?? t.taxable)}</span></div>
          {Number(t.totalDiscount) > 0 && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Discount</span><span>- {n2(t.totalDiscount)}</span></div>}
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Taxable value</span><span>{n2(t.taxable)}</span></div>
          {inter ? <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>IGST</span><span>{n2(t.igst)}</span></div> : <>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>CGST</span><span>{n2(t.cgst)}</span></div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>SGST</span><span>{n2(t.sgst)}</span></div>
          </>}
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Round off</span><span>{t.roundOff >= 0 ? '+' : ''}{n2(t.roundOff)}</span></div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '1.05rem', fontWeight: 800, borderTop: `2px solid ${accent}`, marginTop: 4, paddingTop: 4, color: accent }}>
            <span>Grand Total</span><span>₹{n2(t.grandTotal)}</span>
          </div>
          {invoice.paymentStatus !== 'paid' && !invoice.isCancelled && (
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 3 }}><span>Received ₹{n2(invoice.paidAmount)}</span><strong>Balance ₹{n2(balance)}</strong></div>
          )}
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: '1.75rem', fontSize: '0.74rem' }}>
        <div>
          {pharma && f.pharmacist && (store.pharmacistName || store.pharmacistRegNo) && (
            <div>Registered Pharmacist: {store.pharmacistName}{store.pharmacistRegNo ? ` (Reg. ${store.pharmacistRegNo})` : ''}</div>
          )}
          {cfg.footerNote && <div style={{ fontWeight: 700, color: accent }}>{cfg.footerNote}</div>}
          <div style={{ color: '#94a3b8', fontSize: '0.64rem' }}>Customer's signature</div>
        </div>
        {showSign && <div style={{ textAlign: 'right' }}><div>For <strong>{store.name}</strong></div><div style={{ marginTop: '1.75rem' }}>Authorised Signatory</div></div>}
      </div>
    </div>
  );

  // ---------------------------------------------------------------- thermal 80mm
  const Thermal = () => (
    <div className="print-sheet" style={{ width: '72mm', margin: '0 auto', padding: '2mm', fontFamily: 'Consolas, monospace', fontSize: '11px', position: 'relative' }}>
      <Cancelled />
      <div style={{ textAlign: 'center', fontWeight: 700, fontSize: '13px' }}>{store.name}</div>
      <div style={{ textAlign: 'center', fontSize: '10px' }}>{store.address}</div>
      {store.phone && <div style={{ textAlign: 'center', fontSize: '10px' }}>Ph: {store.phone}</div>}
      {store.gstin && <div style={{ textAlign: 'center', fontSize: '10px' }}>GSTIN: {store.gstin}</div>}
      {showLicences && store.fssaiNo && <div style={{ textAlign: 'center', fontSize: '10px' }}>FSSAI: {store.fssaiNo}</div>}
      <div style={{ textAlign: 'center', fontWeight: 700, margin: '3px 0' }}>{store.gstin ? 'TAX INVOICE' : 'BILL OF SUPPLY'}</div>
      <div style={{ borderTop: '1px dashed #000', margin: '3px 0' }} />
      <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{invoice.invoiceNo}</span><span>{fmt(invoice.date)}</span></div>
      <div>To: {invoice.customerName}{invoice.customerGstin ? ` (${invoice.customerGstin})` : ''}</div>
      <div style={{ borderTop: '1px dashed #000', margin: '3px 0' }} />
      {lines.map((l, i) => (
        <div key={i} style={{ marginBottom: 2 }}>
          <div>{l.name}{l.variantLabel ? ` (${l.variantLabel})` : ''}{l.batchNo ? ` B:${l.batchNo}` : ''}</div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>{l.qty}{l.free ? `+${l.free}` : ''} x {n2(l.rate)} @{l.gstRate}%</span><span>{n2(l.lineTotal)}</span>
          </div>
        </div>
      ))}
      <div style={{ borderTop: '1px dashed #000', margin: '3px 0' }} />
      <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Taxable</span><span>{n2(t.taxable)}</span></div>
      {inter ? <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>IGST</span><span>{n2(t.igst)}</span></div> : <>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>CGST</span><span>{n2(t.cgst)}</span></div>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>SGST</span><span>{n2(t.sgst)}</span></div>
      </>}
      <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Round off</span><span>{n2(t.roundOff)}</span></div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: '13px' }}><span>TOTAL</span><span>₹{n2(t.grandTotal)}</span></div>
      {invoice.paymentStatus !== 'paid' && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Paid {n2(invoice.paidAmount)}</span><span>Due {n2(balance)}</span></div>}
      <div style={{ textAlign: 'center', marginTop: 4 }}>{invoice.paymentMode.toUpperCase()}</div>
      {store.upiId && <div style={{ textAlign: 'center', fontSize: '10px' }}>UPI: {store.upiId}</div>}
      <div style={{ textAlign: 'center', marginTop: 6, fontSize: '10px' }}>{cfg.footerNote || 'Thank you!'}</div>
    </div>
  );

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

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: format === 'thermal_80mm' ? 460 : 960 }}>
        <div className="no-print" style={{ padding: '0.9rem 1.25rem', borderBottom: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <div className="strong">{invoice.invoiceNo} · {invoice.customerName}</div>
          <div className="toolbar-group">
            <select className="form-input" style={{ width: 'auto' }} value={format} onChange={e => setFormat(e.target.value)}>
              {f.drugLicense && <option value="pharma_a4">Pharma A4 (20-B/21-B)</option>}
              <option value="standard_a4">GST Invoice A4</option>
              <option value="thermal_80mm">Thermal receipt 80mm</option>
              <option value="labels">Price labels</option>
            </select>
            {format.endsWith('a4') && (
              <select className="form-input" style={{ width: 'auto' }} value={copy} onChange={e => setCopy(e.target.value)}>
                <option>ORIGINAL FOR RECIPIENT</option>
                <option>DUPLICATE FOR TRANSPORTER</option>
                <option>TRIPLICATE FOR SUPPLIER</option>
              </select>
            )}
            <button className="btn-action btn-blue" onClick={() => window.print()}><Printer size={15} /> Print / Save PDF</button>
            <button className="btn-action btn-light" onClick={onClose}><X size={15} /> Close</button>
          </div>
        </div>
        <div style={{ padding: '1.25rem', background: '#fff' }}>
          <div className={`print-area ${format === 'thermal_80mm' ? 'thermal' : ''}`}>
            {format === 'pharma_a4' && <A4 pharma />}
            {format === 'standard_a4' && <A4 pharma={false} />}
            {format === 'thermal_80mm' && <Thermal />}
            {format === 'labels' && <Labels />}
          </div>
        </div>
      </div>
    </div>
  );
}
