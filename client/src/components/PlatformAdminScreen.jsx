import React, { useEffect, useMemo, useState } from 'react';
import { ShieldCheck, Search, Plus, RefreshCw, Mail, Ban, CheckCircle, ChevronDown, ChevronRight, CalendarPlus, Building2, Users, FileText, AlertTriangle } from 'lucide-react';
import { api } from '../api';
import { useT } from '../prefs';
import { inr, fmtDate, fmtDateTime } from '../utils/format';
import { Modal, Field, Empty, toast, PasswordInput, CopyButton } from './ui';

const PLANS = ['trial', 'basic', 'standard', 'pro', 'enterprise'];
const ROLE = { owner: 'Owner', salesperson: 'Salesman', ca: 'CA / Accountant' };
const daysLeft = (d) => (d ? Math.ceil((new Date(d) - Date.now()) / 864e5) : null);

/**
 * BlueNova company console (Super Admin only — emails in SUPER_ADMIN_EMAILS on the server).
 * Store owners never see this screen and the server refuses them every admin request.
 */
export default function PlatformAdminScreen() {
  const t = useT();
  const [list, setList] = useState(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [open, setOpen] = useState(null);       // expanded business id
  const [detail, setDetail] = useState({});     // id -> { team, history }
  const [adding, setAdding] = useState(null);
  const [suspending, setSuspending] = useState(null);
  const [reason, setReason] = useState('');
  const [testTo, setTestTo] = useState('');
  const [testResult, setTestResult] = useState(null);

  const load = () => api.getBusinesses().then(setList).catch(err => { toast.error(err.message); setList([]); });
  useEffect(() => { load(); }, []);

  const loadDetail = async (id) => {
    try { const d = await api.getBusiness(id); setDetail(prev => ({ ...prev, [id]: d })); } catch (err) { toast.error(err.message); }
  };
  const toggleOpen = (b) => { if (open === b._id) setOpen(null); else { setOpen(b._id); loadDetail(b._id); } };

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (list || []).filter(b => {
      if (filter === 'active' && b.status !== 'active') return false;
      if (filter === 'suspended' && b.status !== 'suspended') return false;
      if (filter === 'trial' && b.plan !== 'trial') return false;
      if (filter === 'ending' && !(b.plan === 'trial' && daysLeft(b.trialEndsAt) !== null && daysLeft(b.trialEndsAt) <= 7)) return false;
      if (filter === 'idle' && b.lastActive && Date.now() - new Date(b.lastActive) < 14 * 864e5) return false;
      if (!s) return true;
      return [b.name, b.ownerName, b.ownerEmail, b.phone, ...b.stores.map(x => `${x.name} ${x.gstin} ${x.state}`)].some(v => String(v || '').toLowerCase().includes(s));
    });
  }, [list, q, filter]);

  const kpi = useMemo(() => {
    const l = list || [];
    return {
      total: l.length,
      active: l.filter(b => b.status === 'active').length,
      suspended: l.filter(b => b.status === 'suspended').length,
      trialsEnding: l.filter(b => b.plan === 'trial' && daysLeft(b.trialEndsAt) !== null && daysLeft(b.trialEndsAt) <= 7).length,
      users: l.reduce((a, b) => a + b.users, 0),
      bills30: l.reduce((a, b) => a + b.bills30d, 0)
    };
  }, [list]);

  const doSuspend = async () => {
    try {
      await api.setBusinessStatus(suspending._id, 'suspended', reason.trim());
      toast.success(t('{name} suspended — nobody of that business can sign in now', { name: suspending.name }));
      setSuspending(null); setReason(''); load(); if (open) loadDetail(open);
    } catch (err) { toast.error(err.message); }
  };
  const reactivate = async (b) => {
    if (!window.confirm(t('Re-activate {name}?', { name: b.name }))) return;
    try { await api.setBusinessStatus(b._id, 'active'); toast.success(t('{name} is active again', { name: b.name })); load(); if (open) loadDetail(open); } catch (err) { toast.error(err.message); }
  };
  const setPlan = async (b, body, msg) => {
    try { await api.setBusinessPlan(b._id, body); toast.success(msg); load(); if (open === b._id) loadDetail(b._id); } catch (err) { toast.error(err.message); }
  };
  const ownerReset = async (b) => {
    if (!window.confirm(t('Email {email} a link to set a new password?', { email: b.ownerEmail }))) return;
    try { const r = await api.sendOwnerReset(b._id); toast.success(t('Reset link sent to {email}', { email: r.email })); } catch (err) { toast.error(err.message); }
  };
  const saveNew = async () => {
    try {
      await api.createBusiness(adding);
      toast.success(t('{name} created. Give the owner their email and first password.', { name: adding.businessName }));
      setAdding(null); load();
    } catch (err) { toast.error(err.message); }
  };
  const testEmail = async () => {
    setTestResult({ busy: true });
    try { setTestResult(await api.sendTestEmail(testTo.trim())); } catch (err) { setTestResult({ ok: false, error: err.message }); }
  };

  return (
    <div>
      <div className="page-head" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <h1 className="page-title"><ShieldCheck size={20} style={{ verticalAlign: 'middle' }} /> {t('Platform admin')}</h1>
          <p className="page-subtitle">{t('Every business using BlueNova. Only platform administrators can see this; store owners cannot.')}</p>
        </div>
        <button className="btn-action btn-light" onClick={load}><RefreshCw size={14} /> {t('Refresh')}</button>
        <button className="btn-action btn-blue" onClick={() => setAdding({ businessName: '', ownerName: '', email: '', phone: '', password: '', plan: 'trial', trialDays: 14 })}><Plus size={14} /> {t('Add business')}</button>
      </div>

      <div className="kpi-grid" style={{ marginBottom: '1rem' }}>
        {[[Building2, 'Businesses', kpi.total], [CheckCircle, 'Active', kpi.active], [Ban, 'Suspended', kpi.suspended], [AlertTriangle, 'Trials ending in 7 days', kpi.trialsEnding], [Users, 'People with logins', kpi.users], [FileText, 'Bills in 30 days', kpi.bills30]].map(([Icon, label, v]) => (
          <div key={label} className="box-card kpi-card" style={{ padding: '0.8rem 1rem' }}>
            <div className="small muted"><Icon size={13} style={{ verticalAlign: 'middle' }} /> {t(label)}</div>
            <div style={{ fontSize: '1.4rem', fontWeight: 700 }}>{v}</div>
          </div>
        ))}
      </div>

      <div className="box-card">
        <div className="box-card-header">
          <div className="toolbar-group" style={{ flex: 1 }}>
            <div style={{ position: 'relative', flex: 1, minWidth: 200 }}>
              <Search size={15} className="muted" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
              <input className="form-input" style={{ paddingLeft: '2rem' }} placeholder={t('Search business, owner, email, phone, GSTIN')} value={q} onChange={e => setQ(e.target.value)} />
            </div>
            <select className="form-input" style={{ width: 'auto' }} value={filter} onChange={e => setFilter(e.target.value)}>
              <option value="all">{t('All')}</option>
              <option value="active">{t('Active')}</option>
              <option value="suspended">{t('Suspended')}</option>
              <option value="trial">{t('On trial')}</option>
              <option value="ending">{t('Trial ending in 7 days')}</option>
              <option value="idle">{t('No sign-in for 14 days')}</option>
            </select>
          </div>
        </div>
        <div className="table-responsive">
          <table className="ms-table">
            <thead><tr>
              <th /><th>{t('Business')}</th><th>{t('Owner')}</th><th>{t('Stores')}</th><th className="right">{t('Team')}</th>
              <th>{t('Plan')}</th><th className="right">{t('Bills (30 days)')}</th><th>{t('Last sign-in')}</th><th>{t('Status')}</th><th className="center">{t('Actions')}</th>
            </tr></thead>
            <tbody>
              {!list && <Empty colSpan={10}>{t('Loading…')}</Empty>}
              {list && shown.length === 0 && <Empty colSpan={10}>{t('No businesses match')}</Empty>}
              {shown.map(b => {
                const left = daysLeft(b.trialEndsAt);
                const d = detail[b._id];
                return (
                  <React.Fragment key={b._id}>
                    <tr style={b.status !== 'active' ? { background: 'rgba(220,38,38,0.05)' } : undefined}>
                      <td><button className="icon-btn" onClick={() => toggleOpen(b)} aria-label={t('Details')}>{open === b._id ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button></td>
                      <td className="strong">{b.name}<div className="small muted">{t('since')} {fmtDate(b.createdAt)}</div></td>
                      <td className="small">{b.ownerName}<div className="muted">{b.ownerEmail} <CopyButton text={b.ownerEmail} title="Copy email" /></div>{b.phone && <div className="muted">{b.phone}</div>}</td>
                      <td className="small">{b.stores.length ? b.stores.map(s => <div key={s._id}>{s.name}{s.gstin ? <span className="muted mono"> · {s.gstin}</span> : ''}</div>) : <span className="muted">{t('No store yet')}</span>}</td>
                      <td className="right small">{b.users}<div className="muted">{b.roles.owner}·{b.roles.salesperson}·{b.roles.ca}</div></td>
                      <td className="small">
                        <select className="form-input" style={{ padding: '0.15rem 0.3rem', width: 'auto' }} value={b.plan} onChange={e => setPlan(b, { plan: e.target.value }, t('Plan changed to {p}', { p: e.target.value }))}>
                          {PLANS.map(p => <option key={p} value={p}>{p}</option>)}
                        </select>
                        {b.plan === 'trial' && left !== null && <div className={left <= 3 ? 'text-red' : 'muted'}>{left >= 0 ? t('{n} days left', { n: left }) : t('ended {n} days ago', { n: -left })}</div>}
                      </td>
                      <td className="right small">{b.bills30d}<div className="muted">{inr(b.sales30d, 0)}</div></td>
                      <td className="small muted">{b.lastActive ? fmtDateTime(b.lastActive) : '—'}</td>
                      <td>{b.status === 'active' ? <span className="ms-badge ms-badge-green">{t('Active')}</span> : <span className="ms-badge ms-badge-red" title={b.suspendedReason}>{t('Suspended')}</span>}</td>
                      <td className="center nowrap">
                        {b.status === 'active'
                          ? <button className="btn-action btn-clear btn-sm" onClick={() => { setSuspending(b); setReason(''); }}><Ban size={13} /> {t('Suspend')}</button>
                          : <button className="btn-action btn-light btn-sm" onClick={() => reactivate(b)}><CheckCircle size={13} /> {t('Re-activate')}</button>}
                      </td>
                    </tr>
                    {open === b._id && (
                      <tr className="detail-row">
                        <td colSpan={10}>
                          <div className="form-grid g2" style={{ alignItems: 'start', marginBottom: 0 }}>
                            <div>
                              <div className="form-label">{t('Team')}</div>
                              {!d ? <div className="muted small">{t('Loading…')}</div> : (
                                <table className="ms-table"><tbody>
                                  {d.team.map(m => (
                                    <tr key={m.email}>
                                      <td className="small strong">{m.name}{m.mainOwner && <span className="muted"> ({t('main owner')})</span>}</td>
                                      <td className="small">{m.email}</td>
                                      <td className="small">{t(ROLE[m.role] || m.role)}</td>
                                      <td className="small muted">{m.status === 'disabled' ? <span className="text-red">{t('Disabled')}</span> : (m.lastLoginAt ? fmtDateTime(m.lastLoginAt) : t('never signed in'))}</td>
                                    </tr>
                                  ))}
                                </tbody></table>
                              )}
                              <div className="toolbar-group" style={{ marginTop: 8 }}>
                                <button className="btn-action btn-light btn-sm" onClick={() => ownerReset(b)}><Mail size={13} /> {t('Email owner a reset link')}</button>
                                <button className="btn-action btn-light btn-sm" onClick={() => setPlan(b, { extendTrialDays: 14 }, t('Trial extended by 14 days'))}><CalendarPlus size={13} /> {t('Trial +14 days')}</button>
                                <button className="btn-action btn-light btn-sm" onClick={() => setPlan(b, { extendTrialDays: 30 }, t('Trial extended by 30 days'))}><CalendarPlus size={13} /> {t('Trial +30 days')}</button>
                              </div>
                              <Field label={t('Private notes (only platform admins see these)')} style={{ marginTop: 8 }}>
                                <textarea className="form-input" rows={2} defaultValue={b.notes} onBlur={e => e.target.value !== b.notes && setPlan(b, { notes: e.target.value }, t('Notes saved'))} />
                              </Field>
                            </div>
                            <div>
                              <div className="form-label">{t('History')}</div>
                              {b.suspendedReason && <div className="notice notice-error small">{t('Suspended because')}: {b.suspendedReason}</div>}
                              {!d ? null : d.history.length === 0 ? <div className="muted small">{t('No changes yet')}</div> : (
                                <ul className="small" style={{ margin: 0, paddingLeft: '1.1rem' }}>
                                  {d.history.map((h, i) => <li key={i}><strong>{h.action}</strong>{h.note ? ` — ${h.note}` : ''} <span className="muted">· {fmtDateTime(h.at)} · {h.by}</span></li>)}
                                </ul>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="box-card">
        <div className="box-card-header"><div className="box-card-title"><Mail size={15} style={{ verticalAlign: 'middle' }} /> {t('Email setup (Brevo)')}</div></div>
        <div className="box-card-body">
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

      {suspending && (
        <Modal title={t('Suspend {name}?', { name: suspending.name })} onClose={() => setSuspending(null)} width={460}
          footer={<><button className="btn-action btn-light" onClick={() => setSuspending(null)}>{t('Cancel')}</button><button className="btn-action btn-danger" onClick={doSuspend}><Ban size={14} /> {t('Suspend')}</button></>}>
          <p className="small">{t('Nobody of this business (owner and staff) can sign in or use BlueNova until you re-activate it. Their data stays safe and unchanged.')}</p>
          <Field label={t('Reason (kept in the history)')}><input className="form-input" autoFocus value={reason} onChange={e => setReason(e.target.value)} placeholder={t('e.g. payment pending')} /></Field>
        </Modal>
      )}

      {adding && (
        <Modal title={t('Add business')} onClose={() => setAdding(null)} width={560}
          footer={<><button className="btn-action btn-light" onClick={() => setAdding(null)}>{t('Cancel')}</button><button className="btn-action btn-blue" onClick={saveNew}><Plus size={14} /> {t('Create')}</button></>}>
          <p className="small muted" style={{ marginTop: 0 }}>{t('Creates the business and its owner login, even when public sign-up is closed. The owner then creates their store at first sign-in.')}</p>
          <div className="form-grid g2">
            <Field label={t('Business name')}><input className="form-input" autoFocus value={adding.businessName} onChange={e => setAdding({ ...adding, businessName: e.target.value })} /></Field>
            <Field label={t('Owner name')}><input className="form-input" value={adding.ownerName} onChange={e => setAdding({ ...adding, ownerName: e.target.value })} /></Field>
            <Field label={t('Owner email (their login)')}><input type="email" className="form-input" value={adding.email} onChange={e => setAdding({ ...adding, email: e.target.value })} /></Field>
            <Field label={t('Phone')}><input className="form-input" value={adding.phone} onChange={e => setAdding({ ...adding, phone: e.target.value })} /></Field>
            <Field label={t('First password')} hint={t('Give it to the owner; they change it after signing in')}><PasswordInput showStrength autoComplete="new-password" value={adding.password} onChange={e => setAdding({ ...adding, password: e.target.value })} /></Field>
            <Field label={t('Plan')}>
              <select className="form-input" value={adding.plan} onChange={e => setAdding({ ...adding, plan: e.target.value })}>{PLANS.map(p => <option key={p} value={p}>{p}</option>)}</select>
            </Field>
            {adding.plan === 'trial' && <Field label={t('Trial days')}><input type="number" min={1} max={365} className="form-input" value={adding.trialDays} onChange={e => setAdding({ ...adding, trialDays: e.target.value })} /></Field>}
          </div>
        </Modal>
      )}
    </div>
  );
}
