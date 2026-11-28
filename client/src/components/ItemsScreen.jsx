import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Search, Trash2, Edit2, Package, AlertTriangle, Clock, IndianRupee, SlidersHorizontal, ChevronDown, ChevronRight } from 'lucide-react';
import { api } from '../api';
import { useT } from '../prefs';
import { useTable } from './useTable';
import ExcelTools from './ExcelTools';
import { GST_RATES, variantLabelOf, daysToExpiry } from '../utils/industry';
import { inr, qty as fmtQty, localDateStr } from '../utils/format';
import { Modal, Field, Empty, toast } from './ui';

const ADJUST_REASONS = ['Physical stock count correction', 'Damaged / broken', 'Expired (not returned to supplier)', 'Lost / theft', 'Free sample given', 'Opening balance correction', 'Other'];

function blankForm(profile) {
  return {
    name: '', hsn: profile.defaults.hsn || '', gstRate: profile.defaults.gstRate, unit: profile.defaults.unit,
    manufacturer: '', packSize: '', composition: '', drugCategory: profile.drugCategories[0] || '', sku: '', barcode: '',
    mrp: '', purchaseRate: '', price: '', taxInclusive: false, minStock: profile.defaults.minStock,
    rackLocation: '', storageCondition: '', warrantyMonths: '', status: 'active',
    currentStock: '', batchNo: '', expiryDate: '', variants: [], customFields: {}
  };
}

function expiryBadge(expiry, alertDays) {
  const d = daysToExpiry(expiry);
  if (d === null) return { text: expiry || '—', cls: 'ms-badge-gray', days: null };
  if (d < 0) return { text: `Expired ${expiry}`, cls: 'ms-badge-red', days: d };
  if (d <= alertDays) return { text: `${d}d left · ${expiry}`, cls: 'ms-badge-amber', days: d };
  return { text: expiry, cls: 'ms-badge-green', days: d };
}

