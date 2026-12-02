import React from 'react';
import { inr } from '../utils/format';

/** Vertical bars with the last bar highlighted (inspired by MTSI charts). */
export function Bars({ values = [], labels = [], height = 160, format = (n) => inr(n, 0), highlightLast = true }) {
  const max = Math.max(1, ...values);
  return (
    <figure style={{ margin: 0 }}>
      <div className="bars" style={{ height }} role="img" aria-label={values.map((v, i) => `${labels[i] || ''}: ${format(v)}`).join(', ')}>
        {values.map((v, i) => (
          <div
            key={i}
            className={`bar ${highlightLast && i === values.length - 1 ? 'hi' : ''}`}
            style={{ height: `${Math.max(3, Math.round((v / max) * (height - 10)))}px` }}
            title={`${labels[i] || ''}: ${format(v)}`}
          />
        ))}
      </div>
      <div className="bar-labels" aria-hidden="true" style={{ marginTop: 6 }}>
        {labels.map((l, i) => (
          <span key={i}>{l}</span>
        ))}
      </div>
    </figure>
  );
}

/** Horizontal share bar with label and formatted value. */
export function HBar({ label, value, pct = 0 }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.82rem' }}>
        <span style={{ fontWeight: 600 }}>{label}</span>
        <span className="num small">{value}</span>
      </div>
      <div className="hbar-track">
        <div className="hbar-fill" style={{ width: `${Math.max(2, Math.min(100, pct))}%` }} />
      </div>
    </div>
  );
}

export const SERIES = ['#1e1e1b', '#2a56c6', '#1f5f3a', '#8a4300', '#a9bceb'];

/** SVG Donut ring for Payment Method Breakdown. */
export function Donut({ parts = [], size = 128 }) {
  const total = parts.reduce((s, p) => s + Math.max(0, Number(p.value || 0)), 0);
  const r = 48;
  const c = 2 * Math.PI * r;
  let offset = 0;

  return (
    <svg width={size} height={size} viewBox="0 0 128 128" role="img" style={{ flexShrink: 0 }}>
      <circle cx="64" cy="64" r={r} fill="none" stroke="var(--bg-subtle)" strokeWidth="18" />
      {total > 0 && parts.map((p, i) => {
        const val = Math.max(0, Number(p.value || 0));
        const len = (val / total) * c;
        const el = (
          <circle
            key={p.label || i}
            cx="64"
            cy="64"
            r={r}
            fill="none"
            stroke={SERIES[i % SERIES.length]}
            strokeWidth="18"
            strokeDasharray={`${len} ${c - len}`}
            strokeDashoffset={-offset}
            transform="rotate(-90 64 64)"
          />
        );
        offset += len;
        return el;
      })}
    </svg>
  );
}
