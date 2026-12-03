import React, { useEffect, useState } from 'react';
import StoreImg from './StoreImg';
import { Save, Key, Download, Upload, Lock, Users, History, Trash2, Palette, Image as ImageIcon, HardDrive, Copy, AlertTriangle, Printer, RotateCcw } from 'lucide-react';
import { api, session } from '../api';
import { useT } from '../prefs';
import { BUSINESS_TYPES, STATES, stateByName, getProfile } from '../utils/industry';
import { fmtDateTime } from '../utils/format';
import { Field, Empty, toast, PasswordInput, CopyButton, HelpLink, Seg } from './ui';
import { PrintDocument, PRINT_COLUMNS, sampleInvoice } from './InvoicePrintModal';
import { MENU } from './Sidebar';
import { TeamCard } from './AccountScreens';
import { DateRange as RangePicker, datePreset } from './ui';
import { DocPrint } from './DocPrint';
import ImagePrepModal from './ImagePrepModal';
import { DATE_FORMATS, NUMBER_FORMATS, FONTS, TEMPLATE_FIELDS, DEFAULT_TEMPLATES, fillTemplate, DEFAULT_INVOICE_CONFIG, PRINT_PRESETS } from '../utils/printFormat';
import { GST_RATES } from '../utils/industry';

const DOC_TITLE_KINDS = [['credit_note', 'Credit Note'], ['debit_note', 'Debit Note'], ['receipt', 'Receipt'], ['payment', 'Payment Voucher'], ['purchase', 'Purchase Bill'], ['statement', 'Account Statement']];
const TEMPLATE_KINDS = [['invoice', 'Bill sent on WhatsApp'], ['statement', 'Account statement'], ['reminder', 'Payment reminder']];
const SAMPLE_VARS = {
  store: 'TRICURE LIFE SCIENCE', customer: 'Dhyan Medical', invoiceNo: '0044/2026-27', date: '27/11/2026', amount: '2373.00',
  words: 'Two Thousand Three Hundred Seventy Three Rupees Only', paid: '0.00', balance: '2373.00', dueDate: '18/12/2026',
  upi: 'tricure@okhdfc', phone: '9800000000', from: '01/04/2026', to: '27/11/2026', overdue: '1200.00', days: 12
};
/** Sample notes / receipts / purchases for the design preview. */
function sampleDoc(kind) {
  const line = { name: 'Paracetamol 650 Tablets', hsn: '30049099', batchNo: 'PC2401', expiryDate: '2028-04', qty: 10, unit: 'Strip', rate: 28, gstRate: 5, taxable: 280, cgst: 7, sgst: 7, igst: 0, lineTotal: 294 };
  const totals = { taxable: 280, cgst: 7, sgst: 7, igst: 0, roundOff: 0, grandTotal: 294 };
  const now = new Date();
  if (kind === 'receipt' || kind === 'payment') {
    return { voucherNo: kind === 'receipt' ? 'REC/2026-27/0012' : 'PAY/2026-27/0007', voucherType: kind === 'receipt' ? 'Receipt' : 'Payment', date: now, partyName: kind === 'receipt' ? 'SAMPLE MEDICAL STORES' : 'SAMPLE DISTRIBUTORS', paymentMode: 'bank', referenceNo: 'UTR 4418827', narration: 'Payment for October bills', amount: 5000, allocations: [{ docType: 'opening', docNo: 'Opening balance', amount: 1200 }, { docType: 'invoice', docNo: '0041/2026-27', amount: 3800 }], onAccount: 0 };
  }
  if (kind === 'purchase') return { billNo: 'PUR/2026-27/0031', supplierBillNo: 'SD-7781', date: now, dueDate: new Date(now.getTime() + 30 * 864e5), supplierName: 'SAMPLE DISTRIBUTORS', supplierGstin: '24AAACC1206D1ZM', supplierState: 'Gujarat', supplierDlNumber: '20B-111, 21B-112', lines: [line], totals };
  return { noteNo: kind === 'debit_note' ? 'DN/2026-27/0003' : 'CN/2026-27/0005', noteType: kind, date: now, partyName: 'SAMPLE MEDICAL STORES', partyGstin: '24BBBCD3407E1ZN', partyState: 'Gujarat', originalInvoiceNo: '0041/2026-27', reason: 'Expiry', lines: [line], totals };
}

const DOC_TYPES = [
  ['credit_note', 'Credit note', 'CN'], ['debit_note', 'Debit note', 'DN'], ['expiry_writeoff', 'Write-off', 'WO'],
  ['receipt', 'Receipt', 'REC'], ['payment', 'Payment', 'PAY'], ['expense', 'Expense', 'EXP'], ['purchase', 'Purchase', 'PUR']
];
const SHOW_HIDE = [
  ['showLogo', 'Logo'], ['showLicenseNumbers', 'Licence numbers'], ['showGstTable', 'GST rate table'], ['showAmountInWords', 'Amount in words'],
  ['showBank', 'Bank details'], ['showTerms', 'Terms'], ['showFooterNote', 'Footer message'], ['showTime', 'Time of bill'],
  ['showSignature', 'Authorised signatory'], ['showCustomerSignature', 'Customer signature line'], ['showPharmacist', 'Pharmacist name'],
  ['showUpiQr', 'UPI QR code to pay'], ['showItemCount', 'Item & qty count'], ['showMrpSavings', 'MRP savings line'],
  ['showWatermark', 'Logo watermark'], ['showPaidStamp', 'PAID stamp when settled']
];
const IMAGES = [['logo', 'Logo'], ['signature', 'Signature'], ['stamp', 'Stamp / seal']];

// What each role may do (the server enforces the same rules on every request)
const ROLE_MATRIX = [
  ['Make bills, take payment at the counter', 'yes', 'yes', 'no'],
  ['Edit or cancel bills', 'yes', 'no', 'no'],
  ['Sales returns (credit notes)', 'yes', 'yes', 'view'],
  ['Customers and items', 'yes', 'yes', 'no'],
  ['See purchase rates and margins', 'yes', 'no', 'yes'],
  ['Purchase bills and suppliers', 'yes', 'no', 'view'],
  ['Payments, udhaar, expenses', 'yes', 'no', 'view'],
  ['Reports and GST', 'yes', 'no', 'yes'],
  ['Tally: ledger names, retry sync', 'yes', 'no', 'yes'],
  ['Store settings, design, numbering', 'yes', 'no', 'no'],
  ['Team logins and passwords', 'yes', 'no', 'no'],
  ['Backups: download', 'yes', 'no', 'yes'],
  ['Backups: restore', 'yes', 'no', 'no']
];

const TABS = ['Store Details', 'Design & Branding', 'Defaults & Messages', 'Tally & CA', 'Security & Staff', 'Backup & Audit Log'];

