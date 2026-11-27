import React, { useEffect, useState } from 'react';
import { Plus, Search, Trash2, Edit2, FileText } from 'lucide-react';
import { api } from '../api';
import { STATES, stateByName } from '../utils/industry';
import { Modal, Field, Empty, toast, CopyButton } from './ui';
import { useT } from '../prefs';
import { useTable } from './useTable';
import ExcelTools from './ExcelTools';
import StatementModal from './StatementModal';
import { inr } from '../utils/format';

const blank = (store) => ({ name: '', supplierCode: '', contactPerson: '', phone: '', email: '', gstin: '', state: store.state, address: '', dlNumber: '', fssaiNo: '', paymentTermsDays: 30, openingBalance: '' });

export default function SuppliersScreen({ store, profile, userRole, dataVersion, jump }) {
  const t = useT();
  const isOwner = userRole === 'owner';
  const [suppliers, setSuppliers] = useState([]);
  const [search, setSearch] = useState('');
  // Opened from the global search (Ctrl+K): show that record
  useEffect(() => { if (jump?.tab === 'suppliers') setSearch(jump.q); }, [jump]);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(blank(store));
  const [saving, setSaving] = useState(false);

  const [balances, setBalances] = useState({});
  const [statementOf, setStatementOf] = useState(null);
  const load = () => {
    api.getSuppliers(store._id).then(setSuppliers).catch(err => toast.error(err.message));
    api.getPartyBalances(store._id, 'supplier').then(rows => setBalances(Object.fromEntries(rows.map(r => [r.partyId, r])))).catch(() => {});
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [store._id, dataVersion]);

  const s = search.trim().toLowerCase();
  const list = suppliers.filter(x => !s || [x.name, x.gstin, x.phone, x.supplierCode, x.contactPerson].some(v => (v || '').toLowerCase().includes(s)));
  const tbl = useTable(list, { sortKey: 'name', pageSize: 100, get: { balance: x => balances[x._id]?.balance || 0 } });

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const openNew = () => { setForm(blank(store)); setEditing('new'); };
  const openEdit = (x) => { setForm({ ...blank(store), ...x, state: stateByName(x.state)?.name || x.state || store.state, openingBalance: x.openingBalance ? String(x.openingBalance) : '' }); setEditing(x); };

  const save = async (e) => {
    e?.preventDefault();
    if (!form.name.trim()) return toast.error(t('Name is required'));
    setSaving(true);
    try {
      const payload = { storeId: store._id, ...form, gstin: form.gstin.trim().toUpperCase(), openingBalance: Number(form.openingBalance || 0) };
      delete payload._id;
      delete payload.openingPaid;
      if (editing === 'new') await api.createSupplier(payload);
      else await api.updateSupplier(editing._id, payload);
      toast.success(t('{name} saved', { name: form.name }));
      setEditing(null);
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (x) => {
    if (!window.confirm(t('Delete {name}? Suppliers with purchase bills are made inactive instead.', { name: x.name }))) return;
    try {
      const res = await api.deleteSupplier(x._id);
      toast.success(res.message);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div>
      <div className="toolbar">
        <div>
          <h1 className="page-title">{t('Suppliers')}</h1>
          <p className="page-subtitle">{t('Companies and distributors you buy from. Their GSTIN and drug licence are used on purchase bills.')}</p>
        </div>
        <div className="toolbar-group">
          <ExcelTools entity="suppliers" store={store} userRole={userRole} onDone={load} />
          {isOwner && <button className="btn-action btn-blue" onClick={openNew}><Plus size={15} /> {t('Add Supplier')}</button>}
        </div>
      </div>

      <div className="box-card">
        <div className="box-card-header">
          <div style={{ position: 'relative', width: 360 }}>
            <Search size={15} className="muted" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
            <input className="form-input" style={{ paddingLeft: '2rem' }} placeholder={t('Search name, GSTIN, phone, code')} value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <span className="small muted">{t('{n} suppliers', { n: suppliers.length })}</span>
        </div>
        <div className="table-responsive">
          <table className="ms-table">
            <thead>
              <tr>
                <th>{tbl.sortLabel(t('Code'), 'supplierCode')}</th>
                <th>{tbl.sortLabel(t('Name'), 'name')}</th>
                <th>{t('Contact')}</th>
                <th>{tbl.sortLabel('GSTIN', 'gstin')}</th>
                {profile.features.drugLicense && <th>{t('Drug Licence')}</th>}
                <th>{tbl.sortLabel(t('State'), 'state')}</th>
                <th className="right">{tbl.sortLabel(t('Payment days'), 'paymentTermsDays')}</th>
                <th className="right">{tbl.sortLabel(t('Payable'), 'balance')}</th>
                <th className="center">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {list.length === 0 && <Empty colSpan={9}>{t('No suppliers yet. They are also added automatically when you save a purchase bill.')}</Empty>}
              {tbl.pageRows.map(x => (
                <tr key={x._id} style={x.status === 'inactive' ? { opacity: 0.55 } : undefined}>
                  <td className="mono small">{x.supplierCode || '—'}</td>
                  <td className="strong">{x.name}{x.address && <div className="small muted">{x.address}</div>}</td>
                  <td className="small">{[x.contactPerson, x.phone].filter(Boolean).join(' · ') || '—'}</td>
                  <td className="mono small nowrap">{x.gstin ? <>{x.gstin} <CopyButton text={x.gstin} title="Copy GSTIN" /></> : <span className="muted">{t('Unregistered')}</span>}</td>
                  {profile.features.drugLicense && <td className="small">{x.dlNumber || <span className="text-amber">{t('missing')}</span>}</td>}
                  <td className="small">{x.state}</td>
                  <td className="right">{x.paymentTermsDays}</td>
                  <td className="right nowrap">{(() => {
                    const b = balances[x._id];
                    if (!b || Math.abs(b.balance) < 0.005) return <span className="muted">—</span>;
                    return <><strong className={b.balance < 0 ? 'text-green' : 'text-amber'}>{inr(Math.abs(b.balance))}</strong>{b.balance < 0 && <span className="small muted"> {t('advance')}</span>}</>;
                  })()}</td>
                  <td className="center nowrap">
                    <button className="btn-action btn-light btn-sm" title={t('Account statement')} onClick={() => setStatementOf(x)}><FileText size={12} /></button>{' '}
                    {isOwner && <><button className="btn-action btn-light btn-sm" onClick={() => openEdit(x)}><Edit2 size={12} /></button>{' '}
                      <button className="btn-action btn-clear btn-sm" onClick={() => remove(x)}><Trash2 size={12} /></button></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {tbl.pager}
      </div>

      {editing && (
        <Modal title={editing === 'new' ? t('Add Supplier') : editing.name} onClose={() => setEditing(null)} width={680}
          footer={<>
            <button className="btn-action btn-light" onClick={() => setEditing(null)}>{t('Cancel')}</button>
            <button className="btn-action btn-blue" disabled={saving} onClick={save}>{saving ? t('Saving…') : t('Save')}</button>
          </>}
        >
          <form onSubmit={save}>
            <div className="form-grid g3">
              <Field label={`${t('Name')} *`} style={{ gridColumn: 'span 2' }}><input className="form-input" autoFocus value={form.name} onChange={e => set('name', e.target.value)} /></Field>
              <Field label={t('Supplier code')}><input className="form-input mono" value={form.supplierCode} onChange={e => set('supplierCode', e.target.value)} /></Field>
              <Field label={t('Contact person')}><input className="form-input" value={form.contactPerson} onChange={e => set('contactPerson', e.target.value)} /></Field>
              <Field label={t('Phone')}><input className="form-input" value={form.phone} onChange={e => set('phone', e.target.value)} /></Field>
              <Field label={t('Email')}><input className="form-input" value={form.email} onChange={e => set('email', e.target.value)} /></Field>
              <Field label="GSTIN" hint={t('Needed to claim ITC')}><input className="form-input mono" maxLength={15} value={form.gstin} onChange={e => set('gstin', e.target.value.toUpperCase())} /></Field>
              <Field label={`${t('State')} *`}>
                <select className="form-input" value={form.state} disabled={Boolean(form.gstin)} onChange={e => set('state', e.target.value)}>
                  {STATES.map(st => <option key={st.code} value={st.name}>{st.name}</option>)}
                </select>
              </Field>
              <Field label={t('Payment days')}><input type="number" min="0" className="form-input" value={form.paymentTermsDays} onChange={e => set('paymentTermsDays', e.target.value)} /></Field>
              {profile.features.drugLicense && <Field label={t('Drug licence no(s)')} style={{ gridColumn: 'span 2' }}><input className="form-input" value={form.dlNumber} onChange={e => set('dlNumber', e.target.value)} placeholder="20B / 21B" /></Field>}
              <Field label={t('FSSAI licence')}><input className="form-input" value={form.fssaiNo} onChange={e => set('fssaiNo', e.target.value)} /></Field>
              <Field label={t('Address')} style={{ gridColumn: '1 / -1' }}><textarea className="form-input" rows={2} value={form.address} onChange={e => set('address', e.target.value)} /></Field>
              <Field label={t('Opening balance ₹')} hint={t('Owed to them in your old software on day one')}><input type="number" min="0" step="0.01" className="form-input" value={form.openingBalance} onChange={e => set('openingBalance', e.target.value)} /></Field>
            </div>
          </form>
        </Modal>
      )}
      {statementOf && (
        <StatementModal store={store} partyType="supplier" partyId={statementOf._id} isOwner={isOwner}
          onClose={() => setStatementOf(null)} onChanged={load} />
      )}
    </div>
  );
}
