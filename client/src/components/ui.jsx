import React, { useEffect, useRef, useState } from 'react';
import { useT } from '../prefs';
import { X, CheckCircle, Clock, AlertCircle, MinusCircle, Ban, Eye, EyeOff, Copy, Check, Undo2 } from 'lucide-react';

// ------------------------------------------------------------------ toasts
const listeners = new Set();
let nextId = 1;

function emit(type, text, extra = {}) {
  const t = { id: nextId++, type, text: String(text || ''), ...extra };
  listeners.forEach(fn => fn(t));
  return t.id;
}
function dismiss(id) { listeners.forEach(fn => fn({ id, dismiss: true })); }

export const toast = {
  success: (text) => emit('success', text),
  error: (text) => emit('error', text),
  info: (text) => emit('info', text),
  warn: (text) => emit('warn', text, { ms: 9000 })
};

/**
 * Do something after a few seconds unless the user presses Undo.
 * Used for cancel actions: nothing is sent to the server until the time is up.
 * Leaving the page early still runs it (so a cancel is never silently lost).
 */
export function undoable(text, run, ms = 6000) {
  let done = false;
  const go = () => { if (done) return; done = true; window.removeEventListener('pagehide', go); dismiss(id); run(); };
  const id = emit('undo', text, {
    ms,
    action: { label: 'Undo', onClick: () => { done = true; window.removeEventListener('pagehide', go); dismiss(id); emit('info', 'Undone — nothing was changed'); } }
  });
  window.addEventListener('pagehide', go);
  setTimeout(go, ms);
}

