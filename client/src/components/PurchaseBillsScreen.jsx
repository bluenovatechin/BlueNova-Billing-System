import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, Save, ShoppingBag, X } from 'lucide-react';
import { api } from '../api';
import { useT } from '../prefs';
import { useTable } from './useTable';
import { GST_RATES, STATES, variantLabelOf } from '../utils/industry';
import { inr, fmtDate, localDateStr, financialYearRange } from '../utils/format';
import { Field, Empty, TallyBadge, PayBadge, DateRange, toast } from './ui';

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

function emptyLine(profile) {
  return { productId: '', name: '', variantLabel: '', batchNo: '', expiryDate: '', qty: '', free: '', rate: '', mrp: '', saleRate: '', discountPercent: '', gstRate: String(profile.defaults.gstRate), unit: profile.defaults.unit, hsn: '' };
}

export default function PurchaseBillsScreen({ store, profile, userRole, products, dataVersion, onRefresh }) {
  const t = useT();
  const f = profile.features;
  const isOwner = userRole === 'owner';
  const [bills, setBills] = useState([]);
  const [range, setRange] = useState(financialYearRange());
  const [showForm, setShowForm] = useState(false);
  const [head, setHead] = useState({ supplierName: '', supplierBillNo: '', supplierGstin: '', supplierState: store.state, date: localDateStr(), dueDate: '' });
  const [lines, setLines] = useState([emptyLine(profile)]);
  const [saving, setSaving] = useState(false);

  const load = () => api.getPurchaseBills(store._id, range).then(setBills).catch(err => toast.error(err.message));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [store._id, range, dataVersion]);

  const suppliers = useMemo(() => {
    const m = new Map();
    for (const b of bills) if (!m.has(b.supplierName)) m.set(b.supplierName, b);
    return [...m.values()];
  }, [bills]);
  const byName = useMemo(() => new Map(products.map(p => [p.name.toLowerCase(), p])), [products]);

  const setLine = (i, patch) => setLines(prev => prev.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const onItemName = (i, name) => {
    const p = byName.get(name.trim().toLowerCase());
    if (p) {
      setLine(i, {
        name: p.name, productId: p._id, hsn: p.hsn || '', unit: p.unit, gstRate: String(p.gstRate),
        mrp: p.mrp ? String(p.mrp) : '', rate: p.purchaseRate ? String(p.purchaseRate) : '', saleRate: ''
      });
    } else {
      setLine(i, { name, productId: '' });
    }
  };

  const pickSupplier = (name) => {
    const prev = suppliers.find(s => s.supplierName.toLowerCase() === name.trim().toLowerCase());
    setHead(h => ({
      ...h,
      supplierName: name,
      ...(prev ? { supplierGstin: prev.supplierGstin || '', supplierState: prev.supplierState || h.supplierState } : {})
    }));
  };

  const calc = lines.map(l => {
    const gross = Number(l.qty || 0) * Number(l.rate || 0);
    const disc = Number(l.discountPercent || 0) > 0 ? round2(gross * Number(l.discountPercent) / 100) : 0;
    const taxable = round2(gross - disc);
    const tax = round2(taxable * Number(l.gstRate || 0) / 100);
    return { taxable, tax, total: round2(taxable + tax) };
  });
  const sum = calc.reduce((s, c) => ({ taxable: s.taxable + c.taxable, tax: s.tax + c.tax }), { taxable: 0, tax: 0 });
  const grand = Math.round(sum.taxable + sum.tax);

  const reset = () => {
    setHead({ supplierName: '', supplierBillNo: '', supplierGstin: '', supplierState: store.state, date: localDateStr(), dueDate: '' });
    setLines([emptyLine(profile)]);
  };

  const save = async (e) => {
    e.preventDefault();
    const filled = lines.filter(l => l.name.trim() && Number(l.qty) > 0);
    if (!head.supplierName.trim() || !head.supplierBillNo.trim()) return toast.error('Supplier name and supplier bill number are required');
    if (!filled.length) return toast.error('Add at least one item with quantity');
    setSaving(true);
    try {
      const bill = await api.createPurchaseBill({
        storeId: store._id,
        ...head,
        lines: filled.map(l => ({
          productId: l.productId || undefined,
          name: l.name.trim(),
          hsn: l.hsn,
          unit: l.unit,
          variantLabel: l.variantLabel,
          batchNo: l.batchNo,
          expiryDate: l.expiryDate,
          qty: Number(l.qty),
          free: Number(l.free || 0),
          rate: Number(l.rate || 0),
          mrp: Number(l.mrp || 0),
          saleRate: Number(l.saleRate || 0),
          discountPercent: Number(l.discountPercent || 0),
          gstRate: Number(l.gstRate)
        }))
      });
      toast.success(`Purchase ${bill.billNo} saved — stock updated`);
      reset();
      setShowForm(false);
      load();
      onRefresh?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const retry = async (b) => {
    try {
      await api.retryPurchaseBill(b._id);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const totalPurchases = bills.reduce((s, b) => s + (b.totals?.grandTotal || 0), 0);
  const itc = bills.filter(b => b.supplierGstin).reduce((s, b) => s + (b.totals?.cgst || 0) + (b.totals?.sgst || 0) + (b.totals?.igst || 0), 0);
  const payable = bills.reduce((s, b) => s + Math.max(0, (b.totals?.grandTotal || 0) - (b.paidAmount || 0) - (b.debitedAmount || 0)), 0);
  const tbl = useTable(bills, { pageSize: 50, get: { ref: r => r.billNo, date: r => r.date, supplier: r => r.supplierName, total: r => r.totals.grandTotal, payment: r => r.paymentStatus, tally: r => r.tally?.status } });
  return (
    <div>
      <div className="toolbar">
        <div>
          <h1 className="page-title">Purchase Bills & Stock Inward</h1>
          <p className="page-subtitle">Enter supplier bills: stock {f.batch ? 'and batches ' : ''}are added, input GST (ITC) is recorded and the Purchase voucher is queued for Tally</p>
        </div>
        {isOwner && (
          <button className="btn-action btn-blue" onClick={() => setShowForm(!showForm)}>
            {showForm ? <><X size={15} /> {t('Close')}</> : <><Plus size={15} /> {t('New Purchase Bill')}</>}
          </button>
        )}
      </div>

      <div className="kpi-grid" style={{ marginBottom: '1.25rem' }}>
        <div className="kpi-card"><span className="kpi-label">{t('Bills in period')}</span><div className="kpi-value">{bills.length}</div></div>
        <div className="kpi-card"><span className="kpi-label">{t('Purchase value')}</span><div className="kpi-value">{inr(totalPurchases, 0)}</div><div className="kpi-sub">{t('incl. GST')}</div></div>
        <div className="kpi-card"><span className="kpi-label">{t('Input tax credit')}</span><div className="kpi-value text-green">{inr(itc, 0)}</div><div className="kpi-sub">{t('only bills with supplier GSTIN')}</div></div>
        <div className="kpi-card"><span className="kpi-label">{t('Still to pay')}</span><div className="kpi-value text-amber">{inr(payable, 0)}</div></div>
      </div>

      {showForm && (
        <form onSubmit={save} className="box-card">
          <div className="box-card-header"><div className="box-card-title">{t('Supplier Bill')}</div></div>
          <div className="box-card-body">
            <div className="form-grid g6">
              <Field label={t('Supplier *')} style={{ gridColumn: 'span 2' }}>
                <input className="form-input" list="supplier-list" value={head.supplierName} onChange={e => pickSupplier(e.target.value)} />
                <datalist id="supplier-list">{suppliers.map(s => <option key={s.supplierName} value={s.supplierName} />)}</datalist>
              </Field>
              <Field label={t('Supplier bill no *')}><input className="form-input mono" value={head.supplierBillNo} onChange={e => setHead({ ...head, supplierBillNo: e.target.value })} /></Field>
              <Field label={t('Supplier GSTIN')} hint={t('Needed to claim ITC')}><input className="form-input mono" maxLength={15} value={head.supplierGstin} onChange={e => setHead({ ...head, supplierGstin: e.target.value.toUpperCase() })} /></Field>
              <Field label={t('Bill date')}><input type="date" className="form-input" value={head.date} max={localDateStr()} onChange={e => setHead({ ...head, date: e.target.value })} /></Field>
              <Field label={t('State')}>
                <select className="form-input" value={head.supplierState} disabled={Boolean(head.supplierGstin)} onChange={e => setHead({ ...head, supplierState: e.target.value })}>
                  {STATES.map(s => <option key={s.code} value={s.name}>{s.name}</option>)}
                </select>
              </Field>
            </div>

            <div className="table-responsive" style={{ marginBottom: '0.75rem' }}>
              <table className="bill-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 220 }}>{t(profile.itemSingular)} ({t('pick or type new')})</th>
                    {f.variants && <th>{t('Size / Colour')}</th>}
                    {f.batch && <th>{t('Batch')}{f.drugCategory ? ' *' : ''}</th>}
                    {f.expiry && <th>{t('Expiry')}{f.drugCategory ? ' *' : ''}</th>}
                    <th>{t('Qty')}</th>
                    {(f.batch || f.drugCategory) && <th>{t('Free')}</th>}
                    <th>{t('Pur. rate')}</th>
                    <th>{t('Disc %')}</th>
                    <th>MRP</th>
                    <th>{t('New sale rate')}</th>
                    <th>GST</th>
                    <th className="right">{t('Amount')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => {
                    const p = l.productId ? products.find(x => x._id === l.productId) : null;
                    return (
                      <tr key={i}>
                        <td>
                          <input className="form-input" list="purchase-items" value={l.name} onChange={e => onItemName(i, e.target.value)} />
                          <div className="small muted">{p ? `${t('In stock')} ${p.currentStock} ${p.unit}` : (l.name ? t('New item — will be created') : '')}</div>
                          {!p && l.name && (
                            <div style={{ display: 'flex', gap: 4, marginTop: 3 }}>
                              <input className="form-input" style={{ padding: '0.2rem 0.4rem', fontSize: '0.72rem' }} value={l.hsn} onChange={e => setLine(i, { hsn: e.target.value })} placeholder="HSN" />
                              <select className="form-input" style={{ padding: '0.2rem 0.4rem', fontSize: '0.72rem' }} value={l.unit} onChange={e => setLine(i, { unit: e.target.value })}>
                                {profile.units.map(u => <option key={u}>{u}</option>)}
                              </select>
                            </div>
                          )}
                        </td>
                        {f.variants && (
                          <td>
                            {p?.variants?.length ? (
                              <select className="form-input" value={l.variantLabel} onChange={e => setLine(i, { variantLabel: e.target.value })}>
                                <option value="">{t('Choose…')}</option>
                                {p.variants.map(v => <option key={variantLabelOf(v)} value={variantLabelOf(v)}>{variantLabelOf(v)}</option>)}
                              </select>
                            ) : <span className="small muted">{p ? 'add sizes in item' : '—'}</span>}
                          </td>
                        )}
                        {f.batch && <td><input className="form-input mono" style={{ width: 95 }} value={l.batchNo} onChange={e => setLine(i, { batchNo: e.target.value.toUpperCase() })} /></td>}
                        {f.expiry && <td><input type="month" className="form-input" style={{ width: 135 }} value={l.expiryDate} onChange={e => setLine(i, { expiryDate: e.target.value })} /></td>}
                        <td><input type="number" min="0" step="any" className="form-input" style={{ width: 70 }} value={l.qty} onChange={e => setLine(i, { qty: e.target.value })} /></td>
                        {(f.batch || f.drugCategory) && <td><input type="number" min="0" step="any" className="form-input" style={{ width: 60 }} value={l.free} onChange={e => setLine(i, { free: e.target.value })} /></td>}
                        <td><input type="number" min="0" step="0.01" className="form-input" style={{ width: 85 }} value={l.rate} onChange={e => setLine(i, { rate: e.target.value })} /></td>
                        <td><input type="number" min="0" max="100" step="0.01" className="form-input" style={{ width: 60 }} value={l.discountPercent} onChange={e => setLine(i, { discountPercent: e.target.value })} /></td>
                        <td><input type="number" min="0" step="0.01" className="form-input" style={{ width: 80 }} value={l.mrp} onChange={e => setLine(i, { mrp: e.target.value })} /></td>
                        <td><input type="number" min="0" step="0.01" className="form-input" style={{ width: 85 }} value={l.saleRate} onChange={e => setLine(i, { saleRate: e.target.value })} placeholder={p ? String(p.price) : ''} /></td>
                        <td>
                          <select className="form-input" style={{ width: 70 }} value={l.gstRate} onChange={e => setLine(i, { gstRate: e.target.value })}>
                            {GST_RATES.map(g => <option key={g} value={String(g)}>{g}%</option>)}
                          </select>
                        </td>
                        <td className="right strong">{inr(calc[i].total)}</td>
                        <td><button type="button" className="icon-btn" onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : [emptyLine(profile)])}><Trash2 size={14} color="var(--danger)" /></button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <datalist id="purchase-items">{products.map(p => <option key={p._id} value={p.name} />)}</datalist>
            </div>

            <div className="toolbar" style={{ marginBottom: 0 }}>
              <button type="button" className="btn-action btn-light" onClick={() => setLines([...lines, emptyLine(profile)])}><Plus size={14} /> {t('Add line')}</button>
              <div className="toolbar-group">
                <span className="small muted">Taxable {inr(sum.taxable)} · GST {inr(sum.tax)} ·</span>
                <span className="strong text-primary" style={{ fontSize: '1.1rem' }}>Total ≈ {inr(grand)}</span>
                <button type="submit" className="btn-action btn-blue" disabled={saving}><Save size={14} /> {saving ? 'Saving…' : 'Save Purchase'}</button>
              </div>
            </div>
          </div>
        </form>
      )}

      <div className="box-card">
        <div className="box-card-header">
          <div className="box-card-title">{t('Purchase Register')}</div>
          <DateRange from={range.from} to={range.to} onChange={setRange} />
        </div>
        <div className="table-responsive">
          <table className="ms-table">
            <thead>
              <tr>
                <th>{tbl.sortLabel(t('Ref'), 'ref')}</th><th>{t('Supplier bill')}</th><th>{tbl.sortLabel(t('Date'), 'date')}</th><th>{tbl.sortLabel(t('Supplier'), 'supplier')}</th><th>{t('Items')}</th>
                <th className="right">{t('Taxable')}</th><th className="right">GST</th><th className="right">{tbl.sortLabel(t('Total'), 'total')}</th><th className="center">{tbl.sortLabel(t('Payment'), 'payment')}</th><th className="center">{tbl.sortLabel(t('Tally'), 'tally')}</th>
              </tr>
            </thead>
            <tbody>
              {bills.length === 0 && <Empty colSpan={10}><ShoppingBag size={26} style={{ display: 'block', margin: '0 auto 0.5rem' }} />{t('No purchase bills in this period')}</Empty>}
              {tbl.pageRows.map(b => (
                <tr key={b._id}>
                  <td className="mono strong">{b.billNo}</td>
                  <td className="mono">{b.supplierBillNo}</td>
                  <td>{fmtDate(b.date)}</td>
                  <td><div className="strong">{b.supplierName}</div>{b.supplierGstin ? <div className="small muted mono">{b.supplierGstin}</div> : <div className="small text-amber">{t('Unregistered — no ITC')}</div>}</td>
                  <td className="small">{b.lines.length} item{b.lines.length > 1 ? 's' : ''}</td>
                  <td className="right">{inr(b.totals.taxable)}</td>
                  <td className="right">{inr((b.totals.cgst || 0) + (b.totals.sgst || 0) + (b.totals.igst || 0))}</td>
                  <td className="right strong">{inr(b.totals.grandTotal)}</td>
                  <td className="center"><PayBadge status={b.paymentStatus} /></td>
                  <td className="center"><TallyBadge doc={b} onRetry={userRole !== 'salesperson' ? () => retry(b) : undefined} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {tbl.pager}
      </div>
    </div>
  );
}
