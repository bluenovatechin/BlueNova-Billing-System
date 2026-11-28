import React, { useEffect, useState } from 'react';
import { Plus, Search, Trash2, Edit2, FileText, Phone, MessageCircle } from 'lucide-react';
import { api } from '../api';
import { useT } from '../prefs';
import { useTable } from './useTable';
import ExcelTools from './ExcelTools';
import { STATES, stateByName } from '../utils/industry';
import { Modal, Field, Empty, toast, CopyButton } from './ui';
import StatementModal from './StatementModal';
import { inr } from '../utils/format';

const blank = (store) => ({ name: '', buyerId: '', area: '', gstin: '', dlNumber: '', state: store.state, phone: '', address: '', creditLimit: '', creditDays: '', openingBalance: '', customFields: {} });

export default function BuyersDirectoryScreen({ store, profile, userRole, customers, onRefresh, jump }) {
  const t = useT();
  const showDl = profile.features.customerDl;
  const [search, setSearch] = useState('');
  // Opened from the global search (Ctrl+K): show that record
  useEffect(() => { if (jump?.tab === 'buyers-stores') setSearch(jump.q); }, [jump]);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(blank(store));
  const [saving, setSaving] = useState(false);
  const [balances, setBalances] = useState({});
  const [statementOf, setStatementOf] = useState(null);

  const loadBalances = () => api.getPartyBalances(store._id, 'customer')
    .then(rows => setBalances(Object.fromEntries(rows.map(r => [r.partyId, r]))))
    .catch(() => {});
  useEffect(() => { loadBalances(); /* eslint-disable-next-line */ }, [store._id, customers]);

  const s = search.trim().toLowerCase();
  const list = customers.filter(c => !s || [c.name, c.area, c.gstin, c.phone, c.buyerId].some(x => (x || '').toLowerCase().includes(s)));

  const openNew = () => { setForm(blank(store)); setEditing('new'); };
  const openEdit = (c) => {
    setForm({
      ...blank(store), ...c, state: stateByName(c.state)?.name || c.state,
      creditLimit: c.creditLimit ? String(c.creditLimit) : '', creditDays: c.creditDays ? String(c.creditDays) : '', openingBalance: c.openingBalance ? String(c.openingBalance) : '',
      customFields: { ...(c.customFields || {}) }
    });
    setEditing(c);
  };
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const save = async (e) => {
    e?.preventDefault();
    if (!form.name.trim()) return toast.error('Name is required');
    setSaving(true);
    try {
      const payload = {
        storeId: store._id, ...form, gstin: form.gstin.trim().toUpperCase(),
        creditLimit: Number(form.creditLimit || 0), creditDays: Number(form.creditDays || 0), openingBalance: Number(form.openingBalance || 0)
      };
      delete payload._id;
      delete payload.openingPaid;
      if (editing === 'new') await api.createCustomer(payload);
      else await api.updateCustomer(editing._id, payload);
      toast.success(`${form.name} saved`);
      setEditing(null);
      onRefresh?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (c) => {
    if (!window.confirm(t('Delete {name}? Customers with bills or payments are made inactive instead (records are kept).', { name: c.name }))) return;
    try {
      const r = await api.deleteCustomer(c._id);
      toast.success(r?.deactivated ? r.message : t('Customer deleted'));
      onRefresh?.();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const tbl = useTable(list, { sortKey: 'name', pageSize: 100, get: { balance: c => balances[c._id]?.balance || 0 } });
  return (
    <div>
      <div className="toolbar">
        <div>
          <h1 className="page-title">{t('Customers')}</h1>
          <p className="page-subtitle">Saved {profile.customerLabel.toLowerCase()}s for quick billing. GSTIN decides B2B and IGST/CGST+SGST automatically.</p>
        </div>
        <div className="toolbar-group">
          <ExcelTools entity="customers" store={store} userRole={userRole} onDone={onRefresh} />
          <button className="btn-action btn-blue" onClick={openNew}><Plus size={15} /> {t('Add Customer')}</button>
        </div>
      </div>

      <div className="box-card">
        <div className="box-card-header">
          <div style={{ position: 'relative', width: 360 }}>
            <Search size={15} className="muted" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
            <input className="form-input" style={{ paddingLeft: '2rem' }} placeholder={t('Search name, area, phone, GSTIN, code')} value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <span className="small muted">{customers.length} customers</span>
        </div>
        <div className="table-responsive">
          <table className="ms-table">
            <thead>
              <tr>
                <th>{tbl.sortLabel(t('Code'), 'buyerId')}</th><th>{tbl.sortLabel(t('Name'), 'name')}</th><th>{tbl.sortLabel(t('Area'), 'area')}</th><th>{tbl.sortLabel(t('Phone'), 'phone')}</th><th>{tbl.sortLabel('GSTIN', 'gstin')}</th>{showDl && <th>{t('Drug Licence')}</th>}<th>{tbl.sortLabel(t('State'), 'state')}</th><th className="right">{tbl.sortLabel(t('Balance'), 'balance')}</th><th className="center">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {list.length === 0 && <Empty colSpan={9}>{t('No customers yet')}</Empty>}
              {tbl.pageRows.map(c => (
                <tr key={c._id} style={c.status === 'inactive' ? { opacity: 0.55 } : undefined}>
                  <td className="mono small">{c.buyerId || '—'}</td>
                  <td className="strong">{c.name}{c.status === 'inactive' && (
                    <div className="small"><span className="ms-badge ms-badge-gray">{t('Inactive')}</span>{' '}
                      <button type="button" className="link-btn" onClick={async () => { try { await api.updateCustomer(c._id, { status: 'active' }); toast.success(t('{name} is active again', { name: c.name })); onRefresh?.(); } catch (err) { toast.error(err.message); } }}>{t('Make active')}</button>
                    </div>
                  )}</td>
                  <td className="small">{c.area || '—'}</td>
                  <td className="small nowrap">{c.phone ? (
                    <span className="contact-links">
                      {c.phone}
                      <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} className="icon-link" title={t('Call')} aria-label={t('Call')} onClick={e => e.stopPropagation()}><Phone size={14} /></a>
                      {c.phone.replace(/\D/g, '').length >= 10 && (
                        <a href={`https://wa.me/91${c.phone.replace(/\D/g, '').slice(-10)}`} target="_blank" rel="noreferrer" className="icon-link wa" title="WhatsApp" aria-label="WhatsApp" onClick={e => e.stopPropagation()}><MessageCircle size={14} /></a>
                      )}
                    </span>
                  ) : '—'}</td>
                  <td className="mono small nowrap">{c.gstin ? <>{c.gstin} <CopyButton text={c.gstin} title="Copy GSTIN" /></> : <span className="muted">{t('Unregistered')}</span>}</td>
                  {showDl && <td className="small">{c.dlNumber || '—'}</td>}
                  <td className="small">{c.state}</td>
                  <td className="right nowrap">{(() => {
                    const b = balances[c._id];
                    if (!b || Math.abs(b.balance) < 0.005) return <span className="muted">—</span>;
                    const over = b.creditLimit > 0 && b.balance > b.creditLimit;
                    return (
                      <span title={b.creditLimit ? `${t('Credit limit')} ${inr(b.creditLimit, 0)}` : ''}>
                        <strong className={b.balance < 0 ? 'text-green' : (over || b.overdueAmount > 0 ? 'text-red' : '')}>{inr(Math.abs(b.balance))}</strong>
                        {b.balance < 0 && <span className="small muted"> {t('advance')}</span>}
                        {b.overdueAmount > 0 && <div className="small text-red">{t('{d}d overdue', { d: b.oldestDueDays })}</div>}
                        {over && <div className="small text-red">{t('over limit')}</div>}
                      </span>
                    );
                  })()}</td>
                  <td className="center nowrap">
                    <button className="btn-action btn-light btn-sm" title={t('Account statement')} onClick={() => setStatementOf(c)}><FileText size={12} /></button>{' '}
                    <button className="btn-action btn-light btn-sm" title={t('Edit')} onClick={() => openEdit(c)}><Edit2 size={12} /></button>{' '}
                    {userRole === 'owner' && <button className="btn-action btn-clear btn-sm" onClick={() => remove(c)}><Trash2 size={12} /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {tbl.pager}
      </div>

      {editing && (
        <Modal title={editing === 'new' ? t('Add Customer') : editing.name} onClose={() => setEditing(null)} width={640}
          footer={<>
            <button className="btn-action btn-light" onClick={() => setEditing(null)}>{t('Cancel')}</button>
            <button className="btn-action btn-blue" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>
          </>}
        >
          <form onSubmit={save}>
            <div className="form-grid g3">
              <Field label={t('Name *')} style={{ gridColumn: 'span 2' }}><input className="form-input" autoFocus value={form.name} onChange={e => set('name', e.target.value)} /></Field>
              <Field label={t('Customer code')}><input className="form-input mono" value={form.buyerId} onChange={e => set('buyerId', e.target.value)} /></Field>
              <Field label={t('Phone')}><input className="form-input" value={form.phone} onChange={e => set('phone', e.target.value)} /></Field>
              <Field label={t('Area')}><input className="form-input" value={form.area} onChange={e => set('area', e.target.value)} /></Field>
              <Field label="GSTIN" hint={t('Leave empty for unregistered')}><input className="form-input mono" maxLength={15} value={form.gstin} onChange={e => set('gstin', e.target.value.toUpperCase())} /></Field>
              <Field label={t('State *')} hint={form.gstin ? 'Taken from GSTIN' : ''}>
                <select className="form-input" value={form.state} disabled={Boolean(form.gstin)} onChange={e => set('state', e.target.value)}>
                  {STATES.map(st => <option key={st.code} value={st.name}>{st.name}</option>)}
                </select>
              </Field>
              {showDl && <Field label={t('Drug licence no(s)')} style={{ gridColumn: 'span 2' }}><input className="form-input" value={form.dlNumber} onChange={e => set('dlNumber', e.target.value)} placeholder="20B / 21B" /></Field>}
              <Field label={t('Address')} style={{ gridColumn: '1 / -1' }}><textarea className="form-input" rows={2} value={form.address} onChange={e => set('address', e.target.value)} /></Field>
              <Field label={t('Credit limit ₹')} hint={t('0 = no limit')}><input type="number" min="0" step="1" className="form-input" value={form.creditLimit} onChange={e => set('creditLimit', e.target.value)} /></Field>
              <Field label={t('Credit days')} hint={t('Due date of credit bills')}><input type="number" min="0" step="1" className="form-input" value={form.creditDays} onChange={e => set('creditDays', e.target.value)} placeholder="21" /></Field>
              {(store.customFields?.customers || []).map(cf => (
                <Field key={cf.key} label={cf.label}>
                  <input className="form-input" maxLength={100} value={form.customFields?.[cf.key] || ''} onChange={e => set('customFields', { ...(form.customFields || {}), [cf.key]: e.target.value })} />
                </Field>
              ))}
              <Field label={t('Opening balance ₹')} hint={t('Owed in your old software on day one')}><input type="number" min="0" step="0.01" className="form-input" value={form.openingBalance} onChange={e => set('openingBalance', e.target.value)} disabled={userRole !== 'owner'} /></Field>
            </div>
          </form>
        </Modal>
      )}
      {statementOf && (
        <StatementModal store={store} partyType="customer" partyId={statementOf._id} isOwner={userRole === 'owner'}
          onClose={() => setStatementOf(null)} onChanged={() => { loadBalances(); onRefresh?.(); }} />
      )}
    </div>
  );
}