function storeForm(store) {
  return {
    name: store.name || '', address: store.address || '', state: stateByName(store.state)?.name || store.state || '', gstin: store.gstin || '',
    panNo: store.panNo || '', phone: store.phone || '', email: store.email || '', jurisdiction: store.jurisdiction || '',
    dlNo20B: store.dlNo20B || '', dlNo21B: store.dlNo21B || '', fssaiNo: store.fssaiNo || '',
    pharmacistName: store.pharmacistName || '', pharmacistRegNo: store.pharmacistRegNo || '',
    bankName: store.bankName || '', bankBranch: store.bankBranch || '', bankAccountNo: store.bankAccountNo || '', bankIfsc: store.bankIfsc || '', upiId: store.upiId || '',
    businessType: store.businessType || 'general', invoicePrefix: store.invoicePrefix || 'INV', invoiceNumberFormat: store.invoiceNumberFormat || 'prefix', allowNegativeStock: Boolean(store.allowNegativeStock),
    expiryReturnCredit: { basis: store.expiryReturnCredit?.basis || 'bill_rate', percent: store.expiryReturnCredit?.percent ?? 100 },
    creditLimitAction: store.creditLimitAction || 'warn',
    printFormat: store.printFormat || 'standard_a4', tallyCompanyName: store.tallyCompanyName || '', tallyMode: store.tallyMode || 'item', tallySendBatches: Boolean(store.tallySendBatches), tallyKeepCancelled: Boolean(store.tallyKeepCancelled), lockDate: store.lockDate || '',
    logoUrl: store.logoUrl || '', themeColor: store.themeColor || '#2563eb', themeMode: store.themeMode || 'light',
    appName: store.appName || '',
    docPrefixes: Object.fromEntries(DOC_TYPES.map(([k, , def]) => [k, store.docPrefixes?.[k] || def])),
    menuConfig: store.menuConfig || {},
    billDefaults: { gstRate: store.billDefaults?.gstRate ?? '', unit: store.billDefaults?.unit || '', dueDays: store.billDefaults?.dueDays ?? 21, billMode: store.billDefaults?.billMode || 'Cash', printCopies: store.billDefaults?.printCopies || 1, staffMaxDiscountPercent: store.billDefaults?.staffMaxDiscountPercent ?? 100 },
    messageTemplates: { invoice: store.messageTemplates?.invoice || '', statement: store.messageTemplates?.statement || '', reminder: store.messageTemplates?.reminder || '' },
    customFields: { items: (store.customFields?.items || []).map(x => ({ ...x })), customers: (store.customFields?.customers || []).map(x => ({ ...x })) },
    invoiceConfig: {
      ...DEFAULT_INVOICE_CONFIG,
      signatureUrl: '',
      stampUrl: '',
      ...(store.invoiceConfig || {}),
      copyLabels: { ...DEFAULT_INVOICE_CONFIG.copyLabels, ...(store.invoiceConfig?.copyLabels || {}) },
      docTitles: { ...DEFAULT_INVOICE_CONFIG.docTitles, ...(store.invoiceConfig?.docTitles || {}) }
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
  const [numbering, setNumbering] = useState(null);
  const [nextNo, setNextNo] = useState('');

  const newProfile = getProfile(form.businessType);
  const profileChanged = form.businessType !== store.businessType;

  useEffect(() => { setForm(storeForm(store)); }, [store._id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [previewFormat, setPreviewFormat] = useState(store.printFormat || 'standard_a4');
  const [designSubTab, setDesignSubTab] = useState('brand');
  const [prepImage, setPrepImage] = useState(null); // { kind, file }
  const colLayout = previewFormat === 'a5' ? 'standard_a4' : previewFormat;
  const sample = React.useMemo(() => sampleInvoice(store, getProfile(store.businessType)), [store._id, store.businessType]);
  const applyPreset = (preset) => {
    setForm(f => ({
      ...f,
      ...(preset.printFormat ? { printFormat: preset.printFormat } : {}),
      invoiceConfig: { ...f.invoiceConfig, ...preset.patch }
    }));
    if (preset.printFormat) setPreviewFormat(preset.printFormat);
    toast.success(t('Preset applied — click Save design to keep it'));
  };
  const resetDesign = () => {
    if (!window.confirm(t('Reset colours, font, texts and print toggles back to defaults? (Your uploaded logo, signature and stamp will be kept.)'))) return;
    setForm(f => ({
      ...f,
      themeColor: '#2563eb',
      themeMode: 'light',
      invoiceConfig: {
        ...DEFAULT_INVOICE_CONFIG,
        signatureUrl: f.invoiceConfig.signatureUrl,
        stampUrl: f.invoiceConfig.stampUrl
      }
    }));
  };
  const onEditPreviewPart = (part) => {
    const map = { logo: 'brand', signature: 'brand', title: 'style', copies: 'texts', tagline: 'texts', terms: 'texts', footer: 'texts' };
    setDesignSubTab(map[part] || 'brand');
    setTimeout(() => document.getElementById(`design-field-${part}`)?.focus(), 60);
  };

  useEffect(() => {
    api.getLedgerMap(store._id).then(setLedgerMap).catch(() => {});
    api.getPinStatus(store._id).then(setPinStatus).catch(() => {});
    api.getStaffUsers(store._id).then(setStaff).catch(() => {});
    api.getCAs(store._id).then(list => { setCa(list[0] || null); if (list[0]) setCaForm({ name: list[0].name, email: list[0].email }); }).catch(() => {});
    api.getAuditLogs(store._id).then(setAudit).catch(() => {});
    api.listBackups(store._id).then(setBackups).catch(() => {});
    api.getSystemInfo().then(setInfo).catch(() => {});
    api.getInvoiceNumbering(store._id).then(n => { setNumbering(n); setNextNo(String(n.next)); }).catch(() => {});
  }, [store._id, dataVersion]);

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const setCfg = (k, v) => setForm(f => ({ ...f, invoiceConfig: { ...f.invoiceConfig, [k]: v } }));
  const setColumn = (layout, key, patch) => setForm(f => {
    const cols = { ...(f.invoiceConfig.columns || {}) };
    cols[layout] = { ...(cols[layout] || {}), [key]: { show: 'auto', label: '', ...(cols[layout]?.[key] || {}), ...patch } };
    return { ...f, invoiceConfig: { ...f.invoiceConfig, columns: cols } };
  });
  const setMenu = (id, patch) => setForm(f => ({ ...f, menuConfig: { ...(f.menuConfig || {}), [id]: { label: '', hidden: false, ...(f.menuConfig?.[id] || {}), ...patch } } }));

  // Images are saved at once (not with the Save button); only the image fields of the form change
  const uploadDataUrl = async (kind, dataUrl) => {
    try {
      const updated = await api.uploadStoreImage(store._id, kind, dataUrl);
      setForm(f => ({ ...f, logoUrl: updated.logoUrl, invoiceConfig: { ...f.invoiceConfig, signatureUrl: updated.invoiceConfig?.signatureUrl || '', stampUrl: updated.invoiceConfig?.stampUrl || '' } }));
      onStoreUpdated(updated);
      toast.success(t('Image saved'));
    } catch (err) {
      toast.error(err.message);
    }
  };
  const uploadImage = (kind, file) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return toast.error(t('Please choose an image under 2 MB'));
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast.error(t('Choose a PNG, JPG or WEBP image'));
    setPrepImage({ kind, file });
  };
  const removeImage = async (kind) => {
    try {
      const updated = await api.removeStoreImage(store._id, kind);
      setForm(f => ({ ...f, logoUrl: updated.logoUrl, invoiceConfig: { ...f.invoiceConfig, signatureUrl: updated.invoiceConfig?.signatureUrl || '', stampUrl: updated.invoiceConfig?.stampUrl || '' } }));
      onStoreUpdated(updated);
    } catch (err) {
      toast.error(err.message);
    }
  };
  const imageOf = (kind) => (kind === 'logo' ? form.logoUrl : form.invoiceConfig[`${kind}Url`]);

  const exportSettings = async () => {
    try {
      const file = await api.exportSettings(store._id);
      const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `bluenova-settings-${store.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      toast.error(err.message);
    }
  };
  const importSettings = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const json = JSON.parse(String(reader.result || ''));
        if (!window.confirm(t('Apply the design settings from "{from}" to this store? Store details, GSTIN, data and PINs are not changed.', { from: json.from || file.name }))) return;
        const updated = await api.importSettings(store._id, json);
        setForm(storeForm(updated));
        onStoreUpdated(updated);
        toast.success(t('Settings applied'));
      } catch (err) {
        toast.error(err instanceof SyntaxError ? t('This is not a BlueNova settings file') : err.message);
      }
    };
    reader.readAsText(file);
  };

  const saveStore = async (e) => {
    e?.preventDefault();
    if (profileChanged && !window.confirm(`Change store type to "${t(newProfile.label)}"?\n\nScreens, item fields, bill columns, print layout and reports will switch to this industry. Existing bills and items are not changed.`)) return;
    setSaving(true);
    try {
      const payload = {
        ...form,
        gstin: form.gstin.trim().toUpperCase(),
        billDefaults: { ...form.billDefaults, gstRate: form.billDefaults.gstRate === '' ? null : Number(form.billDefaults.gstRate), dueDays: Number(form.billDefaults.dueDays || 0), printCopies: Number(form.billDefaults.printCopies || 1), staffMaxDiscountPercent: Number(form.billDefaults.staffMaxDiscountPercent ?? 100) },
        customFields: { items: form.customFields.items.filter(x => x.label.trim()), customers: form.customFields.customers.filter(x => x.label.trim()) }
      };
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
        const updated = await api.updateStore(store._id, { tallyCompanyName: form.tallyCompanyName, tallyMode: form.tallyMode, tallySendBatches: Boolean(form.tallySendBatches), tallyKeepCancelled: Boolean(form.tallyKeepCancelled) });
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

  const canQuickSave = isOwner && ['Store Details', 'Design & Branding', 'Defaults & Messages'].includes(tab);

  return (
    <div>
      <div className="settings-sticky-head">
        <div className="settings-head-row">
          <div>
            <h1 className="page-title" style={{ marginBottom: 2 }}>{t('Settings & Backup')}</h1>
            <p className="page-subtitle" style={{ marginBottom: 0 }}>{store.name}{!isOwner && ` · ${t('read-only for your role (Tally ledger names can be edited)')}`}</p>
          </div>
          {canQuickSave && (
            <button type="button" className="btn-action btn-blue btn-sm" disabled={saving} onClick={saveStore}>
              <Save size={14} /> {saving ? t('Saving…') : t('Save changes')}
            </button>
          )}
        </div>

        <div className="tabs" style={{ marginBottom: 0, marginTop: '0.65rem' }}>
          {tabs.map(x => <button key={x} type="button" className={`btn-action ${tab === x ? 'btn-blue' : 'btn-light'}`} onClick={() => setTab(x)}>{t(x)}</button>)}
        </div>
      </div>

      {tab === 'Store Details' && isOwner && <LockBooksCard store={store} onStoreUpdated={onStoreUpdated} />}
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
              </div>
            </div>
          </div>

          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title">{t('Bill numbering')}</div></div>
            <div className="box-card-body">
              <div className="form-grid g4" style={{ alignItems: 'end' }}>
                <Field label={t('Number style')} hint={t('Can only change at the start of a financial year')}>
                  <select className="form-input" disabled={disabled} value={form.invoiceNumberFormat} onChange={e => set('invoiceNumberFormat', e.target.value)}>
                    <option value="seq_fy">0001/2026-27</option>
                    <option value="prefix">{(form.invoicePrefix || 'INV')}/2026-27/0001</option>
                  </select>
                </Field>
                {form.invoiceNumberFormat === 'prefix' && (
                  <Field label={t('Invoice prefix')}><input className="form-input mono" maxLength={8} disabled={disabled} value={form.invoicePrefix} onChange={e => set('invoicePrefix', e.target.value.toUpperCase())} /></Field>
                )}
                <Field label={t('Next bill number')} hint={numbering ? t('Next bill: {no} · highest used this year: {h}', { no: numbering.nextInvoiceNo, h: numbering.highestUsed || '—' }) : ''}>
                  <input type="number" min="1" className="form-input mono" disabled={disabled} value={nextNo} onChange={e => setNextNo(e.target.value)} />
                </Field>
                {isOwner && (
                  <button type="button" className="btn-action btn-light" onClick={async () => {
                    try {
                      if (form.invoiceNumberFormat !== store.invoiceNumberFormat || form.invoicePrefix !== store.invoicePrefix) {
                        const updated = await api.updateStore(store._id, { invoiceNumberFormat: form.invoiceNumberFormat, invoicePrefix: form.invoicePrefix });
                        onStoreUpdated(updated);
                      }
                      const n = await api.setNextInvoiceNumber(store._id, Number(nextNo));
                      setNumbering(n);
                      toast.success(t('The next bill will be {no}', { no: n.nextInvoiceNo }));
                    } catch (err) {
                      toast.error(err.message);
                    }
                  }}>{t('Save numbering')}</button>
                )}
              </div>
              <div className="form-hint">{t('Moving from another billing program in the middle of the year? Enter the next number here (for example 44 if 43 bills were already made) so the series continues without gaps or duplicates.')}</div>
            </div>
          </div>

          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title">{t('Prefixes of other documents')}</div></div>
            <div className="box-card-body">
              <div className="form-grid g4">
                {DOC_TYPES.map(([k, label, def]) => (
                  <Field key={k} label={t(label)} hint={`${form.docPrefixes[k] || def}/2026-27/0001`}>
                    <input className="form-input mono" maxLength={8} disabled={disabled} value={form.docPrefixes[k]} onChange={e => set('docPrefixes', { ...form.docPrefixes, [k]: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '') })} />
                  </Field>
                ))}
              </div>
              <div className="form-hint">{t('Changing a prefix keeps the number series running (the next number does not restart). Saved with the Save button below.')}</div>
            </div>
          </div>

          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title">{t('Store type & billing rules')}</div></div>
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
                    <option value="a5">{t('GST invoice A5 (half page)')}</option>
                    <option value="thermal_80mm">{t('Thermal receipt 80mm')}</option>
                    <option value="thermal_58mm">{t('Thermal receipt 58mm')}</option>
                  </select>
                </Field>
                <Field label={t('When stock is not enough')}>
                  <select className="form-input" disabled={disabled} value={form.allowNegativeStock ? 'allow' : 'block'} onChange={e => set('allowNegativeStock', e.target.value === 'allow')}>
                    <option value="block">{t('Block the bill (recommended)')}</option>
                    <option value="allow">{t('Allow — stock goes negative')}</option>
                  </select>
                </Field>
                <Field label={t("When a credit bill crosses the buyer's credit limit")}>
                  <select className="form-input" disabled={disabled} value={form.creditLimitAction} onChange={e => set('creditLimitAction', e.target.value)}>
                    <option value="warn">{t('Warn, then allow')}</option>
                    <option value="block">{t('Block (only the Owner can allow)')}</option>
                  </select>
                </Field>
              </div>
              {newProfile.features.expiry && (
                <>
                  <label className="form-label" style={{ marginTop: '0.5rem' }}>{t('Credit for expired / broken goods returned by buyers')}</label>
                  <div className="form-grid g3" style={{ alignItems: 'end' }}>
                    <Field label={t('Based on')}>
                      <select className="form-input" disabled={disabled} value={form.expiryReturnCredit.basis} onChange={e => set('expiryReturnCredit', { ...form.expiryReturnCredit, basis: e.target.value })}>
                        <option value="bill_rate">{t('Rate on the sale bill')}</option>
                        <option value="purchase_rate">{t('Our purchase rate')}</option>
                        <option value="mrp">{t('MRP (GST taken out)')}</option>
                      </select>
                    </Field>
                    <Field label={t('Percent credited')}>
                      <input type="number" min="0" max="100" step="1" className="form-input" disabled={disabled} value={form.expiryReturnCredit.percent} onChange={e => set('expiryReturnCredit', { ...form.expiryReturnCredit, percent: e.target.value === '' ? '' : Number(e.target.value) })} />
                    </Field>
                    <div className="small muted" style={{ paddingBottom: 8 }}>
                      {t('Example: an item billed at ₹100 returned expired is credited ₹{x}. Those goods go to expiry stock, not saleable stock.', { x: form.expiryReturnCredit.basis === 'bill_rate' ? Number(form.expiryReturnCredit.percent || 0) : '…' })}
                    </div>
                  </div>
                </>
              )}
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
                <Field label={<>{t('UPI ID')} <CopyButton text={form.upiId} title="Copy UPI ID" /></>}><input className="form-input" disabled={disabled} value={form.upiId} onChange={e => set('upiId', e.target.value)} /></Field>
              </div>
            </div>
          </div>

          {isOwner && <button type="submit" className="btn-action btn-blue" disabled={saving}><Save size={14} /> {saving ? 'Saving…' : 'Save Store Settings'}</button>}
        </form>
      )}

      {tab === 'Design & Branding' && (
        <div className="design-grid">
          <div>
            {/* Top toolbar: sub-tabs + quick actions */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
              <Seg
                value={designSubTab}
                onChange={(v) => setDesignSubTab(v || 'brand')}
                options={[
                  { value: 'brand', label: t('1. Brand & Images') },
                  { value: 'style', label: t('2. Style & Paper') },
                  { value: 'texts', label: t('3. Texts & Columns') },
                  { value: 'docs', label: t('4. Docs & Menu') }
                ]}
              />
              <button type="button" className="btn-action btn-light btn-sm" onClick={resetDesign} title={t('Reset design to defaults')}>
                <RotateCcw size={13} /> {t('Reset')}
              </button>
            </div>

            {designSubTab === 'brand' && (
              <div className="box-card">
                <div className="box-card-header"><div className="box-card-title"><Palette size={15} style={{ verticalAlign: 'middle' }} /> {t('Brand & Images')}</div></div>
                <div className="box-card-body">
                  <div className="form-grid g3">
                    <Field label={t('App name')} hint={t('Shown in the menu and browser tab')}><input className="form-input" maxLength={30} value={form.appName} placeholder="BlueNova" onChange={e => set('appName', e.target.value)} /></Field>
                    <Field label={t('App colour')} hint={t('Drives buttons & active highlights')}><input type="color" className="form-input" style={{ height: 38, padding: 2 }} value={form.themeColor} onChange={e => set('themeColor', e.target.value)} /></Field>
                    <Field label={t('Default theme')}>
                      <select className="form-input" value={form.themeMode} onChange={e => set('themeMode', e.target.value)}>
                        <option value="light">{t('Light')}</option>
                        <option value="dark">{t('Dark')}</option>
                      </select>
                    </Field>
                  </div>
                  <div className="form-grid g3" style={{ marginTop: '0.5rem' }}>
                    {IMAGES.map(([kind, label]) => (
                      <div key={kind}>
                        <div className="form-label">{t(label)}</div>
                        <div style={{ height: 64, border: '1px dashed var(--border-subtle)', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#fff', marginBottom: 6 }}>
                          {imageOf(kind) ? <StoreImg src={imageOf(kind)} alt="" style={{ maxHeight: 56, maxWidth: '90%', objectFit: 'contain' }} /> : <span className="small muted">{t('None')}</span>}
                        </div>
                        <div className="toolbar-group">
                          <label id={kind === 'logo' ? 'design-field-logo' : kind === 'signature' ? 'design-field-signature' : undefined} className="btn-action btn-light btn-sm" style={{ cursor: 'pointer' }}>
                            <ImageIcon size={13} /> {imageOf(kind) ? t('Change') : t('Upload')}
                            <input type="file" accept="image/png,image/jpeg,image/webp" style={{ display: 'none' }} onChange={e => { uploadImage(kind, e.target.files?.[0]); e.target.value = ''; }} />
                          </label>
                          {imageOf(kind) && <button type="button" className="btn-action btn-clear btn-sm" onClick={() => removeImage(kind)}>{t('Remove')}</button>}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="form-grid g2" style={{ marginTop: '0.75rem' }}>
                    <Field label={t('Logo size on bill')}>
                      <select className="form-input" value={form.invoiceConfig.logoSize || 'md'} onChange={e => setCfg('logoSize', e.target.value)}>
                        <option value="sm">{t('Small')}</option>
                        <option value="md">{t('Medium')}</option>
                        <option value="lg">{t('Large')}</option>
                      </select>
                    </Field>
                    <Field label={t('Header & logo alignment')}>
                      <select className="form-input" value={form.invoiceConfig.logoAlign || 'left'} onChange={e => setCfg('logoAlign', e.target.value)}>
                        <option value="left">{t('Logo Left')}</option>
                        <option value="center">{t('Centered Header')}</option>
                        <option value="right">{t('Logo Right')}</option>
                      </select>
                    </Field>
                  </div>
                  <div className="form-hint">{t('Uploading lets you trim edges and clean white/grey backgrounds before saving.')}</div>
                </div>
              </div>
            )}

            {designSubTab === 'style' && (
              <>
                <div className="box-card">
                  <div className="box-card-header"><div className="box-card-title">{t('1-Click Print Presets')}</div></div>
                  <div className="box-card-body">
                    <div className="preset-grid">
                      {PRINT_PRESETS.map(p => (
                        <button
                          key={p.id}
                          type="button"
                          className={`preset-card ${form.invoiceConfig.layoutPreset === p.patch.layoutPreset && form.invoiceConfig.accentColor === p.patch.accentColor ? 'active' : ''}`}
                          onClick={() => applyPreset(p)}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                            <span style={{ width: 10, height: 10, borderRadius: 99, background: p.patch.accentColor }} />
                            <strong style={{ fontSize: '0.8rem' }}>{t(p.name)}</strong>
                          </div>
                          <div className="small muted">{t(p.desc)}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="box-card">
                  <div className="box-card-header"><div className="box-card-title">{t('Bill layout & paper')}</div></div>
                  <div className="box-card-body">
                    <div className="form-grid g3">
                      <Field label={t('Default print layout')}>
                        <select className="form-input" value={form.printFormat} onChange={e => { set('printFormat', e.target.value); setPreviewFormat(e.target.value); }}>
                          {newProfile.features.drugLicense && <option value="pharma_a4">{t('Pharma A4 (Form 20-B/21-B)')}</option>}
                          <option value="standard_a4">{t('GST invoice A4')}</option>
                          <option value="a5">{t('GST invoice A5 (half page)')}</option>
                          <option value="thermal_80mm">{t('Thermal receipt 80mm')}</option>
                          <option value="thermal_58mm">{t('Thermal receipt 58mm')}</option>
                        </select>
                      </Field>
                      <Field label={t('Title on the bill')}><input id="design-field-title" className="form-input" maxLength={40} value={form.invoiceConfig.titleText} placeholder={form.gstin ? 'Tax Invoice' : 'Bill of Supply'} onChange={e => setCfg('titleText', e.target.value)} /></Field>
                      <Field label={t('Page margin (mm)')}><input type="number" min="3" max="20" className="form-input" value={form.invoiceConfig.marginMm} onChange={e => setCfg('marginMm', e.target.value === '' ? '' : Number(e.target.value))} /></Field>
                      <Field label={t('Font')}>
                        <select className="form-input" value={form.invoiceConfig.fontFamily} onChange={e => setCfg('fontFamily', e.target.value)}>
                          {FONTS.map(fn => <option key={fn} value={fn} style={{ fontFamily: fn }}>{fn}</option>)}
                        </select>
                      </Field>
                      <Field label={t('Print font size')}>
                        <select className="form-input" value={form.invoiceConfig.fontSize || 'normal'} onChange={e => setCfg('fontSize', e.target.value)}>
                          <option value="compact">{t('Compact')}</option>
                          <option value="normal">{t('Normal')}</option>
                          <option value="large">{t('Large')}</option>
                        </select>
                      </Field>
                      <Field label={t('Print language')} hint={t('Amount in words stays in English')}>
                        <select className="form-input" value={form.invoiceConfig.printLanguage} onChange={e => setCfg('printLanguage', e.target.value)}>
                          <option value="en">English</option>
                          <option value="gu">ગુજરાતી (Gujarati)</option>
                        </select>
                      </Field>
                      <Field label={t('Date format')}>
                        <select className="form-input" value={form.invoiceConfig.dateFormat} onChange={e => setCfg('dateFormat', e.target.value)}>
                          {DATE_FORMATS.map(([v, ex]) => <option key={v} value={v}>{ex}</option>)}
                        </select>
                      </Field>
                      <Field label={t('Amounts')}>
                        <select className="form-input" value={form.invoiceConfig.numberFormat} onChange={e => setCfg('numberFormat', e.target.value)}>
                          {NUMBER_FORMATS.map(([v, ex]) => <option key={v} value={v}>{ex}</option>)}
                        </select>
                      </Field>
                      <Field label={t('Accent colour')}><input type="color" className="form-input" style={{ height: 38, padding: 2 }} value={form.invoiceConfig.accentColor} onChange={e => setCfg('accentColor', e.target.value)} /></Field>
                      <Field label={t('Table header colour')}><input type="color" className="form-input" style={{ height: 38, padding: 2 }} value={form.invoiceConfig.headerBgColor} onChange={e => setCfg('headerBgColor', e.target.value)} /></Field>
                    </div>
                    <div className="form-label" style={{ marginTop: '0.5rem' }}>{t('Show on the bill')}</div>
                    <div className="form-grid g3" style={{ fontSize: '0.82rem', gap: '0.35rem 1rem' }}>
                      {SHOW_HIDE.filter(([k]) => k !== 'showPharmacist' || newProfile.features.pharmacist).map(([k, l]) => (
                        <label key={k} style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
                          <input type="checkbox" checked={form.invoiceConfig[k] !== false} onChange={e => setCfg(k, e.target.checked)} /> {t(l)}
                        </label>
                      ))}
                      <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
                        <input type="checkbox" checked={Boolean(form.invoiceConfig.thermalCompact)} onChange={e => setCfg('thermalCompact', e.target.checked)} /> {t('Compact thermal roll')}
                      </label>
                    </div>
                  </div>
                </div>
              </>
            )}

            {designSubTab === 'texts' && (
              <>
                <div className="box-card">
                  <div className="box-card-header"><div className="box-card-title">{t('Texts & copy labels')}</div></div>
                  <div className="box-card-body">
                    <div className="form-grid g3">
                      {['original', 'duplicate', 'triplicate'].map((k, idx) => (
                        <Field key={k} label={t({ original: 'Copy 1 name', duplicate: 'Copy 2 name', triplicate: 'Copy 3 name' }[k])}>
                          <input id={idx === 0 ? 'design-field-copies' : undefined} className="form-input" maxLength={40} value={form.invoiceConfig.copyLabels?.[k] || ''} onChange={e => setCfg('copyLabels', { ...form.invoiceConfig.copyLabels, [k]: e.target.value })} />
                        </Field>
                      ))}
                    </div>
                    <div className="form-grid g2">
                      <Field label={t('Tagline under store name')}><input id="design-field-tagline" className="form-input" maxLength={200} value={form.invoiceConfig.tagline} onChange={e => setCfg('tagline', e.target.value)} /></Field>
                      <Field label={t('Footer message')}><input id="design-field-footer" className="form-input" maxLength={200} value={form.invoiceConfig.footerNote} onChange={e => setCfg('footerNote', e.target.value)} /></Field>
                      <Field label={t('Terms & conditions')}><input id="design-field-terms" className="form-input" maxLength={200} value={form.invoiceConfig.termsText} onChange={e => setCfg('termsText', e.target.value)} /></Field>
                      <Field label={t('Jurisdiction line')}><input className="form-input" maxLength={120} value={form.jurisdiction} placeholder="Subject to Ahmedabad Jurisdiction" onChange={e => set('jurisdiction', e.target.value)} /></Field>
                    </div>
                    <Field label={t('Extra lines at the bottom')} hint={t('One line each, e.g. bank account for NEFT, return policy')}>
                      <textarea className="form-input" rows={2} maxLength={500} value={form.invoiceConfig.extraFooter} onChange={e => setCfg('extraFooter', e.target.value)} />
                    </Field>
                  </div>
                </div>

                {PRINT_COLUMNS[previewFormat === 'a5' ? 'standard_a4' : previewFormat] && (
                  <div className="box-card">
                    <div className="box-card-header">
                      <div className="box-card-title">{t('Columns')} · {previewFormat === 'pharma_a4' ? t('Pharma A4') : t('GST invoice A4 / A5')}</div>
                      <button type="button" className="link-btn" onClick={() => setCfg('columns', { ...(form.invoiceConfig.columns || {}), [colLayout]: {} })}>{t('Reset')}</button>
                    </div>
                    <div className="table-responsive">
                      <table className="ms-table">
                        <thead><tr><th>{t('Column')}</th><th>{t('Name on the bill')}</th><th>{t('Show')}</th></tr></thead>
                        <tbody>
                          {PRINT_COLUMNS[colLayout].map(c => {
                            const cur = form.invoiceConfig.columns?.[colLayout]?.[c.key] || {};
                            return (
                              <tr key={c.key}>
                                <td className="small">{c.label}</td>
                                <td><input className="form-input" style={{ padding: '0.2rem 0.4rem' }} maxLength={30} value={cur.label || ''} placeholder={c.label} onChange={e => setColumn(colLayout, c.key, { label: e.target.value })} /></td>
                                <td>
                                  <select className="form-input" style={{ padding: '0.2rem 0.4rem' }} disabled={c.fixed} value={c.fixed ? 'always' : (cur.show || 'auto')} onChange={e => setColumn(colLayout, c.key, { show: e.target.value })}>
                                    <option value="auto">{t('When used')}</option>
                                    <option value="always">{t('Always')}</option>
                                    <option value="never">{t('Never')}</option>
                                  </select>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <div className="box-card-body"><div className="form-hint">{t('"When used" prints the column only if a line on that bill has a value for it.')}</div></div>
                  </div>
                )}
              </>
            )}

            {designSubTab === 'docs' && (
              <>
                <div className="box-card">
                  <div className="box-card-header"><div className="box-card-title">{t('Titles of other documents')}</div></div>
                  <div className="box-card-body">
                    <div className="form-grid g3">
                      {DOC_TITLE_KINDS.map(([k, def]) => (
                        <Field key={k} label={t(def)}>
                          <input className="form-input" maxLength={40} value={form.invoiceConfig.docTitles?.[k] || ''} placeholder={def} onChange={e => setCfg('docTitles', { ...form.invoiceConfig.docTitles, [k]: e.target.value })} />
                        </Field>
                      ))}
                    </div>
                    <Field label={t('Footer note for receipts, notes & purchases')} hint={t('Leave blank to use your bill extra lines')}>
                      <input className="form-input" maxLength={200} value={form.invoiceConfig.nonBillFooterNote || ''} placeholder={t('e.g. Computer generated receipt — no signature required')} onChange={e => setCfg('nonBillFooterNote', e.target.value)} />
                    </Field>
                    <div className="form-hint">{t('Notes, receipts, payments and purchase prints use the same logo, colours, font and signature as bills.')}</div>
                  </div>
                </div>

                <div className="box-card">
                  <div className="box-card-header"><div className="box-card-title">{t('Screens & menu')}</div></div>
                  <div className="table-responsive">
                    <table className="ms-table">
                      <thead><tr><th>{t('Screen')}</th><th>{t('Name in the menu')}</th><th className="center">{t('Hide')}</th></tr></thead>
                      <tbody>
                        {MENU.filter(m => !m.feature || newProfile.features[m.feature]).map(m => {
                          const def = m.profileLabel ? t(newProfile[m.profileLabel] || m.label) : t(m.label);
                          const cur = form.menuConfig?.[m.id] || {};
                          const locked = m.id === 'dashboard' || m.id === 'settings-backup';
                          return (
                            <tr key={m.id}>
                              <td className="small">{def} <span className="muted">· Alt+{m.key}</span></td>
                              <td><input className="form-input" style={{ padding: '0.2rem 0.4rem' }} maxLength={30} value={cur.label || ''} placeholder={def} onChange={e => setMenu(m.id, { label: e.target.value })} /></td>
                              <td className="center"><input type="checkbox" disabled={locked} checked={Boolean(cur.hidden) && !locked} onChange={e => setMenu(m.id, { hidden: e.target.checked })} /></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}

            <div className="toolbar-group" style={{ marginBottom: '1.25rem' }}>
              <button className="btn-action btn-blue" disabled={saving} onClick={saveStore}><Save size={14} /> {t('Save design')}</button>
              <button type="button" className="btn-action btn-light" onClick={exportSettings} title={t('Copy this design to another store')}><Download size={14} /> {t('Export settings')}</button>
              <label className="btn-action btn-light" style={{ cursor: 'pointer' }}>
                <Upload size={14} /> {t('Import settings')}
                <input type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={e => { importSettings(e.target.files?.[0]); e.target.value = ''; }} />
              </label>
            </div>
          </div>

          <div className="box-card design-sticky-preview">
            <div className="box-card-header">
              <div className="box-card-title">{t('Preview')}</div>
              <div className="toolbar-group">
                <select className="form-input" style={{ width: 'auto', padding: '0.2rem 0.4rem' }} value={previewFormat} onChange={e => setPreviewFormat(e.target.value)}>
                  {newProfile.features.drugLicense && <option value="pharma_a4">{t('Pharma A4')}</option>}
                  <option value="standard_a4">{t('GST invoice A4')}</option>
                  <option value="a5">{t('GST invoice A5')}</option>
                  <option value="thermal_80mm">{t('Thermal receipt 80mm')}</option>
                  <option value="thermal_58mm">{t('Thermal receipt 58mm')}</option>
                  <option value="doc:credit_note">{t('Credit Note')}</option>
                  <option value="doc:receipt">{t('Receipt')}</option>
                  <option value="doc:payment">{t('Payment Voucher')}</option>
                  <option value="doc:purchase">{t('Purchase Bill')}</option>
                </select>
                <button type="button" className="btn-action btn-light btn-sm" onClick={() => window.print()} title={t('Test print preview')}>
                  <Printer size={13} /> {t('Test Print')}
                </button>
              </div>
            </div>
            <div className="box-card-body" style={{ background: '#e2e8f0', maxHeight: 'calc(100vh - 190px)', overflow: 'auto' }}>
              <div style={{ zoom: previewFormat.startsWith('thermal_') ? 0.9 : previewFormat === 'a5' ? 0.78 : 0.55, background: '#fff', color: '#0f172a', padding: previewFormat.startsWith('thermal_') ? 8 : 0, maxWidth: previewFormat === 'a5' ? '148mm' : undefined }}>
                {previewFormat.startsWith('doc:') ? (
                  <DocPrint kind={previewFormat.slice(4)} doc={sampleDoc(previewFormat.slice(4))} store={{ ...store, ...form, invoiceConfig: form.invoiceConfig }} preview />
                ) : (
                  <PrintDocument
                    invoice={{ ...sample, paymentStatus: 'unpaid' }}
                    store={{ ...store, ...form, invoiceConfig: form.invoiceConfig }}
                    profile={newProfile}
                    format={previewFormat === 'pharma_a4' && !newProfile.features.drugLicense ? 'standard_a4' : previewFormat}
                    onEditPart={onEditPreviewPart}
                    preview
                  />
                )}
              </div>
            </div>
            <div className="box-card-body"><div className="form-hint">{t('Click any highlighted part (logo, title, terms, footer, signature) to edit it directly. Click "Save design" to apply.')}</div></div>
          </div>

          <ImagePrepModal
            open={Boolean(prepImage)}
            file={prepImage?.file}
            kind={prepImage?.kind}
            onCancel={() => setPrepImage(null)}
            onConfirm={(dataUrl) => { const k = prepImage.kind; setPrepImage(null); uploadDataUrl(k, dataUrl); }}
          />
        </div>
      )}

      {tab === 'Defaults & Messages' && (
        <div>
          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title">{t('Defaults for new bills and items')}</div></div>
            <div className="box-card-body">
              <div className="form-grid g5">
                <Field label={t('GST % for new items')}>
                  <select className="form-input" disabled={disabled} value={String(form.billDefaults.gstRate)} onChange={e => set('billDefaults', { ...form.billDefaults, gstRate: e.target.value })}>
                    <option value="">{t('Industry default')} ({newProfile.defaults.gstRate}%)</option>
                    {GST_RATES.map(g => <option key={g} value={String(g)}>{g}%</option>)}
                  </select>
                </Field>
                <Field label={t('Unit for new items')}>
                  <input className="form-input" list="unit-list" maxLength={20} disabled={disabled} value={form.billDefaults.unit} placeholder={newProfile.defaults.unit} onChange={e => set('billDefaults', { ...form.billDefaults, unit: e.target.value })} />
                  <datalist id="unit-list">{(newProfile.units || []).map(u => <option key={u} value={u} />)}</datalist>
                </Field>
                <Field label={t('New bill starts as')}>
                  <select className="form-input" disabled={disabled} value={form.billDefaults.billMode} onChange={e => set('billDefaults', { ...form.billDefaults, billMode: e.target.value })}>
                    <option value="Cash">{t('Cash')}</option>
                    <option value="Credit">{t('Credit (udhaar)')}</option>
                  </select>
                </Field>
                <Field label={t('Due days on credit bills')} hint={t("A customer's own credit days win")}>
                  <input type="number" min="0" max="365" className="form-input" disabled={disabled} value={form.billDefaults.dueDays} onChange={e => set('billDefaults', { ...form.billDefaults, dueDays: e.target.value })} />
                </Field>
                <Field label={t('Copies to print (A4/A5)')}>
                  <select className="form-input" disabled={disabled} value={form.billDefaults.printCopies} onChange={e => set('billDefaults', { ...form.billDefaults, printCopies: Number(e.target.value) })}>
                    <option value={1}>1 · {t('Original')}</option>
                    <option value={2}>2 · {t('Original + Duplicate')}</option>
                    <option value={3}>3 · {t('Original + Duplicate + Triplicate')}</option>
                  </select>
                </Field>
                <Field label={t('Staff max discount %')} hint={t('100 = no limit')}>
                  <input type="number" min="0" max="100" step="0.5" className="form-input" disabled={disabled} value={form.billDefaults.staffMaxDiscountPercent} onChange={e => set('billDefaults', { ...form.billDefaults, staffMaxDiscountPercent: e.target.value })} />
                </Field>
              </div>
            </div>
          </div>

          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title">{t('Extra fields')}</div></div>
            <div className="box-card-body">
              <div className="form-grid g2" style={{ alignItems: 'start' }}>
                {[['items', t('On items')], ['customers', t('On customers')]].map(([entity, label]) => (
                  <div key={entity}>
                    <div className="form-label">{label}</div>
                    {form.customFields[entity].map((cf, i) => (
                      <div key={i} className="toolbar-group" style={{ marginBottom: 6 }}>
                        <input className="form-input" style={{ flex: 1 }} maxLength={30} disabled={disabled} value={cf.label} placeholder={entity === 'items' ? t('e.g. Salt group') : t('e.g. Route')}
                          onChange={e => set('customFields', { ...form.customFields, [entity]: form.customFields[entity].map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                        <label className="small" style={{ display: 'flex', gap: 4, alignItems: 'center', whiteSpace: 'nowrap' }}>
                          <input type="checkbox" disabled={disabled} checked={Boolean(cf.showOnBill)} onChange={e => set('customFields', { ...form.customFields, [entity]: form.customFields[entity].map((x, j) => (j === i ? { ...x, showOnBill: e.target.checked } : x)) })} /> {t('Print on bill')}
                        </label>
                        <button type="button" className="icon-btn" disabled={disabled} onClick={() => set('customFields', { ...form.customFields, [entity]: form.customFields[entity].filter((_, j) => j !== i) })}><Trash2 size={14} color="var(--danger)" /></button>
                      </div>
                    ))}
                    {form.customFields[entity].length < 6 && !disabled && (
                      <button type="button" className="btn-action btn-light btn-sm" onClick={() => set('customFields', { ...form.customFields, [entity]: [...form.customFields[entity], { label: '', showOnBill: false }] })}>+ {t('Add field')}</button>
                    )}
                  </div>
                ))}
              </div>
              <div className="form-hint">{t('Up to 6 each. They appear on the item / customer form and in Excel import and export. Removing a field hides it; values already saved are kept.')}</div>
            </div>
          </div>

          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title">{t('WhatsApp messages')}</div></div>
            <div className="box-card-body">
              {TEMPLATE_KINDS.map(([k, label]) => (
                <div key={k} className="form-grid g2" style={{ alignItems: 'start', marginBottom: '0.75rem' }}>
                  <Field label={t(label)} hint={`${t('You can use')}: ${TEMPLATE_FIELDS[k].map(x => `{${x}}`).join(' ')}`}>
                    <textarea className="form-input" rows={6} maxLength={1000} disabled={disabled} value={form.messageTemplates[k] || DEFAULT_TEMPLATES[k]} onChange={e => set('messageTemplates', { ...form.messageTemplates, [k]: e.target.value })} />
                    {form.messageTemplates[k] && !disabled && <button type="button" className="link-btn" onClick={() => set('messageTemplates', { ...form.messageTemplates, [k]: '' })}>{t('Back to the standard message')}</button>}
                  </Field>
                  <div>
                    <div className="form-label">{t('Example')}</div>
                    <div style={{ whiteSpace: 'pre-wrap', background: '#dcf8c6', color: '#0f172a', borderRadius: 8, padding: '0.5rem 0.7rem', fontSize: '0.82rem' }}>
                      {fillTemplate(form.messageTemplates[k] || DEFAULT_TEMPLATES[k], SAMPLE_VARS)}
                    </div>
                  </div>
                </div>
              ))}
              <div className="form-hint">{t('Lines whose fields are empty are left out (for example the UPI line when no UPI ID is set).')}</div>
            </div>
          </div>
          {isOwner && <button className="btn-action btn-blue" disabled={saving} onClick={saveStore} style={{ marginBottom: '1.25rem' }}><Save size={14} /> {t('Save')}</button>}
        </div>
      )}

      {tab === 'Tally & CA' && (
        <div>
          <TallyFileCard store={store} />
          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title">{t('TallyPrime company & ledger names')}</div><HelpLink guide="tally-auto">{t('How to connect Tally (step by step)')}</HelpLink></div>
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
                    ['cashLedger', 'Cash'], ['bankLedger', 'Bank (main account)'], ['purchaseLedger', 'Purchase'],
                    ['salesReturnLedger', 'Sales return'], ['purchaseReturnLedger', 'Purchase return']
                  ].map(([k, l]) => (
                    <Field key={k} label={`${t(l)} ${t('ledger')}`}><input className="form-input" value={ledgerMap[k] || ''} onChange={e => setLedgerMap({ ...ledgerMap, [k]: e.target.value })} /></Field>
                  ))}
                </div>
              )}
              {ledgerMap && (
                <details className="tally-advanced">
                  <summary>{t('More ledgers (ask your CA) — leave blank to use the ledgers above')}</summary>
                  <div className="form-hint" style={{ margin: '0.4rem 0 0.6rem' }}>{t('Many CAs keep GST paid on purchases (input) apart from GST on sales (output), a purchase ledger per GST rate, and a separate bank for UPI or card money. Fill only what your CA asks for.')}</div>
                  <div className="form-grid g3">
                    {[['inputCgstLedger', 'Input CGST (purchases)'], ['inputSgstLedger', 'Input SGST (purchases)'], ['inputIgstLedger', 'Input IGST (purchases)'],
                      ['upiLedger', 'UPI money goes to (bank)'], ['cardLedger', 'Card money goes to (bank)'], ['chequeLedger', 'Cheque / NEFT goes to (bank)']].map(([k, l]) => (
                      <Field key={k} label={t(l)}><input className="form-input" value={ledgerMap[k] || ''} placeholder={t('same as above')} onChange={e => setLedgerMap({ ...ledgerMap, [k]: e.target.value })} /></Field>
                    ))}
                  </div>
                  <div className="form-label" style={{ marginTop: '0.5rem' }}>{t('Purchase ledger per GST rate')}</div>
                  <div className="form-grid g4">
                    {GST_RATES.filter(r => r > 0).map(r => (
                      <Field key={r} label={`${t('Purchase')} @${r}%`}>
                        <input className="form-input" value={ledgerMap.purchaseLedgers?.[r] || ''} placeholder={ledgerMap.purchaseLedger || 'Purchase Account'}
                          onChange={e => setLedgerMap({ ...ledgerMap, purchaseLedgers: { ...(ledgerMap.purchaseLedgers || {}), [r]: e.target.value } })} />
                      </Field>
                    ))}
                  </div>
                </details>
              )}
              {isOwner && (
                <div className="tally-options">
                  <label className="check-row">
                    <input type="checkbox" checked={Boolean(form.tallySendBatches)} disabled={form.tallyMode === 'accounting'} onChange={e => set('tallySendBatches', e.target.checked)} />
                    <span><strong>{t('Send batch number and expiry to Tally')}</strong><br /><span className="small muted">{t('Turn on only if your CA keeps batch-wise stock in Tally (common for medicines).')}</span></span>
                  </label>
                  <label className="check-row">
                    <input type="checkbox" checked={Boolean(form.tallyKeepCancelled)} onChange={e => set('tallyKeepCancelled', e.target.checked)} />
                    <span><strong>{t('Keep cancelled bills in Tally too')}</strong><br /><span className="small muted">{t('A bill cancelled before it reached Tally is still created there, marked Cancelled — so Tally shows every bill number (GST series).')}</span></span>
                  </label>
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

      {tab === 'Security & Staff' && isOwner && <TeamCard />}
      {tab === 'Security & Staff' && (
        <div className="box-card">
          <div className="box-card-header"><div className="box-card-title"><Lock size={15} style={{ verticalAlign: 'middle' }} /> {t('Who can do what')}</div></div>
          <div className="box-card-body">
            <p className="small muted" style={{ marginBottom: '0.75rem' }}>
              {t('Every person signs in with their own email and password. On a shared counter PC use the account menu → Switch user: the other person types their own password. Each business is completely separate: no other business, and no person outside your team, can see your data.')}
            </p>
            <div className="table-responsive">
              <table className="ms-table">
                <thead><tr><th>{t('Work')}</th><th className="center">{t('Owner')}</th><th className="center">{t('Salesman')}</th><th className="center">CA</th></tr></thead>
                <tbody>
                  {ROLE_MATRIX.map(([what, o, s, c]) => (
                    <tr key={what}><td>{t(what)}</td>{[o, s, c].map((v, i) => <td key={i} className="center">{v === 'yes' ? <span className="text-green strong">✓</span> : v === 'no' ? <span className="text-red">✕</span> : <span className="small muted">{t(v)}</span>}</td>)}</tr>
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
            <div className="box-card-header"><div className="box-card-title"><HardDrive size={15} style={{ verticalAlign: 'middle' }} /> {t('Backups')}</div><HelpLink guide="backup" /></div>
            <div className="box-card-body">
              {backups.mode === 'db' ? (
                <div className="notice" style={{ display: 'block' }}>
                  {t('A backup of this store is saved')} <strong>{t('automatically every day')}</strong> {t('in the online database (last {n} days kept).', { n: backups.keep || 7 })}
                  <div className="small" style={{ marginTop: 4 }}>{t('Also download a backup file once a week and keep it on your PC or Google Drive.')}</div>
                </div>
              ) : (
                <div className="notice" style={{ display: 'block' }}>
                  {info?.autoBackup !== false ? <>{t('A backup of this store is saved')} <strong>{t('automatically every day')}</strong> {t('(last 30 kept) in:')}</> : <>{t('Automatic backup is')} <strong>{t('off')}</strong>{t('. Backup folder:')}</>}
                  <div className="mono strong" style={{ marginTop: 4, wordBreak: 'break-all' }}>{backups.dir || info?.backupDir || '…'}</div>
                  <div className="small" style={{ marginTop: 4 }}>{t('Copy this folder to a pen drive or Google Drive at least once a week — if this PC\'s disk fails, those copies are your only data.')}</div>
                </div>
              )}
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
                <thead><tr><th>{t('Backup file')}</th><th>{t('Saved')}</th><th className="right">{t('Size')}</th><th /></tr></thead>
                <tbody>
                  {backups.files.length === 0 && <Empty colSpan={4}>{t('No backup files yet (first automatic backup runs shortly after start-up)')}</Empty>}
                  {backups.files.slice(0, 10).map(fl => (
                    <tr key={fl.id || fl.name}>
                      <td className="mono small">{fl.name}</td><td>{fmtDateTime(fl.modifiedAt)}</td><td className="right">{Math.max(1, Math.round(fl.bytes / 1024))} KB</td>
                      <td className="right">{fl.id && <button className="btn-action btn-light btn-sm" title={t('Download')} onClick={() => api.downloadSavedBackup(fl.id, fl.name).catch(err => toast.error(err.message))}><Download size={13} /></button>}</td>
                    </tr>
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

/** Tally by file: for when the agent cannot run (e.g. the CA's Tally is on another PC). */
const TALLY_KINDS = [['sales', 'Sales bills'], ['purchase', 'Purchase bills'], ['notes', 'Credit / debit notes'], ['money', 'Receipts, payments, expenses']];
function TallyFileCard({ store }) {
  const t = useT();
  const [range, setRange] = useState(() => datePreset('month'));
  const [kinds, setKinds] = useState(TALLY_KINDS.map(k => k[0]));
  const get = (part) => api.downloadTallyFile(part, store._id, range, kinds.join(',')).catch(err => toast.error(err.message));
  return (
    <div className="box-card">
      <div className="box-card-header"><div className="box-card-title"><Download size={15} style={{ verticalAlign: 'middle' }} /> {t('Send to Tally by file')}</div><HelpLink guide="tally-file" /></div>
      <div className="box-card-body">
        <p className="small muted" style={{ marginTop: 0 }}>{t('Use this when the Tally agent is not running, or your CA uses Tally on another computer. If the agent already sends everything, you do not need this.')}</p>
        <RangePicker from={range.from} to={range.to} onChange={setRange} />
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem 1rem', margin: '0.75rem 0' }}>
          {TALLY_KINDS.map(([k, label]) => (
            <label key={k} className="check-row" style={{ margin: 0 }}>
              <input type="checkbox" checked={kinds.includes(k)} onChange={e => setKinds(e.target.checked ? [...kinds, k] : kinds.filter(x => x !== k))} />
              <span>{t(label)}</span>
            </label>
          ))}
        </div>
        <div className="toolbar-group">
          <button className="btn-action btn-light" disabled={!kinds.length} onClick={() => get('masters')}><Download size={14} /> {t('Step 1: Masters file')}</button>
          <button className="btn-action btn-blue" disabled={!kinds.length} onClick={() => get('vouchers')}><Download size={14} /> {t('Step 2: Vouchers file')}</button>
        </div>
        <ol className="small" style={{ margin: '0.75rem 0 0', paddingLeft: '1.2rem' }}>
          <li>{t('Open the right company in TallyPrime.')}</li>
          <li>{t('Import → Masters → choose the Step 1 file (ledgers and stock items).')}</li>
          <li>{t('Import → Transactions → choose the Step 2 file (bills, notes, receipts, payments).')}</li>
          <li>{t('Import each period only once; Tally shows an error for vouchers it already has.')}</li>
        </ol>
      </div>
    </div>
  );
}

/** Lock books up to a date (after the GST return is filed / the CA closes the year). */
function LockBooksCard({ store, onStoreUpdated }) {
  const t = useT();
  const [date, setDate] = useState(store.lockDate || '');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setDate(store.lockDate || ''); }, [store.lockDate]);
  const save = async (value) => {
    if (value && !window.confirm(t('Lock all bills, purchases, notes and payments dated on or before {d}? Nobody can add, change or cancel them after this.', { d: value.split('-').reverse().join('-') }))) return;
    setBusy(true);
    try {
      const updated = await api.updateStore(store._id, { lockDate: value });
      onStoreUpdated(updated);
      toast.success(value ? t('Books locked up to {d}', { d: value.split('-').reverse().join('-') }) : t('Books unlocked'));
    } catch (err) { toast.error(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="box-card">
      <div className="box-card-header"><div className="box-card-title"><Lock size={15} style={{ verticalAlign: 'middle' }} /> {t('Lock books (after GST filing / audit)')}</div><HelpLink guide="audit" /></div>
      <div className="box-card-body">
        <p className="small muted" style={{ marginTop: 0 }}>{t('After your CA files the GST return for a month (or closes the year), lock the books up to that date. Bills, purchases, notes and payments of that period then cannot be added, changed or cancelled — so what the auditor saw never changes.')}</p>
        <div className="toolbar-group">
          <input type="date" className="form-input" style={{ maxWidth: 200 }} value={date} onChange={e => setDate(e.target.value)} />
          <button type="button" className="btn-action btn-blue" disabled={busy || !date || date === (store.lockDate || '')} onClick={() => save(date)}><Lock size={14} /> {t('Lock up to this date')}</button>
          {store.lockDate && <button type="button" className="btn-action btn-light" disabled={busy} onClick={() => window.confirm(t('Remove the lock? Old records can be changed again (this is written in the activity log).')) && save('')}>{t('Unlock')}</button>}
        </div>
        <div className="small" style={{ marginTop: 6 }}>{store.lockDate
          ? <span className="text-green strong">{t('Locked up to {d}', { d: store.lockDate.split('-').reverse().join('-') })}</span>
          : <span className="muted">{t('Not locked')}</span>}</div>
      </div>
    </div>
  );
}
