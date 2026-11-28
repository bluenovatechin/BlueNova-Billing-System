import React, { useEffect, useMemo, useState } from 'react';
import { RotateCcw, Plus, Trash2, Search, Ban, Printer } from 'lucide-react';
import DocPrintModal from './DocPrint';
import { api } from '../api';
import { useT } from '../prefs';
import { useTable } from './useTable';
import { GST_RATES, variantLabelOf } from '../utils/industry';
import { inr, fmtDate, localDateStr, financialYearRange } from '../utils/format';
import { Field, Empty, TallyBadge, DateRange, Modal, ComboBox, toast, undoable } from './ui';

const TYPES = [
  { id: 'credit_note', label: 'Sales Return (Credit Note)', hint: 'Customer returns goods — stock comes back, customer balance reduces', roles: ['owner', 'salesperson'] },
  { id: 'debit_note', label: 'Return to Supplier (Debit Note)', hint: 'Goods sent back to supplier — stock goes out, payable reduces', roles: ['owner'] },
  { id: 'expiry_writeoff', label: 'Expiry / Breakage Write-Off', hint: 'Destroyed or unusable stock — stock goes out; ITC on it must be reversed (see GST report)', roles: ['owner'] }
];
const REASONS = ['Expiry', 'Damaged', 'Unsold Return', 'Wrong Item', 'Rate Difference', 'Other'];
const EXPIRY_REASONS = ['Expiry', 'Damaged'];
const BASIS = { bill_rate: 'bill rate', purchase_rate: 'purchase rate', mrp: 'MRP' };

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

  // saleable = normal stock; damaged = expiry / breakage stock
  const [bucket, setBucket] = useState('saleable');
  const [parties, setParties] = useState([]);
  const [partyId, setPartyId] = useState('');

  // free
  const [partyName, setPartyName] = useState('');
  // A return without a bill must belong to a saved party: add a new one in place if needed
  const addNewParty = async () => {
    const name = partyName.trim();
    if (!name) return;
    try {
      const body = { storeId: store._id, name, state: store.state, stateCode: store.stateCode };
      const created = type === 'credit_note' ? await api.createCustomer(body) : await api.createSupplier(body);
      const doc = created.customer || created.supplier || created;
      setParties(prev => [doc, ...prev]);
      setPartyId(doc._id);
      setPartyName(doc.name);
      toast.success(type === 'credit_note' ? t('{name} added as a customer', { name: doc.name }) : t('{name} added as a supplier', { name: doc.name }));
      onRefresh?.();
    } catch (err) { toast.error(err.message); }
  };
  const [freeLines, setFreeLines] = useState([freeLine()]);

  const productById = useMemo(() => new Map(products.map(p => [p._id, p])), [products]);

  const loadNotes = () => api.getReturnNotes(store._id, range).then(setNotes).catch(err => toast.error(err.message));
  useEffect(() => { loadNotes(); /* eslint-disable-next-line */ }, [store._id, range, dataVersion]);

  const resetForm = () => {
    setPartyId('');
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
    setParties([]);
    if (type === 'credit_note') api.getCustomers(store._id).then(setParties).catch(() => {});
    if (type === 'debit_note') api.getSuppliers(store._id).then(setParties).catch(() => {});
  }, [type]);
  // Expired / broken goods: a buyer's return goes INTO expiry stock; a return to the company comes FROM it
  // (a damaged item found in a fresh purchase is still in saleable stock, so debit notes default to expiry stock only for Expiry)
  useEffect(() => {
    const fromExpiry = type === 'credit_note' ? EXPIRY_REASONS.includes(reason) : (type === 'debit_note' && reason === 'Expiry');
    setBucket(fromExpiry ? 'damaged' : 'saleable');
  }, [reason, type]);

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
      if (!linked || n.noteType !== type || n.isCancelled) continue;
      for (const l of n.lines) {
        const k = `${l.productId}|${(l.variantLabel || '').toLowerCase()}|${String(l.batchNo || '').toUpperCase()}`;
        map[k] = (map[k] || 0) + Number(l.qty || 0);
      }
    }
    setReturned(map);
  };

  const batchOf = (l) => (l.batchAllocations?.length === 1 ? l.batchAllocations[0].batchNo : (String(l.batchNo || '').includes(',') ? '' : l.batchNo)) || '';
  const keyOf = (l) => `${l.productId}|${(l.variantLabel || '').toLowerCase()}|${String(batchOf(l)).toUpperCase()}`;

  const submit = async () => {
    const base = { storeId: store._id, noteType: type, reason, date };
    const withBucket = (l) => ({ ...l, bucket });
    let payload;
    if (mode === 'linked') {
      if (!doc) return toast.error(`Pick the original ${type === 'credit_note' ? 'invoice' : 'purchase bill'} first`);
      const lines = doc.lines
        .filter(l => l.productId && Number(returnQty[keyOf(l)]) > 0)
        .map(l => ({ productId: l.productId, variantLabel: l.variantLabel || '', batchNo: batchOf(l), qty: Number(returnQty[keyOf(l)]) }));
      if (!lines.length) return toast.error('Enter the quantity being returned');
      payload = { ...base, lines: lines.map(withBucket), ...(type === 'credit_note' ? { linkedInvoiceId: doc._id } : { linkedPurchaseId: doc._id }) };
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
      if (type !== 'expiry_writeoff' && !partyId) return toast.error(type === 'credit_note' ? t('Pick the customer from the list (or add them as new)') : t('Pick the supplier from the list (or add them as new)'));
      payload = { ...base, partyName, ...(partyId ? { partyId } : {}), lines: lines.map(withBucket) };
    }
    setSaving(true);
    try {
      const note = await api.createReturnNote(payload);
      toast.success(`${note.noteNo} saved — ${inr(note.totals.grandTotal)}${note.onAccount > 0.005 && note.partyId ? ` · ${t('{amt} kept as advance', { amt: inr(note.onAccount) })}` : ''}`);
      resetForm();
      loadNotes();
      onRefresh?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const [printing, setPrinting] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const doCancel = async () => {
    if (!cancelReason.trim()) return toast.error(t('Enter a reason'));
    const target = cancelling;
    const why = cancelReason.trim();
    setCancelling(null);
    setCancelReason('');
    undoable(t('Cancelling {no}…', { no: target.noteNo }), async () => {
      try {
        await api.cancelReturnNote(target._id, why);
        toast.success(t('{no} cancelled — stock and balance corrected', { no: target.noteNo }));
        loadNotes();
        onRefresh?.();
      } catch (err) {
        toast.error(err.message);
      }
    });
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
              {type !== 'expiry_writeoff' && userRole === 'owner' && (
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
                <Field label={type === 'credit_note' ? t('Goods go to') : t('Take goods from')}
                  hint={type === 'credit_note' && bucket === 'damaged'
                    ? t('Credited at {p}% of {b}', { p: store.expiryReturnCredit?.percent ?? 100, b: t(BASIS[store.expiryReturnCredit?.basis] || 'bill rate') })
                    : ''}>
                  <select className="form-input" value={bucket} onChange={e => setBucket(e.target.value)}>
                    <option value="saleable">{t('Saleable stock')}</option>
                    <option value="damaged">{t('Expiry / breakage stock')}</option>
                  </select>
                </Field>
                {mode === 'free' && type !== 'expiry_writeoff' && (
                  <Field label={type === 'credit_note' ? t('Customer name *') : t('Supplier name *')} style={{ gridColumn: 'span 2' }}
                    hint={partyId ? t('Balance is adjusted against the oldest bills') : (partyName.trim() ? t('Not in the list yet — pick from the list or add as new') : t('Pick from the list'))}>
                    <ComboBox
                      value={partyName}
                      onChange={(v) => { setPartyName(v); setPartyId(''); }}
                      items={parties.filter(x => !partyName.trim() || x.name.toLowerCase().includes(partyName.trim().toLowerCase())).slice(0, 30)}
                      onSelect={(x) => { setPartyName(x.name); setPartyId(x._id); }}
                      renderItem={(x) => <div><strong>{x.name}</strong><div className="small muted">{[x.area, x.phone, x.gstin].filter(Boolean).join(' · ')}</div></div>}
                    />
                    {!partyId && partyName.trim() && (
                      <button type="button" className="btn-action btn-light btn-sm" style={{ marginTop: 6 }} onClick={addNewParty}>
                        + {type === 'credit_note' ? t('Add "{name}" as a new customer', { name: partyName.trim() }) : t('Add "{name}" as a new supplier', { name: partyName.trim() })}
                      </button>
                    )}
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
                                {products.filter(pp => type === 'credit_note' || bucket !== 'damaged' || Number(pp.damagedStock) > 0).map(pp => (
                                  <option key={pp._id} value={pp._id}>{pp.name} ({type !== 'credit_note' && bucket === 'damaged' ? `${t('expiry stock')} ${pp.damagedStock || 0}` : `stock ${pp.currentStock}`})</option>
                                ))}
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
                                  {((type !== 'credit_note' && bucket === 'damaged' ? p?.damagedBatches : p?.batches) || []).map(b => <option key={b.batchNo} value={b.batchNo}>{b.batchNo} · Exp {b.expiryDate || '—'} · {b.qty}</option>)}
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
              <tr><th>{tbl.sortLabel(t('Note No'), 'noteNo')}</th><th>{tbl.sortLabel(t('Type'), 'noteType')}</th><th>{tbl.sortLabel(t('Date'), 'date')}</th><th>{tbl.sortLabel(t('Party'), 'partyName')}</th><th>{t('Against')}</th><th>{t('Reason')}</th><th>{t('Items')}</th><th className="right">{tbl.sortLabel(t('Total'), 'total')}</th><th className="center">{t('Tally')}</th><th /></tr>
            </thead>
            <tbody>
              {notes.length === 0 && <Empty colSpan={10}>{t('No returns or write-offs in this period')}</Empty>}
              {tbl.pageRows.map(n => (
                <tr key={n._id} style={n.isCancelled ? { opacity: 0.6 } : undefined}>
                  <td className="mono strong">{n.noteNo}{n.isCancelled && <div className="small text-red">{t('CANCELLED')} · {n.cancelReason}</div>}</td>
                  <td>
                    <span className={`ms-badge ${n.noteType === 'credit_note' ? 'ms-badge-green' : n.noteType === 'debit_note' ? 'ms-badge-amber' : 'ms-badge-red'}`}>
                      {n.noteType === 'credit_note' ? t('Credit Note') : n.noteType === 'debit_note' ? t('Debit Note') : t('Write-Off')}
                    </span>
                  </td>
                  <td>{fmtDate(n.date)}</td>
                  <td className="strong">{n.partyName}</td>
                  <td className="mono small">{n.originalInvoiceNo || '—'}</td>
                  <td>{n.reason}</td>
                  <td className="small">
                    {n.lines.map(l => `${l.name}${l.variantLabel ? ` (${l.variantLabel})` : ''} × ${l.qty}`).join(', ')}
                    {n.lines.some(l => l.bucket === 'damaged') && <div><span className="ms-badge ms-badge-red">{t('Expiry stock')}</span>{n.lines.find(l => l.rateBasis) && <span className="muted"> {n.lines.find(l => l.rateBasis).rateBasis}</span>}</div>}
                    {n.onAccount > 0.005 && n.partyId && !n.isCancelled && <div className="text-green">{t('advance')} {inr(n.onAccount)}</div>}
                  </td>
                  <td className="right strong">{inr(n.totals.grandTotal)}</td>
                  <td className="center"><TallyBadge doc={n} onRetry={userRole !== 'salesperson' ? () => retry(n) : undefined} /></td>
                  <td className="right nowrap"><button className="btn-action btn-light btn-sm" title={t('Print')} onClick={() => setPrinting(n)}><Printer size={13} /></button>{' '}{userRole === 'owner' && !n.isCancelled && <button className="btn-action btn-clear btn-sm" title={t('Cancel note')} onClick={() => { setCancelling(n); setCancelReason(''); }}><Ban size={13} /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {tbl.pager}
      </div>
      {printing && <DocPrintModal doc={printing} store={store} onClose={() => setPrinting(null)} />}
      {cancelling && (
        <Modal title={t('Cancel {no}?', { no: cancelling.noteNo })} onClose={() => setCancelling(null)} width={480}
          footer={<>
            <button className="btn-action btn-light" onClick={() => setCancelling(null)}>{t('Keep note')}</button>
            <button className="btn-action btn-danger" onClick={doCancel}>{t('Cancel note')}</button>
          </>}
        >
          <p className="small" style={{ marginBottom: '0.75rem' }}>{t('The stock movement of this note is reversed and the linked bill balance is corrected. Then make a new note if needed.')}</p>
          <label className="form-label">{t('Reason *')}</label>
          <input className="form-input" autoFocus value={cancelReason} onChange={e => setCancelReason(e.target.value)} />
        </Modal>
      )}
    </div>
  );
}
