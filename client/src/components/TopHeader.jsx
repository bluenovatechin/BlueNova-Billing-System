import React, { useState, useEffect, useRef } from 'react';
import { Building2, Sun, Moon, Lock, ChevronDown, UserCircle2, Type, Languages, Keyboard, Check, LogOut, KeyRound, ShieldCheck, Menu, Search, Users, Bell, AlertTriangle } from 'lucide-react';
import { api, session } from '../api';
import { Modal, toast, PasswordInput } from './ui';
import { useT, usePrefs, TEXT_SIZES, LANGUAGES } from '../prefs';
import { menuFor, menuLabel } from './Sidebar';

const ROLE_LABEL = { owner: 'Owner', salesperson: 'Salesman', ca: 'CA / Auditor' };

export default function TopHeader({
  store, stores, profile, agentStatus, userRole, actorName, onRoleChanged, onSwitchStore, onAddStore,
  themeMode = 'light', onToggleTheme, density = 'comfortable', onChangeDensity, me, onSignOut, onChangePassword, onOpenAdmin, onOpenMenu, onOpenSearch, onSwitchUser,
  alerts = [], onNavigate
}) {
  const t = useT();
  const { lang, setLang, textSize, setTextSize } = usePrefs();
  const [menuOpen, setMenuOpen] = useState(false);
  const [showKeys, setShowKeys] = useState(false);
  // Switch user (shared counter PC): pick the person, they type THEIR OWN password
  const [switching, setSwitching] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [bellRead, setBellRead] = useState(false);
  const bellRef = useRef(null);
  const [people, setPeople] = useState([]);
  const [pick, setPick] = useState(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen && !bellOpen) return undefined;
    const close = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
      if (bellRef.current && !bellRef.current.contains(e.target)) setBellOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen, bellOpen]);

  const openSwitch = async () => {
    setMenuOpen(false);
    setError('');
    setPassword('');
    setPick(null);
    setSwitching(true);
    try { setPeople(await api.switchList()); } catch (err) { setError(err.message); }
  };

  const confirmSwitch = async (e) => {
    e?.preventDefault();
    if (!pick) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.switchUser(pick.userId, password, store._id);
      setSwitching(false);
      toast.success(t('Now signed in as {name}', { name: pick.name }));
      onSwitchUser(res.token);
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
            <span className="ms-badge ms-badge-blue desktop-only" style={{ fontSize: '0.68rem', flexShrink: 0 }}>{t(profile.shortLabel)}</span>
          </div>
        </div>

        <div className="top-right">
          {onOpenSearch && (
            <button type="button" className="search-btn" onClick={onOpenSearch} title={t('Search (Ctrl+K)')} aria-label={t('Search')}>
              <Search size={17} /><span className="desktop-only">{t('Search')}</span><kbd className="desktop-only">Ctrl K</kbd>
            </button>
          )}
          <div
            className={`status-pill ${agentOk ? 'ok' : ''}`}
            title={agentStatus?.lastHeartbeat ? `${t('Last contact')} ${new Date(agentStatus.lastHeartbeat).toLocaleTimeString()}` : t('The Tally agent has not connected yet')}
          >
            <span className="status-dot" />{tallyText}
          </div>
          <span className="top-date">{new Date().toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' })}</span>

          <div ref={bellRef} style={{ position: 'relative' }}>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setBellOpen(o => !o)}
              title={t('Stock & Expiry Alerts')}
              aria-label={t('Alerts')}
              style={{ position: 'relative' }}
            >
              <Bell size={18} />
              {!bellRead && alerts.length > 0 && (
                <span className="num" style={{
                  position: 'absolute', top: -4, right: -4, minWidth: 17, height: 17, borderRadius: 9,
                  background: 'var(--danger)', color: '#fff', fontSize: 10.5, fontWeight: 700,
                  display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px'
                }}>
                  {alerts.length > 99 ? '99+' : alerts.length}
                </span>
              )}
            </button>
            {bellOpen && (
              <div className="bell-popover">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 8, borderBottom: '1px solid var(--border-light)', marginBottom: 6 }}>
                  <strong style={{ fontSize: '0.88rem' }}>{t('Alerts')} ({alerts.length})</strong>
                  {alerts.length > 0 && (
                    <button type="button" className="link-btn" style={{ fontSize: '0.75rem' }} onClick={() => setBellRead(true)}>
                      {t('Mark all read')}
                    </button>
                  )}
                </div>
                {alerts.length === 0 ? (
                  <div className="small muted" style={{ padding: '0.75rem 0.25rem' }}>{t('No low-stock or expiry alerts.')}</div>
                ) : (
                  <div style={{ maxHeight: 300, overflowY: 'auto' }}>
                    {alerts.slice(0, 15).map((a, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className="bell-item"
                        onClick={() => { setBellOpen(false); onNavigate?.(a.tab || 'medicines-db'); }}
                      >
                        <AlertTriangle size={15} color={a.kind === 'danger' ? 'var(--danger)' : 'var(--warning)'} style={{ flexShrink: 0, marginTop: 2 }} />
                        <div>
                          <div style={{ fontWeight: 600, fontSize: '0.82rem' }}>{a.title}</div>
                          <div className="small muted">{a.subtitle}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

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
                {me?.business && (
                  <button type="button" className="user-menu-item" onClick={openSwitch}>
                    <span style={{ width: 16 }}><Users size={14} /></span>{t('Switch user')}
                    <span className="small muted" style={{ marginLeft: 'auto' }}>{t('shared PC')}</span>
                  </button>
                )}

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

                {onChangeDensity && (
                  <div className="user-menu-row">
                    <span style={{ width: 14, display: 'inline-flex', justifyContent: 'center', fontWeight: 700, fontSize: 11 }}>≡</span>
                    <span>{t('Table density')}</span>
                    <div className="seg">
                      <button type="button" className={density === 'comfortable' ? 'on' : ''} onClick={() => onChangeDensity('comfortable')}>{t('Normal')}</button>
                      <button type="button" className={density === 'compact' ? 'on' : ''} onClick={() => onChangeDensity('compact')}>{t('Compact')}</button>
                    </div>
                  </div>
                )}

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

      {switching && (
        <Modal title={<span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><Users size={16} /> {t('Switch user')}</span>} onClose={() => setSwitching(false)} width={420}>
          <form onSubmit={confirmSwitch}>
            <p className="small muted" style={{ marginTop: 0 }}>{t('Hand this PC to someone in your team. They type their own password; then the screens show only what their role allows.')}</p>
            <div className="switch-people">
              {people.filter(p => !p.you || (me && me.actingRole !== me.role)).map(p => (
                <button type="button" key={p.userId} className={`switch-person ${pick?.userId === p.userId ? 'on' : ''}`} onClick={() => { setPick(p); setPassword(''); setError(''); }}>
                  <UserCircle2 size={20} />
                  <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                    <span className="strong" style={{ display: 'block' }}>{p.name}{p.you ? ` (${t('you')})` : ''}</span>
                    <span className="small muted">{t(ROLE_LABEL[p.role] || p.role)} · {p.email}</span>
                  </span>
                  {pick?.userId === p.userId && <Check size={16} className="text-green" />}
                </button>
              ))}
              {people.length <= 1 && !error && <div className="small muted">{t('Nobody else in your team yet. The Owner adds people in Settings → Security & Staff → Team logins.')}</div>}
            </div>
            {pick && (
              <div style={{ margin: '0.75rem 0' }}>
                <label className="form-label">{t('Password of {name}', { name: pick.name })}</label>
                <PasswordInput autoFocus autoComplete="off" value={password} onChange={e => setPassword(e.target.value)} />
                <div className="form-hint">{t('Forgot it? The Owner can set a new one in Settings → Security & Staff, or use "Forgot password?" on the sign-in page.')}</div>
              </div>
            )}
            {error && <div className="notice notice-error">{error}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
              <button type="button" className="btn-action btn-light" onClick={() => setSwitching(false)}>{t('Cancel')}</button>
              <button type="submit" className="btn-action btn-blue" disabled={busy || !pick || !password}>{busy ? t('Checking…') : t('Switch')}</button>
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
    ['Ctrl K', 'Search bills, customers, items'], ['Insert', 'Add a row'], ['↑ ↓ Enter', 'Choose from a search list'], ['Enter', 'Next field (after qty / rate)'], ['Esc', 'Close a list or window']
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
