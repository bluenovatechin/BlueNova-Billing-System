import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, FileText, Users, Package, Truck, WifiOff, Loader2, RefreshCw, ArrowDown } from 'lucide-react';
import { api, session } from '../api';
import { useT } from '../prefs';
import { inr, fmtDate } from '../utils/format';
import { toast } from './ui';

// ------------------------------------------------------------------ connection banner
/** Shows "waking up" while the server is slow (Render free plan sleeps) and "no connection" with Retry. */
export function NetBanner({ onRetry }) {
  const t = useT();
  const [state, setState] = useState('ok');
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const onNet = (e) => setState(e.detail.state);
    const on = () => { setOnline(true); onRetry?.(); };
    const off = () => setOnline(false);
    window.addEventListener('bluenova:net', onNet);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('bluenova:net', onNet); window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, [onRetry]);
  if (online && state === 'ok') return null;
  const offline = !online || state === 'offline';
  return (
    <div className={`net-banner no-print ${offline ? 'net-off' : 'net-slow'}`} role="status">
      {offline ? <WifiOff size={16} /> : <Loader2 size={16} className="spin" />}
      <span>
        {!online ? t('You are offline. Check the internet connection.')
          : offline ? t('Cannot reach the server right now.')
            : t('Connecting to the server… it may be waking up (up to a minute).')}
      </span>
      {offline && <button type="button" className="btn-action btn-light btn-sm" onClick={() => { setState('ok'); onRetry?.(); }}><RefreshCw size={13} /> {t('Retry')}</button>}
    </div>
  );
}

// ------------------------------------------------------------------ trial reminder (owners only, never blocks work)
export function TrialBanner({ me }) {
  const t = useT();
  const [hidden, setHidden] = useState(() => sessionStorage.getItem('bluenova_trial_hidden') === '1');
  const b = me?.business;
  if (hidden || !b || b.plan !== 'trial' || !b.trialEndsAt || me.role !== 'owner') return null;
  const days = Math.ceil((new Date(b.trialEndsAt) - Date.now()) / 864e5);
  if (days > 5) return null;
  return (
    <div className="net-banner net-slow no-print" role="status">
      <span style={{ flex: 1 }}>
        {days > 0 ? t('Your free trial ends in {n} days. Contact BlueNova to choose a plan; your data stays as it is.', { n: days })
          : t('Your free trial has ended. Contact BlueNova to choose a plan; your data stays as it is.')}
      </span>
      <button type="button" className="btn-action btn-light btn-sm" onClick={() => { sessionStorage.setItem('bluenova_trial_hidden', '1'); setHidden(true); }}>{t('Later')}</button>
    </div>
  );
}

// ------------------------------------------------------------------ sign-in expiry warning
/** Warns once when the sign-in will end within 10 minutes (only happens after a long break, tokens renew while in use). */
export function SessionWatch() {
  const t = useT();
  const warned = useRef(0);
  useEffect(() => {
    const check = () => {
      const exp = session.expiresAt;
      if (!exp) return;
      const left = exp - Date.now();
      if (left > 0 && left < 10 * 60 * 1000 && warned.current !== exp) {
        warned.current = exp;
        toast.warn(t('Your sign-in ends in {m} minutes. Save your work; any action now keeps you signed in.', { m: Math.max(1, Math.round(left / 60000)) }));
      }
    };
    check();
    const id = setInterval(check, 60 * 1000);
    window.addEventListener('focus', check);
    return () => { clearInterval(id); window.removeEventListener('focus', check); };
  }, [t]);
  return null;
}

// ------------------------------------------------------------------ pull to refresh (phones)
/** Pull down at the very top of the page to reload the screen's data. */
export function PullToRefresh({ onRefresh }) {
  const t = useT();
  const [pull, setPull] = useState(0);
  const start = useRef(null);
  useEffect(() => {
    const narrow = () => window.matchMedia('(max-width: 900px)').matches;
    const down = (e) => {
      if (!narrow() || window.scrollY > 0 || document.querySelector('.ms-modal-backdrop, .modal-overlay, .drawer-backdrop')) { start.current = null; return; }
      start.current = e.touches[0].clientY;
    };
    const move = (e) => {
      if (start.current === null) return;
      const d = e.touches[0].clientY - start.current;
      if (d > 0 && window.scrollY <= 0) setPull(Math.min(110, d * 0.5)); else setPull(0);
    };
    const up = () => {
      if (start.current !== null && pull >= 70) { onRefresh?.(); toast.success(t('Refreshed')); }
      start.current = null;
      setPull(0);
    };
    window.addEventListener('touchstart', down, { passive: true });
    window.addEventListener('touchmove', move, { passive: true });
    window.addEventListener('touchend', up);
    return () => { window.removeEventListener('touchstart', down); window.removeEventListener('touchmove', move); window.removeEventListener('touchend', up); };
  }, [pull, onRefresh, t]);
  if (!pull) return null;
  return (
    <div className="ptr no-print" style={{ height: pull }}>
      <span style={{ transform: `rotate(${pull >= 70 ? 180 : 0}deg)`, transition: 'transform 0.15s' }}><ArrowDown size={18} /></span>
      <span className="small">{pull >= 70 ? t('Release to refresh') : t('Pull to refresh')}</span>
    </div>
  );
}

