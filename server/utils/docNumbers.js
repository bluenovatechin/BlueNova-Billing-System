/**
 * Document number prefixes. Each store may print its own prefix (Settings), but the number
 * counter is always keyed by the fixed code, so changing a prefix mid-year never restarts a series.
 */
const CODES = {
  credit_note: 'CN',
  debit_note: 'DN',
  expiry_writeoff: 'WO',
  receipt: 'REC',
  payment: 'PAY',
  expense: 'EXP',
  purchase: 'PUR'
};
const VOUCHER_TYPE = { Receipt: 'receipt', Payment: 'payment', Expense: 'expense' };

/** Prefix printed on the document (the store's own, else the standard code). */
function docPrefix(store, type) {
  const own = store && store.docPrefixes && store.docPrefixes[type];
  return (own && String(own).trim()) || CODES[type];
}

/** Counter key for a document type in a financial year (never changes with the prefix). */
function counterKey(type, financialYear) {
  return `${CODES[type]}-${financialYear}`;
}

/** Cleans a prefixes object from the Settings form; throws a message on a bad value. */
function cleanPrefixes(input, current = {}) {
  const out = {};
  for (const type of Object.keys(CODES)) {
    if (input == null || input[type] === undefined) continue;
    const v = String(input[type] || '').trim().toUpperCase();
    if (v && !/^[A-Z0-9-]{1,8}$/.test(v)) throw new Error(`Prefix "${input[type]}" can only use letters, numbers and - (up to 8)`);
    out[type] = v || CODES[type];
  }
  const base = {};
  for (const type of Object.keys(CODES)) base[type] = (current && current[type]) || CODES[type];
  const used = Object.values({ ...base, ...out });
  const dup = used.find((p, i) => used.indexOf(p) !== i);
  if (dup) throw new Error(`Prefix "${dup}" is used for two kinds of documents`);
  return out;
}

module.exports = { CODES, VOUCHER_TYPE, docPrefix, counterKey, cleanPrefixes };
