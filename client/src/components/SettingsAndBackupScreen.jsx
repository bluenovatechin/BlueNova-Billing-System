import React, { useEffect, useState } from 'react';
import { Save, Key, Download, Upload, Lock, Users, History, Trash2, Palette, Image as ImageIcon, HardDrive, Copy, AlertTriangle } from 'lucide-react';
import { api, session } from '../api';
import { useT } from '../prefs';
import { BUSINESS_TYPES, STATES, stateByName, getProfile } from '../utils/industry';
import { fmtDateTime } from '../utils/format';
import { Field, Empty, toast } from './ui';

const TABS = ['Store Details', 'Invoice Design', 'Tally & CA', 'Security & Staff', 'Backup & Audit Log'];

function storeForm(store) {
  return {
    name: store.name || '', address: store.address || '', state: stateByName(store.state)?.name || store.state || '', gstin: store.gstin || '',
    panNo: store.panNo || '', phone: store.phone || '', email: store.email || '', jurisdiction: store.jurisdiction || '',
    dlNo20B: store.dlNo20B || '', dlNo21B: store.dlNo21B || '', fssaiNo: store.fssaiNo || '',
    pharmacistName: store.pharmacistName || '', pharmacistRegNo: store.pharmacistRegNo || '',
    bankName: store.bankName || '', bankBranch: store.bankBranch || '', bankAccountNo: store.bankAccountNo || '', bankIfsc: store.bankIfsc || '', upiId: store.upiId || '',
    businessType: store.businessType || 'general', invoicePrefix: store.invoicePrefix || 'INV', allowNegativeStock: Boolean(store.allowNegativeStock),
    printFormat: store.printFormat || 'standard_a4', tallyCompanyName: store.tallyCompanyName || '', tallyMode: store.tallyMode || 'item',
    logoUrl: store.logoUrl || '', themeColor: store.themeColor || '#2563eb', themeMode: store.themeMode || 'light',
    invoiceConfig: {
      accentColor: '#0f172a', headerBgColor: '#f8fafc', tagline: '', footerNote: 'Thank you for your business!', termsText: 'Goods once sold will not be taken back.',
      showLogo: true, showGstTable: true, showAmountInWords: true, showSignature: true, showLicenseNumbers: true,
      ...(store.invoiceConfig || {})
    }
  };
}

