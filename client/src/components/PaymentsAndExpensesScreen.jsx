import React, { useEffect, useState } from 'react';
import { Wallet, ArrowDownLeft, ArrowUpRight, Receipt, Plus, Ban, FileText, HandCoins, Printer, MessageCircle } from 'lucide-react';
import DocPrintModal from './DocPrint';
import { fillTemplate, templateOf, whatsappUrl } from '../utils/printFormat';
import { api } from '../api';
import { useT } from '../prefs';
import { useTable } from './useTable';
import { inr, fmtDate, localDateStr, financialYearRange } from '../utils/format';
import { Modal, Field, Empty, TallyBadge, DateRange, ComboBox, toast } from './ui';
import StatementModal from './StatementModal';

const EXPENSE_HEADS = ['Transport & Freight', 'Electricity', 'Rent', 'Salary & Wages', 'Courier & Delivery', 'Packaging & Stationery', 'Repairs & Maintenance', 'Telephone & Internet', 'Staff Welfare', 'Indirect Expenses'];
const MODES = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank', 'Bank / NEFT'], ['cheque', 'Cheque']];

export default function PaymentsAndExpensesScreen({ store, userRole, dataVersion, onRefresh }) {
  const t = useT();
  const isOwner = userRole === 'owner';
  const [tab, setTab] = useState('outstanding');
  const [out, setOut] = useState({ totalReceivable: 0, totalPayable: 0, aging: {}, receivables: [], payables: [] });
  const [vouchers, setVouchers] = useState([]);
  const [range, setRange] = useState(financialYearRange());
  const [modal, setModal] = useState(null);
  const [saving, setSaving] = useState(false);
  const [exp, setExp] = useState({ head: EXPENSE_HEADS[0], custom: '', amount: '', mode: 'cash', note: '', date: localDateStr() });
  const [search, setSearch] = useState('');
  const [lump, setLump] = useState(null); // { partyType, partyId?, partyName? }
  const [statementOf, setStatementOf] = useState(null); // { partyType, partyId }
  const [printing, setPrinting] = useState(null);
  // WhatsApp payment reminder for one unpaid bill, from the store's reminder message
  const remind = (r) => {
    const text = fillTemplate(templateOf(store, 'reminder'), {
      store: store.name, customer: r.customerName, invoiceNo: r.isOpening ? 'opening balance' : r.invoiceNo, date: fmtDate(r.date),
      balance: Number(r.balance || 0).toFixed(2), dueDate: r.dueDate ? fmtDate(r.dueDate) : '', days: r.daysOverdue || 0, upi: store.upiId || '', phone: store.phone || ''
    });
    window.open(whatsappUrl(r.customerPhone, text), '_blank', 'noopener');
  };

  const load = async () => {
    try {
      const [o, v] = await Promise.all([api.getOutstandingReport(store._id), api.getVouchers(store._id, range)]);
      setOut(o);
      setVouchers(v);
    } catch (err) {
      toast.error(err.message);
    }
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [store._id, range, dataVersion]);

  const openModal = (data) => setModal({ mode: 'cash', referenceNo: '', narration: '', date: localDateStr(), ...data });

  const saveVoucher = async () => {
    if (!(Number(modal.amount) > 0)) return toast.error('Enter an amount');
    setSaving(true);
    try {
      const v = await api.createVoucher({
        storeId: store._id,
        voucherType: modal.voucherType,
        partyName: modal.partyName,
        amount: Number(modal.amount),
        paymentMode: modal.mode,
        referenceNo: modal.referenceNo,
        narration: modal.narration,
        date: modal.date,
        linkedInvoiceId: modal.linkedInvoiceId,
        linkedPurchaseId: modal.linkedPurchaseId
      });
      toast.success(`${v.voucherNo} saved`);
      setModal(null);
      load();
      onRefresh?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const saveExpense = async (e) => {
    e.preventDefault();
    const head = exp.head === '__custom' ? exp.custom.trim() : exp.head;
    if (!head) return toast.error('Enter the expense head');
    if (!(Number(exp.amount) > 0)) return toast.error('Enter an amount');
    setSaving(true);
    try {
      const v = await api.createVoucher({
        storeId: store._id, voucherType: 'Expense', partyName: head, ledgerName: head,
        amount: Number(exp.amount), paymentMode: exp.mode, narration: exp.note || head, date: exp.date
      });
      toast.success(`${v.voucherNo} saved`);
      setExp({ ...exp, amount: '', note: '' });
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const cancelVoucher = async (v) => {
    const why = window.prompt(t('Reason for cancelling {no}?', { no: v.voucherNo }));
    if (!why || !why.trim()) return;
    try {
      await api.cancelVoucher(v._id, why.trim());
      toast.success(t('{no} cancelled', { no: v.voucherNo }));
      load();
      onRefresh?.();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const retry = async (v) => {
    try { await api.retryVoucher(v._id); load(); } catch (err) { toast.error(err.message); }
  };

  const lumpDone = () => { setLump(null); load(); onRefresh?.(); };

  const s = search.trim().toLowerCase();
  const receivables = out.receivables.filter(r => !s || r.customerName.toLowerCase().includes(s) || r.invoiceNo.toLowerCase().includes(s) || (r.customerPhone || '').includes(s));
  const payables = out.payables.filter(p => !s || p.supplierName.toLowerCase().includes(s) || p.billNo.toLowerCase().includes(s));
  const overdue = (out.aging?.days60 || 0) + (out.aging?.days90Plus || 0);
  const recTbl = useTable(receivables, { sortKey: 'daysOverdue', sortDir: 'desc', pageSize: 50 });
  const vchTbl = useTable(vouchers, { pageSize: 50 });
  return (
    <div>
      <h1 className="page-title">Payments, Udhaar & Expenses</h1>
      <p className="page-subtitle">{t('Customer dues with ageing, supplier payables, petty-cash expenses. Receipts and payments are queued for Tally.')}</p>

      <div className="kpi-grid" style={{ marginBottom: '1.25rem' }}>
        <div className="kpi-card">
          <div className="toolbar" style={{ margin: 0 }}><span className="kpi-label">{t('Customers owe you')}</span><ArrowDownLeft size={16} color="var(--success)" /></div>
          <div className="kpi-value text-green">{inr(out.totalReceivable, 0)}</div>
          <div className="kpi-sub">{out.receivables.length} open invoices{out.advances?.customers > 0 ? ` · ${t('advance received')} ${inr(out.advances.customers, 0)}` : ''}</div>
        </div>
        <div className="kpi-card">
          <div className="toolbar" style={{ margin: 0 }}><span className="kpi-label">{t('You owe suppliers')}</span><ArrowUpRight size={16} color="var(--warning)" /></div>
          <div className="kpi-value text-amber">{inr(out.totalPayable, 0)}</div>
          <div className="kpi-sub">{out.payables.length} unpaid purchase bills{out.advances?.suppliers > 0 ? ` · ${t('advance paid')} ${inr(out.advances.suppliers, 0)}` : ''}</div>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">{t('Overdue more than 30 days')}</span>
          <div className="kpi-value text-red">{inr(overdue, 0)}</div>
          <div className="kpi-sub">1–30 days late: {inr(out.aging?.days30 || 0, 0)} · not yet due: {inr(out.aging?.current || 0, 0)}</div>
        </div>
        <div className="kpi-card">
          <div className="toolbar" style={{ margin: 0 }}><span className="kpi-label">{t('Vouchers in period')}</span><Wallet size={16} color="var(--primary)" /></div>
          <div className="kpi-value">{vouchers.length}</div>
          <div className="kpi-sub">receipts, payments & expenses</div>
        </div>
      </div>

      <div className="toolbar">
        <div className="tabs" style={{ margin: 0 }}>
          {[['outstanding', `Customer dues (${out.receivables.length})`], ['payables', `Supplier payables (${out.payables.length})`], ['expenses', 'Expenses'], ['ledger', `Voucher history (${vouchers.length})`]].map(([id, label]) => (
            <button key={id} className={`btn-action ${tab === id ? 'btn-blue' : 'btn-light'}`} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        {(tab === 'outstanding' || tab === 'payables') && (
          <div className="toolbar-group">
            <input className="form-input" style={{ width: 240 }} placeholder={t('Search name / bill no / phone')} value={search} onChange={e => setSearch(e.target.value)} />
            {isOwner && tab === 'outstanding' && <button className="btn-action btn-blue" onClick={() => setLump({ partyType: 'customer' })}><HandCoins size={15} /> {t('Receive payment')}</button>}
            {isOwner && tab === 'payables' && <button className="btn-action btn-blue" onClick={() => setLump({ partyType: 'supplier' })}><HandCoins size={15} /> {t('Pay supplier')}</button>}
          </div>
        )}
        {tab === 'ledger' && <DateRange from={range.from} to={range.to} onChange={setRange} />}
      </div>

      {tab === 'outstanding' && (
        <div className="box-card">
          <div className="table-responsive">
            <table className="ms-table">
              <thead><tr><th>{recTbl.sortLabel(t('Invoice'), 'invoiceNo')}</th><th>{recTbl.sortLabel(t('Date'), 'date')}</th><th>{recTbl.sortLabel(t('Due'), 'dueDate')}</th><th>{recTbl.sortLabel(t('Customer'), 'customerName')}</th><th className="right">{t('Bill total')}</th><th className="right">{t('Received')}</th><th className="right">{t('Returns')}</th><th className="right">{recTbl.sortLabel(t('Balance'), 'balance')}</th><th className="center">{recTbl.sortLabel(t('Status'), 'daysOverdue')}</th><th /></tr></thead>
              <tbody>
                {receivables.length === 0 && <Empty colSpan={10}>{t('No pending customer dues')}</Empty>}
                {recTbl.pageRows.map(r => (
                  <tr key={r._id}>
                    <td className="mono strong">{r.isOpening ? <span className="ms-badge ms-badge-blue">{t('Opening')}</span> : r.invoiceNo}</td>
                    <td>{fmtDate(r.date)}</td>
                    <td>{r.isOpening ? '—' : fmtDate(r.dueDate)}</td>
                    <td><div className="strong">{r.customerName}</div>{r.customerPhone && <div className="small muted">{r.customerPhone}</div>}</td>
                    <td className="right">{inr(r.grandTotal)}</td>
                    <td className="right text-green">{inr(r.paidAmount)}</td>
                    <td className="right">{r.creditedAmount ? inr(r.creditedAmount) : '—'}</td>
                    <td className="right strong text-red">{inr(r.balance)}</td>
                    <td className="center">
                      <span className={`ms-badge ${r.daysOverdue > 30 ? 'ms-badge-red' : r.daysOverdue > 0 ? 'ms-badge-amber' : 'ms-badge-green'}`}>
                        {r.daysOverdue > 0 ? `${r.daysOverdue}d overdue` : 'Not due'}
                      </span>
                    </td>
                    <td className="right">
                      <button className="btn-action btn-light btn-sm" title={t('WhatsApp reminder')} onClick={() => remind(r)}><MessageCircle size={12} /></button>{' '}
                      {r.customerId && <button className="btn-action btn-light btn-sm" title={t('Account statement')} onClick={() => setStatementOf({ partyType: 'customer', partyId: r.customerId })}><FileText size={12} /></button>}{' '}
                      {isOwner && (r.isOpening
                        ? <button className="btn-action btn-blue btn-sm" onClick={() => setLump({ partyType: 'customer', partyId: r.customerId, partyName: r.customerName })}>{t('Receive')}</button>
                        : <button className="btn-action btn-blue btn-sm" onClick={() => openModal({ voucherType: 'Receipt', partyName: r.customerName, amount: r.balance, max: r.balance, linkedInvoiceId: r._id, ref: r.invoiceNo })}>{t('Receive')}</button>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        {recTbl.pager}
        </div>
      )}

      {tab === 'payables' && (
        <div className="box-card">
          <div className="table-responsive">
            <table className="ms-table">
              <thead><tr><th>{t('Ref')}</th><th>{t('Supplier bill')}</th><th>{t('Date')}</th><th>{t('Supplier')}</th><th className="right">{t('Bill total')}</th><th className="right">{t('Paid')}</th><th className="right">{t('Returns')}</th><th className="right">{t('Balance')}</th><th /></tr></thead>
              <tbody>
                {payables.length === 0 && <Empty colSpan={9}>{t('Nothing pending to suppliers')}</Empty>}
                {payables.map(p => (
                  <tr key={p._id}>
                    <td className="mono strong">{p.isOpening ? <span className="ms-badge ms-badge-blue">{t('Opening')}</span> : p.billNo}</td>
                    <td className="mono">{p.supplierBillNo}</td>
                    <td>{fmtDate(p.date)}</td>
                    <td className="strong">{p.supplierName}</td>
                    <td className="right">{inr(p.grandTotal)}</td>
                    <td className="right text-green">{inr(p.paidAmount)}</td>
                    <td className="right">{p.debitedAmount ? inr(p.debitedAmount) : '—'}</td>
                    <td className="right strong text-amber">{inr(p.balance)}</td>
                    <td className="right">
                      {p.supplierId && <button className="btn-action btn-light btn-sm" title={t('Account statement')} onClick={() => setStatementOf({ partyType: 'supplier', partyId: p.supplierId })}><FileText size={12} /></button>}{' '}
                      {isOwner && (p.isOpening
                        ? <button className="btn-action btn-blue btn-sm" onClick={() => setLump({ partyType: 'supplier', partyId: p.supplierId, partyName: p.supplierName })}>{t('Pay')}</button>
                        : <button className="btn-action btn-blue btn-sm" onClick={() => openModal({ voucherType: 'Payment', partyName: p.supplierName, amount: p.balance, max: p.balance, linkedPurchaseId: p._id, ref: p.billNo })}>{t('Pay')}</button>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'expenses' && (
        isOwner ? (
          <form onSubmit={saveExpense} className="box-card">
            <div className="box-card-header"><div className="box-card-title">{t('Record shop expense (posts a Payment voucher to Tally)')}</div></div>
            <div className="box-card-body">
              <div className="form-grid g6" style={{ alignItems: 'end' }}>
                <Field label={t('Expense head (Tally ledger)')} style={{ gridColumn: 'span 2' }}>
                  <select className="form-input" value={exp.head} onChange={e => setExp({ ...exp, head: e.target.value })}>
                    {EXPENSE_HEADS.map(h => <option key={h}>{h}</option>)}
                    <option value="__custom">{t('Other (type name)…')}</option>
                  </select>
                  {exp.head === '__custom' && <input className="form-input" style={{ marginTop: 4 }} value={exp.custom} onChange={e => setExp({ ...exp, custom: e.target.value })} placeholder={t('Ledger name exactly as in Tally')} />}
                </Field>
                <Field label={t('Amount ₹ *')}><input type="number" min="0" step="0.01" className="form-input" value={exp.amount} onChange={e => setExp({ ...exp, amount: e.target.value })} /></Field>
                <Field label={t('Paid via')}>
                  <select className="form-input" value={exp.mode} onChange={e => setExp({ ...exp, mode: e.target.value })}>
                    {MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </Field>
                <Field label={t('Date')}><input type="date" className="form-input" value={exp.date} max={localDateStr()} onChange={e => setExp({ ...exp, date: e.target.value })} /></Field>
                <button type="submit" className="btn-action btn-blue" disabled={saving}><Plus size={14} /> {t('Add')}</button>
              </div>
              <Field label={t('Note')}><input className="form-input" value={exp.note} onChange={e => setExp({ ...exp, note: e.target.value })} /></Field>
            </div>
          </form>
        ) : <div className="notice">{t('Only the Owner can record expenses.')}</div>
      )}

      {tab === 'ledger' && (
        <div className="box-card">
          <div className="table-responsive">
            <table className="ms-table">
              <thead><tr><th>{vchTbl.sortLabel(t('Voucher'), 'voucherNo')}</th><th>{vchTbl.sortLabel(t('Type'), 'voucherType')}</th><th>{vchTbl.sortLabel(t('Date'), 'date')}</th><th>{vchTbl.sortLabel(t('Party / Head'), 'partyName')}</th><th>{t('Mode · Ref')}</th><th>{t('Narration')}</th><th className="right">{vchTbl.sortLabel(t('Amount'), 'amount')}</th><th className="center">{t('Tally')}</th><th /></tr></thead>
              <tbody>
                {vouchers.length === 0 && <Empty colSpan={9}>{t('No vouchers in this period')}</Empty>}
                {vchTbl.pageRows.map(v => (
                  <tr key={v._id} style={v.isCancelled ? { opacity: 0.6 } : undefined}>
                    <td className="mono strong">{v.voucherNo}{v.isCancelled && <div className="small text-red">{t('CANCELLED')} · {v.cancelReason}</div>}</td>
                    <td><span className={`ms-badge ${v.voucherType === 'Receipt' ? 'ms-badge-green' : v.voucherType === 'Payment' ? 'ms-badge-amber' : 'ms-badge-blue'}`}>{v.voucherType}</span></td>
                    <td>{fmtDate(v.date)}</td>
                    <td className="strong">{v.partyName}</td>
                    <td className="small" style={{ textTransform: 'uppercase' }}>{v.paymentMode}{v.referenceNo ? ` · ${v.referenceNo}` : ''}</td>
                    <td className="small muted">{v.narration}{v.allocations?.length > 1 && <div>{t('for')} {v.allocations.map(a => a.docNo).join(', ')}</div>}{v.onAccount > 0.005 && <div className="text-green">{t('advance')} {inr(v.onAccount)}</div>}</td>
                    <td className="right strong">{inr(v.amount)}</td>
                    <td className="center"><TallyBadge doc={v} onRetry={() => retry(v)} /></td>
                    <td className="right nowrap"><button className="btn-action btn-light btn-sm" title={t('Print')} onClick={() => setPrinting(v)}><Printer size={13} /></button>{' '}{isOwner && !v.isCancelled && <button className="btn-action btn-clear btn-sm" title={t('Cancel')} onClick={() => cancelVoucher(v)}><Ban size={13} /></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        {vchTbl.pager}
        </div>
      )}

      {modal && (
        <Modal
          title={modal.voucherType === 'Receipt' ? `Receive payment — ${modal.ref}` : `Pay supplier — ${modal.ref}`}
          onClose={() => setModal(null)}
          width={480}
          footer={<>
            <button className="btn-action btn-light" onClick={() => setModal(null)}>{t('Cancel')}</button>
            <button className="btn-action btn-blue" disabled={saving} onClick={saveVoucher}><Receipt size={14} /> {saving ? 'Saving…' : 'Save'}</button>
          </>}
        >
          <div className="form-grid g2">
            <Field label={t('Party')} style={{ gridColumn: '1 / -1' }}><input className="form-input" readOnly value={modal.partyName} /></Field>
            <Field label={t('Amount ₹')} hint={`Balance ${inr(modal.max)}`}><input type="number" min="0" max={modal.max} step="0.01" className="form-input" autoFocus value={modal.amount} onChange={e => setModal({ ...modal, amount: e.target.value })} /></Field>
            <Field label={t('Mode')}>
              <select className="form-input" value={modal.mode} onChange={e => setModal({ ...modal, mode: e.target.value })}>
                {MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </Field>
            <Field label={t('Date')}><input type="date" className="form-input" value={modal.date} max={localDateStr()} onChange={e => setModal({ ...modal, date: e.target.value })} /></Field>
            <Field label={t('UTR / cheque / ref no')}><input className="form-input" value={modal.referenceNo} onChange={e => setModal({ ...modal, referenceNo: e.target.value })} /></Field>
            <Field label={t('Narration')} style={{ gridColumn: '1 / -1' }}><input className="form-input" value={modal.narration} onChange={e => setModal({ ...modal, narration: e.target.value })} /></Field>
          </div>
        </Modal>
      )}
      {printing && <DocPrintModal doc={printing} store={store} onClose={() => setPrinting(null)} />}
      {lump && <LumpSumModal store={store} init={lump} onClose={() => setLump(null)} onDone={lumpDone} />}
      {statementOf && (
        <StatementModal store={store} partyType={statementOf.partyType} partyId={statementOf.partyId} isOwner={isOwner}
          onClose={() => setStatementOf(null)} onChanged={() => { load(); onRefresh?.(); }} />
      )}
    </div>
  );
}

/** One payment from / to a party, adjusted against its oldest dues first; the rest is kept as advance. */
function LumpSumModal({ store, init, onClose, onDone }) {
  const t = useT();
  const isCust = init.partyType === 'customer';
  const [parties, setParties] = useState([]);
  const [query, setQuery] = useState(init.partyName || '');
  const [party, setParty] = useState(init.partyId ? { _id: init.partyId, name: init.partyName } : null);
  const [balance, setBalance] = useState(null);
  const [f, setF] = useState({ amount: '', mode: 'cash', date: localDateStr(), referenceNo: '', narration: '' });
  const [preview, setPreview] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (isCust ? api.getCustomers(store._id) : api.getSuppliers(store._id)).then(setParties).catch(() => {});
  }, [store._id, isCust]);
  useEffect(() => {
    setBalance(null);
    setPreview(null);
    if (party?._id) api.getPartyBalance(store._id, init.partyType, party._id).then(b => {
      setBalance(b);
      setF(x => (x.amount ? x : { ...x, amount: b.balance > 0 ? String(b.balance) : '' }));
    }).catch(err => toast.error(err.message));
  }, [party?._id]);
  useEffect(() => {
    if (!party?._id || !(Number(f.amount) > 0)) { setPreview(null); return undefined; }
    const h = setTimeout(() => api.getAllocationPreview(store._id, init.partyType, party._id, Number(f.amount)).then(setPreview).catch(() => {}), 250);
    return () => clearTimeout(h);
  }, [party?._id, f.amount]);

  const q = query.trim().toLowerCase();
  const matches = parties.filter(p => !q || [p.name, p.phone, p.gstin, p.buyerId, p.area].some(v => String(v || '').toLowerCase().includes(q))).slice(0, 30);

  const save = async () => {
    if (!party?._id) return toast.error(isCust ? t('Choose the customer') : t('Choose the supplier'));
    if (!(Number(f.amount) > 0)) return toast.error(t('Enter an amount'));
    setSaving(true);
    try {
      const v = await api.createVoucher({
        storeId: store._id, voucherType: isCust ? 'Receipt' : 'Payment', partyId: party._id,
        amount: Number(f.amount), paymentMode: f.mode, referenceNo: f.referenceNo, narration: f.narration, date: f.date
      });
      toast.success(v.onAccount > 0.005
        ? t('{no} saved — {amt} kept as advance', { no: v.voucherNo, amt: inr(v.onAccount) })
        : t('{no} saved — adjusted against {n} bill(s)', { no: v.voucherNo, n: v.allocations.length }));
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={isCust ? t('Receive payment from customer') : t('Pay supplier')} onClose={onClose} width={720}
      footer={<>
        <button className="btn-action btn-light" onClick={onClose}>{t('Cancel')}</button>
        <button className="btn-action btn-blue" disabled={saving} onClick={save}><Receipt size={14} /> {saving ? t('Saving…') : t('Save')}</button>
      </>}
    >
      <div className="form-grid g3">
        <div style={{ gridColumn: 'span 2' }}>
          <label className="form-label">{isCust ? t('Customer *') : t('Supplier *')}</label>
          <ComboBox
            value={query}
            onChange={(v) => { setQuery(v); setParty(null); }}
            items={matches}
            onSelect={(p) => { setParty(p); setQuery(p.name); }}
            autoFocus={!party}
            placeholder={t('Search name, phone, GSTIN')}
            renderItem={(p) => <div><strong>{p.name}</strong><div className="small muted">{[p.area, p.phone, p.gstin].filter(Boolean).join(' · ')}</div></div>}
          />
          {balance && (
            <div className="form-hint">
              {t('Balance')}: <strong className={balance.balance > 0 ? 'text-red' : 'text-green'}>{inr(Math.abs(balance.balance))}</strong>{balance.balance < 0 ? ` ${t('advance')}` : ''}
              {balance.openingDue > 0 && ` · ${t('opening')} ${inr(balance.openingDue)}`}
              {balance.advance > 0 && ` · ${t('advance not yet adjusted')} ${inr(balance.advance)}`}
            </div>
          )}
        </div>
        <Field label={t('Amount ₹ *')}><input type="number" min="0" step="0.01" className="form-input" autoFocus={Boolean(party)} value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label={t('Mode')}>
          <select className="form-input" value={f.mode} onChange={e => setF({ ...f, mode: e.target.value })}>
            {MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label={t('Date')}><input type="date" className="form-input" value={f.date} max={localDateStr()} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
        <Field label={t('UTR / cheque / ref no')}><input className="form-input" value={f.referenceNo} onChange={e => setF({ ...f, referenceNo: e.target.value })} /></Field>
        <Field label={t('Narration')} style={{ gridColumn: '1 / -1' }}><input className="form-input" value={f.narration} onChange={e => setF({ ...f, narration: e.target.value })} /></Field>
      </div>
      {preview && (
        <>
          <div className="small strong" style={{ margin: '0.5rem 0 0.25rem' }}>{t('Adjusted against the oldest dues first')}</div>
          <table className="ms-table">
            <thead><tr><th>{t('Bill')}</th><th>{t('Date')}</th><th className="right">{t('Due')}</th><th className="right">{t('Adjusted now')}</th><th className="right">{t('Left')}</th></tr></thead>
            <tbody>
              {preview.rows.length === 0 && <Empty colSpan={5}>{t('No open bills — the whole amount is kept as advance')}</Empty>}
              {preview.rows.map((r, i) => (
                <tr key={i} style={r.take > 0 ? undefined : { opacity: 0.5 }}>
                  <td className="mono">{r.docType === 'opening' ? t('Opening balance') : r.docNo}{r.supplierBillNo ? ` (${r.supplierBillNo})` : ''}</td>
                  <td>{fmtDate(r.date)}</td>
                  <td className="right">{inr(r.due)}</td>
                  <td className="right strong">{r.take > 0 ? inr(r.take) : '—'}</td>
                  <td className="right">{inr(r.due - r.take)}</td>
                </tr>
              ))}
              {preview.onAccount > 0.005 && (
                <tr><td colSpan={3} className="strong">{t('Kept as advance (used on the next bills)')}</td><td className="right strong text-green">{inr(preview.onAccount)}</td><td /></tr>
              )}
            </tbody>
          </table>
        </>
      )}
    </Modal>
  );
}
