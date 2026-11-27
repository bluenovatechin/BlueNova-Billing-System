import React, { useState } from 'react';
import { Store as StoreIcon } from 'lucide-react';
import { api } from '../api';
import { useT } from '../prefs';
import { BUSINESS_TYPES, STATES } from '../utils/industry';
import { Field } from './ui';

/**
 * First-run store setup (also used for "Add another store").
 * Only the essentials; everything else lives in Settings.
 */
export default function SetupWizard({ onCreated, firstRun = false, onSignOut }) {
  const t = useT();
  const [form, setForm] = useState({
    name: '',
    businessType: 'pharma',
    state: 'Gujarat',
    gstin: '',
    address: '',
    phone: '',
    invoicePrefix: 'INV'
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.name.trim()) return setError('Please enter the store / business name');
    setSaving(true);
    try {
      const store = await api.createStore({ ...form, gstin: form.gstin.trim().toUpperCase() });
      onCreated(store);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const body = (
    <form onSubmit={submit}>
      {error && <div className="notice notice-error">{error}</div>}

      <div className="form-grid">
        <Field label={t('Store / Business Name *')}>
          <input className="form-input" autoFocus value={form.name} onChange={e => set('name', e.target.value)} placeholder={t('As it should appear on bills')} />
        </Field>
      </div>

      <label className="form-label">{t('What kind of store is this? *')}</label>
      <div className="choice-grid" style={{ marginBottom: '1rem' }}>
        {BUSINESS_TYPES.map(x => (
          <button type="button" key={x.id} className={`choice ${form.businessType === x.id ? 'active' : ''}`} onClick={() => set('businessType', x.id)}>
            {t(x.label)}
          </button>
        ))}
      </div>

      <div className="form-grid g3">
        <Field label={t('State *')} hint={t('Decides CGST+SGST or IGST')}>
          <select className="form-input" value={form.state} onChange={e => set('state', e.target.value)}>
            {STATES.map(s => <option key={s.code} value={s.name}>{s.name} ({s.code})</option>)}
          </select>
        </Field>
        <Field label="GSTIN" hint={t('Leave empty if not registered')}>
          <input className="form-input mono" value={form.gstin} maxLength={15} onChange={e => set('gstin', e.target.value.toUpperCase())} placeholder={t('15 characters')} />
        </Field>
        <Field label={t('Invoice Prefix')} hint={t('Bills will look like INV/2026-27/0001')}>
          <input className="form-input mono" value={form.invoicePrefix} maxLength={8} onChange={e => set('invoicePrefix', e.target.value.toUpperCase())} />
        </Field>
      </div>

      <div className="form-grid g2">
        <Field label={t('Address')}>
          <input className="form-input" value={form.address} onChange={e => set('address', e.target.value)} />
        </Field>
        <Field label={t('Phone')}>
          <input className="form-input" value={form.phone} onChange={e => set('phone', e.target.value)} />
        </Field>
      </div>

      <p className="muted small" style={{ marginBottom: '1rem' }}>
        {t('You can change all of this later in Settings (licence numbers, bank details, logo, invoice design, Tally, PINs).')}
      </p>
      <button type="submit" className="btn-action btn-blue" disabled={saving}>
        {saving ? t('Creating…') : t('Create Store & Start')}
      </button>
      {onSignOut && <button type="button" className="link-btn" style={{ marginLeft: 12 }} onClick={onSignOut}>{t('Sign out')}</button>}
    </form>
  ); if (!firstRun) return body;
  return (
    <div className="setup-wrap">
      <div className="box-card setup-card">
        <div className="box-card-header">
          <div className="box-card-title" style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <StoreIcon size={18} /> {t('Welcome to BlueNova Billing — set up your store')}
          </div>
        </div>
        <div className="box-card-body">{body}</div>
      </div>
    </div>
  );
}