export default function SettingsAndBackupScreen({ store, userRole, onStoreUpdated, onRoleChanged, dataVersion }) {
  const t = useT();
  const isOwner = userRole === 'owner';
  const [tab, setTab] = useState(isOwner ? 'Store Details' : 'Tally & CA');
  const [form, setForm] = useState(storeForm(store));
  const [ledgerMap, setLedgerMap] = useState(null);
  const [saving, setSaving] = useState(false);
  const [pins, setPins] = useState({ owner: '', ca: '' });
  const [pinStatus, setPinStatus] = useState({});
  const [staff, setStaff] = useState([]);
  const [newStaff, setNewStaff] = useState({ name: '', role: 'salesperson' });
  const [ca, setCa] = useState(null);
  const [caForm, setCaForm] = useState({ name: '', email: '' });
  const [token, setToken] = useState('');
  const [audit, setAudit] = useState([]);
  const [backups, setBackups] = useState({ dir: '', files: [] });
  const [info, setInfo] = useState(null);

  const newProfile = getProfile(form.businessType);
  const profileChanged = form.businessType !== store.businessType;

  useEffect(() => { setForm(storeForm(store)); }, [store]);

  useEffect(() => {
    api.getLedgerMap(store._id).then(setLedgerMap).catch(() => {});
    api.getPinStatus(store._id).then(setPinStatus).catch(() => {});
    api.getStaffUsers(store._id).then(setStaff).catch(() => {});
    api.getCAs(store._id).then(list => { setCa(list[0] || null); if (list[0]) setCaForm({ name: list[0].name, email: list[0].email }); }).catch(() => {});
    api.getAuditLogs(store._id).then(setAudit).catch(() => {});
    api.listBackups(store._id).then(setBackups).catch(() => {});
    api.getSystemInfo().then(setInfo).catch(() => {});
  }, [store._id, dataVersion]);

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const setCfg = (k, v) => setForm(f => ({ ...f, invoiceConfig: { ...f.invoiceConfig, [k]: v } }));

  const saveStore = async (e) => {
    e?.preventDefault();
    if (profileChanged && !window.confirm(`Change store type to "${t(newProfile.label)}"?\n\nScreens, item fields, bill columns, print layout and reports will switch to this industry. Existing bills and items are not changed.`)) return;
    setSaving(true);
    try {
      const payload = { ...form, gstin: form.gstin.trim().toUpperCase() };
      if (profileChanged && form.printFormat === store.printFormat) payload.printFormat = newProfile.defaults.printFormat;
      const updated = await api.updateStore(store._id, payload);
      onStoreUpdated(updated);
      toast.success(profileChanged ? `Saved — the app now works as ${t(newProfile.label)}` : 'Settings saved');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const saveLedgers = async () => {
    setSaving(true);
    try {
      if (isOwner) {
        const updated = await api.updateStore(store._id, { tallyCompanyName: form.tallyCompanyName, tallyMode: form.tallyMode });
        onStoreUpdated(updated);
      }
      setLedgerMap(await api.updateLedgerMap(store._id, ledgerMap));
      toast.success('Tally settings saved');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const issueToken = async () => {
    if (ca && !window.confirm('Issue a new token? The agent using the old token will stop syncing until you update its .env file.')) return;
    try {
      const res = await api.issueAgentToken({ storeId: store._id, name: caForm.name || 'Store CA', email: caForm.email || undefined });
      setToken(res.rawToken);
      setCa(res.ca);
      toast.success('New agent token created');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const savePins = async () => {
    const body = { storeId: store._id };
    if (pins.owner !== '') body.ownerPin = pins.owner;
    if (pins.ca !== '') body.caPin = pins.ca;
    if (!('ownerPin' in body) && !('caPin' in body)) return toast.error('Enter a PIN to set');
    try {
      await api.setPins(body);
      // Stay signed in as Owner with the new PIN
      if (body.ownerPin) {
        const res = await api.startSession({ storeId: store._id, role: 'owner', pin: body.ownerPin, name: session.name || 'Owner' });
        session.set({ role: res.role, name: res.name, token: res.token });
        onRoleChanged({ role: res.role, name: res.name });
      }
      setPins({ owner: '', ca: '' });
      setPinStatus(await api.getPinStatus(store._id));
      toast.success('PIN saved. Salesmen can no longer switch to Owner/CA without it.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const clearPin = async (role) => {
    if (!window.confirm(`Remove the ${role === 'owner' ? 'Owner' : 'CA'} PIN?`)) return;
    try {
      await api.setPins({ storeId: store._id, [role === 'owner' ? 'ownerPin' : 'caPin']: '' });
      setPinStatus(await api.getPinStatus(store._id));
      toast.success('PIN removed');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const restore = async (file) => {
    try {
      const json = JSON.parse(await file.text());
      if (!json.store) throw new Error('This is not a BlueNova backup file');
      const typed = window.prompt(`Restore "${json.store.name}" from ${new Date(json.exportedAt).toLocaleString()}?\n\nThis REPLACES all current data of that store (a safety copy is saved first).\nType the store name to confirm:`);
      if (typed === null) return;
      if (typed.trim().toLowerCase() !== json.store.name.trim().toLowerCase()) throw new Error('Store name did not match — nothing was restored');
      const res = await api.restoreBackup(json);
      toast.success(`Restored ${res.restoredProducts} items and ${res.restoredInvoices} invoices. Reloading…`);
      setTimeout(() => window.location.reload(), 1500);
    } catch (err) {
      toast.error(`Restore failed: ${err.message}`);
    }
  };

  const tabs = isOwner ? TABS : ['Tally & CA', 'Backup & Audit Log'];
  const disabled = !isOwner;

  return (
    <div>
      <h1 className="page-title">Settings & Backup</h1>
      <p className="page-subtitle">{store.name}{!isOwner && ' · read-only for your role (Tally ledger names can be edited)'}</p>

      <div className="tabs">
        {tabs.map(x => <button key={x} className={`btn-action ${tab === x ? 'btn-blue' : 'btn-light'}`} onClick={() => setTab(x)}>{t(x)}</button>)}
      </div>

      {tab === 'Store Details' && (
        <form onSubmit={saveStore}>
          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title">Business & GST</div></div>
            <div className="box-card-body">
              <div className="form-grid g3">
                <Field label={t('Store / business name *')} style={{ gridColumn: 'span 2' }}><input className="form-input" disabled={disabled} value={form.name} onChange={e => set('name', e.target.value)} /></Field>
                <Field label="GSTIN" hint={t('Sets the state automatically')}><input className="form-input mono" maxLength={15} disabled={disabled} value={form.gstin} onChange={e => set('gstin', e.target.value.toUpperCase())} /></Field>
                <Field label={t('Address')} style={{ gridColumn: 'span 2' }}><input className="form-input" disabled={disabled} value={form.address} onChange={e => set('address', e.target.value)} /></Field>
                <Field label={t('State')}>
                  <select className="form-input" disabled={disabled || Boolean(form.gstin)} value={form.state} onChange={e => set('state', e.target.value)}>
                    {STATES.map(s => <option key={s.code} value={s.name}>{s.name} ({s.code})</option>)}
                  </select>
                </Field>
                <Field label="PAN"><input className="form-input mono" disabled={disabled} value={form.panNo} onChange={e => set('panNo', e.target.value.toUpperCase())} /></Field>
                <Field label={t('Phone')}><input className="form-input" disabled={disabled} value={form.phone} onChange={e => set('phone', e.target.value)} /></Field>
                <Field label={t('Email')}><input className="form-input" disabled={disabled} value={form.email} onChange={e => set('email', e.target.value)} /></Field>
                <Field label={t('Jurisdiction line')} style={{ gridColumn: 'span 2' }}><input className="form-input" disabled={disabled} value={form.jurisdiction} onChange={e => set('jurisdiction', e.target.value)} placeholder={t('e.g. Subject to Ahmedabad jurisdiction')} /></Field>
                <Field label={t('Invoice prefix')} hint={t('Can only change at the start of a financial year')}><input className="form-input mono" maxLength={8} disabled={disabled} value={form.invoicePrefix} onChange={e => set('invoicePrefix', e.target.value.toUpperCase())} /></Field>
              </div>
            </div>
          </div>

          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title">Store type & billing rules</div></div>
            <div className="box-card-body">
              <label className="form-label">{t('Industry (changes screens, item fields, bill columns, print layout and reports)')}</label>
              <div className="choice-grid" style={{ marginBottom: '0.85rem' }}>
                {BUSINESS_TYPES.map(x => (
                  <button type="button" key={x.id} disabled={disabled} className={`choice ${form.businessType === x.id ? 'active' : ''}`} onClick={() => set('businessType', x.id)}>{t(x.label)}</button>
                ))}
              </div>
              {profileChanged && (
                <div className="notice notice-warn">
                  <AlertTriangle size={16} />
                  <div>After saving: items screen becomes “{t(newProfile.itemsMenuLabel)}”, bills show {[newProfile.features.batch && 'batch/expiry', newProfile.features.variants && 'size/colour', newProfile.features.serial && 'serial/IMEI', newProfile.features.warranty && 'warranty'].filter(Boolean).join(', ') || 'simple item columns'}, default GST {newProfile.defaults.gstRate}%, print layout {newProfile.defaults.printFormat.replace('_', ' ')}.</div>
                </div>
              )}
              <div className="form-grid g3">
                <Field label={t('Default print layout')}>
                  <select className="form-input" disabled={disabled} value={form.printFormat} onChange={e => set('printFormat', e.target.value)}>
                    {newProfile.features.drugLicense && <option value="pharma_a4">{t('Pharma A4 (Form 20-B/21-B)')}</option>}
                    <option value="standard_a4">{t('GST invoice A4')}</option>
                    <option value="thermal_80mm">{t('Thermal receipt 80mm')}</option>
                  </select>
                </Field>
                <Field label={t('When stock is not enough')}>
                  <select className="form-input" disabled={disabled} value={form.allowNegativeStock ? 'allow' : 'block'} onChange={e => set('allowNegativeStock', e.target.value === 'allow')}>
                    <option value="block">{t('Block the bill (recommended)')}</option>
                    <option value="allow">{t('Allow — stock goes negative')}</option>
                  </select>
                </Field>
              </div>
            </div>
          </div>

          {(newProfile.features.drugLicense || newProfile.features.fssai || newProfile.features.pharmacist) && (
            <div className="box-card">
              <div className="box-card-header"><div className="box-card-title">{t('Licences (printed on bills)')}</div></div>
              <div className="box-card-body">
                <div className="form-grid g4">
                  {newProfile.features.drugLicense && <Field label={t('Drug licence 20-B')}><input className="form-input" disabled={disabled} value={form.dlNo20B} onChange={e => set('dlNo20B', e.target.value)} /></Field>}
                  {newProfile.features.drugLicense && <Field label={t('Drug licence 21-B')}><input className="form-input" disabled={disabled} value={form.dlNo21B} onChange={e => set('dlNo21B', e.target.value)} /></Field>}
                  <Field label={t('FSSAI licence')}><input className="form-input" disabled={disabled} value={form.fssaiNo} onChange={e => set('fssaiNo', e.target.value)} /></Field>
                  {newProfile.features.pharmacist && <Field label={t('Registered pharmacist')}><input className="form-input" disabled={disabled} value={form.pharmacistName} onChange={e => set('pharmacistName', e.target.value)} /></Field>}
                  {newProfile.features.pharmacist && <Field label={t('Pharmacist reg. no')}><input className="form-input" disabled={disabled} value={form.pharmacistRegNo} onChange={e => set('pharmacistRegNo', e.target.value)} /></Field>}
                </div>
              </div>
            </div>
          )}

          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title">Bank & UPI (printed on A4 bills)</div></div>
            <div className="box-card-body">
              <div className="form-grid g5">
                <Field label={t('Bank name')}><input className="form-input" disabled={disabled} value={form.bankName} onChange={e => set('bankName', e.target.value)} /></Field>
                <Field label={t('Branch')}><input className="form-input" disabled={disabled} value={form.bankBranch} onChange={e => set('bankBranch', e.target.value)} /></Field>
                <Field label={t('Account no')}><input className="form-input mono" disabled={disabled} value={form.bankAccountNo} onChange={e => set('bankAccountNo', e.target.value)} /></Field>
                <Field label="IFSC"><input className="form-input mono" disabled={disabled} value={form.bankIfsc} onChange={e => set('bankIfsc', e.target.value.toUpperCase())} /></Field>
                <Field label={t('UPI ID')}><input className="form-input" disabled={disabled} value={form.upiId} onChange={e => set('upiId', e.target.value)} /></Field>
              </div>
            </div>
          </div>

          {isOwner && <button type="submit" className="btn-action btn-blue" disabled={saving}><Save size={14} /> {saving ? 'Saving…' : 'Save Store Settings'}</button>}
        </form>
      )}

      {tab === 'Invoice Design' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.1fr', gap: '1.25rem', alignItems: 'start' }}>
          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title"><Palette size={15} style={{ verticalAlign: 'middle' }} /> Logo, colours & invoice text</div></div>
            <div className="box-card-body">
              <Field label={t('Logo (PNG / JPG, under 1 MB)')}>
                <div className="toolbar-group">
                  {form.logoUrl && <img src={form.logoUrl} alt="" style={{ width: 52, height: 52, objectFit: 'contain', border: '1px solid var(--border-subtle)', borderRadius: 8, background: '#fff' }} />}
                  <label className="btn-action btn-light" style={{ cursor: 'pointer' }}>
                    <ImageIcon size={14} /> {form.logoUrl ? 'Change' : 'Upload'}
                    <input type="file" accept="image/*" style={{ display: 'none' }} onChange={e => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      if (file.size > 1024 * 1024) return toast.error('Please choose an image under 1 MB');
                      const reader = new FileReader();
                      reader.onload = () => set('logoUrl', String(reader.result || ''));
                      reader.readAsDataURL(file);
                    }} />
                  </label>
                  {form.logoUrl && <button type="button" className="btn-action btn-clear" onClick={() => set('logoUrl', '')}>{t('Remove')}</button>}
                </div>
              </Field>
              <div className="form-grid g4" style={{ marginTop: '0.85rem' }}>
                <Field label={t('App colour')}><input type="color" className="form-input" style={{ height: 38, padding: 2 }} value={form.themeColor} onChange={e => set('themeColor', e.target.value)} /></Field>
                <Field label={t('Default theme')}>
                  <select className="form-input" value={form.themeMode} onChange={e => set('themeMode', e.target.value)}>
                    <option value="light">{t('Light')}</option>
                    <option value="dark">{t('Dark')}</option>
                  </select>
                </Field>
                <Field label={t('Invoice accent')}><input type="color" className="form-input" style={{ height: 38, padding: 2 }} value={form.invoiceConfig.accentColor} onChange={e => setCfg('accentColor', e.target.value)} /></Field>
                <Field label={t('Header tint')}><input type="color" className="form-input" style={{ height: 38, padding: 2 }} value={form.invoiceConfig.headerBgColor} onChange={e => setCfg('headerBgColor', e.target.value)} /></Field>
              </div>
              <div className="form-grid">
                <Field label={t('Tagline under store name')}><input className="form-input" value={form.invoiceConfig.tagline} onChange={e => setCfg('tagline', e.target.value)} /></Field>
                <Field label={t('Footer note')}><input className="form-input" value={form.invoiceConfig.footerNote} onChange={e => setCfg('footerNote', e.target.value)} /></Field>
                <Field label="Terms & conditions"><input className="form-input" value={form.invoiceConfig.termsText} onChange={e => setCfg('termsText', e.target.value)} /></Field>
              </div>
              <div className="form-grid g2" style={{ fontSize: '0.82rem' }}>
                {[['showLogo', 'Show logo'], ['showLicenseNumbers', 'Show licence numbers'], ['showGstTable', 'Show GST rate table'], ['showAmountInWords', 'Show amount in words'], ['showSignature', 'Show authorised signatory']].map(([k, l]) => (
                  <label key={k} style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
                    <input type="checkbox" checked={form.invoiceConfig[k] !== false} onChange={e => setCfg(k, e.target.checked)} /> {l}
                  </label>
                ))}
              </div>
              <p className="small muted" style={{ marginBottom: '0.75rem' }}>{t('Light / dark from the top bar is remembered per computer and overrides the default.')}</p>
              <button className="btn-action btn-blue" disabled={saving} onClick={saveStore}><Save size={14} /> {t('Save design')}</button>
            </div>
          </div>

          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title">{t('Preview')}</div></div>
            <div className="box-card-body" style={{ background: '#fff', color: '#0f172a' }}>
              <div style={{ border: `2px solid ${form.invoiceConfig.accentColor}`, borderRadius: 6, overflow: 'hidden', fontSize: '0.76rem' }}>
                <div style={{ background: form.invoiceConfig.headerBgColor, padding: '0.75rem', borderBottom: `2px solid ${form.invoiceConfig.accentColor}`, display: 'flex', justifyContent: 'space-between' }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    {form.invoiceConfig.showLogo && form.logoUrl && <img src={form.logoUrl} alt="" style={{ width: 40, height: 40, objectFit: 'contain' }} />}
                    <div>
                      <div style={{ fontWeight: 800, fontSize: '0.95rem', color: form.invoiceConfig.accentColor }}>{form.name}</div>
                      {form.invoiceConfig.tagline && <div style={{ fontStyle: 'italic', color: '#475569' }}>{form.invoiceConfig.tagline}</div>}
                      <div style={{ color: '#475569' }}>{form.gstin ? `GSTIN: ${form.gstin}` : 'Unregistered'}</div>
                      {form.invoiceConfig.showLicenseNumbers && (form.dlNo20B || form.fssaiNo) && <div style={{ color: '#64748b' }}>{[form.dlNo20B && `DL ${form.dlNo20B}`, form.fssaiNo && `FSSAI ${form.fssaiNo}`].filter(Boolean).join(' · ')}</div>}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}><strong style={{ color: form.invoiceConfig.accentColor }}>{t('TAX INVOICE')}</strong><div>{form.invoicePrefix}/2026-27/0001</div></div>
                </div>
                <div style={{ padding: '0.75rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #e2e8f0', paddingBottom: 4 }}><span>{t('Sample item × 10 @ ₹100 (5%)')}</span><strong>₹1,050.00</strong></div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6 }}>
                    <div>
                      {form.invoiceConfig.showAmountInWords && <div style={{ fontWeight: 700 }}>{t('One Thousand Fifty Rupees Only')}</div>}
                      <div style={{ color: '#64748b' }}>{form.invoiceConfig.termsText}</div>
                      <div style={{ fontWeight: 700, color: form.invoiceConfig.accentColor }}>{form.invoiceConfig.footerNote}</div>
                    </div>
                    {form.invoiceConfig.showSignature && <div style={{ alignSelf: 'flex-end', color: '#475569' }}>{t('Authorised Signatory')}</div>}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'Tally & CA' && (
        <div>
          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title">TallyPrime company & ledger names</div></div>
            <div className="box-card-body">
              <div className="form-grid g2">
                <Field label={t('Company name exactly as in Tally')} hint={t('The agent only posts when this company is open in Tally')}>
                  <input className="form-input" disabled={disabled} value={form.tallyCompanyName} onChange={e => set('tallyCompanyName', e.target.value)} />
                </Field>
                <Field label={t('Voucher mode')}>
                  <select className="form-input" disabled={disabled} value={form.tallyMode} onChange={e => set('tallyMode', e.target.value)}>
                    <option value="item">{t('Item invoice (stock items in Tally)')}</option>
                    <option value="accounting">{t('Accounting invoice (ledgers only)')}</option>
                  </select>
                </Field>
              </div>
              {ledgerMap && (
                <div className="form-grid g4">
                  {[
                    ['cgstLedger', 'CGST'], ['sgstLedger', 'SGST'], ['igstLedger', 'IGST'], ['roundOffLedger', 'Round off'],
                    ['cashLedger', 'Cash'], ['bankLedger', 'Bank (UPI / card / cheque)'], ['purchaseLedger', 'Purchase'],
                    ['salesReturnLedger', 'Sales return'], ['purchaseReturnLedger', 'Purchase return']
                  ].map(([k, l]) => (
                    <Field key={k} label={`${l} ledger`}><input className="form-input" value={ledgerMap[k] || ''} onChange={e => setLedgerMap({ ...ledgerMap, [k]: e.target.value })} /></Field>
                  ))}
                </div>
              )}
              <p className="small muted" style={{ marginBottom: '0.75rem' }}>{t('Sales ledgers are named per GST rate (“Sales @5%”, “Sales @18%” …). Missing ledgers, parties and stock items are created in Tally automatically.')}</p>
              <button className="btn-action btn-blue" disabled={saving} onClick={saveLedgers}><Save size={14} /> {t('Save Tally settings')}</button>
            </div>
          </div>

          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title"><Key size={15} style={{ verticalAlign: 'middle' }} /> {t('Tally Agent connection')}</div></div>
            <div className="box-card-body">
              <ol className="small" style={{ paddingLeft: '1.2rem', marginBottom: '0.85rem', lineHeight: 1.7 }}>
                <li>{t('In TallyPrime:')} <em>{t('F1 Help → Settings → Connectivity')}</em> → set “TallyPrime acts as” = <strong>{t('Server')}</strong>{t(', port')} <strong>9000</strong>{t('. Open the company.')}</li>
                <li>{t('Click the button below and copy the token.')}</li>
                <li>{t('Open the')} <strong>{t('.env')}</strong> {t('file in the BlueNova folder on the Tally PC and set')} <span className="mono">AGENT_TOKEN=</span> {t('the token (and')} <span className="mono">{t('SERVER_URL')}</span> {t('if Tally is on another PC).')}</li>
                <li>{t('Double-click')} <strong>Start-Tally-Agent.bat</strong>{t('. The top bar shows “Tally: Online” when connected.')}</li>
              </ol>
              {isOwner && (
                <div className="form-grid g3" style={{ alignItems: 'end' }}>
                  <Field label={t('CA / accountant name')}><input className="form-input" value={caForm.name} onChange={e => setCaForm({ ...caForm, name: e.target.value })} /></Field>
                  <Field label={t('CA email (optional)')}><input className="form-input" value={caForm.email} onChange={e => setCaForm({ ...caForm, email: e.target.value })} /></Field>
                  <button className="btn-action btn-blue" onClick={issueToken}><Key size={14} /> {ca ? 'Issue new token (rotate)' : 'Create agent token'}</button>
                </div>
              )}
              {ca && <div className="small muted">{t('Linked CA:')} <strong>{ca.name}</strong> {ca.email && `· ${ca.email}`}</div>}
              {token && (
                <div className="notice notice-ok" style={{ marginTop: '0.75rem', display: 'block' }}>
                  <div className="strong">{t('Copy this token now — it is shown only once:')}</div>
                  <div style={{ display: 'flex', gap: '0.5rem', marginTop: 6 }}>
                    <input className="form-input mono" readOnly value={token} onFocus={e => e.target.select()} />
                    <button className="btn-action btn-light" onClick={() => navigator.clipboard?.writeText(token).then(() => toast.success('Copied'))}><Copy size={14} /> {t('Copy')}</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'Security & Staff' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.25rem', alignItems: 'start' }}>
          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title"><Lock size={15} style={{ verticalAlign: 'middle' }} /> {t('Role PINs')}</div></div>
            <div className="box-card-body">
              <p className="small muted" style={{ marginBottom: '0.85rem' }}>
                {t('With an Owner PIN set, the server only accepts Owner actions (prices, edits, cancellations, settings, backups) after the PIN is entered. Everyone else works as Salesman. 5 wrong tries lock that role for 5 minutes.')}
              </p>
              <div className="form-grid g2">
                <Field label={`Owner PIN ${pinStatus.hasOwnerPin ? '(set ✓)' : '(not set)'}`}>
                  <input type="password" inputMode="numeric" maxLength={6} className="form-input mono" value={pins.owner} onChange={e => setPins({ ...pins, owner: e.target.value.replace(/\D/g, '') })} placeholder={t('4–6 digits')} />
                </Field>
                <Field label={`CA PIN ${pinStatus.hasCaPin ? '(set ✓)' : '(not set)'}`}>
                  <input type="password" inputMode="numeric" maxLength={6} className="form-input mono" value={pins.ca} onChange={e => setPins({ ...pins, ca: e.target.value.replace(/\D/g, '') })} placeholder={t('4–6 digits')} />
                </Field>
              </div>
              <div className="toolbar-group">
                <button className="btn-action btn-blue" onClick={savePins}><Save size={14} /> {t('Save PIN')}</button>
                {pinStatus.hasCaPin && <button className="btn-action btn-light" onClick={() => clearPin('ca')}>{t('Remove CA PIN')}</button>}
                {pinStatus.hasOwnerPin && <button className="btn-action btn-light" onClick={() => clearPin('owner')}>{t('Remove Owner PIN')}</button>}
              </div>
              <p className="small muted" style={{ marginTop: '0.75rem' }}>{t('Forgot the Owner PIN? Run')} <span className="mono">{t('npm run reset-pin')}</span> {t('in the BlueNova folder on this PC.')}</p>
            </div>
          </div>

          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title"><Users size={15} style={{ verticalAlign: 'middle' }} /> {t('Staff names (shown in the audit log)')}</div></div>
            <div className="box-card-body">
              <div className="toolbar-group" style={{ marginBottom: '0.75rem' }}>
                <input className="form-input" style={{ flex: 1 }} placeholder={t('Staff name')} value={newStaff.name} onChange={e => setNewStaff({ ...newStaff, name: e.target.value })} />
                <select className="form-input" style={{ width: 130 }} value={newStaff.role} onChange={e => setNewStaff({ ...newStaff, role: e.target.value })}>
                  <option value="salesperson">{t('Salesman')}</option>
                  <option value="owner">{t('Owner')}</option>
                  <option value="ca">CA</option>
                </select>
                <button className="btn-action btn-blue" onClick={async () => {
                  if (!newStaff.name.trim()) return;
                  try {
                    await api.createStaffUser({ storeId: store._id, ...newStaff });
                    setNewStaff({ name: '', role: 'salesperson' });
                    setStaff(await api.getStaffUsers(store._id));
                  } catch (err) { toast.error(err.message); }
                }}>{t('Add')}</button>
              </div>
              <table className="ms-table">
                <tbody>
                  {staff.length === 0 && <Empty colSpan={3}>{t('No staff added')}</Empty>}
                  {staff.map(u => (
                    <tr key={u._id}>
                      <td className="strong">{u.name}</td>
                      <td><span className="ms-badge ms-badge-blue" style={{ textTransform: 'uppercase' }}>{u.role === 'salesperson' ? 'Salesman' : u.role}</span></td>
                      <td className="right"><button className="icon-btn" onClick={async () => { await api.deleteStaffUser(u._id); setStaff(await api.getStaffUsers(store._id)); }}><Trash2 size={14} color="var(--danger)" /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'Backup & Audit Log' && (
        <div>
          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title"><HardDrive size={15} style={{ verticalAlign: 'middle' }} /> {t('Backups')}</div></div>
            <div className="box-card-body">
              <div className="notice" style={{ display: 'block' }}>
                {info?.autoBackup !== false ? <>{t('A backup of this store is saved')} <strong>{t('automatically every day')}</strong> {t('(last 30 kept) in:')}</> : <>{t('Automatic backup is')} <strong>{t('off')}</strong>{t('. Backup folder:')}</>}
                <div className="mono strong" style={{ marginTop: 4, wordBreak: 'break-all' }}>{backups.dir || info?.backupDir || '…'}</div>
                <div className="small" style={{ marginTop: 4 }}>{t('Copy this folder to a pen drive or Google Drive at least once a week — if this PC\'s disk fails, those copies are your only data.')}</div>
              </div>
              <div className="toolbar-group" style={{ marginBottom: '1rem' }}>
                {isOwner && <button className="btn-action btn-blue" onClick={async () => {
                  try { const r = await api.runBackup(store._id); toast.success(`Saved ${Math.round(r.bytes / 1024)} KB backup`); setBackups(await api.listBackups(store._id)); } catch (err) { toast.error(err.message); }
                }}><HardDrive size={14} /> {t('Backup now')}</button>}
                <button className="btn-action btn-light" onClick={() => api.downloadBackup(store._id).catch(err => toast.error(err.message))}><Download size={14} /> {t('Download backup file')}</button>
                {isOwner && (
                  <label className="btn-action btn-light" style={{ cursor: 'pointer' }}>
                    <Upload size={14} /> {t('Restore from file…')}
                    <input type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) restore(file); }} />
                  </label>
                )}
              </div>
              <table className="ms-table">
                <thead><tr><th>{t('Backup file')}</th><th>{t('Saved')}</th><th className="right">{t('Size')}</th></tr></thead>
                <tbody>
                  {backups.files.length === 0 && <Empty colSpan={3}>{t('No backup files yet (first automatic backup runs shortly after start-up)')}</Empty>}
                  {backups.files.slice(0, 10).map(fl => (
                    <tr key={fl.name}><td className="mono small">{fl.name}</td><td>{fmtDateTime(fl.modifiedAt)}</td><td className="right">{Math.max(1, Math.round(fl.bytes / 1024))} KB</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title"><History size={15} style={{ verticalAlign: 'middle' }} /> {t('Activity log')}</div></div>
            <div className="table-responsive">
              <table className="ms-table">
                <thead><tr><th>{t('Time')}</th><th>{t('Who')}</th><th>{t('Role')}</th><th>{t('Action')}</th><th>{t('Details')}</th></tr></thead>
                <tbody>
                  {audit.length === 0 && <Empty colSpan={5}>{t('No activity yet')}</Empty>}
                  {audit.map(l => (
                    <tr key={l._id}>
                      <td className="small nowrap">{fmtDateTime(l.createdAt)}</td>
                      <td className="strong">{l.actorName}</td>
                      <td><span className="ms-badge ms-badge-gray" style={{ textTransform: 'uppercase' }}>{l.actorRole}</span></td>
                      <td className="mono small">{l.action}</td>
                      <td className="small">{l.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
