/**
 * Store images (logo, signature, stamp). Kept in the StoreAsset collection — not inside the store
 * record — so every screen loads fast and backups still carry them. Served at /api/assets/<store>/<kind>.
 */
const { Store, StoreAsset } = require('../models');
const { httpError } = require('../utils/http');

const KINDS = ['logo', 'signature', 'stamp'];
const MAX_BYTES = 1024 * 1024;

function parseDataUrl(dataUrl) {
  const m = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!m) throw httpError(400, 'Choose a PNG, JPG or WEBP image');
  const mime = m[1] === 'image/jpg' ? 'image/jpeg' : m[1];
  const base64 = m[2].replace(/\s/g, '');
  if (Buffer.byteLength(base64, 'base64') > MAX_BYTES) throw httpError(400, 'The image is too large. Please use one under 1 MB.');
  return { mime, base64 };
}

const urlOf = (storeId, kind) => `/api/assets/${storeId}/${kind}?v=${Date.now()}`;

/** Saves an image and returns the URL to store on the store record. */
async function saveAsset(storeId, kind, dataUrl) {
  if (!KINDS.includes(kind)) throw httpError(400, 'Unknown image type');
  const { mime, base64 } = parseDataUrl(dataUrl);
  await StoreAsset.findOneAndUpdate({ storeId, kind }, { $set: { mime, base64 } }, { upsert: true });
  return urlOf(storeId, kind);
}

async function removeAsset(storeId, kind) {
  await StoreAsset.deleteOne({ storeId, kind });
}

/** Store fields that hold each image's URL. */
const FIELD = { logo: ['logoUrl'], signature: ['invoiceConfig', 'signatureUrl'], stamp: ['invoiceConfig', 'stampUrl'] };

function getField(store, kind) {
  const [a, b] = FIELD[kind];
  return b ? store[a]?.[b] : store[a];
}
function setField(store, kind, value) {
  const [a, b] = FIELD[kind];
  if (b) store.set(`${a}.${b}`, value);
  else store.set(a, value);
}

/** Older versions kept the logo as a data: URL inside the store record: move it out once. */
async function migrateInlineImages(store) {
  let changed = false;
  for (const kind of KINDS) {
    const v = getField(store, kind);
    if (typeof v === 'string' && v.startsWith('data:')) {
      try {
        setField(store, kind, await saveAsset(store._id, kind, v));
      } catch {
        setField(store, kind, ''); // not a usable image
      }
      changed = true;
    }
  }
  if (changed) await store.save();
  return store;
}

async function migrateAll() {
  const stores = await Store.find({ $or: [{ logoUrl: /^data:/ }, { 'invoiceConfig.signatureUrl': /^data:/ }, { 'invoiceConfig.stampUrl': /^data:/ }] });
  for (const s of stores) await migrateInlineImages(s);
}

module.exports = { KINDS, saveAsset, removeAsset, getField, setField, migrateInlineImages, migrateAll, parseDataUrl };
