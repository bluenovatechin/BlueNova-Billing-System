import React, { useMemo, useState, useEffect } from 'react';
import { ChevronUp, ChevronDown, ChevronsUpDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useT } from '../prefs';

/**
 * Sorting + paging for list tables.
 *   const tbl = useTable(rows, { sortKey: 'date', sortDir: 'desc', pageSize: 50, get: { amount: r => r.totals.grandTotal } });
 *   <th>{tbl.sortLabel('Amount', 'amount')}</th>  ...  tbl.pageRows.map(...)  ...  {tbl.pager}
 */
export function useTable(rows, { sortKey = null, sortDir = 'asc', pageSize = 50, get = {} } = {}) {
  const t = useT();
  const [sort, setSort] = useState({ key: sortKey, dir: sortDir });
  const [page, setPage] = useState(0);

  const sorted = useMemo(() => {
    if (!sort.key) return rows;
    const getter = get[sort.key] || ((r) => r[sort.key]);
    const val = (r) => {
      const v = getter(r);
      if (v instanceof Date) return v.getTime();
      if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return new Date(v).getTime();
      return v ?? '';
    };
    const copy = [...rows];
    copy.sort((a, b) => {
      const x = val(a);
      const y = val(b);
      const cmp = typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x).localeCompare(String(y), 'en', { numeric: true, sensitivity: 'base' });
      return sort.dir === 'asc' ? cmp : -cmp;
    });
    return copy;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);

  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  useEffect(() => { if (page > pages - 1) setPage(0); }, [pages, page]);
  const pageRows = sorted.slice(page * pageSize, page * pageSize + pageSize);

  const toggle = (key) => {
    setPage(0);
    setSort(s => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));
  };

  const sortLabel = (label, key) => (
    <button type="button" className={`th-sort ${sort.key === key ? 'active' : ''}`} onClick={() => toggle(key)} title={t('Sort')}>
      {label}
      {sort.key === key ? (sort.dir === 'asc' ? <ChevronUp size={12} /> : <ChevronDown size={12} />) : <ChevronsUpDown size={12} className="th-sort-idle" />}
    </button>
  );

  const pager = sorted.length > pageSize ? (
    <div className="pager">
      <span>{t('{from}–{to} of {total}', { from: page * pageSize + 1, to: Math.min(sorted.length, (page + 1) * pageSize), total: sorted.length })}</span>
      <button type="button" className="btn-action btn-light btn-sm" disabled={page === 0} onClick={() => setPage(p => p - 1)}><ChevronLeft size={14} /></button>
      <span>{page + 1} / {pages}</span>
      <button type="button" className="btn-action btn-light btn-sm" disabled={page >= pages - 1} onClick={() => setPage(p => p + 1)}><ChevronRight size={14} /></button>
    </div>
  ) : null;

  return { pageRows, sortLabel, pager, total: sorted.length };
}
