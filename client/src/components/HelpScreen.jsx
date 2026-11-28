import React, { useEffect, useMemo, useState } from 'react';
import * as Icons from 'lucide-react';
import { useT, usePrefs } from '../prefs';
import { GUIDES, GUIDES_FOR } from '../help/guides';

const pick = (txt, lang) => (txt ? (lang === 'gu' && txt.gu ? txt.gu : txt.en) : '');

function Block({ b, lang }) {
  const L = (x) => pick(x, lang);
  if (b.type === 'p') return <p className="help-p">{L(b.text)}</p>;
  if (b.type === 'where') return <div className="help-where"><Icons.MousePointerClick size={15} /> {L(b.text)}</div>;
  if (b.type === 'tip') return <div className="help-tip"><Icons.Lightbulb size={16} /> <span>{L(b.text)}</span></div>;
  if (b.type === 'warn') return <div className="help-warn"><Icons.AlertTriangle size={16} /> <span>{L(b.text)}</span></div>;
  if (b.type === 'steps') return <ol className="help-steps">{b.items.map((x, i) => <li key={i}>{L(x)}</li>)}</ol>;
  if (b.type === 'list') return <ul className="help-list">{b.items.map((x, i) => <li key={i}>{L(x)}</li>)}</ul>;
  if (b.type === 'table') {
    return (
      <div className="table-responsive help-table">
        <table className="ms-table">
          <thead><tr>{b.head.map((h, i) => <th key={i}>{L(h)}</th>)}</tr></thead>
          <tbody>{b.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j === 0 ? 'strong' : ''}>{L(c)}</td>)}</tr>)}</tbody>
        </table>
      </div>
    );
  }
  return null;
}

/**
 * Help & Guides: plain-language how-tos (which file to download, what to give the CA,
 * Tally automatic / by file). English or Gujarati follows the language switch.
 */
export default function HelpScreen({ userRole, initialGuide }) {
  const t = useT();
  const { lang } = usePrefs();
  const allowed = useMemo(() => GUIDES.filter(g => (GUIDES_FOR[userRole] || GUIDES_FOR.salesperson).includes(g.id)), [userRole]);
  const [open, setOpen] = useState(initialGuide && allowed.some(g => g.id === initialGuide) ? initialGuide : allowed[0]?.id);
  const [q, setQ] = useState('');
  useEffect(() => { if (initialGuide && allowed.some(g => g.id === initialGuide)) setOpen(initialGuide); }, [initialGuide, allowed]);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return allowed;
    return allowed.filter(g => JSON.stringify(g).toLowerCase().includes(s));
  }, [q, allowed]);
  const guide = allowed.find(g => g.id === open) || allowed[0];

  const choose = (id) => {
    setOpen(id);
    // on phones the guide is below the list: bring it into view
    setTimeout(() => document.getElementById('help-guide')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  return (
    <div>
      <div className="page-head" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <h1 className="page-title"><Icons.BookOpen size={20} style={{ verticalAlign: 'middle' }} /> {t('Help & Guides')}</h1>
          <p className="page-subtitle">{t('Simple step-by-step help: which file to download, what to give your CA, and how bills go into Tally.')}</p>
        </div>
        <button className="btn-action btn-light no-print" onClick={() => window.print()}><Icons.Printer size={14} /> {t('Print this guide')}</button>
      </div>

      <div className="help-layout">
        <aside className="help-nav no-print">
          <div style={{ position: 'relative', marginBottom: '0.6rem' }}>
            <Icons.Search size={15} className="muted" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }} />
            <input className="form-input" style={{ paddingLeft: '2rem' }} placeholder={t('Search help (e.g. Tally, CA, Excel)')} value={q} onChange={e => setQ(e.target.value)} />
          </div>
          {list.length === 0 && <div className="small muted">{t('Nothing found')}</div>}
          {list.map(g => {
            const Icon = Icons[g.icon] || Icons.BookOpen;
            return (
              <button key={g.id} type="button" className={`help-nav-item ${guide?.id === g.id ? 'active' : ''}`} onClick={() => choose(g.id)}>
                <Icon size={17} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className="strong" style={{ display: 'block' }}>{pick(g.title, lang)}</span>
                  <span className="small muted">{pick(g.summary, lang)}</span>
                </span>
              </button>
            );
          })}
        </aside>

        {guide && (
          <article id="help-guide" className="box-card help-guide print-area">
            <div className="box-card-body">
              <h2 className="help-title">{pick(guide.title, lang)}</h2>
              <p className="muted" style={{ marginTop: 0 }}>{pick(guide.summary, lang)}</p>
              {guide.blocks.map((b, i) => <Block key={i} b={b} lang={lang} />)}
            </div>
          </article>
        )}
      </div>
    </div>
  );
}
