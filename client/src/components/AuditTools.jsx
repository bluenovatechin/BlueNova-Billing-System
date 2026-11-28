import React, { useState } from 'react';
import { Archive, Download, Search, PackageSearch, Truck, Users, RotateCcw, Boxes } from 'lucide-react';
import { api } from '../api';
import { useT } from '../prefs';
import { fmtDate, inr } from '../utils/format';
import { toast, HelpLink, datePreset, Empty } from './ui';

/** Indian financial years for the last `n` years, newest first: [{ label: '2025-26', from, to }]. */
export function pastFinancialYears(n = 6, now = new Date()) {
  const start = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return Array.from({ length: n }, (_, i) => {
    const y = start - i;
    return { label: `${y}-${String((y + 1) % 100).padStart(2, '0')}`, from: `${y}-04-01`, to: `${y + 1}-03-31` };
  });
}

const SHEETS = [
  ['Summary', 'Totals: sales, purchases, GST payable, money, closing stock'],
  ['Sales register · Credit notes', 'Every bill and return with GST (cancelled bills kept)'],
  ['Purchase register · Debit notes', 'Every purchase and supplier return with input GST (ITC)'],
  ['GST rate-wise · HSN summary', 'For GSTR-1 / GSTR-3B'],
  ['Document series', 'First and last number, total and cancelled (GSTR-1 Table 13)'],
  ['Stock summary · Batch stock', 'Opening, in, out, closing; every batch with expiry and value'],
  ['Schedule H', 'Schedule H / H1 / X drugs sold, with buyer and batch (medicines)'],
  ['Cash & bank book · Outstanding', 'Money in and out; who owes / whom you owe'],
  ['Expiry write-offs · Activity log', 'Goods destroyed; who did what and when']
];

