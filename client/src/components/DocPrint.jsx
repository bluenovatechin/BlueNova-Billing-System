import React from 'react';
import { Printer, X } from 'lucide-react';
import { numberToWordsINR } from '../utils/words';
import { printKit } from '../utils/printFormat';
import { PrintPageStyle, printAreaClass } from './InvoicePrintModal';

/**
 * Printable credit / debit note, write-off, receipt, payment / expense voucher and purchase bill.
 * Uses the same design settings as bills (Settings → Design & Branding).
 */
export const DOC_KINDS = {
  credit_note: 'Credit Note',
  debit_note: 'Debit Note',
  expiry_writeoff: 'Write-Off',
  receipt: 'Receipt',
  payment: 'Payment Voucher',
  purchase: 'Purchase Bill'
};

export function docKindOf(doc) {
  if (doc.noteType) return doc.noteType;
  if (doc.voucherType) return doc.voucherType === 'Receipt' ? 'receipt' : 'payment';
  return 'purchase';
}

export function DocPrint({ kind, doc, store, preview = false }) {
  const cfg = store?.invoiceConfig || {};
  const { fmt, n2, L, font } = printKit(cfg);
  const accent = cfg.accentColor || '#0f172a';
  const headerBg = cfg.headerBgColor || '#f8fafc';
  const on = (k) => cfg[k] !== false;
  const isVoucher = kind === 'receipt' || kind === 'payment';
  const expense = doc.voucherType === 'Expense';
  const title = (cfg.docTitles?.[kind] || '').trim() || L(expense ? 'Expense Voucher' : DOC_KINDS[kind]);
  const number = doc.noteNo || doc.voucherNo || doc.billNo;
  const lines = doc.lines || [];
  const t = doc.totals || {};
  const inter = doc.isInterState;
  const amount = isVoucher ? Number(doc.amount || 0) : Number(t.grandTotal || 0);
  const cell = { padding: '3px 5px', borderBottom: '1px solid #e2e8f0', verticalAlign: 'top' };
  const head = { ...cell, fontWeight: 700, textAlign: 'left', background: headerBg, borderBottom: `1.5px solid ${accent}`, whiteSpace: 'nowrap' };
  const R = { textAlign: 'right' };
  const extraFooter = String(cfg.extraFooter || '').split('\n').map(x => x.trim()).filter(Boolean);
  const party = kind === 'purchase'
    ? { label: L('Supplier'), name: doc.supplierName, gstin: doc.supplierGstin, state: doc.supplierState, dl: doc.supplierDlNumber }
    : isVoucher
      ? { label: L(kind === 'receipt' ? 'Received with thanks from' : 'Paid to'), name: doc.partyName }
      : { label: L('Party'), name: doc.partyName, gstin: doc.partyGstin, state: doc.partyState };
  const hasBatch = lines.some(l => l.batchNo);
  const hasFree = lines.some(l => Number(l.free) > 0);

  const sheet = (
    <div className="print-sheet" style={{ position: 'relative', border: `1.5px solid ${accent}`, padding: '1rem', fontSize: '0.76rem', fontFamily: font, color: '#0f172a', background: '#fff' }}>
      {doc.isCancelled && <div style={{ position: 'absolute', top: '35%', left: 0, right: 0, textAlign: 'center', fontSize: '3.5rem', fontWeight: 900, color: 'rgba(220,38,38,0.18)', transform: 'rotate(-18deg)' }}>CANCELLED</div>}
      {/* header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', background: headerBg, borderBottom: `2px solid ${accent}`, padding: '0.6rem', margin: '-1rem -1rem 0.75rem' }}>
        <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center' }}>
          {on('showLogo') && store.logoUrl && <img src={store.logoUrl} alt="" style={{ width: 50, height: 50, objectFit: 'contain' }} />}
          <div>
            <div style={{ fontSize: '1.15rem', fontWeight: 800, color: accent, textTransform: 'uppercase' }}>{store.name}</div>
            {cfg.tagline && <div style={{ fontStyle: 'italic', color: '#475569' }}>{cfg.tagline}</div>}
            <div>{store.address}</div>
            <div>{[store.phone && `Ph: ${store.phone}`, store.gstin && `GSTIN: ${store.gstin}`].filter(Boolean).join(' · ')}</div>
            {on('showLicenseNumbers') && (store.dlNo20B || store.dlNo21B) && <div>D.L. No: {[store.dlNo20B, store.dlNo21B].filter(Boolean).join(', ')}</div>}
          </div>
        </div>
        <div style={{ textAlign: 'right', minWidth: 170 }}>
          <div style={{ fontSize: '1rem', fontWeight: 800, color: accent, textTransform: 'uppercase' }}>{title}</div>
          <div>{L('No.')}: <strong>{number}</strong></div>
          <div>{L('Date')}: <strong>{fmt(doc.date)}</strong></div>
          {kind === 'purchase' && <div>{L('Supplier bill')}: <strong>{doc.supplierBillNo}</strong></div>}
          {kind === 'purchase' && doc.dueDate && <div>{L('Due Date')}: {fmt(doc.dueDate)}</div>}
          {doc.originalInvoiceNo && <div>{L('Against')}: {doc.originalInvoiceNo}</div>}
          {doc.reason && <div>{L('Reason')}: {doc.reason}</div>}
        </div>
      </div>

      {/* party */}
      {party.name && (
        <div style={{ marginBottom: '0.6rem' }}>
          <div style={{ fontSize: '0.66rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>{party.label}</div>
          <div style={{ fontSize: '0.95rem', fontWeight: 700 }}>{party.name}</div>
          {(party.gstin || party.state || party.dl) && <div>{[party.gstin && `GSTIN: ${party.gstin}`, party.state, party.dl && `DL: ${party.dl}`].filter(Boolean).join(' · ')}</div>}
        </div>
      )}

      {/* body: items, or the payment */}
      {!isVoucher ? (
        <>
          <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '0.6rem' }}>
            <thead>
              <tr>
                <th style={head}>#</th><th style={head}>{L('Item Name')}</th><th style={head}>HSN</th>
                {hasBatch && <th style={head}>{L('Batch')}</th>}{hasBatch && <th style={head}>{L('Exp')}</th>}
                <th style={{ ...head, ...R }}>{L('Qty')}</th>{hasFree && <th style={{ ...head, ...R }}>{L('Free')}</th>}
                <th style={{ ...head, ...R }}>{L('Rate')}</th><th style={{ ...head, ...R }}>{L('Taxable')}</th><th style={{ ...head, ...R }}>GST</th>
                <th style={{ ...head, ...R }}>{inter ? 'IGST' : 'CGST / SGST'}</th><th style={{ ...head, ...R }}>{L('Amount')}</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td style={cell}>{i + 1}</td>
                  <td style={cell}><strong>{l.name}</strong>{l.variantLabel ? ` (${l.variantLabel})` : ''}{l.bucket === 'damaged' && <div style={{ fontSize: '0.64rem', color: '#9f1239' }}>Expiry / breakage stock{l.rateBasis ? ` · ${l.rateBasis}` : ''}</div>}</td>
                  <td style={cell}>{l.hsn}</td>
                  {hasBatch && <td style={{ ...cell, fontFamily: 'Consolas, monospace' }}>{l.batchNo}</td>}{hasBatch && <td style={cell}>{l.expiryDate}</td>}
                  <td style={{ ...cell, ...R }}>{l.qty} {l.unit || ''}</td>{hasFree && <td style={{ ...cell, ...R }}>{l.free || ''}</td>}
                  <td style={{ ...cell, ...R }}>{n2(l.rate)}</td><td style={{ ...cell, ...R }}>{n2(l.taxable)}</td><td style={{ ...cell, ...R }}>{l.gstRate}%</td>
                  <td style={{ ...cell, ...R }}>{inter ? n2(l.igst) : `${n2(l.cgst)} / ${n2(l.sgst)}`}</td>
                  <td style={{ ...cell, ...R, fontWeight: 700 }}>{n2(l.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ display: 'grid', gridTemplateColumns: '1.3fr 0.7fr', gap: '1rem', borderTop: `1.5px solid ${accent}`, paddingTop: '0.5rem' }}>
            <div>{on('showAmountInWords') && <div><strong>{L('Amount in words')}:</strong> {numberToWordsINR(amount)}</div>}</div>
            <div>
              {[[L('Taxable'), t.taxable], ...(inter ? [['IGST', t.igst]] : [['CGST', t.cgst], ['SGST', t.sgst]]), [L('Round off'), t.roundOff]].map(([k, v]) => (
                <div key={k} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{k}</span><span>{n2(v)}</span></div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: '1rem', color: accent, borderTop: `2px solid ${accent}`, marginTop: 3, paddingTop: 3 }}>
                <span>{L('Total')}</span><span>₹{n2(amount)}</span>
              </div>
            </div>
          </div>
        </>
      ) : (
        <div style={{ marginBottom: '0.6rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', border: `1.5px solid ${accent}`, borderRadius: 4, padding: '0.6rem 0.8rem', marginBottom: '0.5rem' }}>
            <div>
              <div><strong>{L('Mode')}:</strong> {String(doc.paymentMode || '').toUpperCase()}{doc.referenceNo ? ` · ${L('Ref')}: ${doc.referenceNo}` : ''}</div>
              {expense && <div><strong>{doc.ledgerName}</strong></div>}
              {doc.narration && <div><strong>{L('Narration')}:</strong> {doc.narration}</div>}
              {on('showAmountInWords') && <div style={{ marginTop: 3 }}><strong>{L('Amount in words')}:</strong> {numberToWordsINR(amount)}</div>}
            </div>
            <div style={{ fontSize: '1.4rem', fontWeight: 800, color: accent }}>₹{n2(amount)}</div>
          </div>
          {(doc.allocations || []).length > 0 && (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr><th style={head}>{L('Adjusted against')}</th><th style={{ ...head, ...R }}>{L('Amount')}</th></tr></thead>
              <tbody>
                {doc.allocations.map((a, i) => <tr key={i}><td style={cell}>{a.docType === 'opening' ? L('Opening balance') : a.docNo}</td><td style={{ ...cell, ...R }}>{n2(a.amount)}</td></tr>)}
                {Number(doc.onAccount) > 0.005 && <tr><td style={cell}>{L('Advance')}</td><td style={{ ...cell, ...R }}>{n2(doc.onAccount)}</td></tr>}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* footer */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: '1.25rem', gap: '1rem' }}>
        <div style={{ color: '#475569', fontSize: '0.7rem' }}>
          {extraFooter.map((x, i) => <div key={i}>{x}</div>)}
          {store.jurisdiction && <div>{store.jurisdiction}</div>}
          {isVoucher && <div style={{ marginTop: '1.5rem' }}>{L(kind === 'receipt' ? "Payer's signature" : "Receiver's signature")}</div>}
        </div>
        {on('showSignature') && (
          <div style={{ textAlign: 'right' }}>
            <div>{L('For')} <strong>{store.name}</strong></div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'flex-end', gap: 6, minHeight: 40 }}>
              {cfg.stampUrl && <img src={cfg.stampUrl} alt="" style={{ height: 42, maxWidth: 90, objectFit: 'contain' }} />}
              {cfg.signatureUrl && <img src={cfg.signatureUrl} alt="" style={{ height: 34, maxWidth: 120, objectFit: 'contain' }} />}
            </div>
            <div>{L('Authorised Signatory')}</div>
          </div>
        )}
      </div>
    </div>
  );
  if (preview) return sheet;
  const format = store?.printFormat === 'a5' ? 'a5' : 'standard_a4';
  return (
    <>
      <PrintPageStyle format={format} cfg={cfg} />
      <div className={printAreaClass(format)}>{sheet}</div>
    </>
  );
}

export default function DocPrintModal({ doc, store, onClose }) {
  if (!doc) return null;
  const kind = docKindOf(doc);
  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: 900 }}>
        <div className="no-print" style={{ padding: '0.9rem 1.25rem', borderBottom: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
          <div className="strong">{doc.noteNo || doc.voucherNo || doc.billNo} · {doc.partyName || doc.supplierName}</div>
          <div className="toolbar-group">
            <button className="btn-action btn-blue" onClick={() => window.print()}><Printer size={15} /> Print / Save PDF</button>
            <button className="btn-action btn-light" onClick={onClose}><X size={15} /> Close</button>
          </div>
        </div>
        <div style={{ padding: '1.25rem', background: '#fff' }}>
          <DocPrint kind={kind} doc={doc} store={store} />
        </div>
      </div>
    </div>
  );
}