export default function ItemsScreen({ store, profile, userRole, products, onRefresh, jump }) {
  const t = useT();
  const f = profile.features;
  const isOwner = userRole === 'owner';
  const [search, setSearch] = useState('');
  // Opened from the global search (Ctrl+K): show that record
  useEffect(() => { if (jump?.tab === 'medicines-db') setSearch(jump.q); }, [jump]);
  const [filter, setFilter] = useState('all');
  const [category, setCategory] = useState('all');
  const [editing, setEditing] = useState(null); // product or 'new'
  const [form, setForm] = useState(blankForm(profile));
  const [adjusting, setAdjusting] = useState(null);
  const [adj, setAdj] = useState({});
  const [expanded, setExpanded] = useState(null);
  const [saving, setSaving] = useState(false);

  const alertDays = profile.expiryAlertDays || 90;
  const nearExpiry = (p) => {
    if (!f.expiry) return false;
    const list = (p.batches || []).filter(b => Number(b.qty) > 0);
    const dates = list.length ? list.map(b => b.expiryDate) : [p.expiryDate];
    return dates.some(e => { const d = daysToExpiry(e); return d !== null && d <= alertDays; });
  };

  const counts = useMemo(() => ({
    low: products.filter(p => p.status !== 'inactive' && Number(p.currentStock) <= Number(p.minStock || 0)).length,
    out: products.filter(p => p.status !== 'inactive' && Number(p.currentStock) <= 0).length,
    expiring: products.filter(p => p.status !== 'inactive' && nearExpiry(p)).length,
    inactive: products.filter(p => p.status === 'inactive').length
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [products]);

  // Owner: at real cost (net of free goods / scheme), else bill rate; others: at sale price
  const valuation = products.reduce((s, p) => s + Math.max(0, Number(p.currentStock || 0)) * Number((isOwner ? (p.netCost || p.purchaseRate) : 0) || p.price || 0), 0);

  const list = products.filter(p => {
    const s = search.trim().toLowerCase();
    if (s && ![p.name, p.composition, p.batchNo, p.hsn, p.manufacturer, p.sku, p.barcode].some(x => (x || '').toLowerCase().includes(s))) return false;
    if (filter === 'inactive') return p.status === 'inactive';
    if (p.status === 'inactive') return false;
    if (filter === 'low' && !(Number(p.currentStock) <= Number(p.minStock || 0))) return false;
    if (filter === 'out' && !(Number(p.currentStock) <= 0)) return false;
    if (filter === 'expiring' && !nearExpiry(p)) return false;
    if (category !== 'all' && p.drugCategory !== category) return false;
    return true;
  });

  // ---------------------------------------------------------------- add / edit
  const openNew = () => {
    setForm(blankForm(profile));
    setEditing('new');
  };

  const openEdit = (p) => {
    setForm({
      ...blankForm(profile),
      ...p,
      mrp: p.mrp ?? '', purchaseRate: p.purchaseRate ?? '', price: p.price ?? '',
      warrantyMonths: p.warrantyMonths || '',
      variants: (p.variants || []).map(v => ({ ...v })),
      customFields: { ...(p.customFields || {}) }
    });
    setEditing(p);
  };

  const set = (k, v) => setForm(prev => ({ ...prev, [k]: v }));

  const saveItem = async (e) => {
    e?.preventDefault();
    if (!form.name.trim()) return toast.error('Item name is required');
    if (form.price === '' || Number(form.price) < 0) return toast.error('Enter the sale rate');
    if (f.batch && f.drugCategory && editing === 'new' && Number(form.currentStock) > 0 && (!form.batchNo || !form.expiryDate)) {
      return toast.error('Opening stock of a medicine needs a batch number and expiry');
    }
    setSaving(true);
    try {
      const payload = {
        storeId: store._id,
        name: form.name,
        hsn: form.hsn,
        gstRate: Number(form.gstRate),
        unit: form.unit,
        manufacturer: form.manufacturer,
        packSize: form.packSize,
        sku: form.sku,
        barcode: form.barcode,
        mrp: Number(form.mrp || 0),
        purchaseRate: Number(form.purchaseRate || 0),
        price: Number(form.price || 0),
        taxInclusive: Boolean(form.taxInclusive),
        minStock: Number(form.minStock || 0),
        rackLocation: form.rackLocation,
        status: form.status,
        ...(f.composition ? { composition: form.composition } : {}),
        ...(f.drugCategory ? { drugCategory: form.drugCategory } : {}),
        ...(f.storage ? { storageCondition: form.storageCondition } : {}),
        ...(f.warranty ? { warrantyMonths: Number(form.warrantyMonths || 0) } : {}),
        ...(f.variants ? { variants: form.variants.filter(v => v.size || v.color) } : {}),
        ...((store.customFields?.items || []).length ? { customFields: form.customFields || {} } : {})
      };
      if (editing === 'new') {
        Object.assign(payload, {
          currentStock: Number(form.currentStock || 0),
          batchNo: form.batchNo,
          expiryDate: form.expiryDate,
          importDate: localDateStr()
        });
        await api.createProduct(payload);
        toast.success(`${form.name} added`);
      } else {
        await api.updateProduct(editing._id, payload);
        toast.success(`${form.name} updated`);
      }
      setEditing(null);
      onRefresh?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (p) => {
    if (!window.confirm(`Delete "${p.name}"? Items with bills or stock history are made inactive instead.`)) return;
    try {
      const res = await api.deleteProduct(p._id);
      toast.success(res.message);
      onRefresh?.();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const reactivate = async (p) => {
    try {
      await api.updateProduct(p._id, { status: 'active' });
      toast.success(`${p.name} is active again`);
      onRefresh?.();
    } catch (err) {
      toast.error(err.message);
    }
  };

  // ---------------------------------------------------------------- adjust stock
  const openAdjust = (p) => {
    setAdj({ direction: 'add', qty: '', batchNo: '', newBatch: false, expiryDate: '', variantLabel: '', reason: ADJUST_REASONS[0], note: '' });
    setAdjusting(p);
  };

  const saveAdjust = async () => {
    const n = Number(adj.qty);
    if (!(n > 0)) return toast.error('Enter a quantity');
    const p = adjusting;
    if (p.variants?.length && !adj.variantLabel) return toast.error('Choose the size / colour');
    setSaving(true);
    try {
      await api.adjustStock(p._id, {
        qty: adj.direction === 'add' ? n : -n,
        batchNo: adj.batchNo,
        expiryDate: adj.expiryDate,
        variantLabel: adj.variantLabel,
        reason: `${adj.reason}${adj.note ? ` — ${adj.note}` : ''}`
      });
      toast.success(`Stock of ${p.name} ${adj.direction === 'add' ? 'increased' : 'reduced'} by ${n}`);
      setAdjusting(null);
      onRefresh?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  // ---------------------------------------------------------------- render
  const tbl = useTable(list, { sortKey: 'name', pageSize: 100, get: { name: r => r.name, hsn: r => r.hsn, mfg: r => r.manufacturer, batch: r => r.expiryDate || '9999', rack: r => r.rackLocation, stock: r => Number(r.currentStock || 0), price: r => Number(r.price || 0) } });
  return (
    <div>
      <div className="toolbar">
        <div>
          <h1 className="page-title">{t(profile.itemsTitle)}</h1>
          <p className="page-subtitle">{t('Item master, rates, GST and live stock. Stock moves only through bills, purchases, returns and logged adjustments.')}</p>
        </div>
        <div className="toolbar-group">
          <ExcelTools entity="items" store={store} userRole={userRole} onDone={onRefresh} />
          <button className="btn-action btn-blue" onClick={openNew}><Plus size={15} /> {t('Add {item}', { item: t(profile.itemSingular) })}</button>
        </div>
      </div>

      <div className="kpi-grid" style={{ marginBottom: '1.25rem' }}>
        <div className="kpi-card">
          <div className="toolbar" style={{ margin: 0 }}><span className="kpi-label">{t(profile.itemPlural)}</span><Package size={16} color="var(--primary)" /></div>
          <div className="kpi-value">{products.length - counts.inactive}</div>
          <div className="kpi-sub">{counts.inactive ? t('{n} inactive', { n: counts.inactive }) : t('active items')}</div>
        </div>
        <div className="kpi-card">
          <div className="toolbar" style={{ margin: 0 }}><span className="kpi-label">{t('Stock Value')}</span><IndianRupee size={16} color="var(--success)" /></div>
          <div className="kpi-value">{inr(valuation, 0)}</div>
          <div className="kpi-sub">{isOwner ? t('at purchase rate (sale rate if unknown)') : t('at sale rate')}</div>
        </div>
        <div className="kpi-card" style={{ cursor: 'pointer' }} onClick={() => setFilter(filter === 'low' ? 'all' : 'low')}>
          <div className="toolbar" style={{ margin: 0 }}><span className="kpi-label">{t('Low Stock')}</span><AlertTriangle size={16} color="var(--warning)" /></div>
          <div className="kpi-value text-amber">{counts.low}</div>
          <div className="kpi-sub">{t('{n} out of stock', { n: counts.out })}</div>
        </div>
        {f.expiry ? (
          <div className="kpi-card" style={{ cursor: 'pointer' }} onClick={() => setFilter(filter === 'expiring' ? 'all' : 'expiring')}>
            <div className="toolbar" style={{ margin: 0 }}><span className="kpi-label">{t('Expiring ≤ {n} days', { n: alertDays })}</span><Clock size={16} color="var(--danger)" /></div>
            <div className="kpi-value text-red">{counts.expiring}</div>
            <div className="kpi-sub">{t('includes expired batches')}</div>
          </div>
        ) : (
          <div className="kpi-card" style={{ cursor: 'pointer' }} onClick={() => setFilter(filter === 'out' ? 'all' : 'out')}>
            <div className="toolbar" style={{ margin: 0 }}><span className="kpi-label">{t('Out of Stock')}</span><AlertTriangle size={16} color="var(--danger)" /></div>
            <div className="kpi-value text-red">{counts.out}</div>
            <div className="kpi-sub">{t('click to filter')}</div>
          </div>
        )}
      </div>

      <div className="box-card">
        <div className="box-card-header" style={{ flexWrap: 'wrap', gap: '0.6rem' }}>
          <div className="toolbar-group">
            <div style={{ position: 'relative', width: 300 }}>
              <Search size={15} className="muted" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
              <input className="form-input" style={{ paddingLeft: '2rem' }} placeholder={t('Search name, batch, HSN, brand, SKU…')} value={search} onChange={e => setSearch(e.target.value)} />
            </div>
            {[
              ['all', t('All')], ['low', `${t('Low')} (${counts.low})`], ['out', `${t('Out')} (${counts.out})`],
              ...(f.expiry ? [['expiring', `${t('Expiring')} (${counts.expiring})`]] : []),
              ...(counts.inactive ? [['inactive', `${t('Inactive')} (${counts.inactive})`]] : [])
            ].map(([id, label]) => (
              <button key={id} className={`btn-action btn-sm ${filter === id ? 'btn-blue' : 'btn-light'}`} onClick={() => setFilter(id)}>{label}</button>
            ))}
            {isOwner && filter === 'inactive' && counts.inactive > 0 && (
              <button className="btn-action btn-light btn-sm" onClick={async () => {
                if (!window.confirm(t('Make all {n} inactive items active again?', { n: counts.inactive }))) return;
                try {
                  for (const p of products.filter(x => x.status === 'inactive')) await api.updateProduct(p._id, { status: 'active' });
                  toast.success(t('{n} items are active again', { n: counts.inactive }));
                  setFilter('all');
                  onRefresh?.();
                } catch (err) {
                  toast.error(err.message);
                }
              }}>{t('Reactivate all')}</button>
            )}
            {f.drugCategory && (
              <select className="form-input" style={{ width: 'auto' }} value={category} onChange={e => setCategory(e.target.value)}>
                <option value="all">{t('All categories')}</option>
                {profile.drugCategories.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            )}
          </div>
        </div>

        <div className="table-responsive">
          <table className="ms-table">
            <thead>
              <tr>
                <th style={{ width: 24 }} />
                <th>{tbl.sortLabel(t(profile.itemSingular), 'name')}</th>
                <th>{tbl.sortLabel(t('HSN · GST'), 'hsn')}</th>
                {f.mfg && <th>{tbl.sortLabel(`${t(profile.mfgLabel)} · ${t(profile.packLabel)}`, 'mfg')}</th>}
                {f.batch && <th>{tbl.sortLabel(t('Batch · Expiry'), 'batch')}</th>}
                {f.variants && <th>{t('Sizes / Colours')}</th>}
                {f.warranty && <th>{t('Warranty')}</th>}
                {f.rack && <th>{tbl.sortLabel(t('Rack'), 'rack')}</th>}
                <th className="right">{tbl.sortLabel(t('Stock'), 'stock')}</th>
                <th className="right">{tbl.sortLabel(t('MRP · Sale'), 'price')}</th>
                <th className="center">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {list.length === 0 && (
                <Empty colSpan={11}>
                  {filter === 'all' && !search.trim() && counts.inactive > 0
                    ? <>{t('{n} items are inactive (deleted earlier), so they are hidden here.', { n: counts.inactive })}{' '}<button type="button" className="link-btn" onClick={() => setFilter('inactive')}>{t('Show inactive items')}</button></>
                    : t('Nothing matches. Click “{btn}”.', { btn: t('Add {item}', { item: t(profile.itemSingular) }) })}
                </Empty>
              )}
              {tbl.pageRows.map(p => {
                const low = Number(p.currentStock) <= Number(p.minStock || 0);
                const exp = expiryBadge(p.expiryDate, alertDays);
                const hasDetail = (p.batches?.length || 0) > 1 || (p.variants?.length || 0) > 0;
                return (
                  <React.Fragment key={p._id}>
                    <tr style={p.status === 'inactive' ? { opacity: 0.55 } : undefined}>
                      <td>
                        {hasDetail && (
                          <button className="icon-btn" onClick={() => setExpanded(expanded === p._id ? null : p._id)}>
                            {expanded === p._id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          </button>
                        )}
                      </td>
                      <td>
                        <div className="strong">{p.name}</div>
                        {f.composition && p.composition && <div className="small muted">{p.composition}</div>}
                        {f.drugCategory && p.drugCategory && <span className="ms-badge ms-badge-gray" style={{ fontSize: '0.66rem' }}>{p.drugCategory}</span>}
                        {(p.sku || p.barcode) && <div className="small muted mono">{[p.sku, p.barcode].filter(Boolean).join(' · ')}</div>}
                      </td>
                      <td className="small"><span className="mono">{p.hsn || '—'}</span> · {p.gstRate}%{p.taxInclusive ? ' incl.' : ''}</td>
                      {f.mfg && <td className="small">{p.manufacturer || '—'}<div className="muted">{[p.packSize, p.unit].filter(Boolean).join(' · ')}</div></td>}
                      {f.batch && (
                        <td className="small">
                          <span className="mono strong">{p.batchNo || '—'}</span>
                          {f.expiry && p.expiryDate && <div><span className={`ms-badge ${exp.cls}`} style={{ fontSize: '0.66rem' }}>{exp.text}</span></div>}
                          {(p.batches?.length || 0) > 1 && <div className="muted">{t('{n} batches in stock', { n: p.batches.filter(b => Number(b.qty) > 0).length })}</div>}
                        </td>
                      )}
                      {f.variants && <td className="small">{p.variants?.length ? p.variants.map(v => `${variantLabelOf(v)} (${v.qty})`).join(', ') : <span className="muted">{t('no sizes')}</span>}</td>}
                      {f.warranty && <td className="small">{p.warrantyMonths ? `${p.warrantyMonths} months` : '—'}</td>}
                      {f.rack && <td className="small">{p.rackLocation || '—'}{f.storage && p.storageCondition ? <div className="muted">{p.storageCondition}</div> : null}</td>}
                      <td className="right">
                        <div className={`strong ${low ? 'text-amber' : ''}`} style={{ fontSize: '0.95rem' }}>{fmtQty(p.currentStock)}</div>
                        {Number(p.damagedStock) > 0 && <div className="small text-red" title={t('Expired / broken, kept apart from saleable stock')}>+{fmtQty(p.damagedStock)} {t('expiry stock')}</div>}
                        <div className="small muted">{low ? t('LOW') : `${t('min')} ${p.minStock || 0}`} {p.unit}</div>
                      </td>
                      <td className="right small">
                        <div className="muted">MRP {inr(p.mrp)}</div>
                        <div className="strong text-primary">{inr(p.price)}</div>
                        {isOwner && p.purchaseRate > 0 && <div className="muted">{t('Cost')} {inr(p.purchaseRate)}</div>}
                        {isOwner && p.netCost > 0 && Math.abs(p.netCost - p.purchaseRate) > 0.004 && <div className="muted" title={t('After free goods and scheme / discount')}>{t('Net cost')} {inr(p.netCost)}</div>}
                      </td>
                      <td className="center nowrap">
                        {isOwner && p.status !== 'inactive' && (
                          <>
                            <button className="btn-action btn-light btn-sm" onClick={() => openEdit(p)} title={t('Edit details')}><Edit2 size={12} /></button>{' '}
                            <button className="btn-action btn-light btn-sm" onClick={() => openAdjust(p)} title={t('Adjust stock')}><SlidersHorizontal size={12} /></button>{' '}
                            <button className="btn-action btn-clear btn-sm" onClick={() => remove(p)} title={t('Delete')}><Trash2 size={12} /></button>
                          </>
                        )}
                        {isOwner && p.status === 'inactive' && <button className="btn-action btn-light btn-sm" onClick={() => reactivate(p)}>{t('Reactivate')}</button>}
                        {!isOwner && <span className="small muted">{t('view only')}</span>}
                      </td>
                    </tr>
                    {expanded === p._id && (
                      <tr>
                        <td />
                        <td colSpan={10} style={{ background: 'var(--bg-subtle)' }}>
                          {p.batches?.length > 0 && (
                            <table className="ms-table" style={{ fontSize: '0.78rem' }}>
                              <thead><tr><th>{t('Batch')}</th><th>{t('Expiry')}</th><th className="right">{t('Qty')}</th><th className="right">MRP</th>{isOwner && <th className="right">{t('Cost')}</th>}<th>{t('Received')}</th></tr></thead>
                              <tbody>
                                {p.batches.map(b => {
                                  const e = expiryBadge(b.expiryDate, alertDays);
                                  return (
                                    <tr key={b.batchNo}>
                                      <td className="mono strong">{b.batchNo}</td>
                                      <td><span className={`ms-badge ${e.cls}`}>{e.text}</span></td>
                                      <td className="right strong">{fmtQty(b.qty)}</td>
                                      <td className="right">{inr(b.mrp)}</td>
                                      {isOwner && <td className="right">{inr(b.purchaseRate)}{b.netCost > 0 && Math.abs(b.netCost - b.purchaseRate) > 0.004 && <div className="small muted" title={t('After free goods and scheme / discount')}>{t('net')} {inr(b.netCost)}</div>}</td>}
                                      <td>{b.importDate ? new Date(b.importDate).toLocaleDateString('en-IN') : '—'}</td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          )}
                          {p.variants?.length > 0 && (
                            <table className="ms-table" style={{ fontSize: '0.78rem' }}>
                              <thead><tr><th>{t('Size / Colour')}</th><th>{t('SKU / Barcode')}</th><th className="right">{t('Qty')}</th><th className="right">{t('Sale Rate')}</th></tr></thead>
                              <tbody>
                                {p.variants.map(v => (
                                  <tr key={variantLabelOf(v)}>
                                    <td className="strong">{variantLabelOf(v)}</td>
                                    <td className="mono">{[v.sku, v.barcode].filter(Boolean).join(' · ') || '—'}</td>
                                    <td className="right strong">{fmtQty(v.qty)}</td>
                                    <td className="right">{inr(v.saleRate || p.price)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        {tbl.pager}
      </div>

      {/* Add / Edit */}
      {editing && (
        <Modal
          title={editing === 'new' ? `Add ${t(profile.itemSingular)}` : `Edit ${editing.name}`}
          onClose={() => setEditing(null)}
          width={760}
          footer={<>
            <button className="btn-action btn-light" onClick={() => setEditing(null)}>{t('Cancel')}</button>
            <button className="btn-action btn-blue" disabled={saving} onClick={saveItem}>{saving ? 'Saving…' : 'Save'}</button>
          </>}
        >
          <form onSubmit={saveItem}>
            <div className="form-grid g3">
              <Field label={`${t(profile.itemSingular)} name *`} style={{ gridColumn: 'span 2' }}>
                <input className="form-input" autoFocus value={form.name} onChange={e => set('name', e.target.value)} />
              </Field>
              <Field label={t('HSN / SAC code')} hint={t('4–8 digits, as on supplier bill')}>
                <input className="form-input mono" value={form.hsn} onChange={e => set('hsn', e.target.value.replace(/\s/g, ''))} />
              </Field>
            </div>

            {(f.composition || f.drugCategory) && (
              <div className="form-grid g3">
                {f.composition && <Field label={t('Salt / Composition')} style={{ gridColumn: 'span 2' }}><input className="form-input" value={form.composition} onChange={e => set('composition', e.target.value)} /></Field>}
                {f.drugCategory && (
                  <Field label={t('Drug category')} hint={t('Schedule H/H1/X appear in the Schedule register')}>
                    <select className="form-input" value={form.drugCategory} onChange={e => set('drugCategory', e.target.value)}>
                      {profile.drugCategories.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </Field>
                )}
              </div>
            )}

            <div className="form-grid g4">
              {f.mfg && <Field label={t(profile.mfgLabel)}><input className="form-input" value={form.manufacturer} onChange={e => set('manufacturer', e.target.value)} /></Field>}
              {f.pack && <Field label={t(profile.packLabel)}><input className="form-input" value={form.packSize} onChange={e => set('packSize', e.target.value)} /></Field>}
              <Field label={t('Unit')}>
                <select className="form-input" value={form.unit} onChange={e => set('unit', e.target.value)}>
                  {[...new Set([...profile.units, form.unit].filter(Boolean))].map(u => <option key={u} value={u}>{u}</option>)}
                </select>
              </Field>
              <Field label={t('GST %')}>
                <select className="form-input" value={form.gstRate} onChange={e => set('gstRate', Number(e.target.value))}>
                  {GST_RATES.map(g => <option key={g} value={g}>{g}%</option>)}
                </select>
              </Field>
            </div>

            <div className="form-grid g4">
              <Field label={t('MRP ₹')}><input type="number" min="0" step="0.01" className="form-input" value={form.mrp} onChange={e => set('mrp', e.target.value)} /></Field>
              <Field label={t('Purchase rate ₹')} hint="Used for profit & stock value"><input type="number" min="0" step="0.01" className="form-input" value={form.purchaseRate} onChange={e => set('purchaseRate', e.target.value)} /></Field>
              <Field label={t('Sale rate ₹ *')}><input type="number" min="0" step="0.01" className="form-input" value={form.price} onChange={e => set('price', e.target.value)} /></Field>
              <Field label={t('Sale rate includes GST?')}>
                <select className="form-input" value={form.taxInclusive ? 'yes' : 'no'} onChange={e => set('taxInclusive', e.target.value === 'yes')}>
                  <option value="no">{t('No — GST added on top')}</option>
                  <option value="yes">{t('Yes — GST included')}</option>
                </select>
              </Field>
            </div>

            <div className="form-grid g4">
              <Field label={t('Low-stock alert at')}><input type="number" min="0" className="form-input" value={form.minStock} onChange={e => set('minStock', e.target.value)} /></Field>
              {f.rack && <Field label={t('Rack / location')}><input className="form-input" value={form.rackLocation} onChange={e => set('rackLocation', e.target.value)} /></Field>}
              {f.storage && <Field label={t('Storage condition')}><input className="form-input" value={form.storageCondition} onChange={e => set('storageCondition', e.target.value)} placeholder={t('e.g. Below 25°C')} /></Field>}
              {(store.customFields?.items || []).map(cf => (
                <Field key={cf.key} label={cf.label}>
                  <input className="form-input" maxLength={100} value={form.customFields?.[cf.key] || ''} onChange={e => set('customFields', { ...(form.customFields || {}), [cf.key]: e.target.value })} />
                </Field>
              ))}
              {f.warranty && <Field label={t('Warranty (months)')}><input type="number" min="0" className="form-input" value={form.warrantyMonths} onChange={e => set('warrantyMonths', e.target.value)} /></Field>}
              <Field label="SKU"><input className="form-input mono" value={form.sku} onChange={e => set('sku', e.target.value.toUpperCase())} /></Field>
              <Field label={t('Barcode')}><input className="form-input mono" value={form.barcode} onChange={e => set('barcode', e.target.value)} placeholder={t('Scan here')} /></Field>
            </div>

            {f.variants && (
              <div style={{ marginBottom: '1rem' }}>
                <label className="form-label">Sizes / colours {editing !== 'new' && <span className="muted">{t('(stock of existing sizes changes via Adjust Stock)')}</span>}</label>
                <table className="bill-table">
                  <thead><tr><th>{t('Size')}</th><th>{t('Colour')}</th><th>{t('SKU / Barcode')}</th><th>{t('Sale rate')}</th><th>{editing === 'new' ? t('Opening qty') : t('Qty (new sizes)')}</th><th /></tr></thead>
                  <tbody>
                    {form.variants.map((v, i) => {
                      const existing = editing !== 'new' && (editing.variants || []).some(e => variantLabelOf(e) === variantLabelOf(v));
                      const upd = (patch) => set('variants', form.variants.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                      return (
                        <tr key={i}>
                          <td>
                            <input className="form-input" list="size-list" value={v.size} disabled={existing} onChange={e => upd({ size: e.target.value })} style={{ width: 90 }} />
                          </td>
                          <td><input className="form-input" value={v.color} disabled={existing} onChange={e => upd({ color: e.target.value })} style={{ width: 110 }} /></td>
                          <td><input className="form-input mono" value={v.barcode || v.sku || ''} onChange={e => upd({ barcode: e.target.value })} /></td>
                          <td><input type="number" min="0" step="0.01" className="form-input" style={{ width: 90 }} value={v.saleRate || ''} onChange={e => upd({ saleRate: Number(e.target.value) })} placeholder={form.price} /></td>
                          <td>{existing ? <span className="strong">{v.qty}</span> : <input type="number" min="0" className="form-input" style={{ width: 80 }} value={v.qty || ''} onChange={e => upd({ qty: Number(e.target.value) })} />}</td>
                          <td><button type="button" className="icon-btn" onClick={() => set('variants', form.variants.filter((_, j) => j !== i))}><Trash2 size={14} color="var(--danger)" /></button></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <datalist id="size-list">{(profile.sizes || []).map(s => <option key={s} value={s} />)}</datalist>
                <button type="button" className="btn-action btn-light btn-sm" style={{ marginTop: 6 }} onClick={() => set('variants', [...form.variants, { size: '', color: '', sku: '', barcode: '', saleRate: 0, qty: 0 }])}>
                  <Plus size={13} /> {t('Add size / colour')}
                </button>
              </div>
            )}

            {editing === 'new' && !f.variants && (
              <div className="notice" style={{ display: 'block' }}>
                <div className="strong" style={{ marginBottom: 6 }}>{t('Opening stock (optional)')}</div>
                <div className="form-grid g3" style={{ marginBottom: 0 }}>
                  <Field label={t('Quantity in hand')}><input type="number" min="0" step="any" className="form-input" value={form.currentStock} onChange={e => set('currentStock', e.target.value)} /></Field>
                  {f.batch && <Field label={`Batch no${f.drugCategory ? ' *' : ''}`}><input className="form-input mono" value={form.batchNo} onChange={e => set('batchNo', e.target.value.toUpperCase())} /></Field>}
                  {f.expiry && <Field label={`Expiry${f.drugCategory ? ' *' : ''}`}><input type="month" className="form-input" value={form.expiryDate} onChange={e => set('expiryDate', e.target.value)} /></Field>}
                </div>
                <div className="form-hint">{t('Later stock arrives through Purchase Bills (with batch, GST and Tally).')}</div>
              </div>
            )}

            {editing !== 'new' && (
              <div className="form-grid g2">
                <Field label={t('Status')}>
                  <select className="form-input" value={form.status} onChange={e => set('status', e.target.value)}>
                    <option value="active">{t('Active')}</option>
                    <option value="inactive">{t('Inactive (hidden from billing)')}</option>
                  </select>
                </Field>
              </div>
            )}
          </form>
        </Modal>
      )}

      {/* Adjust stock */}
      {adjusting && (
        <Modal
          title={`Adjust stock — ${adjusting.name}`}
          onClose={() => setAdjusting(null)}
          width={520}
          footer={<>
            <button className="btn-action btn-light" onClick={() => setAdjusting(null)}>{t('Cancel')}</button>
            <button className="btn-action btn-blue" disabled={saving} onClick={saveAdjust}>{saving ? 'Saving…' : 'Save Adjustment'}</button>
          </>}
        >
          <p className="muted small" style={{ marginBottom: '0.75rem' }}>{t('Current stock:')} <strong>{adjusting.currentStock} {adjusting.unit}</strong>{t('. Purchases and sales update stock automatically — use this only for corrections.')}</p>
          <div className="form-grid g2">
            <Field label={t('Change')}>
              <select className="form-input" value={adj.direction} onChange={e => setAdj({ ...adj, direction: e.target.value })}>
                <option value="add">{t('Add stock (+)')}</option>
                <option value="remove">{t('Remove stock (−)')}</option>
              </select>
            </Field>
            <Field label={t('Quantity')}><input type="number" min="0" step="any" autoFocus className="form-input" value={adj.qty} onChange={e => setAdj({ ...adj, qty: e.target.value })} /></Field>
            {adjusting.variants?.length > 0 && (
              <Field label={t('Size / colour')}>
                <select className="form-input" value={adj.variantLabel} onChange={e => setAdj({ ...adj, variantLabel: e.target.value })}>
                  <option value="">{t('Choose…')}</option>
                  {adjusting.variants.map(v => <option key={variantLabelOf(v)} value={variantLabelOf(v)}>{variantLabelOf(v)} ({v.qty})</option>)}
                </select>
              </Field>
            )}
            {f.batch && (
              <Field label={t('Batch')}>
                {adj.newBatch ? (
                  <input className="form-input mono" value={adj.batchNo} onChange={e => setAdj({ ...adj, batchNo: e.target.value.toUpperCase() })} placeholder={t('New batch no')} />
                ) : (
                  <select className="form-input" value={adj.batchNo} onChange={e => (e.target.value === '__new' ? setAdj({ ...adj, newBatch: true, batchNo: '' }) : setAdj({ ...adj, batchNo: e.target.value }))}>
                    <option value="">{adj.direction === 'add' ? 'Main / current batch' : 'Auto (earliest expiry)'}</option>
                    {(adjusting.batches || []).map(b => <option key={b.batchNo} value={b.batchNo}>{b.batchNo} · Exp {b.expiryDate || '—'} · {b.qty}</option>)}
                    {adj.direction === 'add' && <option value="__new">{t('+ New batch…')}</option>}
                  </select>
                )}
              </Field>
            )}
            {f.expiry && adj.newBatch && <Field label={t('Expiry')}><input type="month" className="form-input" value={adj.expiryDate} onChange={e => setAdj({ ...adj, expiryDate: e.target.value })} /></Field>}
            <Field label={t('Reason *')}>
              <select className="form-input" value={adj.reason} onChange={e => setAdj({ ...adj, reason: e.target.value })}>
                {ADJUST_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </Field>
            <Field label={t('Note')}><input className="form-input" value={adj.note} onChange={e => setAdj({ ...adj, note: e.target.value })} /></Field>
          </div>
        </Modal>
      )}
    </div>
  );
}
