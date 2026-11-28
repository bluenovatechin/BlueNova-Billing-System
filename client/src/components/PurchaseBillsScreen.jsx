import React, { useEffect, useMemo, useState } from 'react';
import { setDirty } from '../utils/uxState';
import { Plus, Trash2, Save, ShoppingBag, X, Edit2, Ban, ChevronDown, ChevronRight, Wallet, Printer, FileSpreadsheet } from 'lucide-react';
import DocPrintModal from './DocPrint';
import { api } from '../api';
import { GST_RATES, STATES, variantLabelOf } from '../utils/industry';
import { inr, fmtDate, localDateStr, addDays, financialYearRange } from '../utils/format';
import { Field, Empty, TallyBadge, PayBadge, DateRange, ComboBox, Modal, toast, undoable } from './ui';
import { useT } from '../prefs';
import { useTable } from './useTable';

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

function emptyLine(profile) {
  return { productId: '', name: '', variantLabel: '', batchNo: '', expiryDate: '', qty: '', free: '', rate: '', mrp: '', saleRate: '', schemePercent: '', discountPercent: '', gstRate: String(profile.defaults.gstRate), unit: profile.defaults.unit, hsn: '' };
}
const PAY_MODES = [['cash', 'Cash'], ['upi', 'UPI'], ['bank', 'Bank / NEFT'], ['cheque', 'Cheque'], ['card', 'Card']];
const blankPay = () => ({ status: 'pending', amount: '', mode: 'cash', referenceNo: '', date: localDateStr() });
const balanceOf = (b) => round2(Number(b.totals?.grandTotal || 0) - Number(b.paidAmount || 0) - Number(b.debitedAmount || 0));
const blankHead = (store) => ({ supplierId: '', supplierName: '', supplierBillNo: '', supplierGstin: '', supplierState: store.state, supplierDlNumber: '', date: localDateStr(), dueDate: '' });

