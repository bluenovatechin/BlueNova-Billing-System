import React, { useEffect, useMemo, useState } from 'react';
import { CalendarX2, PackageX, Truck, Trash2, ArrowRightLeft, Download } from 'lucide-react';
import { api } from '../api';
import { useT } from '../prefs';
import { inr, downloadCsv, localDateStr } from '../utils/format';
import { Modal, Field, Empty, ComboBox, toast } from './ui';

const FILTERS = [['all', 'All'], ['Expired', 'Expired'], ['Expiring', 'Expiring soon'], ['damaged', 'In expiry stock']];

/**
 * Expiry & breakage: what is expired or about to expire in saleable stock, and what sits in the
 * separate expiry / breakage stock waiting to go back to the company (debit note) or be written off.
 */
export default function ExpiryStockScreen({ store, userRole, dataVersion, onRefresh }) {
  const t = useT();
  const isOwner = userRole === 'owner';
  const [months, setMonths] = useState(3);
  const [data, setData] = useState({ rows: [], totals: {} });
  const [filter, setFilter] = useState('all');
  const [groupBy, setGroupBy] = useState('company');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(null); // row being moved to expiry stock
  const [returning, setReturning] = useState(null); // { title, rows }

  const load = () => api.getExpiryReport(store._id, months).then(setData).catch(err => toast.error(err.message));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [store._id, months, dataVersion]);

  const s = search.trim().toLowerCase();
  const rows = data.rows.filter(r => (filter === 'all' || (filter === 'damaged' ? r.stock === 'damaged' : (r.stock === 'saleable' && r.status === filter)))
    && (!s || [r.name, r.company, r.supplierName, r.batchNo].some(v => String(v || '').toLowerCase().includes(s))));
  const groups = useMemo(() => {
    const m = new Map();
    for (const r of rows) {
      const k = (groupBy === 'company' ? r.company : r.supplierName) || t('(not known)');
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [rows, groupBy]);
  const expiredSaleable = data.rows.filter(r => r.stock === 'saleable' && r.status === 'Expired');

  const moveAllExpired = async () => {
    if (!window.confirm(t('Move all expired batches ({n}) out of saleable stock into expiry stock?', { n: expiredSaleable.length }))) return;
    setBusy(true);
    try {
      const r = await api.moveExpiredStock(store._id);
      toast.success(t('{u} units of {i} items moved to expiry stock', { u: r.units, i: r.items }));
      load();
      onRefresh?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const writeOff = async (r) => {
    const q = window.prompt(t('Write off how many of {name} batch {b}? (destroyed, not returned to the company)', { name: r.name, b: r.batchNo }), String(r.qty));
    if (!q || !(Number(q) > 0)) return;
    try {
      const note = await api.createReturnNote({ storeId: store._id, noteType: 'expiry_writeoff', reason: 'Expiry', date: localDateStr(), lines: [{ productId: r.productId, batchNo: r.batchNo, qty: Number(q), bucket: 'damaged' }] });
      toast.success(t('{no} saved', { no: note.noteNo }));
      load();
      onRefresh?.();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const exportCsv = () => downloadCsv(`expiry-${localDateStr()}.csv`,
    ['Company', 'Supplier', 'Item', 'Pack', 'Batch', 'Expiry', 'Status', 'Qty', 'MRP', 'Purchase rate', 'Value'],
    rows.map(r => [r.company, r.supplierName, r.name, r.packSize, r.batchNo, r.expiryDate, r.status, r.qty, r.mrp, r.purchaseRate, r.value]));

  const badge = (r) => r.stock === 'damaged'
    ? <span className="ms-badge ms-badge-red">{t('In expiry stock')}</span>
    : r.status === 'Expired'
      ? <span className="ms-badge ms-badge-red">{t('Expired')}</span>
      : <span className="ms-badge ms-badge-amber">{r.monthsLeft <= 0 ? t('this month') : t('{n} months left', { n: r.monthsLeft })}</span>;

  return (
    <div>
      <div className="toolbar">
        <div>
          <h1 className="page-title">{t('Expiry & Breakage Stock')}</h1>
          <p className="page-subtitle">{t('Expired and broken goods are kept apart from saleable stock until they go back to the company (debit note) or are written off.')}</p>
        </div>
        <div className="toolbar-group">
          <button className="btn-action btn-light" onClick={exportCsv} disabled={!rows.length}><Download size={15} /> CSV</button>
          {isOwner && <button className="btn-action btn-blue" disabled={busy || !expiredSaleable.length} onClick={moveAllExpired}><PackageX size={15} /> {t('Move expired to expiry stock')} ({expiredSaleable.length})</button>}
        </div>
      </div>

      <div className="kpi-grid" style={{ marginBottom: '1rem' }}>
        <div className="kpi-card"><span className="kpi-label">{t('Expired, still in saleable stock')}</span><div className="kpi-value text-red">{inr(data.totals.expired || 0, 0)}</div><div className="kpi-sub">{t('at purchase rate')}</div></div>
        <div className="kpi-card"><span className="kpi-label">{t('Expiring in {n} months', { n: months })}</span><div className="kpi-value text-amber">{inr(data.totals.expiring || 0, 0)}</div><div className="kpi-sub">{t('sell first or return in time')}</div></div>
        <div className="kpi-card"><span className="kpi-label">{t('In expiry / breakage stock')}</span><div className="kpi-value">{inr(data.totals.damaged || 0, 0)}</div><div className="kpi-sub">{t('to claim from companies')}</div></div>
      </div>

      <div className="box-card">
        <div className="box-card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="tabs" style={{ margin: 0 }}>
            {FILTERS.map(([id, label]) => <button key={id} className={`btn-action btn-sm ${filter === id ? 'btn-blue' : 'btn-light'}`} onClick={() => setFilter(id)}>{t(label)}</button>)}
          </div>
          <div className="toolbar-group">
            <label className="small muted">{t('Expiring within')}</label>
            <select className="form-input" style={{ width: 'auto' }} value={months} onChange={e => setMonths(Number(e.target.value))}>
              {[1, 2, 3, 6, 12].map(m => <option key={m} value={m}>{t('{n} months', { n: m })}</option>)}
            </select>
            <select className="form-input" style={{ width: 'auto' }} value={groupBy} onChange={e => setGroupBy(e.target.value)}>
              <option value="company">{t('Group by company')}</option>
              <option value="supplier">{t('Group by supplier')}</option>
            </select>
            <input className="form-input" style={{ width: 200 }} placeholder={t('Search item, company, batch')} value={search} onChange={e => setSearch(e.target.value)} />
          </div>
        </div>
        <div className="table-responsive">
          <table className="ms-table">
            <thead>
              <tr>
                <th>{t('Item')}</th><th>{groupBy === 'company' ? t('Supplier') : t('Company')}</th><th>{t('Batch')}</th><th>{t('Expiry')}</th><th>{t('Status')}</th>
                <th className="right">{t('Qty')}</th><th className="right">MRP</th><th className="right">{t('Pur. rate')}</th><th className="right">{t('Value')}</th><th />
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <Empty colSpan={10}>{t('Nothing expired, expiring or in expiry stock')}</Empty>}
              {groups.map(([name, list]) => {
                const dmg = list.filter(r => r.stock === 'damaged');
                return (
                  <React.Fragment key={name}>
                    <tr className="group-row">
                      <td colSpan={8} className="strong" style={{ background: 'var(--bg-subtle, #f1f5f9)' }}>
                        {name} <span className="small muted">· {list.length} {t('batches')}</span>
                      </td>
                      <td className="right strong" style={{ background: 'var(--bg-subtle, #f1f5f9)' }}>{inr(list.reduce((a, r) => a + r.value, 0))}</td>
                      <td className="right" style={{ background: 'var(--bg-subtle, #f1f5f9)' }}>
                        {isOwner && dmg.length > 0 && (
                          <button className="btn-action btn-blue btn-sm" onClick={() => setReturning({ title: name, rows: dmg })}><Truck size={12} /> {t('Return to company')}</button>
                        )}
                      </td>
                    </tr>
                    {list.map((r, i) => (
                      <tr key={`${r.productId}-${r.batchNo}-${r.stock}-${i}`}>
                        <td className="strong">{r.name}{r.packSize && <span className="small muted"> · {r.packSize}</span>}</td>
                        <td className="small">{(groupBy === 'company' ? r.supplierName : r.company) || '—'}</td>
                        <td className="mono small">{r.batchNo}</td>
                        <td className="mono small">{r.expiryDate || '—'}</td>
                        <td>{badge(r)}</td>
                        <td className="right strong">{r.qty}</td>
                        <td className="right">{r.mrp ? inr(r.mrp) : '—'}</td>
                        <td className="right">{inr(r.purchaseRate)}</td>
                        <td className="right">{inr(r.value)}</td>
                        <td className="right nowrap">
                          {isOwner && r.stock === 'saleable' && <button className="btn-action btn-light btn-sm" title={t('Move to expiry stock')} onClick={() => setMoving({ ...r, moveQty: String(r.qty), reason: r.status === 'Expired' ? 'Expired' : 'Near expiry' })}><ArrowRightLeft size={12} /></button>}
                          {isOwner && r.stock === 'damaged' && <button className="btn-action btn-clear btn-sm" title={t('Write off (destroyed)')} onClick={() => writeOff(r)}><Trash2 size={12} /></button>}
                        </td>
                      </tr>
                    ))}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {moving && (
        <Modal title={t('Move {name} ({b}) to expiry stock', { name: moving.name, b: moving.batchNo })} onClose={() => setMoving(null)} width={460}
          footer={<>
            <button className="btn-action btn-light" onClick={() => setMoving(null)}>{t('Cancel')}</button>
            <button className="btn-action btn-blue" onClick={async () => {
              try {
                await api.transferStock(moving.productId, { to: 'damaged', qty: Number(moving.moveQty), batchNo: moving.batchNo, reason: moving.reason });
                toast.success(t('Moved to expiry stock'));
                setMoving(null);
                load();
                onRefresh?.();
              } catch (err) {
                toast.error(err.message);
              }
            }}><ArrowRightLeft size={14} /> {t('Move')}</button>
          </>}
        >
          <p className="small" style={{ marginBottom: '0.75rem' }}>{t('These units can no longer be billed. Use it for broken or expired goods found in the godown.')}</p>
          <div className="form-grid g2">
            <Field label={t('Qty')} hint={t('In stock: {n}', { n: moving.qty })}><input type="number" min="0" max={moving.qty} step="any" className="form-input" autoFocus value={moving.moveQty} onChange={e => setMoving({ ...moving, moveQty: e.target.value })} /></Field>
            <Field label={t('Reason')}><input className="form-input" value={moving.reason} onChange={e => setMoving({ ...moving, reason: e.target.value })} /></Field>
          </div>
        </Modal>
      )}

      {returning && <ReturnToCompanyModal store={store} group={returning} onClose={() => setReturning(null)} onDone={() => { setReturning(null); load(); onRefresh?.(); }} />}
    </div>
  );
}

/** Debit note to the company / supplier for goods in expiry stock. */
function ReturnToCompanyModal({ store, group, onClose, onDone }) {
  const t = useT();
  const [suppliers, setSuppliers] = useState([]);
  const guess = group.rows.find(r => r.supplierName)?.supplierName || '';
  const [query, setQuery] = useState(guess);
  const [supplier, setSupplier] = useState(null);
  const [qty, setQty] = useState(() => Object.fromEntries(group.rows.map((r, i) => [i, String(r.qty)])));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.getSuppliers(store._id).then(list => {
      setSuppliers(list);
      const g = list.find(x => x.name === guess);
      if (g) setSupplier(g);
    }).catch(() => {});
  }, [store._id]);

  const q = query.trim().toLowerCase();
  const total = group.rows.reduce((a, r, i) => a + Number(qty[i] || 0) * r.purchaseRate * (1 + Number(r.gstRate || 0) / 100), 0);

  const save = async () => {
    if (!query.trim()) return toast.error(t('Choose the supplier'));
    const lines = group.rows.map((r, i) => ({ productId: r.productId, batchNo: r.batchNo, qty: Number(qty[i] || 0), bucket: 'damaged' })).filter(l => l.qty > 0);
    if (!lines.length) return toast.error(t('Enter the quantity being returned'));
    setSaving(true);
    try {
      const note = await api.createReturnNote({
        storeId: store._id, noteType: 'debit_note', reason: 'Expiry', date: localDateStr(),
        ...(supplier ? { partyId: supplier._id } : {}), partyName: supplier ? supplier.name : query.trim(), lines
      });
      toast.success(t('{no} saved — {amt}', { no: note.noteNo, amt: inr(note.totals.grandTotal) }));
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={t('Return to company — {name}', { name: group.title })} onClose={onClose} width={760}
      footer={<>
        <span className="small muted" style={{ marginRight: 'auto' }}>{t('About {amt} incl. GST, at purchase rate', { amt: inr(total) })}</span>
        <button className="btn-action btn-light" onClick={onClose}>{t('Cancel')}</button>
        <button className="btn-action btn-blue" disabled={saving} onClick={save}><Truck size={14} /> {saving ? t('Saving…') : t('Make debit note')}</button>
      </>}
    >
      <Field label={t('Supplier *')} hint={supplier ? t('Their payable is reduced by this debit note') : t('Not in the list — payable will not be adjusted')}>
        <ComboBox
          value={query}
          onChange={(v) => { setQuery(v); setSupplier(null); }}
          items={suppliers.filter(x => !q || x.name.toLowerCase().includes(q)).slice(0, 30)}
          onSelect={(x) => { setSupplier(x); setQuery(x.name); }}
          renderItem={(x) => <div><strong>{x.name}</strong><div className="small muted">{[x.gstin, x.dlNumber && `DL ${x.dlNumber}`].filter(Boolean).join(' · ')}</div></div>}
        />
      </Field>
      <table className="ms-table" style={{ marginTop: '0.5rem' }}>
        <thead><tr><th>{t('Item')}</th><th>{t('Batch')}</th><th>{t('Expiry')}</th><th className="right">{t('In expiry stock')}</th><th className="right">{t('Pur. rate')}</th><th>{t('Return qty')}</th></tr></thead>
        <tbody>
          {group.rows.map((r, i) => (
            <tr key={i}>
              <td className="strong">{r.name}</td>
              <td className="mono small">{r.batchNo}</td>
              <td className="mono small">{r.expiryDate || '—'}</td>
              <td className="right">{r.qty}</td>
              <td className="right">{inr(r.purchaseRate)}</td>
              <td><input type="number" min="0" max={r.qty} step="any" className="form-input" style={{ width: 80 }} value={qty[i]} onChange={e => setQty({ ...qty, [i]: e.target.value })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}
