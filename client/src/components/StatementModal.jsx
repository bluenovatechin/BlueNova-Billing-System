import React, { useEffect, useState } from 'react';
import { Printer, X, MessageCircle, Wallet } from 'lucide-react';
import { api } from '../api';
import { useT } from '../prefs';
import { inr, fmtDate, financialYearRange } from '../utils/format';
import { DateRange, toast } from './ui';
import { printKit, fillTemplate, templateOf, whatsappUrl } from '../utils/printFormat';
import { PrintPageStyle } from './InvoicePrintModal';

/**
 * Account statement (ledger) of one buyer or supplier: printable on A4 and shareable on WhatsApp.
 * Customer: Debit = bills (they owe more), Credit = receipts / returns. Supplier: the other way round.
 */
export default function StatementModal({ store, partyType, partyId, onClose, isOwner, onChanged }) {
  const t = useT();
  const [range, setRange] = useState(financialYearRange());
  const [data, setData] = useState(null);

  const load = () => api.getStatement(store._id, partyType, partyId, range).then(setData).catch(err => toast.error(err.message));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [partyId, range]);

  const isCust = partyType === 'customer';
  const bal = data?.balance;
  const owes = (n) => (n > 0.005 ? (isCust ? t('to receive') : t('to pay')) : n < -0.005 ? t('advance') : '');

  const applyAdvance = async () => {
    try {
      const r = await api.applyAdvance(store._id, partyType, partyId);
      toast.success(r.applied > 0 ? t('{amt} advance adjusted against bills', { amt: inr(r.applied) }) : t('No open bills to adjust against'));
      load();
      onChanged?.();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const cfg = store.invoiceConfig || {};
  const kit = printKit(cfg);
  const accent = cfg.accentColor || '#0f172a';
  const docTitle = (cfg.docTitles?.statement || '').trim() || kit.L('Account Statement');
  const shareText = () => {
    if (!data) return '';
    return fillTemplate(templateOf(store, 'statement'), {
      store: store.name, customer: data.party.name, from: fmtDate(range.from), to: fmtDate(range.to),
      balance: Math.abs(data.closing).toFixed(2) + (data.closing < 0 ? ' (advance)' : ''),
      overdue: isCust && bal?.overdueAmount > 0 ? bal.overdueAmount.toFixed(2) : '', upi: isCust ? (store.upiId || '') : '', phone: store.phone || ''
    });
  };
  const whatsapp = () => window.open(whatsappUrl(data?.party?.phone, shareText()), '_blank', 'noopener');

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: 980 }}>
        <div className="no-print" style={{ padding: '0.9rem 1.25rem', borderBottom: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <div>
            <div className="strong">{t('Account statement')} · {data?.party?.name || '…'}</div>
            {bal && (
              <div className="small muted">
                {t('Balance')}: <strong className={bal.balance > 0 ? (isCust ? 'text-red' : 'text-amber') : 'text-green'}>{inr(Math.abs(bal.balance))}</strong> {owes(bal.balance)}
                {bal.advance > 0 && <> · {t('Advance not yet adjusted')}: {inr(bal.advance)}</>}
                {isCust && bal.creditLimit > 0 && <> · {t('Credit limit')}: {inr(bal.creditLimit, 0)}</>}
                {isCust && bal.overdueAmount > 0 && <> · <span className="text-red">{t('Overdue')}: {inr(bal.overdueAmount)}</span></>}
              </div>
            )}
          </div>
          <div className="toolbar-group">
            <DateRange from={range.from} to={range.to} onChange={setRange} />
            {isOwner && bal?.advance > 0 && (bal.billsDue > 0 || bal.openingDue > 0) && (
              <button className="btn-action btn-light" onClick={applyAdvance}><Wallet size={15} /> {t('Adjust advance')}</button>
            )}
            <button className="btn-action btn-light" onClick={whatsapp} disabled={!data}><MessageCircle size={15} /> WhatsApp</button>
            <button className="btn-action btn-blue" onClick={() => window.print()} disabled={!data}><Printer size={15} /> {t('Print / Save PDF')}</button>
            <button className="btn-action btn-light" onClick={onClose}><X size={15} /> {t('Close')}</button>
          </div>
        </div>
        <div style={{ padding: '1.25rem', background: '#fff', color: '#0f172a' }}>
          {!data ? <div className="muted">{t('Loading…')}</div> : (
            <div className="print-area">
              <PrintPageStyle format={store.printFormat === 'a5' ? 'a5' : 'standard_a4'} cfg={cfg} />
              <div className="print-sheet" style={{ fontFamily: kit.font, fontSize: '9pt', border: `1px solid ${accent}`, padding: '10px 12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #000', paddingBottom: 6, marginBottom: 6 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    {cfg.showLogo !== false && store.logoUrl && <img src={store.logoUrl} alt="" style={{ width: 44, height: 44, objectFit: 'contain' }} />}
                    <div>
                    <div style={{ fontSize: '13pt', fontWeight: 800, textTransform: 'uppercase', color: accent }}>{store.name}</div>
                    <div style={{ textTransform: 'uppercase' }}>{store.address}</div>
                    <div>{store.phone ? `Phone: ${store.phone}` : ''}{store.gstin ? `  GSTIN: ${store.gstin}` : ''}</div>
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: '11pt', fontWeight: 800, textTransform: 'uppercase', color: accent }}>{docTitle}</div>
                    <div>{kit.fmt(range.from)} {kit.L('to')} {kit.fmt(range.to)}</div>
                    <div>{kit.L('Printed')} {kit.fmt(new Date())}</div>
                  </div>
                </div>
                <div style={{ marginBottom: 6 }}>
                  <div style={{ fontWeight: 800, textTransform: 'uppercase' }}>{data.party.name}</div>
                  <div style={{ textTransform: 'uppercase' }}>{[data.party.address, data.party.area].filter(Boolean).join(', ')}</div>
                  <div>{[data.party.phone && `Phone: ${data.party.phone}`, data.party.gstin && `GSTIN: ${data.party.gstin}`, data.party.dlNumber && `DL: ${data.party.dlNumber}`].filter(Boolean).join('   ')}</div>
                </div>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr>
                      {['Date', 'Type', 'Ref No', 'Details', 'Debit', 'Credit', 'Balance'].map((h, i) => (
                        <th key={h} style={{ border: '1px solid #000', padding: '3px 5px', background: cfg.headerBgColor || '#f1f5f9', textAlign: i >= 4 ? 'right' : 'left' }}>{kit.L(h)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td style={cell} colSpan={4}><strong>{kit.L('Opening balance')}</strong></td>
                      <td style={num} /><td style={num} />
                      <td style={{ ...num, fontWeight: 700 }}>{drcr(data.opening, isCust)}</td>
                    </tr>
                    {data.rows.map((r, i) => (
                      <tr key={i}>
                        <td style={cell}>{kit.fmt(r.date)}</td>
                        <td style={cell}>{r.type}</td>
                        <td style={{ ...cell, fontFamily: 'monospace' }}>{r.ref}</td>
                        <td style={{ ...cell, fontSize: '8pt' }}>{r.detail}</td>
                        <td style={num}>{r.debit ? n2(r.debit) : ''}</td>
                        <td style={num}>{r.credit ? n2(r.credit) : ''}</td>
                        <td style={num}>{drcr(r.balance, isCust)}</td>
                      </tr>
                    ))}
                    <tr>
                      <td style={cell} colSpan={4}><strong>{kit.L('Total / Closing balance')}</strong></td>
                      <td style={{ ...num, fontWeight: 700 }}>{n2(data.totalDebit)}</td>
                      <td style={{ ...num, fontWeight: 700 }}>{n2(data.totalCredit)}</td>
                      <td style={{ ...num, fontWeight: 800 }}>{drcr(data.closing, isCust)}</td>
                    </tr>
                  </tbody>
                </table>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
                  <div>
                    {isCust
                      ? (data.closing > 0.005 ? <>Amount due from you: <strong>₹{n2(data.closing)}</strong></> : data.closing < -0.005 ? <>Advance with us: <strong>₹{n2(-data.closing)}</strong></> : 'No balance due')
                      : (data.closing > 0.005 ? <>Amount payable to you: <strong>₹{n2(data.closing)}</strong></> : data.closing < -0.005 ? <>Advance paid: <strong>₹{n2(-data.closing)}</strong></> : 'No balance payable')}
                    {store.upiId && isCust && <div>UPI: {store.upiId}</div>}
                    <div style={{ fontSize: '8pt', marginTop: 4 }}>Please check and confirm. Report differences within 7 days.</div>
                  </div>
                  <div style={{ textAlign: 'right', alignSelf: 'flex-end' }}>
                    {kit.L('For')} <strong>{store.name}</strong>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'flex-end', gap: 6, minHeight: 30 }}>
                      {cfg.stampUrl && <img src={cfg.stampUrl} alt="" style={{ height: 40, maxWidth: 90, objectFit: 'contain' }} />}
                      {cfg.signatureUrl && <img src={cfg.signatureUrl} alt="" style={{ height: 32, maxWidth: 120, objectFit: 'contain' }} />}
                    </div>
                    <div>{kit.L('Authorised Signatory')}</div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const cell = { border: '1px solid #000', padding: '2px 5px', verticalAlign: 'top' };
const num = { ...cell, textAlign: 'right', whiteSpace: 'nowrap' };
const n2 = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Customer balance > 0 is a debit (Dr, they owe); supplier balance > 0 is a credit (Cr, we owe)
function drcr(n, isCust) {
  if (Math.abs(n) < 0.005) return '0.00';
  const side = n > 0 ? (isCust ? 'Dr' : 'Cr') : (isCust ? 'Cr' : 'Dr');
  return `${n2(Math.abs(n))} ${side}`;
}