/** Reports → Audit pack: one Excel with every register, for any period (years back too). */
export function AuditPackCard({ store, range, setRange }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const years = pastFinancialYears(6);
  const download = async () => {
    setBusy(true);
    try { await api.downloadAuditPack(store._id, range); toast.success(t('Audit pack downloaded')); } catch (err) { toast.error(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="box-card">
      <div className="box-card-header">
        <div className="box-card-title"><Archive size={15} style={{ verticalAlign: 'middle' }} /> {t('Audit / Year-end pack (one Excel file)')}</div>
        <HelpLink guide="audit" />
      </div>
      <div className="box-card-body">
        <p className="small" style={{ marginTop: 0 }}>{t('For your CA, a GST officer or a drug inspector. Choose the period above (or a financial year below) and download — every register is a separate sheet.')}</p>
        <div className="fy-chips">
          <span className="small muted">{t('Financial year')}:</span>
          {years.map(y => (
            <button key={y.label} type="button" className={`chip ${range.from === y.from && range.to === y.to ? 'chip-on' : ''}`} onClick={() => setRange({ from: y.from, to: y.to })}>{y.label}</button>
          ))}
        </div>
        <div className="table-responsive" style={{ margin: '0.75rem 0' }}>
          <table className="ms-table">
            <thead><tr><th>{t('Sheet')}</th><th>{t('What it shows')}</th></tr></thead>
            <tbody>{SHEETS.map(([a, b]) => <tr key={a}><td className="strong">{t(a)}</td><td className="small">{t(b)}</td></tr>)}</tbody>
          </table>
        </div>
        <button className="btn-action btn-blue" disabled={busy} onClick={download}><Download size={15} /> {busy ? t('Preparing…') : t('Download audit pack (Excel)')}</button>
        <div className="small muted" style={{ marginTop: 6 }}>{t('Period')}: {range.from ? range.from.split('-').reverse().join('-') : t('beginning')} → {range.to ? range.to.split('-').reverse().join('-') : t('today')}</div>
      </div>
    </div>
  );
}

/** Reports → Batch trace: where one batch came from and where it went (drug recall / inspection). */
export function BatchTrace({ store, profile }) {
  const t = useT();
  const [batch, setBatch] = useState('');
  const [item, setItem] = useState('');
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const find = async (e) => {
    e?.preventDefault();
    if (!batch.trim()) return toast.error(t('Enter a batch number'));
    setBusy(true);
    try { setData(await api.getBatchTrace(store._id, batch.trim(), item.trim())); } catch (err) { toast.error(err.message); } finally { setBusy(false); }
  };
  const inQty = data ? data.purchases.filter(r => !r.cancelled).reduce((s, r) => s + r.qty + r.free, 0) : 0;
  const outQty = data ? data.sales.filter(r => !r.cancelled).reduce((s, r) => s + r.qty, 0) : 0;
  return (
    <div>
      <div className="box-card">
        <div className="box-card-header"><div className="box-card-title"><PackageSearch size={15} style={{ verticalAlign: 'middle' }} /> {t('Batch trace')}</div><HelpLink guide="audit" /></div>
        <div className="box-card-body">
          <p className="small" style={{ marginTop: 0 }}>{t('Type a batch number to see which supplier it came from, which customers bought it, what came back and what is still in stock. Use it for a recall or when an inspector asks.')}</p>
          <form className="toolbar-group" onSubmit={find}>
            <input className="form-input mono" style={{ flex: '1 1 160px' }} placeholder={t('Batch number')} value={batch} onChange={e => setBatch(e.target.value.toUpperCase())} />
            <input className="form-input" style={{ flex: '1 1 200px' }} placeholder={t('{item} name (optional)', { item: t(profile.itemSingular || 'Item') })} value={item} onChange={e => setItem(e.target.value)} />
            <button className="btn-action btn-blue" disabled={busy}><Search size={14} /> {busy ? t('Searching…') : t('Trace')}</button>
          </form>
        </div>
      </div>
      {data && (
        <>
          <div className="kpi-grid" style={{ marginBottom: '1rem' }}>
            <div className="kpi-card"><span className="kpi-label">{t('Bought')}</span><div className="kpi-value">{inQty}</div></div>
            <div className="kpi-card"><span className="kpi-label">{t('Sold')}</span><div className="kpi-value">{outQty}</div><div className="kpi-sub">{t('{n} customers', { n: new Set(data.sales.filter(r => !r.cancelled).map(r => r.party)).size })}</div></div>
            <div className="kpi-card"><span className="kpi-label">{t('In stock now')}</span><div className="kpi-value">{data.stock.reduce((s, r) => s + r.saleable, 0)}</div>
              {data.stock.some(r => r.expiryStock > 0) && <div className="kpi-sub">{t('+ {n} in expiry stock', { n: data.stock.reduce((s, r) => s + r.expiryStock, 0) })}</div>}</div>
          </div>
          <TraceTable icon={Truck} title={t('Came from (purchases)')} empty={t('No purchase of this batch')}
            head={[t('Date'), t('Our No'), t('Supplier bill'), t('Supplier'), 'GSTIN', t(profile.itemSingular || 'Item'), t('Expiry'), t('Qty'), t('Free'), t('Rate')]}
            rows={data.purchases.map(r => [fmtDate(r.date), r.docNo, r.supplierBillNo, r.party, r.gstin, r.item, r.expiry, r.qty, r.free, inr(r.rate)])} cancelled={data.purchases.map(r => r.cancelled)} />
          <TraceTable icon={Users} title={t('Went to (sales)')} empty={t('Not sold yet')}
            head={[t('Date'), t('Bill No'), t('Customer'), t('Phone'), t('Drug Licence'), t(profile.itemSingular || 'Item'), t('Qty')]}
            rows={data.sales.map(r => [fmtDate(r.date), r.docNo, r.party, r.phone, r.dl, r.item, r.qty])} cancelled={data.sales.map(r => r.cancelled)} />
          <TraceTable icon={RotateCcw} title={t('Returns')} empty={t('No returns')}
            head={[t('Date'), t('Note No'), t('Type'), t('Party'), t(profile.itemSingular || 'Item'), t('Qty'), t('Reason')]}
            rows={data.returns.map(r => [fmtDate(r.date), r.docNo, t(r.type === 'credit_note' ? 'Credit note' : r.type === 'debit_note' ? 'Debit note' : 'Write-off'), r.party, r.item, r.qty, r.reason])} cancelled={data.returns.map(r => r.cancelled)} />
          <TraceTable icon={Boxes} title={t('Stock now')} empty={t('No stock of this batch')}
            head={[t(profile.itemSingular || 'Item'), t('Company'), t('Expiry'), t('Saleable'), t('Expiry / damaged')]}
            rows={data.stock.map(r => [r.item, r.manufacturer, r.expiry, r.saleable, r.expiryStock])} />
        </>
      )}
    </div>
  );
}

function TraceTable({ icon: Icon, title, head, rows, empty, cancelled = [] }) {
  const t = useT();
  return (
    <div className="box-card">
      <div className="box-card-header"><div className="box-card-title"><Icon size={15} style={{ verticalAlign: 'middle' }} /> {title} <span className="muted small">({rows.length})</span></div></div>
      <div className="table-responsive">
        <table className="ms-table">
          <thead><tr>{head.map((h, i) => <th key={i}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.length === 0 && <Empty colSpan={head.length}>{empty}</Empty>}
            {rows.map((r, i) => (
              <tr key={i} style={cancelled[i] ? { opacity: 0.5, textDecoration: 'line-through' } : undefined} title={cancelled[i] ? t('Cancelled') : undefined}>
                {r.map((c, j) => <td key={j} className={j === 0 ? 'nowrap' : ''}>{c === '' || c === undefined || c === null ? '—' : c}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// re-export for screens that need a quick FY range
export { datePreset };
