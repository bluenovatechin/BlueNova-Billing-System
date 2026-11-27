import React, { useEffect, useState } from 'react';
import { API_ORIGIN, session } from '../api';

/**
 * Store images (logo, signature, stamp).
 * - Paths like /api/assets/... point at the API server (on the live site that is Render, not Vercel).
 * - Signature and stamp are private: they are fetched with the sign-in token and shown from memory,
 *   so nobody can copy them from a public link.
 */
const cache = new Map(); // url -> Promise<string> (blob URL)

const isPrivate = (url) => /^\/api\/assets\/[^/]+\/(signature|stamp)\b/.test(url || '');

export function assetSrc(url) {
  if (!url) return '';
  if (url.startsWith('/api/')) return `${API_ORIGIN}${url}`;
  return url;
}

function loadPrivate(url) {
  if (!cache.has(url)) {
    const p = fetch(`${API_ORIGIN}${url}`, { headers: session.token ? { Authorization: `Bearer ${session.token}` } : {} })
      .then(r => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then(b => URL.createObjectURL(b))
      .catch(err => { cache.delete(url); throw err; });
    cache.set(url, p);
  }
  return cache.get(url);
}

/** Start loading signature / stamp early so they are ready when a bill is printed. */
export function preloadStoreImages(store) {
  [store?.invoiceConfig?.signatureUrl, store?.invoiceConfig?.stampUrl].filter(isPrivate).forEach(u => loadPrivate(u).catch(() => {}));
}

export default function StoreImg({ src, alt = '', ...rest }) {
  const [resolved, setResolved] = useState(() => (isPrivate(src) ? '' : assetSrc(src)));
  useEffect(() => {
    let alive = true;
    if (!isPrivate(src)) { setResolved(assetSrc(src)); return undefined; }
    setResolved('');
    loadPrivate(src).then(u => { if (alive) setResolved(u); }).catch(() => {});
    return () => { alive = false; };
  }, [src]);
  if (!resolved) return null;
  return <img src={resolved} alt={alt} {...rest} />;
}
