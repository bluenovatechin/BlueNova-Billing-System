import React, { useEffect, useMemo, useState } from 'react';
import { RotateCcw, Plus, Trash2, Search } from 'lucide-react';
import { api } from '../api';
import { useT } from '../prefs';
import { useTable } from './useTable';
import { GST_RATES, variantLabelOf } from '../utils/industry';
import { inr, fmtDate, localDateStr, financialYearRange } from '../utils/format';
import { Field, Empty, TallyBadge, DateRange, toast } from './ui';

const TYPES = [
  { id: 'credit_note', label: 'Sales Return (Credit Note)', hint: 'Customer returns goods — stock comes back, customer balance reduces', roles: ['owner', 'salesperson'] },
  { id: 'debit_note', label: 'Return to Supplier (Debit Note)', hint: 'Goods sent back to supplier — stock goes out, payable reduces', roles: ['owner'] },
  { id: 'expiry_writeoff', label: 'Expiry / Breakage Write-Off', hint: 'Destroyed or unusable stock — stock goes out; ITC on it must be reversed (see GST report)', roles: ['owner'] }
];
const REASONS = ['Expiry', 'Damaged', 'Unsold Return', 'Wrong Item', 'Rate Difference', 'Other'];

const freeLine = () => ({ productId: '', variantLabel: '', batchNo: '', qty: '', rate: '', gstRate: '' });

