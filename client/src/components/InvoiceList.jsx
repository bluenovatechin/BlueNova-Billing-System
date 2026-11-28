import React, { useEffect, useState } from 'react';
import { RefreshCw, Download, Printer, FileDown, Edit2, Ban, FileSpreadsheet } from 'lucide-react';
import { api } from '../api';
import { useT } from '../prefs';
import { useTable } from './useTable';
import { inr, fmtDate, monthRange, downloadCsv } from '../utils/format';
import { Modal, Empty, TallyBadge, PayBadge, DateRange, toast, undoable, CopyButton, HelpLink } from './ui';

export default function InvoiceList({ store, userRole, dataVersion, onPrintInvoice, onEditInvoice, onChanged }) {
  const t = useT();
  const isOwner = userRole === 'owner';
  const canTally = userRole !== 'salesperson';
  const [invoices, setInvoices] = useState([]);
  const [range, setRange] = useState(monthRange());
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);
  const [cancelling, setCancelling] = useState(null);
  const [reason, setReason] = useState('');
  const [moneyAction, setMoneyAction] = useState('refund');

  const load = async () => {
    setLoading(true);
    try {
      setInvoices(await api.getInvoices(store._id, { ...range, search: search.trim() || undefined, status: status || undefined }));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    const t = setTimeout(load, search ? 300 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store._id, range, status, search, dataVersion]);

  const live = invoices.filter(i => !i.isCancelled);
  const total = live.reduce((s, i) => s + i.totals.grandTotal, 0);
  const pending = invoices.filter(i => i.tally?.status === 'pending').length;
  const failed = invoices.filter(i => i.tally?.status === 'failed').length;

  const retry = async (inv) => {
    try { await api.retryInvoice(inv._id); toast.success('Queued for Tally again'); load(); } catch (err) { toast.error(err.message); }
  };

  const doCancel = async () => {
    if (!reason.trim()) return toast.error(t('Enter a reason'));
    const target = cancelling;
    const why = reason.trim();
    const money = moneyAction;
    setCancelling(null);
    setReason('');
    // A few seconds to change your mind before anything is sent
    undoable(t('Cancelling {no}…', { no: target.invoiceNo }), async () => {
      try {
        const inv = await api.cancelInvoice(target._id, why, target.customerId ? money : 'refund');
        toast.success(t('{no} cancelled — stock returned', { no: inv.invoiceNo }));
        (inv.money || []).forEach(m => toast.info(m.action === 'refund'
          ? t('{amt} marked as returned to the customer ({no} cancelled)', { amt: inr(m.amount), no: m.voucherNo })
          : t("{amt} kept as the customer's advance ({no})", { amt: inr(m.amount), no: m.voucherNo })));
        const lump = Number(inv.paidAmount || 0);
        if (lump > 0.005) toast.info(t("{amt} from earlier receipts is now the customer's advance", { amt: inr(lump) }));
        load();
        onChanged?.();
      } catch (err) {
        toast.error(err.message);
      }
    });
  };

  const exportCsv = () => downloadCsv(`Sales-Register-${range.from || 'all'}-${range.to || ''}.csv`,
    ['Invoice', 'Date', 'Customer', 'GSTIN', 'State', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total', 'Payment', 'Status'],
    invoices.map(i => [i.invoiceNo, new Date(i.date).toLocaleDateString('en-IN'), i.customerName, i.customerGstin, i.customerState, i.totals.taxable, i.totals.cgst, i.totals.sgst, i.totals.igst, i.totals.grandTotal, i.paymentMode, i.isCancelled ? 'CANCELLED' : i.paymentStatus]));
  const tbl = useTable(invoices, { pageSize: 50, get: { invoice: r => r.invoiceNo, date: r => r.date, customer: r => r.customerName, mode: r => r.paymentMode, amount: r => r.totals.grandTotal, payment: r => r.paymentStatus, tally: r => r.tally?.status } });
  return (
    <div>
      <div className="toolbar">
        <div>
          <h1 className="page-title">{t('Invoices History')}</h1>
          <p className="page-subtitle">{t('Reprint, edit or cancel bills and watch Tally sync')} · <HelpLink guide="files">{t('Which file should I download?')}</HelpLink></p>
        </div>
        <div className="toolbar-group">
          {canTally && (
            <button className="btn-action btn-light" title={t('Sales Tax Register (Datewise) for the dates shown — ready to print or give to your CA')}
              onClick={() => api.downloadRegister('sales', store._id, range).catch(err => toast.error(err.message))}>
              <FileSpreadsheet size={14} /> {t('Sales register (Excel)')}
            </button>
          )}
          <button className="btn-action btn-light" onClick={exportCsv} disabled={!invoices.length}><Download size={14} /> CSV</button>
          {canTally && (
            <button className="btn-action btn-light" disabled={!live.length} onClick={() => api.downloadBulkXml(store._id, { ...range, status: ['pending', 'synced', 'failed'].includes(status) ? status : undefined }).catch(err => toast.error(err.message))}>
              <FileDown size={14} /> {t('Tally XML (all shown)')}
            </button>
          )}
          <button className="btn-action btn-blue" onClick={load}><RefreshCw size={14} /> {t('Refresh')}</button>
        </div>
      </div>

      <div className="box-card" style={{ padding: '0.85rem 1.25rem' }}>
        <div className="toolbar-group">
          <input className="form-input" style={{ width: 260 }} placeholder={t('Invoice no, customer, phone, GSTIN')} value={search} onChange={e => setSearch(e.target.value)} />
          <DateRange from={range.from} to={range.to} onChange={setRange} />
          <button className="btn-action btn-light btn-sm" onClick={() => setRange(monthRange())}>{t('This month')}</button>
          <button className="btn-action btn-light btn-sm" onClick={() => setRange({ from: '', to: '' })}>{t('All')}</button>
          <select className="form-input" style={{ width: 170 }} value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">{t('All bills')}</option>
            <option value="pending">Tally: pending ({pending})</option>
            <option value="failed">Tally: failed ({failed})</option>
            <option value="synced">{t('Tally: synced')}</option>
            <option value="cancelled">{t('Cancelled')}</option>
          </select>
          <span className="small muted">{live.length} bills · {inr(total)}</span>
        </div>
      </div>

      <div className="box-card">
        <div className="table-responsive">
          <table className="ms-table">
            <thead>
              <tr>
                <th>{tbl.sortLabel(t('Invoice'), 'invoice')}</th><th>{tbl.sortLabel(t('Date'), 'date')}</th><th>{tbl.sortLabel(t('Customer'), 'customer')}</th><th>{tbl.sortLabel(t('Mode'), 'mode')}</th><th className="right">{tbl.sortLabel(t('Amount'), 'amount')}</th>
                <th className="center">{tbl.sortLabel(t('Payment'), 'payment')}</th><th className="center">{tbl.sortLabel(t('Tally'), 'tally')}</th><th className="right">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {!loading && invoices.length === 0 && <Empty colSpan={8}>{t('No invoices match')}</Empty>}
              {tbl.pageRows.map(inv => (
                <tr key={inv._id} style={inv.isCancelled ? { opacity: 0.6 } : undefined}>
                  <td className="mono strong">
                    {inv.invoiceNo} <CopyButton text={inv.invoiceNo} title="Copy bill number" />
                    {inv.isCancelled && <div className="small text-red">CANCELLED · {inv.cancelReason}</div>}
                    {inv.updatedBy && !inv.isCancelled && <div className="small muted">{t('edited')}</div>}
                  </td>
                  <td>{fmtDate(inv.date)}</td>
                  <td>
                    <div className="strong">{inv.customerName}</div>
                    <div className="small muted">{[inv.customerGstin, inv.customerPhone].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td><span className="ms-badge ms-badge-gray" style={{ textTransform: 'uppercase' }}>{inv.paymentMode}</span></td>
                  <td className="right strong">{inr(inv.totals.grandTotal)}</td>
                  <td className="center">{inv.isCancelled ? '—' : <PayBadge status={inv.paymentStatus} />}</td>
                  <td className="center"><TallyBadge doc={inv} onRetry={canTally ? () => retry(inv) : undefined} /></td>
                  <td className="right nowrap">
                    <button className="btn-action btn-blue btn-sm" onClick={() => onPrintInvoice(inv)} title={t('Print')}><Printer size={13} /></button>{' '}
                    {isOwner && !inv.isCancelled && !(inv.creditedAmount > 0) && (
                      <><button className="btn-action btn-light btn-sm" onClick={() => onEditInvoice(inv)} title={t('Edit')}><Edit2 size={13} /></button>{' '}</>
                    )}
                    {isOwner && !inv.isCancelled && !(inv.creditedAmount > 0) && (
                      <><button className="btn-action btn-clear btn-sm" onClick={() => { setCancelling(inv); setReason(''); setMoneyAction('refund'); }} title={t('Cancel bill')}><Ban size={13} /></button>{' '}</>
                    )}
                    {canTally && <button className="btn-action btn-light btn-sm" onClick={() => api.downloadInvoiceXml(inv._id, inv.invoiceNo).catch(err => toast.error(err.message))} title={t('Tally XML')}><Download size={13} /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {tbl.pager}
      </div>

      {cancelling && (
        <Modal title={`Cancel invoice ${cancelling.invoiceNo}?`} onClose={() => setCancelling(null)} width={480}
          footer={<>
            <button className="btn-action btn-light" onClick={() => setCancelling(null)}>{t('Keep invoice')}</button>
            <button className="btn-action btn-danger" onClick={doCancel}>{t('Cancel invoice')}</button>
          </>}
        >
          <p className="small" style={{ marginBottom: '0.75rem' }}>
            The number {cancelling.invoiceNo} stays used (GST rules), all items go back into stock, and
            {cancelling.tally?.status === 'synced' ? ' the voucher will be cancelled in Tally.' : ' nothing is sent to Tally.'}
            {' '}If the goods were already delivered and accepted, record a Sales Return instead.
          </p>
          <label className="form-label">{t('Reason *')}</label>
          <input className="form-input" autoFocus value={reason} onChange={e => setReason(e.target.value)} placeholder={t('e.g. Wrong customer selected')} />
          {Number(cancelling.paidAmount || 0) > 0.005 && (
            <div className="notice" style={{ display: 'block', marginTop: '0.75rem' }}>
              <div className="strong" style={{ marginBottom: 6 }}>{t('{amt} was received on this bill. What happened to the money?', { amt: inr(cancelling.paidAmount) })}</div>
              <label className="check-row" style={{ margin: '0.2rem 0' }}>
                <input type="radio" name="money" checked={moneyAction === 'refund' || !cancelling.customerId} onChange={() => setMoneyAction('refund')} />
                <span>{t('Returned to the customer (the receipt is cancelled too)')}</span>
              </label>
              <label className="check-row" style={{ margin: '0.2rem 0', opacity: cancelling.customerId ? 1 : 0.5 }}>
                <input type="radio" name="money" disabled={!cancelling.customerId} checked={moneyAction === 'advance' && Boolean(cancelling.customerId)} onChange={() => setMoneyAction('advance')} />
                <span>{t("Keep it as the customer's advance (for their next bill)")}{!cancelling.customerId ? ` — ${t('only for a saved customer')}` : ''}</span>
              </label>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
