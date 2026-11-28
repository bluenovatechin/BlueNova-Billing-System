/**
 * @file server/utils/http.js
 * Small helpers shared by the route files.
 */

/** Escapes user text before it is used inside a MongoDB $regex (prevents crashes on "(" etc.). */
function escapeRegex(text) {
  return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Builds a Mongo date filter from ?from=YYYY-MM-DD&to=YYYY-MM-DD.
 * `to` is inclusive: the whole last day is covered (until 23:59:59.999 local time).
 */
function dateRangeFilter(from, to) {
  const filter = {};
  if (from) {
    const d = parseLocalDate(from);
    if (d) filter.$gte = d;
  }
  if (to) {
    const d = parseLocalDate(to);
    if (d) {
      d.setHours(23, 59, 59, 999);
      filter.$lte = d;
    }
  }
  return Object.keys(filter).length ? filter : null;
}

/** "2026-11-30" -> local-midnight Date (new Date("2026-11-30") would be UTC midnight). */
function parseLocalDate(value) {
  if (!value) return null;
  if (value instanceof Date) return new Date(value.getTime());
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim());
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * A bill dated "today" should keep the current time so same-day bills sort correctly;
 * a back-dated bill gets noon local time (safe from timezone day-shifts).
 */
function documentDate(value) {
  if (!value) return new Date();
  const d = parseLocalDate(value);
  if (!d) throw httpError(400, 'Invalid date');
  const now = new Date();
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) {
    return now;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value).trim())) d.setHours(12, 0, 0, 0);
  return d;
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** Copies only the listed keys that are present (not undefined) in `source`. */
function pick(source = {}, keys = []) {
  const out = {};
  for (const k of keys) {
    if (source[k] !== undefined) out[k] = source[k];
  }
  return out;
}

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Wraps an async route so thrown errors (with optional .status) become JSON responses. */
function handle(fn) {
  return async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      let status = err.status || 400;
      if (err.name === 'CastError') status = 400;
      if (err.code === 11000) {
        status = 409;
        err.message = 'A record with the same unique value already exists';
      }
      if (status >= 500) console.error(err);
      res.status(status).json({ error: err.message || 'Request failed' });
    }
  };
}

module.exports = { escapeRegex, dateRangeFilter, parseLocalDate, documentDate, httpError, pick, round2, handle };

/** "YYYY-MM-DD" of a date in local (Indian) time. */
function ymd(d) {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

/**
 * Books are locked up to store.lockDate (e.g. after the GST return is filed or the CA closes the year).
 * Nothing dated on or before it may be added, changed or cancelled — so records shown to an auditor never move.
 */
function assertPeriodOpen(store, dates, what = 'This entry') {
  const lock = store?.lockDate;
  if (!lock) return;
  for (const d of [].concat(dates).filter(Boolean)) {
    if (ymd(d) <= lock) {
      const shown = lock.split('-').reverse().join('-');
      throw httpError(400, `${what} is dated ${ymd(d).split('-').reverse().join('-')}, but the books are locked up to ${shown} (returns already filed). Record a correction in an open period, or ask the Owner to change the lock date in Settings → Store Details.`);
    }
  }
}

module.exports.ymd = ymd;
module.exports.assertPeriodOpen = assertPeriodOpen;