export default function ReturnsNotesScreen({ store, profile, userRole, products, dataVersion, onRefresh }) {
  const t = useT();
  const f = profile.features;
  const allowedTypes = TYPES.filter(x => x.roles.includes(userRole));
  const canCreate = allowedTypes.length > 0;
  const [type, setType] = useState(allowedTypes[0]?.id || 'credit_note');
  const [mode, setMode] = useState('linked'); // linked | free
  const [notes, setNotes] = useState([]);
  const [range, setRange] = useState(financialYearRange());
  const [reason, setReason] = useState('Damaged');
  const [date, setDate] = useState(localDateStr());
  const [saving, setSaving] = useState(false);

  // linked
  const [docSearch, setDocSearch] = useState('');
  const [docResults, setDocResults] = useState([]);
  const [doc, setDoc] = useState(null);
  const [returned, setReturned] = useState({});
  const [returnQty, setReturnQty] = useState({});

  // free
  const [partyName, setPartyName] = useState('');
  const [freeLines, setFreeLines] = useState([freeLine()]);

  const productById = useMemo(() => new Map(products.map(p => [p._id, p])), [products]);

  const loadNotes = () => api.getReturnNotes(store._id, range).then(setNotes).catch(err => toast.error(err.message));
  useEffect(() => { loadNotes(); /* eslint-disable-next-line */ }, [store._id, range, dataVersion]);

  const resetForm = () => {
    setDoc(null);
    setDocResults([]);
    setDocSearch('');
    setReturnQty({});
    setPartyName('');
    setFreeLines([freeLine()]);
  };
  useEffect(() => {
    resetForm();
    setMode(type === 'expiry_writeoff' ? 'free' : 'linked');
    setReason(type === 'expiry_writeoff' ? 'Expiry' : 'Damaged');
  }, [type]);

  const findDocs = async () => {
    try {
      if (type === 'credit_note') {
        const list = await api.getInvoices(store._id, { search: docSearch.trim() || undefined, includeCancelled: 'false' });
        setDocResults(list.slice(0, 20));
      } else {
        const list = await api.getPurchaseBills(store._id);
        const s = docSearch.trim().toLowerCase();
        setDocResults(list.filter(b => !s || b.billNo.toLowerCase().includes(s) || b.supplierBillNo.toLowerCase().includes(s) || b.supplierName.toLowerCase().includes(s)).slice(0, 20));
      }
    } catch (err) {
      toast.error(err.message);
    }
  };

  const pickDoc = async (d) => {
    setDoc(d);
    setDocResults([]);
    setReturnQty({});
    const prev = await api.getReturnNotes(store._id, type === 'credit_note' ? { linkedInvoiceId: d._id } : {}).catch(() => []);
    const map = {};
    for (const n of prev) {
      const linked = type === 'credit_note' ? String(n.linkedInvoiceId) === d._id : String(n.linkedPurchaseId) === d._id;
      if (!linked || n.noteType !== type) continue;
      for (const l of n.lines) {
        const k = `${l.productId}|${(l.variantLabel || '').toLowerCase()}`;
        map[k] = (map[k] || 0) + Number(l.qty || 0);
      }
    }
    setReturned(map);
  };

  const keyOf = (l) => `${l.productId}|${(l.variantLabel || '').toLowerCase()}`;

  const submit = async () => {
    const base = { storeId: store._id, noteType: type, reason, date };
    let payload;
    if (mode === 'linked') {
      if (!doc) return toast.error(`Pick the original ${type === 'credit_note' ? 'invoice' : 'purchase bill'} first`);
      const lines = doc.lines
        .filter(l => l.productId && Number(returnQty[keyOf(l)]) > 0)
        .map(l => ({ productId: l.productId, variantLabel: l.variantLabel || '', qty: Number(returnQty[keyOf(l)]) }));
      if (!lines.length) return toast.error('Enter the quantity being returned');
      payload = { ...base, lines, ...(type === 'credit_note' ? { linkedInvoiceId: doc._id } : { linkedPurchaseId: doc._id }) };
    } else {
      const lines = freeLines.filter(l => l.productId && Number(l.qty) > 0).map(l => ({
        productId: l.productId,
        variantLabel: l.variantLabel,
        batchNo: l.batchNo,
        qty: Number(l.qty),
        ...(l.rate !== '' ? { rate: Number(l.rate) } : {}),
        ...(l.gstRate !== '' ? { gstRate: Number(l.gstRate) } : {})
      }));
      if (!lines.length) return toast.error('Add at least one item with quantity');
      if (type !== 'expiry_writeoff' && !partyName.trim()) return toast.error(type === 'credit_note' ? 'Enter the customer name' : 'Enter the supplier name');
      payload = { ...base, partyName, lines };
    }
    setSaving(true);
    try {
      const note = await api.createReturnNote(payload);
      toast.success(`${note.noteNo} saved — ${inr(note.totals.grandTotal)}`);
      resetForm();
      loadNotes();
      onRefresh?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const retry = async (n) => {
    try { await api.retryReturnNote(n._id); loadNotes(); } catch (err) { toast.error(err.message); }
  };

  const current = TYPES.find(x => x.id === type);

  const tbl = useTable(notes, { pageSize: 50, get: { total: r => r.totals.grandTotal } });
  return (
    <div>
      <h1 className="page-title">{t('Returns, Credit / Debit Notes & Write-Offs')}</h1>
      <p className="page-subtitle">Stock and balances are updated automatically; credit and debit notes are queued for Tally</p>

      {canCreate && (
        <>
          <div className="tabs">
            {allowedTypes.map(x => (
              <button key={x.id} className={`btn-action ${type === x.id ? 'btn-blue' : 'btn-light'}`} onClick={() => setType(x.id)}>{t(x.label)}</button>
            ))}
          </div>

          <div className="box-card">
            <div className="box-card-header">
              <div>
                <div className="box-card-title">{current.label}</div>
                <div className="small muted">{current.hint}</div>
              </div>
              {type !== 'expiry_writeoff' && (
                <div className="toolbar-group">
                  <button className={`btn-action btn-sm ${mode === 'linked' ? 'btn-blue' : 'btn-light'}`} onClick={() => { setMode('linked'); resetForm(); }}>
                    Against {type === 'credit_note' ? 'an invoice' : 'a purchase bill'}
                  </button>
                  <button className={`btn-action btn-sm ${mode === 'free' ? 'btn-blue' : 'btn-light'}`} onClick={() => { setMode('free'); resetForm(); }}>{t('Without bill')}</button>
                </div>
              )}
            </div>
            <div className="box-card-body">
              <div className="form-grid g4">
                <Field label={t('Date')}><input type="date" className="form-input" value={date} max={localDateStr()} onChange={e => setDate(e.target.value)} /></Field>
                <Field label={t('Reason')}>
                  <select className="form-input" value={reason} onChange={e => setReason(e.target.value)}>
                    {REASONS.map(r => <option key={r}>{r}</option>)}
                  </select>
                </Field>
                {mode === 'free' && type !== 'expiry_writeoff' && (
                  <Field label={type === 'credit_note' ? 'Customer name *' : 'Supplier name *'} style={{ gridColumn: 'span 2' }}>
                    <input className="form-input" value={partyName} onChange={e => setPartyName(e.target.value)} />
                  </Field>
                )}
              </div>

              {mode === 'linked' && !doc && (
                <div style={{ marginBottom: '0.75rem' }}>
                  <div className="toolbar-group">
                    <input
                      className="form-input"
                      style={{ width: 320 }}
                      placeholder={type === 'credit_note' ? 'Invoice no, customer name or phone' : 'Bill no or supplier name'}
                      value={docSearch}
                      onChange={e => setDocSearch(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && findDocs()}
                    />
                    <button className="btn-action btn-light" onClick={findDocs}><Search size={14} /> {t('Find')}</button>
                  </div>
                  {docResults.length > 0 && (
                    <table className="ms-table" style={{ marginTop: '0.5rem' }}>
                      <tbody>
                        {docResults.map(d => (
                          <tr key={d._id} style={{ cursor: 'pointer' }} onClick={() => pickDoc(d)}>
                            <td className="mono strong">{d.invoiceNo || `${d.billNo} (${d.supplierBillNo})`}</td>
                            <td>{fmtDate(d.date)}</td>
                            <td>{d.customerName || d.supplierName}</td>
                            <td className="right">{inr(d.totals.grandTotal)}</td>
                            <td className="right"><span className="link-btn">{t('Select')}</span></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {mode === 'linked' && doc && (
                <div>
                  <div className="notice" style={{ justifyContent: 'space-between' }}>
                    <span><strong>{doc.invoiceNo || doc.billNo}</strong> · {doc.customerName || doc.supplierName} · {fmtDate(doc.date)} · {inr(doc.totals.grandTotal)}</span>
                    <button className="link-btn" onClick={() => setDoc(null)}>{t('Change')}</button>
                  </div>
                  <table className="bill-table">
                    <thead><tr><th>{t('Item')}</th>{f.variants && <th>{t('Size')}</th>}<th>{t('Batch')}</th><th className="right">{t('Billed')}</th><th className="right">{t('Already returned')}</th><th className="right">{t('Rate (net)')}</th><th>{t('Return qty')}</th></tr></thead>
                    <tbody>
                      {doc.lines.map((l, i) => {
                        const k = keyOf(l);
                        const sold = Number(l.qty || 0) + Number(l.free || 0);
                        const left = Math.max(0, sold - (returned[k] || 0));
                        return (
                          <tr key={i}>
                            <td className="strong">{l.name}{!l.productId && <div className="small muted">{t('free-text item (no stock)')}</div>}</td>
                            {f.variants && <td>{l.variantLabel || '—'}</td>}
                            <td className="mono small">{l.batchNo || '—'}</td>
                            <td className="right">{sold}</td>
                            <td className="right">{returned[k] || 0}</td>
                            <td className="right">{inr(l.taxable / (l.qty || 1))}</td>
                            <td>
                              <input type="number" min="0" max={left} step="any" className="form-input" style={{ width: 80 }} disabled={!l.productId || left <= 0}
                                value={returnQty[k] || ''} onChange={e => setReturnQty({ ...returnQty, [k]: e.target.value })} placeholder={left ? `≤ ${left}` : 'none'} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {mode === 'free' && (
                <>
                  <table className="bill-table">
                    <thead><tr><th>{t(profile.itemSingular)}</th>{f.variants && <th>{t('Size / Colour')}</th>}{f.batch && <th>{t('Batch')}</th>}<th>{t('Qty')}</th><th>{t('Rate ₹')}</th><th>GST</th><th /></tr></thead>
                    <tbody>
                      {freeLines.map((l, i) => {
                        const p = productById.get(l.productId);
                        const upd = (patch) => setFreeLines(freeLines.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                        return (
                          <tr key={i}>
                            <td>
                              <select className="form-input" value={l.productId} onChange={e => upd({ productId: e.target.value, variantLabel: '', batchNo: '' })}>
                                <option value="">{t('Choose…')}</option>
                                {products.map(pp => <option key={pp._id} value={pp._id}>{pp.name} (stock {pp.currentStock})</option>)}
                              </select>
                            </td>
                            {f.variants && (
                              <td>
                                <select className="form-input" value={l.variantLabel} onChange={e => upd({ variantLabel: e.target.value })} disabled={!p?.variants?.length}>
                                  <option value="">—</option>
                                  {(p?.variants || []).map(v => <option key={variantLabelOf(v)} value={variantLabelOf(v)}>{variantLabelOf(v)} ({v.qty})</option>)}
                                </select>
                              </td>
                            )}
                            {f.batch && (
                              <td>
                                <select className="form-input" value={l.batchNo} onChange={e => upd({ batchNo: e.target.value })} disabled={!p}>
                                  <option value="">{type === 'credit_note' ? 'Main batch' : 'Earliest expiry'}</option>
                                  {(p?.batches || []).map(b => <option key={b.batchNo} value={b.batchNo}>{b.batchNo} · Exp {b.expiryDate || '—'} · {b.qty}</option>)}
                                </select>
                              </td>
                            )}
                            <td><input type="number" min="0" step="any" className="form-input" style={{ width: 75 }} value={l.qty} onChange={e => upd({ qty: e.target.value })} /></td>
                            <td><input type="number" min="0" step="0.01" className="form-input" style={{ width: 90 }} value={l.rate} onChange={e => upd({ rate: e.target.value })} placeholder={p ? String(type === 'credit_note' ? p.price : (p.purchaseRate || p.price)) : ''} /></td>
                            <td>
                              <select className="form-input" style={{ width: 70 }} value={l.gstRate === '' ? String(p?.gstRate ?? profile.defaults.gstRate) : l.gstRate} onChange={e => upd({ gstRate: e.target.value })}>
                                {GST_RATES.map(g => <option key={g} value={String(g)}>{g}%</option>)}
                              </select>
                            </td>
                            <td><button type="button" className="icon-btn" onClick={() => setFreeLines(freeLines.length > 1 ? freeLines.filter((_, j) => j !== i) : [freeLine()])}><Trash2 size={14} color="var(--danger)" /></button></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <button type="button" className="btn-action btn-light btn-sm" style={{ marginTop: 6 }} onClick={() => setFreeLines([...freeLines, freeLine()])}><Plus size={13} /> {t('Add item')}</button>
                </>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1rem' }}>
                <button className="btn-action btn-blue" disabled={saving} onClick={submit}><RotateCcw size={14} /> {saving ? 'Saving…' : 'Save & Update Stock'}</button>
              </div>
            </div>
          </div>
        </>
      )}

      <div className="box-card">
        <div className="box-card-header">
          <div className="box-card-title">{t('Notes Register')}</div>
          <DateRange from={range.from} to={range.to} onChange={setRange} />
        </div>
        <div className="table-responsive">
          <table className="ms-table">
            <thead>
              <tr><th>{tbl.sortLabel(t('Note No'), 'noteNo')}</th><th>{tbl.sortLabel(t('Type'), 'noteType')}</th><th>{tbl.sortLabel(t('Date'), 'date')}</th><th>{tbl.sortLabel(t('Party'), 'partyName')}</th><th>{t('Against')}</th><th>{t('Reason')}</th><th>{t('Items')}</th><th className="right">{tbl.sortLabel(t('Total'), 'total')}</th><th className="center">{t('Tally')}</th></tr>
            </thead>
            <tbody>
              {notes.length === 0 && <Empty colSpan={9}>{t('No returns or write-offs in this period')}</Empty>}
              {tbl.pageRows.map(n => (
                <tr key={n._id}>
                  <td className="mono strong">{n.noteNo}</td>
                  <td>
                    <span className={`ms-badge ${n.noteType === 'credit_note' ? 'ms-badge-green' : n.noteType === 'debit_note' ? 'ms-badge-amber' : 'ms-badge-red'}`}>
                      {n.noteType === 'credit_note' ? 'Credit Note' : n.noteType === 'debit_note' ? 'Debit Note' : 'Write-Off'}
                    </span>
                  </td>
                  <td>{fmtDate(n.date)}</td>
                  <td className="strong">{n.partyName}</td>
                  <td className="mono small">{n.originalInvoiceNo || '—'}</td>
                  <td>{n.reason}</td>
                  <td className="small">{n.lines.map(l => `${l.name}${l.variantLabel ? ` (${l.variantLabel})` : ''} × ${l.qty}`).join(', ')}</td>
                  <td className="right strong">{inr(n.totals.grandTotal)}</td>
                  <td className="center"><TallyBadge doc={n} onRetry={userRole !== 'salesperson' ? () => retry(n) : undefined} /></td>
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
