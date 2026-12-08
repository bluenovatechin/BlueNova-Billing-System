import React, { useEffect, useMemo, useState } from 'react';
import { IndianRupee, FileText, AlertTriangle, ShieldCheck, TrendingUp, Plus, Package, Clock, Wallet } from 'lucide-react';
import { api } from '../api';
import { useT } from '../prefs';
import { inr, fmtDate, localDateStr, addDays } from '../utils/format';
import { daysToExpiry } from '../utils/industry';
import { Empty, LockTag, PageHead, PayBadge, Seg, toast } from './ui';
import { Bars, Donut, HBar, SERIES } from './Charts';

function paidOf(inv) {
  if (Number(inv.paidAmount) > 0) return Number(inv.paidAmount);
  return ['cash', 'upi', 'card'].includes(inv.paymentMode) ? inv.totals.grandTotal : 0;
}

export default function DashboardOverview({ store, profile, userRole, products, dataVersion, onNavigate, onPrintInvoice }) {
  const t = useT();
  const [period, setPeriod] = useState('today'); // today | yesterday | week | month | custom
  const today = localDateStr();
  const [customFrom, setCustomFrom] = useState(addDays(today, -6));
  const [customTo, setCustomTo] = useState(today);
  const [invoices, setInvoices] = useState([]);

  useEffect(() => {
    const first = new Date();
    first.setDate(1);
    const defaultFrom = [localDateStr(first), addDays(today, -6)].sort()[0];
    const from = period === 'custom' ? (customFrom || defaultFrom) : defaultFrom;
    const to = period === 'custom' ? (customTo || today) : today;
    api.getInvoices(store._id, { from, to, includeCancelled: 'false' })
      .then(setInvoices)
      .catch(err => toast.error(err.message));
  }, [store._id, dataVersion, today, period, customFrom, customTo]);

  const inPeriod = useMemo(() => invoices.filter(inv => {
    const d = localDateStr(inv.date);
    if (period === 'today') return d === today;
    if (period === 'yesterday') return d === addDays(today, -1);
    if (period === 'week') return d >= addDays(today, -6);
    if (period === 'month') return d.slice(0, 7) === today.slice(0, 7);
    return (!customFrom || d >= customFrom) && (!customTo || d <= customTo);
  }), [invoices, period, today, customFrom, customTo]);

  const billed = inPeriod.reduce((s, i) => s + Number(i.totals?.grandTotal || 0), 0);
  const received = inPeriod.reduce((s, i) => s + paidOf(i), 0);
  const gst = inPeriod.reduce((s, i) => s + Number(i.totals?.cgst || 0) + Number(i.totals?.sgst || 0) + Number(i.totals?.igst || 0), 0);
  const netSales = Math.max(0, billed - gst);
  const estimatedCogs = useMemo(() => {
    const costByProductId = new Map(products.map(p => [String(p._id), Number(p.purchaseRate || 0)]));
    return inPeriod.reduce((sum, inv) => {
      return sum + (inv.lines || []).reduce((ls, l) => {
        const rate = Number(l.purchaseRate ?? costByProductId.get(String(l.productId)) ?? 0);
        return ls + rate * (Number(l.qty || 0) + Number(l.free || 0));
      }, 0);
    }, 0);
  }, [inPeriod, products]);
  const grossProfit = netSales - estimatedCogs;
  const grossMarginPct = netSales > 0 ? Math.round((grossProfit / netSales) * 100) : 0;
  const collectionPct = billed > 0 ? Math.round((received / billed) * 100) : 0;
  const byMode = inPeriod.reduce((acc, i) => {
    const m = (i.paymentMode || 'credit').toUpperCase();
    acc[m] = (acc[m] || 0) + Number(i.totals?.grandTotal || 0);
    return acc;
  }, {});
  const modeParts = Object.entries(byMode).map(([label, value]) => ({ label, value }));

  const days = Array.from({ length: 7 }, (_, k) => addDays(today, k - 6));
  const perDay = days.map(d => invoices.filter(i => localDateStr(i.date) === d).reduce((s, i) => s + Number(i.totals?.grandTotal || 0), 0));
  const dayLabels = days.map(d => (d === today ? 'Today' : new Date(d).toLocaleDateString('en-IN', { weekday: 'short' })));

  const topItems = useMemo(() => {
    const m = new Map();
    for (const inv of inPeriod) {
      for (const l of inv.lines || []) {
        const prev = m.get(l.name) || { name: l.name, qty: 0, unit: l.unit, amount: 0 };
        prev.qty += Number(l.qty) + Number(l.free || 0);
        prev.amount += Number(l.lineTotal || 0);
        m.set(l.name, prev);
      }
    }
    return [...m.values()].sort((a, b) => b.amount - a.amount).slice(0, 5);
  }, [inPeriod]);
  const maxTopAmt = Math.max(1, ...topItems.map(x => x.amount));

  const active = products.filter(p => p.status !== 'inactive');
  const low = active.filter(p => Number(p.currentStock) <= Number(p.minStock || 0));
  const totalStockUnits = active.reduce((s, p) => s + Number(p.currentStock || 0), 0);
  const totalStockCost = active.reduce((s, p) => s + Number(p.currentStock || 0) * Number(p.purchaseRate || 0), 0);
  const alertDays = profile.expiryAlertDays || 90;
  const expiring = profile.features.expiry
    ? active.flatMap(p => (p.batches?.length ? p.batches : [{ batchNo: p.batchNo, expiryDate: p.expiryDate, qty: p.currentStock }])
      .filter(b => Number(b.qty) > 0)
      .map(b => ({ name: p.name, ...b, days: daysToExpiry(b.expiryDate) }))
      .filter(b => b.days !== null && b.days <= alertDays))
      .sort((a, b) => a.days - b.days)
    : [];

  const periodLabel = { today: 'Today', yesterday: 'Yesterday', week: '7 days', month: 'This month', custom: 'Custom' }[period];

  return (
    <div>
      <PageHead
        eyebrow={`${store.name} · ${t(profile.label)}`}
        title={`${t(periodLabel)} — ${t('Dashboard')}`}
        actions={
          <>
            <Seg
              label={t('Date range')}
              value={period}
              onChange={setPeriod}
              options={[
                { value: 'today', label: t('Today') },
                { value: 'yesterday', label: t('Yesterday') },
                { value: 'week', label: t('7 days') },
                { value: 'month', label: t('This month') },
                { value: 'custom', label: t('Custom') }
              ]}
            />
            {period === 'custom' && (
              <div className="toolbar-group" style={{ gap: 6 }}>
                <input type="date" className="form-input" style={{ width: 138 }} value={customFrom} max={customTo} onChange={e => setCustomFrom(e.target.value)} />
                <span className="small muted">{t('to')}</span>
                <input type="date" className="form-input" style={{ width: 138 }} value={customTo} min={customFrom} onChange={e => setCustomTo(e.target.value)} />
              </div>
            )}
            {userRole !== 'ca' && (
              <button className="btn-action btn-blue" onClick={() => onNavigate('generate-bill')}>
                <Plus size={14} /> {t('New Bill')}
              </button>
            )}
          </>
        }
      />

      <div className="stat-strip">
        <div className="kpi-card">
          <div className="toolbar" style={{ margin: 0 }}><span className="kpi-label">Sales · {periodLabel}</span><IndianRupee size={17} color="var(--primary)" /></div>
          <div className="kpi-value num">{inr(billed)}</div>
          <div className="kpi-sub">{inPeriod.length} {t('bills')} · GST {inr(gst, 0)}</div>
        </div>
        <div className="kpi-card">
          <div className="toolbar" style={{ margin: 0 }}><span className="kpi-label">{t('Collected on these bills')}</span><FileText size={17} color="var(--success)" /></div>
          <div className="kpi-value num text-green">{inr(received)}</div>
          <div className="kpi-sub">{t('Still due')} {inr(Math.max(0, billed - received), 0)}</div>
        </div>
        <div className="kpi-card" style={{ cursor: 'pointer' }} onClick={() => onNavigate('stock-register')}>
          <div className="toolbar" style={{ margin: 0 }}>
            <span className="kpi-label">{t('Current stock')}</span>
            {userRole !== 'salesperson' ? <LockTag label={t('Cost')} /> : <Package size={17} color="var(--primary)" />}
          </div>
          <div className="kpi-value num">{totalStockUnits.toLocaleString('en-IN')}</div>
          <div className="kpi-sub">
            {userRole !== 'salesperson' ? `${t('Value at cost')} ${inr(totalStockCost, 0)}` : `${low.length} ${t('items low')}`}
          </div>
        </div>
        <div className="kpi-card" style={{ cursor: 'pointer' }} onClick={() => onNavigate('medicines-db')}>
          <div className="toolbar" style={{ margin: 0 }}><span className="kpi-label">{t('Low stock')}</span><AlertTriangle size={17} color="var(--warning)" /></div>
          <div className={`kpi-value num ${low.length ? 'text-amber' : ''}`}>{low.length}</div>
          <div className="kpi-sub">{profile.itemPlural.toLowerCase()} {t('at or below minimum')}</div>
        </div>
      </div>

      {userRole !== 'salesperson' && (
        <div className="box-card" style={{ marginBottom: '1.25rem' }}>
          <div className="box-card-header">
            <div className="box-card-title" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <TrendingUp size={16} color="var(--primary)" /> {t('Executive P&L Snapshot')} · {t(periodLabel)}
            </div>
            <button type="button" className="link-btn" onClick={() => onNavigate('reports-gst')}>{t('Full GST & Margin Reports')} →</button>
          </div>
          <div className="box-card-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: '1rem' }}>
            <div>
              <div className="eyebrow">{t('Net Sales (Excl. GST)')}</div>
              <div className="num" style={{ fontSize: '1.15rem', fontWeight: 700, marginTop: 2 }}>{inr(netSales)}</div>
            </div>
            <div>
              <div className="eyebrow">{t('Estimated COGS')}</div>
              <div className="num" style={{ fontSize: '1.15rem', fontWeight: 700, marginTop: 2, color: 'var(--text-secondary)' }}>{inr(estimatedCogs)}</div>
            </div>
            <div>
              <div className="eyebrow">{t('Gross Profit')}</div>
              <div className={`num ${grossProfit >= 0 ? 'text-green' : 'text-red'}`} style={{ fontSize: '1.15rem', fontWeight: 700, marginTop: 2 }}>
                {inr(grossProfit)} <span style={{ fontSize: '0.78rem', fontWeight: 600 }}>({grossMarginPct}%)</span>
              </div>
            </div>
            <div>
              <div className="eyebrow">{t('Collection Rate')}</div>
              <div className="num" style={{ fontSize: '1.15rem', fontWeight: 700, marginTop: 2, color: 'var(--primary)' }}>{collectionPct}%</div>
            </div>
          </div>
        </div>
      )}

      {/* Charts Row: Sales Trend Bars + Payment Breakdown Donut */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 0.65fr', gap: '1.25rem', marginBottom: '1.25rem' }}>
        <div className="box-card" style={{ margin: 0 }}>
          <div className="box-card-header"><div className="box-card-title" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><TrendingUp size={16} /> {t('Sales trend (7 days)')}</div></div>
          <div className="box-card-body">
            <Bars values={perDay} labels={dayLabels} height={155} />
          </div>
        </div>

        <div className="box-card" style={{ margin: 0 }}>
          <div className="box-card-header"><div className="box-card-title" style={{ display: 'flex', gap: 6, alignItems: 'center' }}><Wallet size={16} /> {t('Payment breakdown')}</div></div>
          <div className="box-card-body">
            {modeParts.length === 0 ? (
              <div className="small muted">{t('No bills in this period yet.')}</div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: '1.15rem' }}>
                <Donut parts={modeParts} size={116} />
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {modeParts.map((p, i) => (
                    <div key={p.label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem' }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className="legend-dot" style={{ background: SERIES[i % SERIES.length] }} />
                        {p.label}
                      </span>
                      <span className="num strong">{inr(p.value, 0)} <span className="muted" style={{ fontWeight: 400 }}>{billed > 0 ? `${Math.round((p.value / billed) * 100)}%` : ''}</span></span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Row: Top Products (HBar) + Expiring / Low Stock Alerts */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.25rem', marginBottom: '1.25rem' }}>
        <div className="box-card" style={{ margin: 0 }}>
          <div className="box-card-header" style={{ padding: '0.8rem 1.1rem' }}><div className="box-card-title" style={{ fontSize: '0.92rem', display: 'flex', gap: 6, alignItems: 'center' }}><Package size={15} /> {t('Top sellers')} ({periodLabel})</div></div>
          <div className="box-card-body" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {topItems.length === 0 && <div className="small muted">{t('No sales in this period yet.')}</div>}
            {topItems.map(it => (
              <HBar key={it.name} label={it.name} value={`${it.qty} ${it.unit} · ${inr(it.amount, 0)}`} pct={(it.amount / maxTopAmt) * 100} />
            ))}
          </div>
        </div>

        <div className="box-card" style={{ margin: 0 }}>
          <div className="box-card-header" style={{ padding: '0.8rem 1.1rem' }}>
            <div className="box-card-title" style={{ fontSize: '0.92rem', display: 'flex', gap: 6, alignItems: 'center' }}>
              {profile.features.expiry ? <><Clock size={15} /> {t('Expiring soon')}</> : <><AlertTriangle size={15} /> {t('Low stock')}</>}
            </div>
          </div>
          <div style={{ padding: '0.75rem 1.1rem' }}>
            {profile.features.expiry ? (
              expiring.length === 0 ? <div className="small text-green strong">Nothing expires in the next {alertDays} days.</div> :
                expiring.slice(0, 5).map((b, i) => (
                  <div key={i} className="summary-row">
                    <span><span className="strong">{b.name}</span> <span className="mono small muted">{b.batchNo}</span></span>
                    <span className={`ms-badge ${b.days < 0 ? 'ms-badge-red' : 'ms-badge-amber'}`}>{b.days < 0 ? 'Expired' : `${b.days}d`} · {b.qty}</span>
                  </div>
                ))
            ) : (
              low.length === 0 ? <div className="small text-green strong">{t('All items above minimum stock.')}</div> :
                low.slice(0, 5).map(p => (
                  <div key={p._id} className="summary-row">
                    <span className="strong">{p.name}</span>
                    <span className="ms-badge ms-badge-red">{p.currentStock} {p.unit}</span>
                  </div>
                ))
            )}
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
                  <td className="right strong num">{inr(inv.totals.grandTotal)}</td>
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
