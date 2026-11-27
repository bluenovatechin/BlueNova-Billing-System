import React, { useState } from 'react';
import { Plus, Search, Trash2, Edit2 } from 'lucide-react';
import { api } from '../api';
import { useT } from '../prefs';
import { useTable } from './useTable';
import { STATES, stateByName } from '../utils/industry';
import { Modal, Field, Empty, toast } from './ui';

const blank = (store) => ({ name: '', buyerId: '', area: '', gstin: '', dlNumber: '', state: store.state, phone: '', address: '' });

export default function BuyersDirectoryScreen({ store, profile, userRole, customers, onRefresh }) {
  const t = useT();
  const showDl = profile.features.customerDl;
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(blank(store));
  const [saving, setSaving] = useState(false);

  const s = search.trim().toLowerCase();
  const list = customers.filter(c => !s || [c.name, c.area, c.gstin, c.phone, c.buyerId].some(x => (x || '').toLowerCase().includes(s)));

  const openNew = () => { setForm(blank(store)); setEditing('new'); };
  const openEdit = (c) => { setForm({ ...blank(store), ...c, state: stateByName(c.state)?.name || c.state }); setEditing(c); };
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const save = async (e) => {
    e?.preventDefault();
    if (!form.name.trim()) return toast.error('Name is required');
    setSaving(true);
    try {
      const payload = { storeId: store._id, ...form, gstin: form.gstin.trim().toUpperCase() };
      delete payload._id;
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
    if (!window.confirm(`Delete ${c.name}? Old invoices keep their copy of the details.`)) return;
    try {
      await api.deleteCustomer(c._id);
      toast.success('Customer deleted');
      onRefresh?.();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const tbl = useTable(list, { sortKey: 'name', pageSize: 100 });
  return (
    <div>
      <div className="toolbar">
        <div>
          <h1 className="page-title">{t('Customers')}</h1>
          <p className="page-subtitle">Saved {profile.customerLabel.toLowerCase()}s for quick billing. GSTIN decides B2B and IGST/CGST+SGST automatically.</p>
        </div>
        <button className="btn-action btn-blue" onClick={openNew}><Plus size={15} /> {t('Add Customer')}</button>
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
                <th>{tbl.sortLabel(t('Code'), 'buyerId')}</th><th>{tbl.sortLabel(t('Name'), 'name')}</th><th>{tbl.sortLabel(t('Area'), 'area')}</th><th>{tbl.sortLabel(t('Phone'), 'phone')}</th><th>{tbl.sortLabel('GSTIN', 'gstin')}</th>{showDl && <th>{t('Drug Licence')}</th>}<th>{tbl.sortLabel(t('State'), 'state')}</th><th>{t('Address')}</th><th className="center">{t('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {list.length === 0 && <Empty colSpan={9}>{t('No customers yet')}</Empty>}
              {tbl.pageRows.map(c => (
                <tr key={c._id}>
                  <td className="mono small">{c.buyerId || '—'}</td>
                  <td className="strong">{c.name}</td>
                  <td className="small">{c.area || '—'}</td>
                  <td className="small">{c.phone || '—'}</td>
                  <td className="mono small">{c.gstin || <span className="muted">{t('Unregistered')}</span>}</td>
                  {showDl && <td className="small">{c.dlNumber || '—'}</td>}
                  <td className="small">{c.state}</td>
                  <td className="small muted" style={{ maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.address}</td>
                  <td className="center nowrap">
                    <button className="btn-action btn-light btn-sm" onClick={() => openEdit(c)}><Edit2 size={12} /></button>{' '}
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
        <Modal title={editing === 'new' ? 'Add Customer' : `Edit ${editing.name}`} onClose={() => setEditing(null)} width={640}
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
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
