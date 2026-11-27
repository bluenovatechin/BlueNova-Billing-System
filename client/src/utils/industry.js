import data from '../../../shared/industryProfiles.json';
import stateCodes from '../../../shared/states.json';

export const GST_RATES = data.gstRates;
export const BUSINESS_TYPES = Object.entries(data.profiles).map(([id, p]) => ({ id, label: p.label }));

export function getProfile(businessType) {
  return data.profiles[businessType] || data.profiles.general;
}

/** [{ code: '24', name: 'Gujarat' }, ...] sorted by name */
export const STATES = Object.entries(stateCodes)
  .map(([code, name]) => ({ code, name }))
  .sort((a, b) => a.name.localeCompare(b.name));

export function stateByName(name) {
  const n = String(name || '').trim().toLowerCase();
  return STATES.find(s => s.name.toLowerCase() === n || s.code === n) || null;
}

export function variantLabelOf(v) {
  return [v?.size, v?.color].filter(Boolean).join(' / ');
}

/** "2028-04" / "04-28" -> days until end of that month (negative = expired). null when unknown. */
export function daysToExpiry(expiry) {
  if (!expiry) return null;
  let y; let m;
  const s = String(expiry).trim();
  if (/^\d{4}-\d{2}/.test(s)) {
    [y, m] = s.split('-').map(Number);
  } else if (/^\d{2}[-/]\d{2,4}$/.test(s)) {
    const parts = s.split(/[-/]/).map(Number);
    m = parts[0];
    y = parts[1] < 100 ? 2000 + parts[1] : parts[1];
  } else {
    return null;
  }
  const end = new Date(y, m, 0, 23, 59, 59);
  return Math.ceil((end - new Date()) / 86400000);
}
