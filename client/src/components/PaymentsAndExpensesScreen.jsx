import React, { useEffect, useState } from 'react';
import { Wallet, ArrowDownLeft, ArrowUpRight, Receipt, Plus } from 'lucide-react';
import { api } from '../api';
import { useT } from '../prefs';
import { useTable } from './useTable';
import { inr, fmtDate, localDateStr, financialYearRange } from '../utils/format';
import { Modal, Field, Empty, TallyBadge, DateRange, toast } from './ui';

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

  const retry = async (v) => {
    try { await api.retryVoucher(v._id); load(); } catch (err) { toast.error(err.message); }
  };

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
          <div className="kpi-sub">{out.receivables.length} open invoices</div>
        </div>
        <div className="kpi-card">
          <div className="toolbar" style={{ margin: 0 }}><span className="kpi-label">{t('You owe suppliers')}</span><ArrowUpRight size={16} color="var(--warning)" /></div>
          <div className="kpi-value text-amber">{inr(out.totalPayable, 0)}</div>
          <div className="kpi-sub">{out.payables.length} unpaid purchase bills</div>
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
        {(tab === 'outstanding' || tab === 'payables') && <input className="form-input" style={{ width: 240 }} placeholder={t('Search name / bill no / phone')} value={search} onChange={e => setSearch(e.target.value)} />}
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
                    <td className="mono strong">{r.invoiceNo}</td>
                    <td>{fmtDate(r.date)}</td>
                    <td>{fmtDate(r.dueDate)}</td>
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
                      {isOwner && <button className="btn-action btn-blue btn-sm" onClick={() => openModal({ voucherType: 'Receipt', partyName: r.customerName, amount: r.balance, max: r.balance, linkedInvoiceId: r._id, ref: r.invoiceNo })}>{t('Receive')}</button>}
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
                    <td className="mono strong">{p.billNo}</td>
                    <td className="mono">{p.supplierBillNo}</td>
                    <td>{fmtDate(p.date)}</td>
                    <td className="strong">{p.supplierName}</td>
                    <td className="right">{inr(p.grandTotal)}</td>
                    <td className="right text-green">{inr(p.paidAmount)}</td>
                    <td className="right">{p.debitedAmount ? inr(p.debitedAmount) : '—'}</td>
                    <td className="right strong text-amber">{inr(p.balance)}</td>
                    <td className="right">
                      {isOwner && <button className="btn-action btn-blue btn-sm" onClick={() => openModal({ voucherType: 'Payment', partyName: p.supplierName, amount: p.balance, max: p.balance, linkedPurchaseId: p._id, ref: p.billNo })}>{t('Pay')}</button>}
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
              <thead><tr><th>{vchTbl.sortLabel(t('Voucher'), 'voucherNo')}</th><th>{vchTbl.sortLabel(t('Type'), 'voucherType')}</th><th>{vchTbl.sortLabel(t('Date'), 'date')}</th><th>{vchTbl.sortLabel(t('Party / Head'), 'partyName')}</th><th>{t('Mode · Ref')}</th><th>{t('Narration')}</th><th className="right">{vchTbl.sortLabel(t('Amount'), 'amount')}</th><th className="center">{t('Tally')}</th></tr></thead>
              <tbody>
                {vouchers.length === 0 && <Empty colSpan={8}>{t('No vouchers in this period')}</Empty>}
                {vchTbl.pageRows.map(v => (
                  <tr key={v._id}>
                    <td className="mono strong">{v.voucherNo}</td>
                    <td><span className={`ms-badge ${v.voucherType === 'Receipt' ? 'ms-badge-green' : v.voucherType === 'Payment' ? 'ms-badge-amber' : 'ms-badge-blue'}`}>{v.voucherType}</span></td>
                    <td>{fmtDate(v.date)}</td>
                    <td className="strong">{v.partyName}</td>
                    <td className="small" style={{ textTransform: 'uppercase' }}>{v.paymentMode}{v.referenceNo ? ` · ${v.referenceNo}` : ''}</td>
                    <td className="small muted">{v.narration}</td>
                    <td className="right strong">{inr(v.amount)}</td>
                    <td className="center"><TallyBadge doc={v} onRetry={() => retry(v)} /></td>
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
    </div>
  );
}
