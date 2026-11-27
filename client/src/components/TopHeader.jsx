import React, { useState, useEffect, useRef } from 'react';
import { Building2, Sun, Moon, Lock, ChevronDown, UserCircle2, Type, Languages, Keyboard, Check, LogOut, KeyRound, ShieldCheck, Menu } from 'lucide-react';
import { api, session } from '../api';
import { Modal, toast } from './ui';
import { useT, usePrefs, TEXT_SIZES, LANGUAGES } from '../prefs';
import { menuFor, menuLabel } from './Sidebar';

const ROLE_LABEL = { owner: 'Owner', salesperson: 'Salesman', ca: 'CA / Auditor' };

export default function TopHeader({
  store, stores, profile, agentStatus, userRole, actorName, onRoleChanged, onSwitchStore, onAddStore,
  themeMode = 'light', onToggleTheme, me, onSignOut, onChangePassword, onOpenAdmin, onOpenMenu
}) {
  const t = useT();
  const { lang, setLang, textSize, setTextSize } = usePrefs();
  const [menuOpen, setMenuOpen] = useState(false);
  const [showKeys, setShowKeys] = useState(false);
  const [switchTo, setSwitchTo] = useState(null);
  const [pin, setPin] = useState('');
  const [name, setName] = useState('');
  const [staff, setStaff] = useState([]);
  const [needsPin, setNeedsPin] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const close = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen]);

  const openSwitch = async (role) => {
    setMenuOpen(false);
    setError('');
    setPin('');
    setName('');
    setSwitchTo(role);
    try {
      const [status, users] = await Promise.all([api.getPinStatus(store._id), api.getStaffUsers(store._id).catch(() => [])]);
      setNeedsPin(role !== 'salesperson' && (status.securityEnabled || (role === 'owner' ? status.hasOwnerPin : status.hasCaPin)));
      setStaff(users.filter(u => u.role === role));
    } catch {
      setNeedsPin(role !== 'salesperson');
    }
  };

  const confirmSwitch = async (e) => {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api.startSession({ storeId: store._id, role: switchTo, pin, name: name || ROLE_LABEL[switchTo] });
      session.set({ role: res.role, name: res.name, token: res.token });
      onRoleChanged({ role: res.role, name: res.name });
      toast.success(t('Switched to {role}', { role: t(ROLE_LABEL[res.role]) }));
      setSwitchTo(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const agentOk = agentStatus?.isOnline;
  const tallyText = agentOk
    ? (agentStatus.companyOpen === false ? t('Tally: company not open') : t('Tally online'))
    : agentStatus?.agentConnected ? t('Tally closed') : t('Tally offline');

  return (
    <>
      <header className="top-navbar no-print">
        <div className="top-left">
          <button type="button" className="icon-btn mobile-only" onClick={onOpenMenu} aria-label={t('Menu')}><Menu size={22} /></button>
          <div className="top-pill store-pill">
            <Building2 size={15} color="var(--primary)" />
            {stores.length > 1 || userRole === 'owner' ? (
              <select
                className="bare-select strong"
                value={store._id}
                onChange={e => (e.target.value === '__add' ? onAddStore() : onSwitchStore(e.target.value))}
                title={t('Switch store')}
              >
                {stores.map(s => <option key={s._id} value={s._id}>{s.name}</option>)}
                {userRole === 'owner' && <option value="__add">+ {t('Add another store')}…</option>}
              </select>
            ) : <span className="strong">{store.name}</span>}
            <span className="ms-badge ms-badge-blue" style={{ fontSize: '0.68rem' }}>{t(profile.shortLabel)}</span>
          </div>
        </div>

        <div className="top-right">
          <div
            className={`status-pill ${agentOk ? 'ok' : ''}`}
            title={agentStatus?.lastHeartbeat ? `${t('Last contact')} ${new Date(agentStatus.lastHeartbeat).toLocaleTimeString()}` : t('The Tally agent has not connected yet')}
          >
            <span className="status-dot" />{tallyText}
          </div>
          <span className="top-date">{new Date().toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' })}</span>

          <div ref={menuRef} style={{ position: 'relative' }}>
            <button type="button" className="user-btn" onClick={() => setMenuOpen(o => !o)}>
              <UserCircle2 size={20} />
              <span className="user-btn-text">
                <span className="strong">{actorName && actorName !== ROLE_LABEL[userRole] ? actorName : t(ROLE_LABEL[userRole])}</span>
                {actorName && actorName !== ROLE_LABEL[userRole] && <span className="small muted">{t(ROLE_LABEL[userRole])}</span>}
              </span>
              <ChevronDown size={14} />
            </button>

            {menuOpen && (
              <div className="user-menu">
                {me && (
                  <div className="user-menu-account">
                    <div className="strong">{me.user.name}</div>
                    <div className="small muted">{me.user.email}</div>
                    {me.business && <div className="small muted">{me.business.name}</div>}
                  </div>
                )}
                {me?.role === 'owner' && <div className="user-menu-title">{t('Switch user role (shared counter PC)')}</div>}
                {me?.role === 'owner' && Object.keys(ROLE_LABEL).map(r => (
                  <button key={r} type="button" className="user-menu-item" onClick={() => (r === userRole ? setMenuOpen(false) : openSwitch(r))}>
                    <span style={{ width: 16 }}>{r === userRole && <Check size={14} />}</span>{t(ROLE_LABEL[r])}
                    {r !== 'salesperson' && <Lock size={12} className="muted" style={{ marginLeft: 'auto' }} />}
                  </button>
                ))}

                <div className="user-menu-sep" />
                <button type="button" className="user-menu-item" onClick={() => { onToggleTheme(); }}>
                  <span style={{ width: 16 }}>{themeMode === 'dark' ? <Moon size={14} /> : <Sun size={14} />}</span>
                  {themeMode === 'dark' ? t('Dark theme') : t('Light theme')}
                  <span className="small muted" style={{ marginLeft: 'auto' }}>{t('switch')}</span>
                </button>

                <div className="user-menu-row">
                  <Type size={14} />
                  <span>{t('Text size')}</span>
                  <div className="seg">
                    {TEXT_SIZES.map(s => (
                      <button key={s.id} type="button" className={textSize === s.id ? 'on' : ''} onClick={() => setTextSize(s.id)} title={t(s.label)} style={{ fontSize: s.id === 'normal' ? 12 : s.id === 'large' ? 14 : 16 }}>A</button>
                    ))}
                  </div>
                </div>

                <div className="user-menu-row">
                  <Languages size={14} />
                  <span>{t('Language')}</span>
                  <div className="seg">
                    {LANGUAGES.map(l => (
                      <button key={l.id} type="button" className={lang === l.id ? 'on' : ''} onClick={() => setLang(l.id)}>{l.label}</button>
                    ))}
                  </div>
                </div>

                <div className="user-menu-sep" />
                <button type="button" className="user-menu-item desktop-only" onClick={() => { setMenuOpen(false); setShowKeys(true); }}>
                  <span style={{ width: 16 }}><Keyboard size={14} /></span>{t('Keyboard shortcuts')}
                  <kbd className="nav-kbd" style={{ marginLeft: 'auto' }}>?</kbd>
                </button>
                {me && (
                  <>
                    <button type="button" className="user-menu-item" onClick={() => { setMenuOpen(false); onChangePassword(); }}>
                      <span style={{ width: 16 }}><KeyRound size={14} /></span>{t('Change password')}
                    </button>
                    {me.superAdmin && (
                      <button type="button" className="user-menu-item" onClick={() => { setMenuOpen(false); onOpenAdmin(); }}>
                        <span style={{ width: 16 }}><ShieldCheck size={14} /></span>{t('Platform admin')}
                      </button>
                    )}
                    <button type="button" className="user-menu-item" onClick={() => { setMenuOpen(false); onSignOut(); }}>
                      <span style={{ width: 16 }}><LogOut size={14} /></span>{t('Sign out')}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {switchTo && (
        <Modal title={<span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><Lock size={16} /> {t('Switch to {role}', { role: t(ROLE_LABEL[switchTo]) })}</span>} onClose={() => setSwitchTo(null)} width={380}>
          <form onSubmit={confirmSwitch}>
            {staff.length > 0 && (
              <div style={{ marginBottom: '0.75rem' }}>
                <label className="form-label">{t('Who is using the system?')}</label>
                <select className="form-input" value={name} onChange={e => setName(e.target.value)}>
                  <option value="">{t(ROLE_LABEL[switchTo])}</option>
                  {staff.map(u => <option key={u._id} value={u.name}>{u.name}</option>)}
                </select>
              </div>
            )}
            {needsPin && (
              <div style={{ marginBottom: '0.75rem' }}>
                <label className="form-label">{t('{role} PIN', { role: t(ROLE_LABEL[switchTo]) })}</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  autoFocus
                  className="form-input mono"
                  style={{ fontSize: '1.1rem', letterSpacing: '0.35em', textAlign: 'center' }}
                  value={pin}
                  onChange={e => setPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="••••"
                />
              </div>
            )}
            {!needsPin && switchTo !== 'salesperson' && (
              <p className="muted small" style={{ marginBottom: '0.75rem' }}>{t('No PIN is set. Set Owner/CA PINs in Settings → Security to stop staff from switching roles.')}</p>
            )}
            {error && <div className="notice notice-error">{error}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button type="button" className="btn-action btn-light" onClick={() => setSwitchTo(null)}>{t('Cancel')}</button>
              <button type="submit" className="btn-action btn-blue" disabled={busy}>{busy ? t('Checking…') : t('Switch')}</button>
            </div>
          </form>
        </Modal>
      )}

      {showKeys && <ShortcutsModal userRole={userRole} profile={profile} store={store} onClose={() => setShowKeys(false)} />}
    </>
  );
}

export function ShortcutsModal({ userRole, profile, store, onClose }) {
  const t = useT();
  const billing = [
    ['F8', 'Save bill'], ['F9', 'Save & print'], ['F2', 'Go to item search'], ['F4', 'Go to customer'],
    ['Insert', 'Add a row'], ['↑ ↓ Enter', 'Choose from a search list'], ['Enter', 'Next field (after qty / rate)'], ['Esc', 'Close a list or window']
  ];
  return (
    <Modal title={t('Keyboard shortcuts')} onClose={onClose} width={620}>
      <div className="form-grid g2" style={{ alignItems: 'start' }}>
        <div>
          <div className="form-label">{t('Open a screen')}</div>
          <table className="kbd-table"><tbody>
            {menuFor(userRole, profile, store).map(m => (
              <tr key={m.id}><td><kbd className="nav-kbd">Alt {m.key}</kbd></td><td>{menuLabel(m, profile, t)}</td></tr>
            ))}
          </tbody></table>
        </div>
        <div>
          <div className="form-label">{t('On the bill screen')}</div>
          <table className="kbd-table"><tbody>
            {billing.map(([k, d]) => <tr key={k}><td><kbd className="nav-kbd">{k}</kbd></td><td>{t(d)}</td></tr>)}
            <tr><td><kbd className="nav-kbd">?</kbd></td><td>{t('Show this list')}</td></tr>
          </tbody></table>
        </div>
      </div>
    </Modal>
  );
}