export function ToastHost() {
  const tr = useT();
  const [items, setItems] = useState([]);
  useEffect(() => {
    const fn = (t) => {
      if (t.dismiss) return setItems(prev => prev.filter(x => x.id !== t.id));
      setItems(prev => [...prev, t]);
      setTimeout(() => setItems(prev => prev.filter(x => x.id !== t.id)), t.ms || (t.type === 'error' ? 7000 : 3500));
    };
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, []);
  return (
    <div className="toast-host no-print">
      {items.map(t => (
        <div key={t.id} className={`toast toast-${t.type === 'undo' ? 'info' : t.type === 'warn' ? 'error' : t.type}`}
          onClick={() => { if (!t.action) setItems(prev => prev.filter(x => x.id !== t.id)); }}>
          {t.type === 'error' || t.type === 'warn' ? <AlertCircle size={16} /> : t.type === 'undo' ? <Clock size={16} /> : <CheckCircle size={16} />}
          <span style={{ flex: 1 }}>{tr(t.text)}</span>
          {t.action && (
            <button type="button" className="btn-action btn-light btn-sm" style={{ marginLeft: 8, whiteSpace: 'nowrap' }} onClick={(e) => { e.stopPropagation(); t.action.onClick(); }}>
              <Undo2 size={13} /> {tr(t.action.label)}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ modal
export function Modal({ title, onClose, children, width = 560, footer }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="ms-modal-backdrop no-print" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className="ms-modal" style={{ maxWidth: width }}>
        <div className="box-card-header">
          <div className="box-card-title">{title}</div>
          <button type="button" className="icon-btn" onClick={onClose} title="Esc"><X size={18} /></button>
        </div>
        <div className="ms-modal-body">{children}</div>
        {footer && <div className="ms-modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ badges
export function TallyBadge({ doc, onRetry }) {
  const t = useT();
  const st = doc?.tally?.status || 'pending';
  if (doc?.isCancelled && st === 'skipped') return <span className="ms-badge ms-badge-gray"><Ban size={12} /> {t('Cancelled')}</span>;
  if (st === 'synced') {
    return (
      <span className="ms-badge ms-badge-green" title={doc?.tally?.syncedAt ? `Synced ${new Date(doc.tally.syncedAt).toLocaleString()}` : ''}>
        <CheckCircle size={12} /> {doc?.tally?.action === 'Cancel' ? t('Cancelled in Tally') : t('Synced')}
      </span>
    );
  }
  if (st === 'skipped') return <span className="ms-badge ms-badge-gray"><MinusCircle size={12} /> {t('Not needed')}</span>;
  if (st === 'failed') {
    return (
      <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
        <span className="ms-badge ms-badge-red" title={doc?.tally?.error}><AlertCircle size={12} /> {t('Failed')}</span>
        {doc?.tally?.error && <span className="tally-error" title={doc.tally.error}>{doc.tally.error}</span>}
        {onRetry && <button type="button" className="link-btn" onClick={onRetry}>{t('Retry')}</button>}
      </span>
    );
  }
  return (
    <span className="ms-badge ms-badge-amber">
      <Clock size={12} /> {doc?.tally?.action === 'Cancel' ? t('Cancel pending') : doc?.tally?.action === 'Alter' ? t('Update pending') : t('Pending')}
    </span>
  );
}

export function PayBadge({ status }) {
  const t = useT();
  if (status === 'paid') return <span className="ms-badge ms-badge-green">{t('Paid')}</span>;
  if (status === 'partial') return <span className="ms-badge ms-badge-amber">{t('Partial')}</span>;
  return <span className="ms-badge ms-badge-red">{t('Unpaid')}</span>;
}

export function Empty({ colSpan, children }) {
  return (
    <tr>
      <td colSpan={colSpan} className="empty-cell">{children}</td>
    </tr>
  );
}

export function Field({ label, children, hint, style }) {
  return (
    <div style={style}>
      <label className="form-label">{label}</label>
      {children}
      {hint && <div className="form-hint">{hint}</div>}
    </div>
  );
}

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Quick date ranges (Indian financial year = April to March). */
export function datePreset(key, now = new Date()) {
  const d = (y, m, day) => ymd(new Date(y, m, day));
  const y = now.getFullYear(); const m = now.getMonth(); const day = now.getDate();
  const fy = m >= 3 ? y : y - 1;
  switch (key) {
    case 'today': return { from: ymd(now), to: ymd(now) };
    case 'yesterday': return { from: d(y, m, day - 1), to: d(y, m, day - 1) };
    case '7d': return { from: d(y, m, day - 6), to: ymd(now) };
    case '30d': return { from: d(y, m, day - 29), to: ymd(now) };
    case 'month': return { from: d(y, m, 1), to: ymd(now) };
    case 'lastMonth': return { from: d(y, m - 1, 1), to: d(y, m, 0) };
    case 'fy': return { from: d(fy, 3, 1), to: ymd(now) };
    case 'lastFy': return { from: d(fy - 1, 3, 1), to: d(fy, 2, 31) };
    default: {
      const m = /^fy:(\d{4})$/.exec(key || '');   // any older financial year, e.g. fy:2022 = 2022-23
      return m ? { from: d(Number(m[1]), 3, 1), to: d(Number(m[1]) + 1, 2, 31) } : null;
    }
  }
}
const PRESETS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['month', 'This month'], ['lastMonth', 'Last month'], ['fy', 'This financial year'], ['lastFy', 'Last financial year']];

export function DateRange({ from, to, onChange }) {
  const t = useT();
  // the last 6 financial years too (records must be kept for years; audits can ask for any of them)
  const now = new Date();
  const fyStart = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  const older = Array.from({ length: 5 }, (_, i) => fyStart - 2 - i).map(y => [`fy:${y}`, `FY ${y}-${String((y + 1) % 100).padStart(2, '0')}`]);
  const all = [...PRESETS, ...older];
  const current = all.find(([k]) => { const p = datePreset(k); return p && p.from === from && p.to === to; })?.[0] || '';
  return (
    <div className="date-range">
      <select className="form-input date-preset" value={current} onChange={e => { const p = datePreset(e.target.value); if (p) onChange(p); }} title={t('Quick dates')}>
        <option value="">{t('Quick dates…')}</option>
        {all.map(([k, label]) => <option key={k} value={k}>{k.startsWith('fy:') ? label : t(label)}</option>)}
      </select>
      <span>{t('From')}</span>
      <input type="date" className="form-input" value={from || ''} onChange={e => onChange({ from: e.target.value, to })} />
      <span>{t('To')}</span>
      <input type="date" className="form-input" value={to || ''} onChange={e => onChange({ from, to: e.target.value })} />
    </div>
  );
}

// ------------------------------------------------------------------ keyboard combobox
/**
 * Search box with a suggestion list: ↑/↓ move, Enter picks, Esc closes.
 * `items` is the already-filtered list for the current text.
 */
export function ComboBox({
  value, onChange, items, onSelect, renderItem, placeholder, inputRef, disabled, className = 'form-input',
  emptyText, onEnterEmpty, onKeyDown, autoFocus, style, listWidth
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef(null);
  const closeTimer = useRef(null);

  useEffect(() => { setActive(0); }, [value, items.length]);
  useEffect(() => {
    const el = listRef.current?.children?.[active];
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const pick = (item) => {
    setOpen(false);
    onSelect(item);
  };

  return (
    <div style={{ position: 'relative', ...style }}>
      <input
        ref={inputRef}
        className={className}
        value={value}
        disabled={disabled}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onFocus={() => { clearTimeout(closeTimer.current); setOpen(true); }}
        onBlur={() => { closeTimer.current = setTimeout(() => setOpen(false), 150); }}
        onChange={e => { onChange(e.target.value); setOpen(true); }}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive(a => Math.min(a + 1, items.length - 1)); return; }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); return; }
          if (e.key === 'Escape') { setOpen(false); return; }
          if (e.key === 'Enter') {
            // A scanner types fast and presses Enter: always take the highlighted match if there is one
            if (String(value || '').trim() && items[active]) { e.preventDefault(); pick(items[active]); return; }
            if (open && items[active]) { e.preventDefault(); pick(items[active]); return; }
            if (onEnterEmpty) { e.preventDefault(); setOpen(false); onEnterEmpty(); return; }
          }
          onKeyDown?.(e);
        }}
      />
      {open && !disabled && (items.length > 0 || emptyText) && (
        <div className="autocomplete-dropdown" style={listWidth ? { width: listWidth } : undefined} ref={listRef}>
          {items.slice(0, 40).map((item, i) => (
            <div
              key={item._id || i}
              className={`autocomplete-item ${i === active ? 'active' : ''}`}
              onMouseEnter={() => setActive(i)}
              onMouseDown={e => { e.preventDefault(); pick(item); }}
            >
              {renderItem(item)}
            </div>
          ))}
          {items.length === 0 && emptyText && <div className="autocomplete-item muted">{emptyText}</div>}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ password with show/hide + Caps Lock hint
/** 0–4 score with a word, for the strength bar under new passwords. */
export function passwordStrength(pw) {
  const s = String(pw || '');
  if (!s) return { score: 0, label: '' };
  let score = 0;
  if (s.length >= 8) score++;
  if (s.length >= 12) score++;
  if (/[a-z]/.test(s) && /[A-Z]/.test(s)) score++;
  if (/\d/.test(s)) score++;
  if (/[^A-Za-z0-9]/.test(s)) score++;
  if (/^(.)\1+$/.test(s) || /^(password|12345678|qwerty|123456789|11111111|abcd1234)/i.test(s)) score = 0;
  if (s.length < 8) score = Math.min(score, 1);
  score = Math.min(4, score);
  return { score, label: ['Too short / weak', 'Weak', 'Fair', 'Good', 'Strong'][score] };
}

export function PasswordInput({ value, onChange, className = 'form-input', style, inputStyle, showStrength, ...rest }) {
  const t = useT();
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const checkCaps = e => { if (e.getModifierState) setCaps(e.getModifierState('CapsLock')); };
  return (
    <div style={{ ...style }}>
      <div style={{ position: 'relative' }}>
        <input {...rest} type={show ? 'text' : 'password'} className={className} value={value} onChange={onChange}
          onKeyUp={checkCaps} onKeyDown={checkCaps} onBlur={() => setCaps(false)}
          style={{ paddingRight: '2.5rem', width: '100%', ...inputStyle }} />
        <button type="button" tabIndex={-1} onClick={() => setShow(s => !s)}
          title={show ? t('Hide') : t('Show')} aria-label={show ? t('Hide') : t('Show')}
          style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none',
            cursor: 'pointer', color: 'var(--text-secondary)', padding: '0.35rem', minWidth: 32, minHeight: 32, display: 'flex',
            alignItems: 'center', justifyContent: 'center' }}>
          {show ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </div>
      {caps && <div className="form-hint" style={{ color: 'var(--warning, #b45309)' }}>{t('Caps Lock is on')}</div>}
      {showStrength && value ? (() => {
        const st = passwordStrength(value);
        const colors = ['#dc2626', '#dc2626', '#d97706', '#16a34a', '#15803d'];
        return (
          <div className="pw-strength" aria-live="polite">
            <div className="pw-bars">{[0, 1, 2, 3].map(i => <span key={i} style={{ background: i < Math.max(1, st.score) ? colors[st.score] : 'var(--border-subtle)' }} />)}</div>
            <span className="small" style={{ color: colors[st.score] }}>{t(st.label)}</span>
          </div>
        );
      })() : null}
    </div>
  );
}

// ------------------------------------------------------------------ help links
/** Opens Help & Guides at one guide (App listens for this). */
export function openHelp(guideId) {
  window.dispatchEvent(new CustomEvent('bluenova:open-help', { detail: guideId }));
}

/** Small "How does this work?" link that opens a guide. */
export function HelpLink({ guide, children }) {
  const t = useT();
  return (
    <button type="button" className="link-btn help-link no-print" onClick={() => openHelp(guide)}>
      <span aria-hidden="true">?</span> {children || t('Step-by-step guide')}
    </button>
  );
}

// ------------------------------------------------------------------ copy to clipboard
export function CopyButton({ text, title = 'Copy', size = 13 }) {
  const t = useT();
  const [done, setDone] = useState(false);
  if (!text) return null;
  const copy = async (e) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(String(text));
    } catch {
      const ta = document.createElement('textarea'); ta.value = String(text); document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch { /* ignore */ } ta.remove();
    }
    setDone(true); setTimeout(() => setDone(false), 1200);
  };
  return (
    <button type="button" className="copy-btn no-print" onClick={copy} title={t(title)} aria-label={t(title)}>
      {done ? <Check size={size} className="text-green" /> : <Copy size={size} />}
    </button>
  );
}

// ------------------------------------------------------------------ MTSI Editorial UI helpers
export function PageHead({ eyebrow, title, subtitle, actions }) {
  return (
    <div className="page-head">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-subtitle" style={{ marginBottom: 0 }}>{subtitle}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export function Seg({ options, value, onChange, label }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(o => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SkeletonRows({ rows = 5, cols = 5 }) {
  return (
    <tbody>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r}>
          {Array.from({ length: cols }, (__, c) => (
            <td key={c}><span className="skeleton" style={{ width: c === 0 ? '70%' : '55%' }} /></td>
          ))}
        </tr>
      ))}
    </tbody>
  );
}

export function LockTag({ label = 'Owner' }) {
  return <span className="lock-tag">{label}</span>;
}

export { default as BlueNovaLoader } from './BlueNovaLoader';
