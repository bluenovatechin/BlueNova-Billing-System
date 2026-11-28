import React, { useEffect, useState } from 'react';
import { LogIn, UserPlus, KeyRound, Users, Trash2, ShieldCheck } from 'lucide-react';
import { api, session } from '../api';
import { useT } from '../prefs';
import { Modal, Field, Empty, toast, PasswordInput } from './ui';
import { fmtDateTime } from '../utils/format';

const ROLE_LABEL = { owner: 'Owner', salesperson: 'Salesman', ca: 'CA / Accountant' };

/** Removes ?reset=… from the address bar (after use, or when going back to sign in). */
export function clearResetFromUrl() {
  if (/[?#&]reset=/.test(window.location.href)) window.history.replaceState({}, '', window.location.pathname);
}

/** Sign in / create account / forgot password / reset password. */
export function AuthScreen({ onSignedIn, resetToken }) {
  const t = useT();
  const [mode, setMode] = useState(resetToken ? 'reset' : 'login');
  const [f, setF] = useState({ name: '', businessName: '', email: '', password: '', password2: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [config, setConfig] = useState({ signup: true });
  const [remember, setRemember] = useState(session.remember);
  useEffect(() => { api.authConfig().then(setConfig).catch(() => {}); }, []);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setInfo('');
    if ((mode === 'signup' || mode === 'reset') && f.password !== f.password2) return setError(t('The two passwords do not match'));
    setBusy(true);
    try {
      if (mode === 'login') onSignedIn((await api.login({ email: f.email, password: f.password })).token);
      if (mode === 'signup') onSignedIn((await api.signup({ name: f.name, businessName: f.businessName, email: f.email, password: f.password })).token);
      if (mode === 'forgot') setInfo((await api.forgotPassword(f.email)).message);
      if (mode === 'reset') {
        const r = await api.resetPassword(resetToken, f.password);
        onSignedIn(r.token);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const title = { login: t('Sign in'), signup: t('Create your account'), forgot: t('Forgot password'), reset: t('Set a new password') }[mode];
  return (
    <div className="auth-wrap">
      <form className="auth-card box-card" onSubmit={submit}>
        <div className="box-card-body">
          <div className="auth-brand"><img src="/logo-mark.png" alt="" className="auth-logo" />BlueNova <span>Billing</span></div>
          <h1 className="page-title" style={{ marginBottom: 4 }}>{title}</h1>
          <p className="page-subtitle">
            {mode === 'signup' ? t('Free 14-day trial. Your business data is private: no other business can see it.')
              : mode === 'forgot' ? (config.emailReset ? t('Enter your email. If an account exists, you will get a link to set a new password.') : t('Email is not set up on this server. Ask your store owner to set a new password for you (Settings → Security & Staff).'))
                : mode === 'reset' ? t('Choose a new password with at least 8 characters.')
                  : t('Billing, stock, GST and accounts for your store.')}
          </p>
          {error && <div className="notice notice-error">{error}</div>}
          {info && <div className="notice">{info}</div>}
          {mode === 'signup' && (
            <>
              <Field label={t('Your name')}><input className="form-input" autoComplete="name" value={f.name} onChange={set('name')} required /></Field>
              <Field label={t('Business name')}><input className="form-input" autoComplete="organization" value={f.businessName} onChange={set('businessName')} required /></Field>
            </>
          )}
          {mode !== 'reset' && (
            <Field label={t('Email')}><input type="email" className="form-input" autoComplete="email" inputMode="email" value={f.email} onChange={set('email')} required autoFocus /></Field>
          )}
          {mode !== 'forgot' && (
            <Field label={mode === 'login' ? t('Password') : t('New password')}>
              <PasswordInput autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'login' ? undefined : 8} value={f.password} onChange={set('password')} required showStrength={mode !== 'login'} />
            </Field>
          )}
          {mode === 'login' && (
            <label className="check-row">
              <input type="checkbox" checked={remember} onChange={e => { setRemember(e.target.checked); session.setRemember(e.target.checked); }} />
              <span>{t('Keep me signed in on this device')}</span>
            </label>
          )}
          {mode === 'login' && !remember && <div className="form-hint" style={{ marginTop: -6, marginBottom: 8 }}>{t('You will be signed out when you close the browser (use this on a shared or public computer).')}</div>}
          {(mode === 'signup' || mode === 'reset') && (
            <Field label={t('Repeat password')}><PasswordInput autoComplete="new-password" value={f.password2} onChange={set('password2')} required /></Field>
          )}
          <button type="submit" className="btn-action btn-blue auth-submit" disabled={busy}>
            {mode === 'signup' ? <UserPlus size={16} /> : <LogIn size={16} />} {busy ? t('Please wait…') : mode === 'forgot' ? t('Send reset link') : title}
          </button>
          <div className="auth-links">
            {mode === 'login' && <button type="button" className="link-btn" onClick={() => setMode('forgot')}>{t('Forgot password?')}</button>}
            {mode === 'login' && config.signup && <button type="button" className="link-btn" onClick={() => setMode('signup')}>{t('New here? Create an account')}</button>}
            {mode !== 'login' && <button type="button" className="link-btn" onClick={() => { clearResetFromUrl(); setMode('login'); setError(''); setInfo(''); }}>{t('Back to sign in')}</button>}
          </div>
        </div>
      </form>
    </div>
  );
}

/** Change my password (other devices are signed out). */
export function ChangePasswordModal({ onClose, onToken }) {
  const t = useT();
  const [f, setF] = useState({ currentPassword: '', newPassword: '', again: '' });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (f.newPassword !== f.again) return toast.error(t('The two passwords do not match'));
    setBusy(true);
    try {
      const r = await api.changePassword({ currentPassword: f.currentPassword, newPassword: f.newPassword });
      onToken(r.token);
      toast.success(t('Password changed. Other devices are signed out.'));
      onClose();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={t('Change password')} onClose={onClose} width={420}
      footer={<><button className="btn-action btn-light" onClick={onClose}>{t('Cancel')}</button><button className="btn-action btn-blue" disabled={busy} onClick={save}><KeyRound size={14} /> {t('Save')}</button></>}>
      <Field label={t('Current password')}><PasswordInput autoComplete="current-password" value={f.currentPassword} onChange={e => setF({ ...f, currentPassword: e.target.value })} /></Field>
      <Field label={t('New password')} hint={t('At least 8 characters')}><PasswordInput showStrength autoComplete="new-password" value={f.newPassword} onChange={e => setF({ ...f, newPassword: e.target.value })} /></Field>
      <Field label={t('Repeat new password')}><PasswordInput autoComplete="new-password" value={f.again} onChange={e => setF({ ...f, again: e.target.value })} /></Field>
    </Modal>
  );
}

/** Settings → Security & Staff: everyone who can sign in to this business. */
export function TeamCard() {
  const t = useT();
  const [list, setList] = useState([]);
  const [stores, setStores] = useState([]);
  useEffect(() => { api.getStores().then(setStores).catch(() => {}); }, []);
  const [adding, setAdding] = useState(null);
  const load = () => api.getTeam().then(setList).catch(err => toast.error(err.message));
  useEffect(() => { load(); }, []);

  const save = async () => {
    try {
      await api.addTeamMember(adding);
      toast.success(t('{name} can now sign in with {email}', { name: adding.name, email: adding.email }));
      setAdding(null);
      load();
    } catch (err) {
      toast.error(err.message);
    }
  };
  const update = async (m, patch) => {
    try { await api.updateTeamMember(m._id, patch); load(); } catch (err) { toast.error(err.message); }
  };
  // Forgotten password: the Owner sets a new one (and tells them), or emails them a reset link
  const [pwFor, setPwFor] = useState(null);
  const [newPw, setNewPw] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const resetPw = (m) => { setPwFor(m); setNewPw(''); };
  const savePw = async () => {
    setPwBusy(true);
    try {
      await api.setTeamPassword(pwFor._id, newPw);
      toast.success(t('Password changed. Tell {name} the new password; they were signed out everywhere.', { name: pwFor.name }));
      setPwFor(null);
    } catch (err) { toast.error(err.message); } finally { setPwBusy(false); }
  };
  const mailReset = async () => {
    setPwBusy(true);
    try {
      const r = await api.sendTeamReset(pwFor._id);
      toast.success(t('A link to set a new password was emailed to {email}', { email: r.email }));
      setPwFor(null);
    } catch (err) { toast.error(err.message); } finally { setPwBusy(false); }
  };
  const remove = async (m) => {
    if (!window.confirm(t('Remove {name}? They will be signed out and cannot sign in again.', { name: m.name }))) return;
    try { await api.removeTeamMember(m._id); load(); } catch (err) { toast.error(err.message); }
  };

  return (
    <div className="box-card">
      <div className="box-card-header">
        <div className="box-card-title"><Users size={15} style={{ verticalAlign: 'middle' }} /> {t('Team logins')}</div>
        <button className="btn-action btn-blue btn-sm" onClick={() => setAdding({ name: '', email: '', password: '', role: 'salesperson', storeIds: [] })}><UserPlus size={14} /> {t('Add person')}</button>
      </div>
      <div className="table-responsive">
        <table className="ms-table">
          <thead><tr><th>{t('Name')}</th><th>{t('Email')}</th><th>{t('Role')}</th><th>{t('Stores')}</th><th>{t('Last sign-in')}</th><th /></tr></thead>
          <tbody>
            {list.length === 0 && <Empty colSpan={6}>{t('Only you so far')}</Empty>}
            {list.map(m => (
              <tr key={m._id} style={m.status === 'disabled' ? { opacity: 0.55 } : undefined}>
                <td className="strong">{m.name}{m.you && <span className="small muted"> ({t('you')})</span>}{m.mainOwner && <div className="small muted">{t('Main owner')}</div>}{m.status === 'disabled' && <div className="small text-red">{t('Login disabled')}</div>}</td>
                <td className="small">{m.email}</td>
                <td>
                  <select className="form-input" style={{ padding: '0.2rem 0.4rem' }} disabled={m.you || m.mainOwner} value={m.role} onChange={e => update(m, { role: e.target.value })}>
                    {Object.entries(ROLE_LABEL).map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
                  </select>
                </td>
                <td className="small">{m.storeIds?.length ? stores.filter(s => m.storeIds.includes(s._id)).map(s => s.name).join(', ') : t('All stores')}</td>
                <td className="small muted">{m.lastLoginAt ? fmtDateTime(m.lastLoginAt) : '—'}</td>
                <td className="right nowrap">
                  {!m.you && !m.mainOwner && <button className="btn-action btn-light btn-sm" title={t('Forgot password? Set a new one')} onClick={() => resetPw(m)}><KeyRound size={13} /></button>}{' '}
                  {!m.you && !m.mainOwner && <button className="btn-action btn-light btn-sm" title={m.status === 'disabled' ? t('Allow sign-in again') : t('Stop this login (keeps their history)')} onClick={() => update(m, { status: m.status === 'disabled' ? 'active' : 'disabled' })}>{m.status === 'disabled' ? t('Enable') : t('Disable')}</button>}{' '}
                  {!m.you && !m.mainOwner && <button className="btn-action btn-clear btn-sm" title={t('Remove')} onClick={() => remove(m)}><Trash2 size={13} /></button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="box-card-body"><div className="form-hint">{t('Each person signs in with their own email and password and sees only this business. Give each person their first password yourself. On a shared counter PC use the account menu → Switch user: the next person types their own password. If someone forgets, press the key button to set a new password or email them a reset link.')}</div></div>
      {pwFor && (
        <Modal title={t('New password for {name}', { name: pwFor.name })} onClose={() => setPwFor(null)} width={440}
          footer={<>
            <button className="btn-action btn-light" disabled={pwBusy} onClick={mailReset}>{t('Email them a reset link')}</button>
            <button className="btn-action btn-blue" disabled={pwBusy || newPw.length < 8} onClick={savePw}><KeyRound size={14} /> {t('Set password')}</button>
          </>}>
          <p className="small muted" style={{ marginTop: 0 }}>{t('Set a new password and tell {name}, or send a link to {email} so they choose it themselves. Either way they are signed out on every device.', { name: pwFor.name, email: pwFor.email })}</p>
          <Field label={t('New password')} hint={t('At least 8 characters')}><PasswordInput showStrength autoFocus autoComplete="new-password" value={newPw} onChange={e => setNewPw(e.target.value)} /></Field>
        </Modal>
      )}
      {adding && (
        <Modal title={t('Add person')} onClose={() => setAdding(null)} width={520}
          footer={<><button className="btn-action btn-light" onClick={() => setAdding(null)}>{t('Cancel')}</button><button className="btn-action btn-blue" onClick={save}><UserPlus size={14} /> {t('Add')}</button></>}>
          <div className="form-grid g2">
            <Field label={t('Name')}><input className="form-input" autoFocus value={adding.name} onChange={e => setAdding({ ...adding, name: e.target.value })} /></Field>
            <Field label={t('Email (their login)')}><input type="email" className="form-input" value={adding.email} onChange={e => setAdding({ ...adding, email: e.target.value })} /></Field>
            <Field label={t('First password')} hint={t('Give it to them; they can change it after signing in')}><PasswordInput showStrength autoComplete="new-password" value={adding.password} onChange={e => setAdding({ ...adding, password: e.target.value })} /></Field>
            <Field label={t('Role')}>
              <select className="form-input" value={adding.role} onChange={e => setAdding({ ...adding, role: e.target.value })}>
                {Object.entries(ROLE_LABEL).map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
              </select>
            </Field>
          </div>
          {stores.length > 1 && (
            <>
              <div className="form-label">{t('Stores (none ticked = all stores)')}</div>
              {stores.map(s => (
                <label key={s._id} style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 4 }}>
                  <input type="checkbox" checked={adding.storeIds.includes(s._id)} onChange={e => setAdding({ ...adding, storeIds: e.target.checked ? [...adding.storeIds, s._id] : adding.storeIds.filter(x => x !== s._id) })} /> {s.name}
                </label>
              ))}
            </>
          )}
        </Modal>
      )}
    </div>
  );
}

/** Platform Super Admin: every business on this server. */
export function AdminModal({ onClose }) {
  const t = useT();
  const [list, setList] = useState(null);
  const [testTo, setTestTo] = useState('');
  const [testResult, setTestResult] = useState(null);
  const load = () => api.getBusinesses().then(setList).catch(err => toast.error(err.message));
  const testEmail = async () => {
    setTestResult({ busy: true });
    try { setTestResult(await api.sendTestEmail(testTo.trim())); } catch (err) { setTestResult({ ok: false, error: err.message }); }
  };
  useEffect(() => { load(); }, []);
  const toggle = async (b) => {
    const next = b.status === 'active' ? 'suspended' : 'active';
    if (!window.confirm(t('{action} {name}?', { action: next === 'suspended' ? t('Suspend') : t('Re-activate'), name: b.name }))) return;
    try { await api.setBusinessStatus(b._id, next); load(); } catch (err) { toast.error(err.message); }
  };
  return (
    <Modal title={<span><ShieldCheck size={16} style={{ verticalAlign: 'middle' }} /> {t('Platform admin — businesses')}</span>} onClose={onClose} width={1000}>
      <div className="box-card" style={{ marginBottom: '1rem' }}>
        <div className="box-card-body">
          <div className="form-label">{t('Email setup (Brevo)')}</div>
          <div className="toolbar-group">
            <input type="email" className="form-input" style={{ flex: 1, minWidth: 200 }} placeholder={t('Send to (empty = your own email)')} value={testTo} onChange={e => setTestTo(e.target.value)} />
            <button className="btn-action btn-light" disabled={testResult?.busy} onClick={testEmail}>{t('Send test email')}</button>
          </div>
          {testResult && !testResult.busy && (
            <div className={`notice ${testResult.ok ? '' : 'notice-error'}`} style={{ marginTop: 8 }}>
              {testResult.ok ? t('Sent to {to} through {p}. Check the inbox (and spam).', { to: testResult.to, p: testResult.provider }) : `${t('Not sent')}: ${testResult.error}`}
              {testResult.appUrl === '' && <div>{t('APP_URL is not set on the server, so links in emails will not work.')}</div>}
            </div>
          )}
        </div>
      </div>
      {!list ? <div className="muted">{t('Loading…')}</div> : (
        <div className="table-responsive">
          <table className="ms-table">
            <thead><tr><th>{t('Business')}</th><th>{t('Owner')}</th><th>{t('Stores')}</th><th className="right">{t('Users')}</th><th className="right">{t('Bills (30 days)')}</th><th>{t('Plan')}</th><th>{t('Since')}</th><th /></tr></thead>
            <tbody>
              {list.length === 0 && <Empty colSpan={8}>{t('No businesses yet')}</Empty>}
              {list.map(b => (
                <tr key={b._id} style={b.status !== 'active' ? { opacity: 0.6 } : undefined}>
                  <td className="strong">{b.name}{b.status !== 'active' && <div className="small text-red">{t('Suspended')}</div>}</td>
                  <td className="small">{b.owner}</td>
                  <td className="small">{b.stores.join(', ') || '—'}</td>
                  <td className="right">{b.users}</td>
                  <td className="right">{b.bills30d}</td>
                  <td className="small">{b.plan}{b.trialEndsAt ? ` · ${t('trial to')} ${new Date(b.trialEndsAt).toLocaleDateString('en-IN')}` : ''}</td>
                  <td className="small">{new Date(b.createdAt).toLocaleDateString('en-IN')}</td>
                  <td className="right"><button className={`btn-action btn-sm ${b.status === 'active' ? 'btn-clear' : 'btn-light'}`} onClick={() => toggle(b)}>{b.status === 'active' ? t('Suspend') : t('Re-activate')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}
