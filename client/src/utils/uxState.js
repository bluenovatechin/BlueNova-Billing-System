/**
 * Small browser-side helpers for a smoother day:
 *  - unsaved-changes guard (warn before leaving a half-made bill)
 *  - recent customers / items per store (shown as quick chips on New Bill)
 *  - bill drafts (a New Bill is kept if the browser closes or the page reloads)
 */

// ------------------------------------------------------------------ unsaved changes
const dirty = new Map(); // key -> message

export function setDirty(key, isDirty, message = 'You have unsaved changes. Leave this screen and lose them?') {
  if (isDirty) dirty.set(key, message);
  else dirty.delete(key);
}

/** true when it is fine to leave (nothing unsaved, or the user agreed). */
export function confirmLeave(translate = (s) => s) {
  if (!dirty.size) return true;
  const msg = [...dirty.values()][0];
  if (!window.confirm(translate(msg))) return false;
  dirty.clear();
  return true;
}

// Closing the tab / reloading with unsaved work: the browser asks "Leave site?"
window.addEventListener('beforeunload', (e) => {
  if (!dirty.size) return;
  e.preventDefault();
  e.returnValue = '';
});

// ------------------------------------------------------------------ recent customers / items
const recentKey = (storeId, kind) => `bluenova_recent_${kind}_${storeId}`;

export function getRecent(storeId, kind) {
  try { return JSON.parse(localStorage.getItem(recentKey(storeId, kind)) || '[]'); } catch { return []; }
}

/** Puts ids at the front of the list (newest first), keeps `max`. */
export function pushRecent(storeId, kind, ids, max = 8) {
  const list = [...new Set([...ids.filter(Boolean).map(String), ...getRecent(storeId, kind)])].slice(0, max);
  localStorage.setItem(recentKey(storeId, kind), JSON.stringify(list));
}

// ------------------------------------------------------------------ bill drafts
const draftKey = (storeId) => `bluenova_bill_draft_${storeId}`;

export function saveDraft(storeId, draft) {
  try {
    if (!draft) localStorage.removeItem(draftKey(storeId));
    else localStorage.setItem(draftKey(storeId), JSON.stringify({ ...draft, savedAt: Date.now() }));
  } catch { /* storage full: drafts are a convenience only */ }
}

export function loadDraft(storeId) {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(storeId)) || 'null');
    // Drafts older than 3 days are dropped (prices and stock may have changed)
    if (!d || Date.now() - d.savedAt > 3 * 24 * 3600 * 1000) return null;
    return d;
  } catch { return null; }
}
