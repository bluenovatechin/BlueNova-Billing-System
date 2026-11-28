import React, { useEffect, useState } from 'react';
import { Download, ShoppingBag } from 'lucide-react';
import { api } from '../api';
import { useT } from '../prefs';
import { useTable } from './useTable';
import { qty as fmtQty, inr, fmtDateTime, monthRange, downloadCsv } from '../utils/format';
import { DateRange, Empty, toast } from './ui';

const TYPES = ['Opening Stock', 'Sales Invoice', 'Invoice Edited', 'Invoice Cancelled', 'Purchase Inward', 'Sales Return', 'Purchase/Expiry Return', 'Expiry Write-Off', 'Stock Adjustment'];

export default function StockRegisterScreen({ store, profile, userRole, dataVersion, onNavigate }) {
  const t = useT();
  const [tab, setTab] = useState('summary');
  const [range, setRange] = useState(monthRange());
  const [search, setSearch] = useState('');
  const [type, setType] = useState('all');
  const [ledger, setLedger] = useState([]);
  const [summary, setSummary] = useState({ rows: [], totalOpening: 0, totalInward: 0, totalOutward: 0, totalClosing: 0, totalValue: 0 });
  const totalDamaged = (summary.rows || []).reduce((sum, r) => sum + Number(r.damaged || 0), 0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([
      api.getStockSummary(store._id, range),
      api.getStockLedger(store._id, { ...range, type, search: search.trim() || undefined })
    ]).then(([s, l]) => {
      if (!alive) return;
      setSummary(s);
      setLedger(l);
    }).catch(err => toast.error(err.message)).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [store._id, range, type, search, dataVersion]);

  const rows = summary.rows.filter(r => {
    const s = search.trim().toLowerCase();
    return !s || r.name.toLowerCase().includes(s);
  });

  const exportCsv = () => {
    if (tab === 'summary') {
      downloadCsv(`Stock-Summary-${range.from || 'all'}-to-${range.to || 'today'}.csv`,
        [profile.itemSingular, 'Unit', 'Opening', 'Inward', 'Outward', 'Closing (saleable)', 'Expiry / damaged (kept apart)', ...(userRole !== 'salesperson' ? ['Value at cost'] : [])],
        rows.map(r => [r.name, r.unit, r.opening, r.inward, r.outward, r.closing, r.damaged || 0, ...(userRole !== 'salesperson' ? [r.value] : [])]));
    } else {
      downloadCsv(`Stock-Ledger-${range.from || 'all'}-to-${range.to || 'today'}.csv`,
        ['Date', profile.itemSingular, 'Batch / Size', 'Type', 'Reference', 'Qty', 'Balance', 'Note', 'By'],
        ledger.map(x => [new Date(x.date).toLocaleString('en-IN'), x.medicineName, x.variantLabel || x.batchNo, x.type, x.reference, x.qtyChange, x.balance, x.note, x.actorName]));
    }
  };

  const sumTbl = useTable(rows, { sortKey: 'name', pageSize: 100 });
  const ledTbl = useTable(ledger, { pageSize: 100, get: { date: r => r.date, item: r => r.medicineName, qty: r => r.qtyChange } });
  return (
    <div>
      <div className="toolbar">
        <div>
          <h1 className="page-title">{t('Stock Register')}</h1>
          <p className="page-subtitle">{t('Every stock movement — sales, purchases, returns, write-offs and adjustments — with running balance')}</p>
        </div>
        <div className="toolbar-group">
          {userRole === 'owner' && (
            <button className="btn-action btn-light" onClick={() => onNavigate('purchase-bills')}><ShoppingBag size={14} /> {t('Stock inward (Purchase Bill)')}</button>
          )}
          <button className="btn-action btn-blue" onClick={exportCsv}><Download size={14} /> {t('Export CSV')}</button>
        </div>
      </div>

      <div className="box-card" style={{ padding: '0.85rem 1.25rem' }}>
        <div className="toolbar-group">
          <input className="form-input" style={{ width: 260 }} placeholder={`Search ${profile.itemSingular.toLowerCase()}, batch, bill no…`} value={search} onChange={e => setSearch(e.target.value)} />
          <DateRange from={range.from} to={range.to} onChange={setRange} />
          <button className="btn-action btn-light btn-sm" onClick={() => setRange(monthRange())}>{t('This month')}</button>
          <button className="btn-action btn-light btn-sm" onClick={() => setRange({ from: '', to: '' })}>{t('All time')}</button>
          {tab === 'ledger' && (
            <select className="form-input" style={{ width: 200 }} value={type} onChange={e => setType(e.target.value)}>
              <option value="all">{t('All movement types')}</option>
              {TYPES.map(x => <option key={x} value={x}>{t(x)}</option>)}
            </select>
          )}
        </div>
      </div>

      <div className="stat-strip">
        {[
          ['Opening', summary.totalOpening, 'var(--primary)'],
          ['Inward', summary.totalInward, 'var(--success)'],
          ['Outward', summary.totalOutward, 'var(--danger)'],
          ['Closing', summary.totalClosing, 'var(--warning)'],
          ...(totalDamaged > 0 ? [['Expiry / damaged', totalDamaged, '#b45309']] : [])
        ].map(([label, v, color]) => (
          <div key={label} className="box-card" style={{ padding: '1rem 1.25rem', margin: 0, borderLeft: `4px solid ${color}` }}>
            <div className="kpi-label">{t(label)} {t('qty')}</div>
            <div className="kpi-value">{fmtQty(v)}</div>
            {label === 'Closing' && userRole !== 'salesperson' && <div className="kpi-sub">{t('Value at cost')} {inr(summary.totalValue, 0)}</div>}
            {label === 'Expiry / damaged' && <div className="kpi-sub">{t('Kept apart, never sold — not in closing')}</div>}
          </div>
        ))}
      </div>

      <div className="tabs">
        <button className={`btn-action ${tab === 'summary' ? 'btn-blue' : 'btn-light'}`} onClick={() => setTab('summary')}>{t('Item-wise Summary')}</button>
        <button className={`btn-action ${tab === 'ledger' ? 'btn-blue' : 'btn-light'}`} onClick={() => setTab('ledger')}>Movement Ledger ({ledger.length})</button>
      </div>

      <div className="box-card">
        <div className="table-responsive">
          {tab === 'summary' ? (
            <table className="ms-table">
              <thead>
                <tr>
                  <th>{sumTbl.sortLabel(t(profile.itemSingular), 'name')}</th>
                  <th className="right">{sumTbl.sortLabel(t('Opening'), 'opening')}</th>
                  <th className="right">{sumTbl.sortLabel(t('Inward'), 'inward')}</th>
                  <th className="right">{sumTbl.sortLabel(t('Outward'), 'outward')}</th>
                  <th className="right">{sumTbl.sortLabel(t('Closing'), 'closing')}</th>
                  <th className="right" title={t('Expired or broken goods returned by buyers, kept apart until they go back to the company or are written off. Not part of closing stock.')}>{sumTbl.sortLabel(t('Expiry / damaged'), 'damaged')}</th>
                  {userRole !== 'salesperson' && <th className="right">{sumTbl.sortLabel(t('Value (cost)'), 'value')}</th>}
                </tr>
              </thead>
              <tbody>
                {!loading && rows.length === 0 && <Empty colSpan={7}>{t('No items')}</Empty>}
                {sumTbl.pageRows.map(r => (
                  <tr key={r.productId} style={r.status === 'inactive' ? { opacity: 0.55 } : undefined}>
                    <td className="strong">{r.name} <span className="small muted">{r.unit}</span></td>
                    <td className="right">{fmtQty(r.opening)}</td>
                    <td className="right text-green strong">{r.inward ? `+${fmtQty(r.inward)}` : '0'}</td>
                    <td className="right text-red strong">{r.outward ? `-${fmtQty(r.outward)}` : '0'}</td>
                    <td className={`right strong ${r.closing < 0 ? 'text-red' : ''}`}>{fmtQty(r.closing)}</td>
                    <td className="right">{r.damaged > 0 ? <span className="ms-badge ms-badge-amber">{fmtQty(r.damaged)}</span> : <span className="muted">—</span>}</td>
                    {userRole !== 'salesperson' && <td className="right">{inr(r.value)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="ms-table">
              <thead>
                <tr>
                  <th>{ledTbl.sortLabel(t('Date & time'), 'date')}</th>
                  <th>{ledTbl.sortLabel(t(profile.itemSingular), 'item')}</th>
                  <th>{profile.features.variants ? t('Size / Colour') : t('Batch')}</th>
                  <th>{ledTbl.sortLabel(t('Type'), 'type')}</th>
                  <th>{t('Reference')}</th>
                  <th className="right">{ledTbl.sortLabel(t('Qty'), 'qty')}</th>
                  <th className="right">{t('Balance')}</th>
                  <th>{t('Note')}</th>
                </tr>
              </thead>
              <tbody>
                {!loading && ledger.length === 0 && <Empty colSpan={8}>{t('No stock movements in this period')}</Empty>}
                {ledTbl.pageRows.map(x => (
                  <tr key={x._id}>
                    <td className="small mono nowrap">{fmtDateTime(x.date)}</td>
                    <td className="strong">{x.medicineName}</td>
                    <td className="mono small">{x.variantLabel || x.batchNo || '—'}</td>
                    <td><span className={`ms-badge ${x.qtyChange > 0 ? 'ms-badge-green' : 'ms-badge-blue'}`}>{t(x.type)}</span>{x.bucket === 'damaged' && <div><span className="ms-badge ms-badge-amber" style={{ marginTop: 2 }}>{t('Expiry stock')}</span></div>}</td>
                    <td className="mono small text-primary">{x.reference || '—'}</td>
                    <td className={`right strong ${x.qtyChange < 0 ? 'text-red' : 'text-green'}`}>{x.qtyChange > 0 ? `+${fmtQty(x.qtyChange)}` : fmtQty(x.qtyChange)}</td>
                    <td className="right strong">{fmtQty(x.balance)}</td>
                    <td className="small muted">{x.note}{x.actorName ? ` · ${x.actorName}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {tab === 'summary' ? sumTbl.pager : ledTbl.pager}
      </div>
    </div>
  );
}