export default function PurchaseBillsScreen({ store, profile, userRole, products, dataVersion, onRefresh }) {
  const t = useT();
  const f = profile.features;
  const isOwner = userRole === 'owner';
  const [bills, setBills] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [range, setRange] = useState(financialYearRange());
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [head, setHead] = useState(blankHead(store));
  const [supQuery, setSupQuery] = useState('');
  const [lines, setLines] = useState([emptyLine(profile)]);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [reason, setReason] = useState('');
  const [pay, setPay] = useState(blankPay());
  const [paying, setPaying] = useState(null);
  const [printing, setPrinting] = useState(null); // { bill, amount, mode, referenceNo, date, narration }

  const load = () => api.getPurchaseBills(store._id, range).then(setBills).catch(err => toast.error(err.message));
  const loadSuppliers = () => api.getSuppliers(store._id).then(setSuppliers).catch(() => {});
  useEffect(() => { load(); loadSuppliers(); /* eslint-disable-next-line */ }, [store._id, range, dataVersion]);

  const byName = useMemo(() => new Map(products.map(p => [p.name.toLowerCase(), p])), [products]);
  const supplier = suppliers.find(s => s._id === head.supplierId);
  const supMatches = useMemo(() => {
    const q = supQuery.trim().toLowerCase();
    return suppliers.filter(s => s.status !== 'inactive' && (!q || s.name.toLowerCase().includes(q) || (s.gstin || '').toLowerCase().includes(q))).slice(0, 30);
  }, [suppliers, supQuery]);

  const setLine = (i, patch) => setLines(prev => prev.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  const onItemName = (i, name) => {
    const p = byName.get(name.trim().toLowerCase());
    if (p) {
      setLine(i, { name: p.name, productId: p._id, hsn: p.hsn || '', unit: p.unit, gstRate: String(p.gstRate), mrp: p.mrp ? String(p.mrp) : '', rate: p.purchaseRate ? String(p.purchaseRate) : '', saleRate: '' });
    } else {
      setLine(i, { name, productId: '' });
    }
  };

  const pickSupplier = (s) => {
    setHead(h => ({
      ...h, supplierId: s._id, supplierName: s.name, supplierGstin: s.gstin || '', supplierState: s.state || h.supplierState, supplierDlNumber: s.dlNumber || '',
      dueDate: addDays(h.date || localDateStr(), Number(s.paymentTermsDays ?? 30))
    }));
    setSupQuery(s.name);
  };

  const calc = lines.map(l => {
    const gross = Number(l.qty || 0) * Number(l.rate || 0);
    const kept = (1 - Number(l.schemePercent || 0) / 100) * (1 - Number(l.discountPercent || 0) / 100);
    const taxable = round2(gross * kept);
    const tax = round2(taxable * Number(l.gstRate || 0) / 100);
    return { taxable, tax, total: round2(taxable + tax) };
  });
  const sum = calc.reduce((s, c) => ({ taxable: s.taxable + c.taxable, tax: s.tax + c.tax }), { taxable: 0, tax: 0 });
  const grand = Math.round(sum.taxable + sum.tax);

  const reset = () => {
    setHead(blankHead(store));
    setSupQuery('');
    setLines([emptyLine(profile)]);
    setEditing(null);
    setPay(blankPay());
  };

  const openNew = () => {
    reset();
    setShowForm(true);
  };

  const openEdit = (b) => {
    setEditing(b);
    setHead({
      supplierId: b.supplierId || '', supplierName: b.supplierName, supplierBillNo: b.supplierBillNo, supplierGstin: b.supplierGstin || '',
      supplierState: b.supplierState || store.state, supplierDlNumber: b.supplierDlNumber || '', date: localDateStr(b.date), dueDate: b.dueDate ? localDateStr(b.dueDate) : ''
    });
    setSupQuery(b.supplierName);
    setLines(b.lines.map(l => ({
      productId: l.productId || '', name: l.name, variantLabel: l.variantLabel || '', batchNo: l.batchNo || '', expiryDate: l.expiryDate || '',
      qty: String(l.qty), free: l.free ? String(l.free) : '', rate: String(l.rate), mrp: l.mrp ? String(l.mrp) : '', saleRate: l.saleRate ? String(l.saleRate) : '',
      schemePercent: l.schemePercent ? String(l.schemePercent) : '', discountPercent: l.discountPercent ? String(l.discountPercent) : '',
      gstRate: String(l.gstRate), unit: l.unit, hsn: l.hsn || ''
    })));
    setShowForm(true);
    window.scrollTo?.(0, 0);
  };

  // Unsaved purchase entry: ask before leaving the screen or closing the browser
  const formDirty = showForm && (lines.some(l => l.name.trim()) || supQuery.trim() !== (editing?.supplierName || '') || head.supplierBillNo.trim() !== (editing?.supplierBillNo || ''));
  useEffect(() => { setDirty('purchase', formDirty, 'This purchase bill is not saved. Leave and lose it?'); }, [formDirty]);
  useEffect(() => () => setDirty('purchase', false), []);

  const save = async (e) => {
    e.preventDefault();
    const filled = lines.filter(l => l.name.trim() && Number(l.qty) > 0);
    const supplierName = (head.supplierId ? head.supplierName : supQuery).trim();
    if (!supplierName || !head.supplierBillNo.trim()) return toast.error(t('Supplier name and supplier bill number are required'));
    if (!filled.length) return toast.error(t('Add at least one item with quantity'));
    if (!editing && pay.status === 'partial') {
      if (!(Number(pay.amount) > 0)) return toast.error(t('Enter the amount paid now'));
      if (Number(pay.amount) >= grand) return toast.error(t('That is the whole bill — choose "Paid in full"'));
    }
    setSaving(true);
    try {
      const payload = {
        storeId: store._id,
        supplierId: head.supplierId || undefined,
        supplierName,
        supplierGstin: head.supplierId ? undefined : head.supplierGstin,
        supplierState: head.supplierId ? undefined : head.supplierState,
        supplierDlNumber: head.supplierId ? undefined : head.supplierDlNumber,
        supplierBillNo: head.supplierBillNo,
        date: head.date,
        dueDate: head.dueDate || undefined,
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
          schemePercent: Number(l.schemePercent || 0),
          discountPercent: Number(l.discountPercent || 0),
          gstRate: Number(l.gstRate)
        })),
        ...(editing ? {} : { payment: { ...pay, amount: Number(pay.amount || 0) } })
      };
      const bill = editing ? await api.updatePurchaseBill(editing._id, payload) : await api.createPurchaseBill(payload);
      toast.success(editing ? t('Purchase {no} updated — stock corrected', { no: bill.billNo }) : t('Purchase {no} saved — stock updated', { no: bill.billNo }));
      if (bill.payment) toast.success(t('{no}: paid {amt} to {name}', { no: bill.payment.voucherNo, amt: inr(bill.payment.amount), name: bill.supplierName }));
      if (bill.paymentError) toast.error(t('The bill is saved, but the payment was not recorded: {err}. Use Pay in the list.', { err: bill.paymentError }));
      reset();
      setShowForm(false);
      load();
      loadSuppliers();
      onRefresh?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const doCancel = async () => {
    if (!reason.trim()) return toast.error(t('Enter a reason'));
    const target = cancelling;
    const why = reason.trim();
    setCancelling(null);
    setReason('');
    undoable(t('Cancelling {no}…', { no: target.billNo }), async () => {
      try {
        await api.cancelPurchaseBill(target._id, why);
        toast.success(t('{no} cancelled — stock removed', { no: target.billNo }));
        load();
        onRefresh?.();
      } catch (err) {
        toast.error(err.message);
      }
    });
  };

  const retry = async (b) => {
    try { await api.retryPurchaseBill(b._id); load(); } catch (err) { toast.error(err.message); }
  };

  const live = bills.filter(b => !b.isCancelled);
  const totalPurchases = live.reduce((s, b) => s + (b.totals?.grandTotal || 0), 0);
  const itc = live.filter(b => b.supplierGstin).reduce((s, b) => s + (b.totals?.cgst || 0) + (b.totals?.sgst || 0) + (b.totals?.igst || 0), 0);
  const payable = live.reduce((s, b) => s + Math.max(0, (b.totals?.grandTotal || 0) - (b.paidAmount || 0) - (b.debitedAmount || 0)), 0);
  const tbl = useTable(bills, { pageSize: 50, get: { ref: r => r.billNo, date: r => r.date, supplier: r => r.supplierName, total: r => r.totals.grandTotal, payment: r => r.paymentStatus, tally: r => r.tally?.status } });

  return (
    <div>
      <div className="toolbar">
        <div>
          <h1 className="page-title">{t('Purchase Bills & Stock Inward')}</h1>
          <p className="page-subtitle">{t('Enter supplier bills: stock and batches are added, input GST (ITC) is recorded and the Purchase voucher is queued for Tally')}</p>
        </div>
        <div className="toolbar-group">
          {!showForm && (
            <button className="btn-action btn-light" title={t('Purchase Tax Register (Datewise) with input GST (ITC) for the dates shown')}
              onClick={() => api.downloadRegister('purchase', store._id, range).catch(err => toast.error(err.message))}>
              <FileSpreadsheet size={14} /> {t('Purchase register (Excel)')}
            </button>
          )}
          {isOwner && !showForm && <button className="btn-action btn-blue" onClick={openNew}><Plus size={15} /> {t('New Purchase Bill')}</button>}
        </div>
      </div>

      <div className="kpi-grid" style={{ marginBottom: '1.25rem' }}>
        <div className="kpi-card"><span className="kpi-label">{t('Bills in period')}</span><div className="kpi-value">{live.length}</div></div>
        <div className="kpi-card"><span className="kpi-label">{t('Purchase value')}</span><div className="kpi-value">{inr(totalPurchases, 0)}</div><div className="kpi-sub">{t('incl. GST')}</div></div>
        <div className="kpi-card"><span className="kpi-label">{t('Input tax credit')}</span><div className="kpi-value text-green">{inr(itc, 0)}</div><div className="kpi-sub">{t('only bills with supplier GSTIN')}</div></div>
        <div className="kpi-card"><span className="kpi-label">{t('Still to pay')}</span><div className="kpi-value text-amber">{inr(payable, 0)}</div></div>
      </div>

      {showForm && (
        <form onSubmit={save} className="box-card">
          <div className="box-card-header">
            <div className="box-card-title">{editing ? t('Edit purchase {no}', { no: editing.billNo }) : t('Supplier Bill')}</div>
            <button type="button" className="btn-action btn-light btn-sm" onClick={() => { if (formDirty && !window.confirm(t('This purchase bill is not saved. Leave and lose it?'))) return; reset(); setShowForm(false); }}><X size={13} /> {t('Close')}</button>
          </div>
          <div className="box-card-body">
            {editing && <div className="notice notice-warn">{t('Saving changes corrects the stock of every batch on this bill and updates the voucher in Tally.')}</div>}
            <div className="form-grid g6">
              <div style={{ gridColumn: 'span 2' }}>
                <label className="form-label">{t('Supplier *')}</label>
                <ComboBox
                  value={supQuery}
                  onChange={(v) => { setSupQuery(v); setHead(h => ({ ...h, supplierId: '', supplierName: v })); }}
                  items={supMatches}
                  onSelect={pickSupplier}
                  placeholder={t('Search supplier or type a new name')}
                  renderItem={(s) => (<div><strong>{s.name}</strong><div className="small muted">{[s.gstin, s.state, s.dlNumber && `DL ${s.dlNumber}`].filter(Boolean).join(' · ')}</div></div>)}
                />
                <div className="form-hint">{supplier ? [supplier.gstin || t('Unregistered'), supplier.state, supplier.dlNumber && `DL ${supplier.dlNumber}`].filter(Boolean).join(' · ') : (supQuery.trim() ? t('New supplier — will be added to the supplier list') : '')}</div>
              </div>
              <Field label={t('Supplier bill no *')}><input className="form-input mono" value={head.supplierBillNo} onChange={e => setHead({ ...head, supplierBillNo: e.target.value })} /></Field>
              <Field label={t('Bill date')}><input type="date" className="form-input" value={head.date} max={localDateStr()} onChange={e => setHead({ ...head, date: e.target.value })} /></Field>
              <Field label={t('Due date')}><input type="date" className="form-input" value={head.dueDate} onChange={e => setHead({ ...head, dueDate: e.target.value })} /></Field>
            </div>
            {!head.supplierId && supQuery.trim() && (
              <div className="form-grid g4">
                <Field label={t('Supplier GSTIN')} hint={t('Needed to claim ITC')}><input className="form-input mono" maxLength={15} value={head.supplierGstin} onChange={e => setHead({ ...head, supplierGstin: e.target.value.toUpperCase() })} /></Field>
                <Field label={t('State')}>
                  <select className="form-input" value={head.supplierState} disabled={Boolean(head.supplierGstin)} onChange={e => setHead({ ...head, supplierState: e.target.value })}>
                    {STATES.map(s => <option key={s.code} value={s.name}>{s.name}</option>)}
                  </select>
                </Field>
                {f.drugLicense && <Field label={t('Drug licence no(s)')} style={{ gridColumn: 'span 2' }}><input className="form-input" value={head.supplierDlNumber} onChange={e => setHead({ ...head, supplierDlNumber: e.target.value })} /></Field>}
              </div>
            )}

            <div className="table-responsive" style={{ marginBottom: '0.75rem', maxHeight: 'none' }}>
              <table className="bill-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 210 }}>{t(profile.itemSingular)} ({t('pick or type new')})</th>
                    {f.variants && <th>{t('Size / Colour')}</th>}
                    {f.batch && <th>{t('Batch')}{f.drugCategory ? ' *' : ''}</th>}
                    {f.expiry && <th>{t('Expiry')}{f.drugCategory ? ' *' : ''}</th>}
                    <th>{t('Qty')}</th>
                    {(f.batch || f.drugCategory) && <th>{t('Free')}</th>}
                    <th>{t('Pur. rate')}</th>
                    {f.drugCategory && <th>{t('Sch %')}</th>}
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
                            ) : <span className="small muted">—</span>}
                          </td>
                        )}
                        {f.batch && <td><input className="form-input mono" style={{ width: 92 }} value={l.batchNo} onChange={e => setLine(i, { batchNo: e.target.value.toUpperCase() })} /></td>}
                        {f.expiry && <td><input type="month" className="form-input" style={{ width: 132 }} value={l.expiryDate} onChange={e => setLine(i, { expiryDate: e.target.value })} /></td>}
                        <td><input type="number" min="0" step="any" className="form-input" style={{ width: 66 }} value={l.qty} onChange={e => setLine(i, { qty: e.target.value })} /></td>
                        {(f.batch || f.drugCategory) && <td><input type="number" min="0" step="any" className="form-input" style={{ width: 56 }} value={l.free} onChange={e => setLine(i, { free: e.target.value })} /></td>}
                        <td><input type="number" min="0" step="0.01" className="form-input" style={{ width: 78 }} value={l.rate} onChange={e => setLine(i, { rate: e.target.value })} /></td>
                        {f.drugCategory && <td><input type="number" min="0" max="100" step="0.01" className="form-input" style={{ width: 54 }} value={l.schemePercent} onChange={e => setLine(i, { schemePercent: e.target.value })} /></td>}
                        <td><input type="number" min="0" max="100" step="0.01" className="form-input" style={{ width: 54 }} value={l.discountPercent} onChange={e => setLine(i, { discountPercent: e.target.value })} /></td>
                        <td><input type="number" min="0" step="0.01" className="form-input" style={{ width: 74 }} value={l.mrp} onChange={e => setLine(i, { mrp: e.target.value })} /></td>
                        <td><input type="number" min="0" step="0.01" className="form-input" style={{ width: 78 }} value={l.saleRate} onChange={e => setLine(i, { saleRate: e.target.value })} placeholder={p ? String(p.price) : ''} /></td>
                        <td>
                          <select className="form-input" style={{ width: 64 }} value={l.gstRate} onChange={e => setLine(i, { gstRate: e.target.value })}>
                            {GST_RATES.map(g => <option key={g} value={String(g)}>{g}%</option>)}
                          </select>
                        </td>
                        <td className="right strong nowrap">{inr(calc[i].total)}</td>
                        <td><button type="button" className="icon-btn" onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : [emptyLine(profile)])}><Trash2 size={14} color="var(--danger)" /></button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <datalist id="purchase-items">{products.map(p => <option key={p._id} value={p.name} />)}</datalist>
            </div>

            {!editing ? (
              <div style={{ border: '1px solid var(--border-subtle)', borderRadius: 8, padding: '0.6rem 0.75rem', marginBottom: '0.75rem' }}>
                <div className="form-label" style={{ marginBottom: 6 }}><Wallet size={13} style={{ verticalAlign: 'middle' }} /> {t('Payment to supplier')}</div>
                <div className="form-grid g6" style={{ alignItems: 'end' }}>
                  <div style={{ gridColumn: 'span 2' }}>
                    <div className="toolbar-group" role="group">
                      {[['pending', 'Pending'], ['paid', 'Paid in full'], ['partial', 'Part paid']].map(([id, label]) => (
                        <button key={id} type="button" className={`btn-action btn-sm ${pay.status === id ? 'btn-blue' : 'btn-light'}`} onClick={() => setPay({ ...pay, status: id })}>{t(label)}</button>
                      ))}
                    </div>
                  </div>
                  {pay.status === 'partial' && (
                    <Field label={t('Paid now ₹')}><input type="number" min="0" step="0.01" className="form-input" value={pay.amount} onChange={e => setPay({ ...pay, amount: e.target.value })} /></Field>
                  )}
                  {pay.status !== 'pending' && (
                    <>
                      <Field label={t('Paid by')}>
                        <select className="form-input" value={pay.mode} onChange={e => setPay({ ...pay, mode: e.target.value })}>
                          {PAY_MODES.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
                        </select>
                      </Field>
                      <Field label={t('UTR / cheque no')}><input className="form-input" value={pay.referenceNo} onChange={e => setPay({ ...pay, referenceNo: e.target.value })} /></Field>
                      <Field label={t('Payment date')}><input type="date" className="form-input" value={pay.date} max={localDateStr()} onChange={e => setPay({ ...pay, date: e.target.value })} /></Field>
                    </>
                  )}
                </div>
                <div className="form-hint">
                  {pay.status === 'pending' && t('Nothing paid yet. The full amount shows as payable to the supplier{due}.', { due: head.dueDate ? ` (${t('due')} ${fmtDate(head.dueDate)})` : '' })}
                  {pay.status === 'paid' && t('A payment of {amt} is recorded against this bill and sent to Tally.', { amt: inr(grand) })}
                  {pay.status === 'partial' && Number(pay.amount) > 0 && t('{amt} paid now · {left} stays payable.', { amt: inr(Number(pay.amount)), left: inr(Math.max(0, grand - Number(pay.amount))) })}
                </div>
              </div>
            ) : (
              <div className="notice" style={{ marginBottom: '0.75rem' }}>
                {t('Paid {paid} · returns {ret} · balance {bal}. Record more payments with Pay in the list below.', { paid: inr(editing.paidAmount || 0), ret: inr(editing.debitedAmount || 0), bal: inr(balanceOf(editing)) })}
              </div>
            )}

            <div className="toolbar" style={{ marginBottom: 0 }}>
              <button type="button" className="btn-action btn-light" onClick={() => setLines([...lines, emptyLine(profile)])}><Plus size={14} /> {t('Add line')}</button>
              <div className="toolbar-group">
                <span className="small muted">{t('Taxable')} {inr(sum.taxable)} · GST {inr(sum.tax)} ·</span>
                <span className="strong text-primary" style={{ fontSize: '1.1rem' }}>{t('Total')} ≈ {inr(grand)}</span>
                <button type="submit" className="btn-action btn-blue" disabled={saving}><Save size={14} /> {saving ? t('Saving…') : editing ? t('Save changes') : t('Save Purchase')}</button>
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
                <th style={{ width: 24 }} />
                <th>{tbl.sortLabel(t('Ref'), 'ref')}</th><th>{t('Supplier bill')}</th><th>{tbl.sortLabel(t('Date'), 'date')}</th><th>{tbl.sortLabel(t('Supplier'), 'supplier')}</th>
                <th className="right">{t('Taxable')}</th><th className="right">GST</th><th className="right">{tbl.sortLabel(t('Total'), 'total')}</th>
                <th className="center">{tbl.sortLabel(t('Payment'), 'payment')}</th><th className="center">{tbl.sortLabel(t('Tally'), 'tally')}</th><th className="right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {bills.length === 0 && <Empty colSpan={11}><ShoppingBag size={26} style={{ display: 'block', margin: '0 auto 0.5rem' }} />{t('No purchase bills in this period')}</Empty>}
              {tbl.pageRows.map(b => (
                <React.Fragment key={b._id}>
                  <tr style={b.isCancelled ? { opacity: 0.6 } : undefined}>
                    <td><button className="icon-btn" onClick={() => setExpanded(expanded === b._id ? null : b._id)}>{expanded === b._id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button></td>
                    <td className="mono strong">{b.billNo}{b.isCancelled && <div className="small text-red">{t('CANCELLED')} · {b.cancelReason}</div>}</td>
                    <td className="mono">{b.supplierBillNo}</td>
                    <td>{fmtDate(b.date)}</td>
                    <td><div className="strong">{b.supplierName}</div>{b.supplierGstin ? <div className="small muted mono">{b.supplierGstin}</div> : <div className="small text-amber">{t('Unregistered — no ITC')}</div>}</td>
                    <td className="right">{inr(b.totals.taxable)}</td>
                    <td className="right">{inr((b.totals.cgst || 0) + (b.totals.sgst || 0) + (b.totals.igst || 0))}</td>
                    <td className="right strong">{inr(b.totals.grandTotal)}</td>
                    <td className="center">
                      {b.isCancelled ? '—' : (
                        <>
                          <PayBadge status={b.paymentStatus} />
                          {balanceOf(b) > 0.5 && <div className={`small ${b.dueDate && new Date(b.dueDate) < new Date() ? 'text-red' : 'muted'}`}>{t('Due')} {inr(balanceOf(b))}{b.dueDate ? ` · ${fmtDate(b.dueDate)}` : ''}</div>}
                        </>
                      )}
                    </td>
                    <td className="center"><TallyBadge doc={b} onRetry={userRole !== 'salesperson' ? () => retry(b) : undefined} /></td>
                    <td className="right nowrap">
                      <button className="btn-action btn-light btn-sm" title={t('Print')} onClick={() => setPrinting(b)}><Printer size={13} /></button>{' '}
                      {isOwner && !b.isCancelled && (
                        <>
                          {balanceOf(b) > 0.5 && <><button className="btn-action btn-blue btn-sm" title={t('Record a payment to the supplier')} onClick={() => setPaying({ bill: b, amount: String(balanceOf(b)), mode: 'bank', referenceNo: '', date: localDateStr(), narration: '' })}>{t('Pay')}</button>{' '}</>}
                          <button className="btn-action btn-light btn-sm" title={t('Edit')} onClick={() => openEdit(b)}><Edit2 size={13} /></button>{' '}
                          <button className="btn-action btn-clear btn-sm" title={t('Cancel bill')} onClick={() => { setCancelling(b); setReason(''); }}><Ban size={13} /></button>
                        </>
                      )}
                    </td>
                  </tr>
                  {expanded === b._id && (
                    <tr>
                      <td />
                      <td colSpan={10} style={{ background: 'var(--bg-subtle)' }}>
                        <table className="ms-table" style={{ fontSize: '0.78rem' }}>
                          <thead><tr><th>{t('Item')}</th><th>{t('Batch')}</th><th>{t('Expiry')}</th><th className="right">{t('Qty')}</th><th className="right">{t('Free')}</th><th className="right">{t('Rate')}</th><th className="right">MRP</th><th className="right">GST</th><th className="right">{t('Amount')}</th></tr></thead>
                          <tbody>
                            {b.lines.map((l, i) => (
                              <tr key={i}>
                                <td className="strong">{l.name}{l.variantLabel ? ` (${l.variantLabel})` : ''}</td>
                                <td className="mono">{l.batchNo || '—'}</td><td>{l.expiryDate || '—'}</td>
                                <td className="right">{l.qty}</td><td className="right">{l.free || ''}</td><td className="right">{inr(l.rate)}</td>
                                <td className="right">{l.mrp ? inr(l.mrp) : '—'}</td><td className="right">{l.gstRate}%</td><td className="right strong">{inr(l.lineTotal)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {!b.isCancelled && <div className="small" style={{ marginTop: 4 }}>{t('Bill')} {inr(b.totals.grandTotal)} · {t('Paid')} {inr(b.paidAmount || 0)}{Number(b.debitedAmount) > 0 ? ` · ${t('Returns')} ${inr(b.debitedAmount)}` : ''} · <strong>{t('Balance')} {inr(Math.max(0, balanceOf(b)))}</strong>{b.dueDate ? ` · ${t('due')} ${fmtDate(b.dueDate)}` : ''}</div>}
                        {b.supplierDlNumber && <div className="small muted" style={{ marginTop: 4 }}>{t('Supplier DL')}: {b.supplierDlNumber}</div>}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
        {tbl.pager}
      </div>

      {printing && <DocPrintModal doc={printing} store={store} onClose={() => setPrinting(null)} />}
      {paying && (
        <Modal title={t('Pay {name} — bill {no}', { name: paying.bill.supplierName, no: paying.bill.supplierBillNo })} onClose={() => setPaying(null)} width={500}
          footer={<>
            <button className="btn-action btn-light" onClick={() => setPaying(null)}>{t('Cancel')}</button>
            <button className="btn-action btn-blue" onClick={async () => {
              const amount = Number(paying.amount);
              if (!(amount > 0)) return toast.error(t('Enter an amount'));
              if (amount > balanceOf(paying.bill) + 0.5) return toast.error(t('More than the balance {bal}', { bal: inr(balanceOf(paying.bill)) }));
              try {
                const v = await api.createVoucher({
                  storeId: store._id, voucherType: 'Payment', linkedPurchaseId: paying.bill._id, amount,
                  paymentMode: paying.mode, referenceNo: paying.referenceNo, date: paying.date,
                  narration: paying.narration || `Paid against ${paying.bill.supplierName} bill ${paying.bill.supplierBillNo} (${paying.bill.billNo})`
                });
                toast.success(t('{no}: paid {amt} to {name}', { no: v.voucherNo, amt: inr(v.amount), name: paying.bill.supplierName }));
                setPaying(null);
                load();
                onRefresh?.();
              } catch (err) {
                toast.error(err.message);
              }
            }}><Wallet size={14} /> {t('Save payment')}</button>
          </>}
        >
          <div className="notice" style={{ marginBottom: '0.75rem' }}>
            {t('Bill')} {inr(paying.bill.totals.grandTotal)} · {t('Paid')} {inr(paying.bill.paidAmount || 0)} · <strong>{t('Balance')} {inr(balanceOf(paying.bill))}</strong>
          </div>
          <div className="form-grid g2">
            <Field label={t('Amount ₹')}><input type="number" min="0" step="0.01" className="form-input" autoFocus value={paying.amount} onChange={e => setPaying({ ...paying, amount: e.target.value })} /></Field>
            <Field label={t('Paid by')}>
              <select className="form-input" value={paying.mode} onChange={e => setPaying({ ...paying, mode: e.target.value })}>
                {PAY_MODES.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
              </select>
            </Field>
            <Field label={t('Payment date')}><input type="date" className="form-input" value={paying.date} max={localDateStr()} onChange={e => setPaying({ ...paying, date: e.target.value })} /></Field>
            <Field label={t('UTR / cheque no')}><input className="form-input" value={paying.referenceNo} onChange={e => setPaying({ ...paying, referenceNo: e.target.value })} /></Field>
            <Field label={t('Narration')} style={{ gridColumn: '1 / -1' }}><input className="form-input" value={paying.narration} onChange={e => setPaying({ ...paying, narration: e.target.value })} /></Field>
          </div>
          <div className="form-hint">{t('Paying several bills of this supplier at once? Use Pay supplier on Payments & Udhaar: it settles the oldest bills first.')}</div>
        </Modal>
      )}

      {cancelling && (
        <Modal title={t('Cancel purchase {no}?', { no: cancelling.billNo })} onClose={() => setCancelling(null)} width={480}
          footer={<>
            <button className="btn-action btn-light" onClick={() => setCancelling(null)}>{t('Keep bill')}</button>
            <button className="btn-action btn-danger" onClick={doCancel}>{t('Cancel purchase')}</button>
          </>}
        >
          <p className="small" style={{ marginBottom: '0.75rem' }}>
            {t('All items of this bill are taken back out of stock (from the same batches). This is refused if part of that stock was already sold, or if a payment or supplier return is recorded against the bill.')}
          </p>
          <label className="form-label">{t('Reason *')}</label>
          <input className="form-input" autoFocus value={reason} onChange={e => setReason(e.target.value)} placeholder={t('e.g. Entered twice')} />
        </Modal>
      )}
    </div>
  );
}