// ------------------------------------------------------------------ global search (Ctrl+K)
const KIND_ICON = { invoice: FileText, customer: Users, item: Package, supplier: Truck };

/**
 * One box to find bills, customers, items and suppliers. Opens with Ctrl+K (or the search button).
 * Only searches what the current role may open.
 */
export function GlobalSearch({ open, onClose, store, allowedTabs, customers, products, profile, onOpenInvoice, onJump }) {
  const t = useT();
  const [q, setQ] = useState('');
  const [bills, setBills] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);
  const can = (tab) => allowedTabs.includes(tab);

  useEffect(() => { if (open) { setQ(''); setBills([]); setActive(0); setTimeout(() => inputRef.current?.focus(), 30); } }, [open]);
  useEffect(() => {
    if (!open || !can('suppliers')) return;
    api.getSuppliers(store._id).then(setSuppliers).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, store._id]);
  useEffect(() => {
    const s = q.trim();
    if (!open || s.length < 2 || !can('invoices-history')) { setBills([]); return undefined; }
    const id = setTimeout(() => {
      api.getInvoices(store._id, { search: s }).then(list => setBills(list.slice(0, 6))).catch(() => setBills([]));
    }, 250);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, open, store._id]);

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 2) return [];
    const has = (...v) => v.some(x => String(x || '').toLowerCase().includes(s));
    const out = [];
    bills.forEach(b => out.push({ kind: 'invoice', id: b._id, title: `${b.invoiceNo} · ${b.customerName}`, sub: `${fmtDate(b.date)} · ${inr(b.totals?.grandTotal)}${b.isCancelled ? ` · ${t('Cancelled')}` : ''}`, go: () => onOpenInvoice(b) }));
    if (can('buyers-stores')) customers.filter(c => has(c.name, c.phone, c.gstin, c.area)).slice(0, 6)
      .forEach(c => out.push({ kind: 'customer', id: c._id, title: c.name, sub: [c.phone, c.area, c.gstin].filter(Boolean).join(' · '), go: () => onJump('buyers-stores', c.name) }));
    if (can('medicines-db')) products.filter(p => has(p.name, p.barcode, p.sku, p.composition, p.manufacturer)).slice(0, 6)
      .forEach(p => out.push({ kind: 'item', id: p._id, title: p.name, sub: `${t('Stock')} ${p.currentStock ?? 0} · ${inr(p.price)}`, go: () => onJump('medicines-db', p.name) }));
    if (can('suppliers')) suppliers.filter(x => has(x.name, x.phone, x.gstin)).slice(0, 4)
      .forEach(x => out.push({ kind: 'supplier', id: x._id, title: x.name, sub: [x.phone, x.gstin].filter(Boolean).join(' · '), go: () => onJump('suppliers', x.name) }));
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, bills, customers, products, suppliers]);

  useEffect(() => { setActive(0); }, [results.length]);
  if (!open) return null;
  const pick = (r) => { onClose(); r.go(); };
  const onKey = (e) => {
    if (e.key === 'Escape') onClose();
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(results.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
    else if (e.key === 'Enter' && results[active]) { e.preventDefault(); pick(results[active]); }
  };
  const labels = { invoice: t('Bill'), customer: t('Customer'), item: t(profile.itemSingular || 'Item'), supplier: t('Supplier') };
  return (
    <div className="ms-modal-backdrop gsearch-backdrop no-print" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ms-modal gsearch" style={{ maxWidth: 620 }}>
        <div className="gsearch-input">
          <Search size={18} className="muted" />
          <input ref={inputRef} className="form-input" value={q} onChange={e => setQ(e.target.value)} onKeyDown={onKey}
            placeholder={t('Search bills, customers, items, suppliers…')} aria-label={t('Search')} />
          <button type="button" className="btn-action btn-light btn-sm" onClick={onClose}>Esc</button>
        </div>
        <div className="gsearch-list">
          {q.trim().length < 2 && <div className="muted small" style={{ padding: '0.8rem 1rem' }}>{t('Type at least 2 letters: bill number, name, phone, GSTIN, barcode…')}</div>}
          {q.trim().length >= 2 && !results.length && <div className="muted small" style={{ padding: '0.8rem 1rem' }}>{t('Nothing found')}</div>}
          {results.map((r, i) => {
            const Icon = KIND_ICON[r.kind];
            return (
              <button type="button" key={`${r.kind}-${r.id}`} className={`gsearch-item ${i === active ? 'active' : ''}`} onMouseEnter={() => setActive(i)} onClick={() => pick(r)}>
                <Icon size={16} className="muted" />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className="strong gsearch-title">{r.title}</span>
                  <span className="small muted gsearch-sub">{r.sub}</span>
                </span>
                <span className="ms-badge ms-badge-gray">{labels[r.kind]}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
