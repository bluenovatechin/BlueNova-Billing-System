import React, { useEffect, useMemo, useState } from 'react';
import { IndianRupee, FileText, AlertTriangle, ShieldCheck, TrendingUp, Plus, Package, Clock } from 'lucide-react';
import { api } from '../api';
import { useT } from '../prefs';
import { inr, fmtDate, localDateStr, addDays } from '../utils/format';
import { daysToExpiry } from '../utils/industry';
import { Empty, PayBadge, toast } from './ui';

function paidOf(inv) {
  if (Number(inv.paidAmount) > 0) return Number(inv.paidAmount);
  return ['cash', 'upi', 'card'].includes(inv.paymentMode) ? inv.totals.grandTotal : 0;
}

export default function DashboardOverview({ store, profile, userRole, products, dataVersion, onNavigate, onPrintInvoice }) {
  const t = useT();
  const [period, setPeriod] = useState('today');
  const [invoices, setInvoices] = useState([]);
  const today = localDateStr();

  useEffect(() => {
    const first = new Date();
    first.setDate(1);
    const from = [localDateStr(first), addDays(today, -6)].sort()[0];
    api.getInvoices(store._id, { from, to: today, includeCancelled: 'false' })
      .then(setInvoices)
      .catch(err => toast.error(err.message));
  }, [store._id, dataVersion, today]);

  const inPeriod = useMemo(() => invoices.filter(inv => {
    const d = localDateStr(inv.date);
    if (period === 'today') return d === today;
    if (period === 'yesterday') return d === addDays(today, -1);
    if (period === 'week') return d >= addDays(today, -6);
    return d.slice(0, 7) === today.slice(0, 7);
  }), [invoices, period, today]);

  const billed = inPeriod.reduce((s, i) => s + i.totals.grandTotal, 0);
  const received = inPeriod.reduce((s, i) => s + paidOf(i), 0);
  const gst = inPeriod.reduce((s, i) => s + i.totals.cgst + i.totals.sgst + i.totals.igst, 0);
  const byMode = inPeriod.reduce((acc, i) => { acc[i.paymentMode] = (acc[i.paymentMode] || 0) + i.totals.grandTotal; return acc; }, {});

  const days = Array.from({ length: 7 }, (_, k) => addDays(today, k - 6));
  const perDay = days.map(d => invoices.filter(i => localDateStr(i.date) === d).reduce((s, i) => s + i.totals.grandTotal, 0));
  const maxDay = Math.max(1, ...perDay);

  const topItems = useMemo(() => {
    const m = new Map();
    for (const inv of invoices) {
      if (localDateStr(inv.date).slice(0, 7) !== today.slice(0, 7)) continue;
      for (const l of inv.lines) {
        const prev = m.get(l.name) || { name: l.name, qty: 0, unit: l.unit, amount: 0 };
        prev.qty += Number(l.qty) + Number(l.free || 0);
        prev.amount += Number(l.lineTotal || 0);
        m.set(l.name, prev);
      }
    }
    return [...m.values()].sort((a, b) => b.amount - a.amount).slice(0, 5);
  }, [invoices, today]);

  const active = products.filter(p => p.status !== 'inactive');
  const low = active.filter(p => Number(p.currentStock) <= Number(p.minStock || 0));
  const alertDays = profile.expiryAlertDays || 90;
  const expiring = profile.features.expiry
    ? active.flatMap(p => (p.batches?.length ? p.batches : [{ batchNo: p.batchNo, expiryDate: p.expiryDate, qty: p.currentStock }])
      .filter(b => Number(b.qty) > 0)
      .map(b => ({ name: p.name, ...b, days: daysToExpiry(b.expiryDate) }))
      .filter(b => b.days !== null && b.days <= alertDays))
      .sort((a, b) => a.days - b.days)
    : [];

  const periodLabel = { today: 'Today', yesterday: 'Yesterday', week: 'Last 7 days', month: 'This month' }[period];

  return (
    <div>
      <div className="toolbar">
        <div>
          <h1 className="page-title">{t('Dashboard')}</h1>
          <p className="page-subtitle">{store.name} · {t(profile.label)}</p>
        </div>
        <div className="toolbar-group">
          {['today', 'yesterday', 'week', 'month'].map(p => (
            <button key={p} className={`btn-action btn-sm ${period === p ? 'btn-blue' : 'btn-light'}`} onClick={() => setPeriod(p)}>
              {{ today: 'Today', yesterday: 'Yesterday', week: '7 days', month: 'This month' }[p]}
            </button>
          ))}
          {userRole !== 'ca' && <button className="btn-action btn-blue" onClick={() => onNavigate('generate-bill')}><Plus size={14} /> {t('New Bill')}</button>}
        </div>
      </div>

      <div className="stat-strip">
        <div className="kpi-card">
          <div className="toolbar" style={{ margin: 0 }}><span className="kpi-label">Sales · {periodLabel}</span><IndianRupee size={18} color="var(--primary)" /></div>
          <div className="kpi-value">{inr(billed)}</div>
          <div className="kpi-sub">{Object.entries(byMode).map(([m, v]) => `${m.toUpperCase()} ${inr(v, 0)}`).join(' · ') || 'No bills yet'}</div>
        </div>
        <div className="kpi-card">
          <div className="toolbar" style={{ margin: 0 }}><span className="kpi-label">{t('Received on these bills')}</span><FileText size={18} color="var(--success)" /></div>
          <div className="kpi-value text-green">{inr(received)}</div>
          <div className="kpi-sub">{inPeriod.length} bills · still due {inr(Math.max(0, billed - received), 0)}</div>
        </div>
        <div className="kpi-card" style={{ cursor: 'pointer' }} onClick={() => onNavigate('medicines-db')}>
          <div className="toolbar" style={{ margin: 0 }}><span className="kpi-label">{t('Low stock')}</span><AlertTriangle size={18} color="var(--warning)" /></div>
          <div className={`kpi-value ${low.length ? 'text-amber' : ''}`}>{low.length}</div>
          <div className="kpi-sub">{profile.itemPlural.toLowerCase()} at or below minimum</div>
        </div>
        <div className="kpi-card">
          <div className="toolbar" style={{ margin: 0 }}><span className="kpi-label">{t('GST on sales')}</span><ShieldCheck size={18} color="var(--danger)" /></div>
          <div className="kpi-value">{inr(gst)}</div>
          <div className="kpi-sub">{periodLabel.toLowerCase()}</div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 0.65fr', gap: '1.25rem', marginBottom: '1.25rem' }}>
        <div className="box-card" style={{ margin: 0 }}>
          <div className="box-card-header"><div className="box-card-title" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><TrendingUp size={17} /> {t('Sales — last 7 days')}</div></div>
          <div className="box-card-body">
            <div className="bars">
              {days.map((d, i) => (
                <div key={d} className="bar-col" title={`${fmtDate(d)}: ${inr(perDay[i])}`}>
                  <div className="bar-value">{perDay[i] ? inr(perDay[i], 0) : ''}</div>
                  <div className={`bar ${d === today ? 'today' : ''}`} style={{ height: `${(perDay[i] / maxDay) * 150}px` }} />
                  <div className="bar-label">{new Date(d).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit' })}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <div className="box-card" style={{ margin: 0 }}>
            <div className="box-card-header" style={{ padding: '0.8rem 1.1rem' }}><div className="box-card-title" style={{ fontSize: '0.9rem', display: 'flex', gap: 6, alignItems: 'center' }}><Package size={15} /> {t('Top sellers this month')}</div></div>
            <div style={{ padding: '0.75rem 1.1rem' }}>
              {topItems.length === 0 && <div className="small muted">{t('No sales this month yet.')}</div>}
              {topItems.map(it => (
                <div key={it.name} className="summary-row">
                  <span className="strong" style={{ color: 'var(--text-main)' }}>{it.name}</span>
                  <span>{it.qty} {it.unit} · {inr(it.amount, 0)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="box-card" style={{ margin: 0 }}>
            <div className="box-card-header" style={{ padding: '0.8rem 1.1rem' }}>
              <div className="box-card-title" style={{ fontSize: '0.9rem', display: 'flex', gap: 6, alignItems: 'center' }}>
                {profile.features.expiry ? <><Clock size={15} /> {t('Expiring soon')}</> : <><AlertTriangle size={15} /> {t('Low stock')}</>}
              </div>
            </div>
            <div style={{ padding: '0.75rem 1.1rem' }}>
              {profile.features.expiry ? (
                expiring.length === 0 ? <div className="small text-green strong">Nothing expires in the next {alertDays} days.</div> :
                  expiring.slice(0, 5).map((b, i) => (
                    <div key={i} className="summary-row">
                      <span><span className="strong" style={{ color: 'var(--text-main)' }}>{b.name}</span> <span className="mono small">{b.batchNo}</span></span>
                      <span className={`ms-badge ${b.days < 0 ? 'ms-badge-red' : 'ms-badge-amber'}`}>{b.days < 0 ? 'Expired' : `${b.days}d`} · {b.qty}</span>
                    </div>
                  )) ) : ( low.length === 0 ? <div className="small text-green strong">{t('All items above minimum stock.')}</div> :
                  low.slice(0, 5).map(p => (
                    <div key={p._id} className="summary-row">
                      <span className="strong" style={{ color: 'var(--text-main)' }}>{p.name}</span>
                      <span className="ms-badge ms-badge-red">{p.currentStock} {p.unit}</span>
                    </div>
                  ))
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="box-card">
        <div className="box-card-header">
          <div className="box-card-title">{t('Recent bills')}</div>
          <button className="btn-action btn-light btn-sm" onClick={() => onNavigate('invoices-history')}>{t('All invoices')}</button>
        </div>
        <div className="table-responsive">
          <table className="ms-table">
            <thead><tr><th>{t('Invoice')}</th><th>{t('Date')}</th><th>{t('Customer')}</th><th>{t('Mode')}</th><th className="right">{t('Amount')}</th><th className="center">{t('Payment')}</th><th /></tr></thead>
            <tbody>
              {invoices.length === 0 && <Empty colSpan={7}>{t('No bills yet — click “New Bill” to start.')}</Empty>}
              {invoices.slice(0, 8).map(inv => (
                <tr key={inv._id}>
                  <td className="mono strong text-primary">{inv.invoiceNo}</td>
                  <td>{fmtDate(inv.date)}</td>
                  <td className="strong">{inv.customerName}</td>
                  <td><span className="ms-badge ms-badge-gray" style={{ textTransform: 'uppercase' }}>{inv.paymentMode}</span></td>
                  <td className="right strong">{inr(inv.totals.grandTotal)}</td>
                  <td className="center"><PayBadge status={inv.paymentStatus} /></td>
                  <td className="right"><button className="btn-action btn-light btn-sm" onClick={() => onPrintInvoice(inv)}>{t('Print')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
