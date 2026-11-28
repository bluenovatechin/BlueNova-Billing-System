/**
 * On phones every list table shows as cards. CSS can only do that when each cell knows its
 * column name, so this copies the header text into a data-label on every cell — for every
 * table on every screen, including tables that appear later. Printed documents are skipped.
 */
export function startTableLabels() {
  const apply = () => {
    // List tables → read-only cards; line-entry tables (bill-table: purchase, bill, returns) → one card
    // per line with every field on its own labelled row, so nothing is hidden off the side of a phone
    document.querySelectorAll('table.ms-table, table.bill-table').forEach(table => {
      if (table.closest('.print-area, .print-sheet')) return;
      const heads = [...table.querySelectorAll(':scope > thead th')].map(th => th.textContent.trim().replace(/\s*\(.*\)\s*$/, ''));
      const cls = table.classList.contains('bill-table') ? 'cardify-edit' : 'cardify';
      if (!table.classList.contains(cls)) table.classList.add(cls);
      table.querySelectorAll(':scope > tbody > tr').forEach(tr => {
        let col = 0;
        for (const td of tr.children) {
          const span = Number(td.getAttribute('colspan') || 1);
          const label = span === 1 ? (heads[col] || '') : '';
          if (td.getAttribute('data-label') !== label) td.setAttribute('data-label', label);
          col += span;
        }
      });
    });
  };
  let frame = 0;
  const observer = new MutationObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(apply);
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  apply();
  return () => observer.disconnect();
}
