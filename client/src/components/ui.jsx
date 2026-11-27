import React, { useEffect, useRef, useState } from 'react';
import { useT } from '../prefs';
import { X, CheckCircle, Clock, AlertCircle, MinusCircle, Ban } from 'lucide-react';

// ------------------------------------------------------------------ toasts
const listeners = new Set();
let nextId = 1;

function emit(type, text) {
  const t = { id: nextId++, type, text: String(text || '') };
  listeners.forEach(fn => fn(t));
}

export const toast = {
  success: (text) => emit('success', text),
  error: (text) => emit('error', text),
  info: (text) => emit('info', text)
};

export function ToastHost() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    const fn = (t) => {
      setItems(prev => [...prev, t]);
      setTimeout(() => setItems(prev => prev.filter(x => x.id !== t.id)), t.type === 'error' ? 7000 : 3500);
    };
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, []);
  return (
    <div className="toast-host no-print">
      {items.map(t => (
        <div key={t.id} className={`toast toast-${t.type}`} onClick={() => setItems(prev => prev.filter(x => x.id !== t.id))}>
          {t.type === 'error' ? <AlertCircle size={16} /> : <CheckCircle size={16} />}
          <span>{t.text}</span>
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

export function DateRange({ from, to, onChange }) {
  const t = useT();
  return (
    <div className="date-range">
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
          {items.map((item, i) => (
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
