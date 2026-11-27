/**
 * @file server/services/backupService.js
 * Local backups for the offline install.
 *
 * - Automatic: one JSON file per store per day in BACKUP_DIR (default: <app>/backups),
 *   keeping the newest BACKUP_KEEP_DAYS files (default 30). Copy this folder to a USB drive
 *   or cloud folder regularly.
 * - Manual: download from Settings -> Backup.
 * - Restore: validates the whole file first, saves a safety backup of the current data,
 *   then replaces that store's data. If anything fails mid-way, the safety backup is put back.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const {
  Store, StaffUser, AuditLog, Product, Customer, Invoice, PurchaseBill, ReturnNote,
  VoucherEntry, StockTransaction, TallyLedgerMap, Counter, Supplier, StoreAsset, BackupSnapshot
} = require('../models');

/**
 * Where automatic backups go:
 *  - 'file' (Windows / own PC): JSON files in BACKUP_DIR
 *  - 'db'   (cloud, e.g. Render whose disk is wiped on every restart): compressed copies inside MongoDB
 * BACKUP_STORE=db|file overrides; on Render (RENDER env is set by Render) the default is 'db'.
 */
const mode = () => ((process.env.BACKUP_STORE || (process.env.RENDER ? 'db' : 'file')).toLowerCase() === 'db' ? 'db' : 'file');
const KEEP_DB = Number(process.env.BACKUP_KEEP_DB || 7);
const MAX_DB_BYTES = 15 * 1024 * 1024; // a MongoDB document can hold 16 MB

const BACKUP_VERSION = 2;
const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR || path.join(__dirname, '..', '..', 'backups'));
const KEEP = Number(process.env.BACKUP_KEEP_DAYS || 30);

// Collections that belong to a store (key in backup file -> model)
const COLLECTIONS = [
  ['products', Product],
  ['customers', Customer],
  ['suppliers', Supplier],
  ['storeAssets', StoreAsset],
  ['invoices', Invoice],
  ['purchaseBills', PurchaseBill],
  ['returnNotes', ReturnNote],
  ['voucherEntries', VoucherEntry],
  ['stockTransactions', StockTransaction],
  ['counters', Counter],
  ['staffUsers', StaffUser],
  ['auditLogs', AuditLog]
];

function slug(text) {
  return String(text || 'store').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'store';
}

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

async function exportStore(storeId) {
  const store = await Store.findById(storeId).lean();
  if (!store) {
    const err = new Error('Store not found');
    err.status = 404;
    throw err;
  }
  const payload = {
    exportedAt: new Date().toISOString(),
    app: 'BlueNova Billing Software',
    version: BACKUP_VERSION,
    store,
    ledgerMap: await TallyLedgerMap.findOne({ storeId }).lean()
  };
  for (const [key, Model] of COLLECTIONS) {
    payload[key] = await Model.find({ storeId }).lean();
  }
  return payload;
}

function storeDir(store) {
  return path.join(BACKUP_DIR, `${slug(store.name)}-${String(store._id).slice(-6)}`);
}

async function writeBackupFile(storeId, label = '') {
  if (mode() === 'db') return writeBackupSnapshot(storeId, label);
  const payload = await exportStore(storeId);
  const dir = storeDir(payload.store);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${slug(payload.store.name)}-${stamp()}${label ? `-${label}` : ''}.json`);
  fs.writeFileSync(file, JSON.stringify(payload));
  return { file, bytes: fs.statSync(file).size, invoices: payload.invoices.length, products: payload.products.length };
}

function prune(dir) {
  const files = fs.readdirSync(dir)
    .filter(f => f.endsWith('.json') && !f.includes('-before-restore'))
    .map(f => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  for (const { f } of files.slice(KEEP)) {
    try { fs.unlinkSync(path.join(dir, f)); } catch { /* ignore */ }
  }
}

// ---------------------------------------------------------------- backups inside the database (cloud)
async function writeBackupSnapshot(storeId, label = '') {
  const payload = await exportStore(storeId);
  const json = JSON.stringify(payload);
  const data = zlib.gzipSync(Buffer.from(json), { level: 9 });
  if (data.length > MAX_DB_BYTES) throw new Error('This store is too big for a database backup. Download the backup file instead.');
  const name = `${slug(payload.store.name)}-${stamp()}${label ? `-${label}` : ''}.json`;
  await BackupSnapshot.create({ storeId, name, day: stamp(), label, bytes: json.length, invoices: payload.invoices.length, products: payload.products.length, data });
  // keep the newest KEEP_DB copies of this store
  const old = await BackupSnapshot.find({ storeId }).sort({ createdAt: -1 }).skip(KEEP_DB).select('_id');
  if (old.length) await BackupSnapshot.deleteMany({ _id: { $in: old.map(o => o._id) } });
  return { file: name, bytes: json.length, stored: data.length, invoices: payload.invoices.length, products: payload.products.length };
}

/** The backup JSON (as text) of one saved database copy. */
async function readBackupSnapshot(id) {
  const snap = await BackupSnapshot.findById(id);
  if (!snap) return null;
  return { name: snap.name, json: zlib.gunzipSync(snap.data).toString('utf8'), storeId: snap.storeId };
}

/** Writes today's backup for every store (skips a store that already has today's file unless forced). */
async function runDailyBackups({ force = false } = {}) {
  const results = [];
  const stores = await Store.find().select('_id name');
  for (const s of stores) {
    if (mode() === 'db') {
      try {
        if (!force && await BackupSnapshot.exists({ storeId: s._id, day: stamp(), label: '' })) { results.push({ store: s.name, skipped: true }); continue; }
        results.push({ store: s.name, ...(await writeBackupSnapshot(s._id)) });
      } catch (err) {
        console.error(`Backup failed for ${s.name}:`, err.message);
        results.push({ store: s.name, error: err.message });
      }
      continue;
    }
    try {
      const dir = storeDir(s);
      const todayFile = path.join(dir, `${slug(s.name)}-${stamp()}.json`);
      if (!force && fs.existsSync(todayFile)) {
        results.push({ store: s.name, skipped: true, file: todayFile });
        continue;
      }
      const r = await writeBackupFile(s._id);
      prune(dir);
      results.push({ store: s.name, ...r });
    } catch (err) {
      console.error(`Backup failed for ${s.name}:`, err.message);
      results.push({ store: s.name, error: err.message });
    }
  }
  return results;
}

async function listBackups(store) {
  if (mode() === 'db') {
    const snaps = await BackupSnapshot.find({ storeId: store._id }).sort({ createdAt: -1 }).select('-data');
    return { dir: '', mode: 'db', keep: KEEP_DB, files: snaps.map(s => ({ id: s._id, name: s.name, bytes: s.bytes, modifiedAt: s.createdAt })) };
  }
  const dir = storeDir(store);
  if (!fs.existsSync(dir)) return { dir, files: [] };
  const files = fs.readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .map(f => {
      const st = fs.statSync(path.join(dir, f));
      return { name: f, bytes: st.size, modifiedAt: st.mtime };
    })
    .sort((a, b) => new Date(b.modifiedAt) - new Date(a.modifiedAt));
  return { dir, files };
}

function scheduleDailyBackups() {
  if (process.env.AUTO_BACKUP === 'off') return null;
  const run = () => runDailyBackups().then(r => {
    const done = r.filter(x => x.file && !x.skipped).length;
    if (done) console.log(`Auto-backup written for ${done} store(s) ${mode() === 'db' ? 'in the database' : `in ${BACKUP_DIR}`}`);
  }).catch(err => console.error('Auto-backup error:', err.message));
  setTimeout(run, 15000); // shortly after start-up
  return setInterval(run, 60 * 60 * 1000); // hourly check; writes once per day per store
}

/** Validates a backup file completely before anything is deleted. */
function validateBackup(backup) {
  if (!backup || typeof backup !== 'object' || !backup.store || !backup.store._id || !Array.isArray(backup.products)) {
    throw Object.assign(new Error('This is not a BlueNova backup file'), { status: 400 });
  }
  const storeId = String(backup.store._id);
  const problems = [];
  new Store(backup.store).validateSync() && problems.push('store details');
  for (const [key, Model] of COLLECTIONS) {
    for (const doc of backup[key] || []) {
      if (String(doc.storeId) !== storeId) {
        throw Object.assign(new Error(`Backup is inconsistent: a ${key} record belongs to another store`), { status: 400 });
      }
      const err = new Model(doc).validateSync();
      if (err) problems.push(`${key} ${doc._id}: ${Object.keys(err.errors || {}).join(', ')}`);
      if (problems.length > 20) break;
    }
  }
  if (problems.length) {
    throw Object.assign(new Error(`Backup file has invalid records: ${problems.slice(0, 5).join('; ')}`), { status: 400 });
  }
  return storeId;
}

async function replaceStoreData(backup, storeId) {
  await Store.deleteOne({ _id: storeId });
  await Store.collection.insertOne(new Store(backup.store).toObject({ depopulate: true }));
  await TallyLedgerMap.deleteOne({ storeId });
  if (backup.ledgerMap) {
    const lm = new TallyLedgerMap({ ...backup.ledgerMap, storeId });
    await TallyLedgerMap.collection.insertOne(lm.toObject());
  } else {
    await TallyLedgerMap.create({ storeId });
  }
  for (const [key, Model] of COLLECTIONS) {
    // Backups made before store images were kept apart have no storeAssets: keep the current images
    if (key === 'storeAssets' && !Array.isArray(backup[key])) continue;
    await Model.deleteMany({ storeId });
    const docs = (backup[key] || []).map(d => new Model(d).toObject({ depopulate: true }));
    if (docs.length) await Model.collection.insertMany(docs, { ordered: false });
  }
}

/**
 * Old (v1) backups had no counters: rebuild every number series from the highest number used,
 * otherwise the next bill would restart at 0001 and clash with an existing one.
 */
async function rebuildCounters(storeId, backup) {
  const max = new Map();
  const { parseDocumentSeq } = require('../../shared/gst');
  const { counterKey, VOUCHER_TYPE } = require('../utils/docNumbers');
  const seqOf = (no) => parseDocumentSeq(no);
  const bump = (key, no) => max.set(key, Math.max(max.get(key) || 0, seqOf(no)));
  for (const i of backup.invoices || []) bump(i.financialYear, i.invoiceNo);
  for (const p of backup.purchaseBills || []) bump(`PUR-${p.financialYear}`, p.billNo);
  // keyed by document TYPE (a store may print its own prefixes)
  for (const n of backup.returnNotes || []) bump(counterKey(n.noteType, n.financialYear), n.noteNo);
  for (const v of backup.voucherEntries || []) bump(counterKey(VOUCHER_TYPE[v.voucherType], v.financialYear), v.voucherNo);
  for (const [financialYear, seq] of max) {
    await Counter.updateOne({ storeId, financialYear }, { $max: { seq } }, { upsert: true });
  }
}

async function restoreBackup(backup) {
  const storeId = validateBackup(backup);
  let safety = null;
  if (await Store.exists({ _id: storeId })) {
    safety = await exportStore(storeId);
    const dir = storeDir(safety.store);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${slug(safety.store.name)}-${stamp()}-${Date.now()}-before-restore.json`), JSON.stringify(safety));
  }
  try {
    await replaceStoreData(backup, storeId);
    if (!Array.isArray(backup.counters)) await rebuildCounters(storeId, backup);
  } catch (err) {
    if (safety) {
      try { await replaceStoreData(safety, storeId); } catch (e) { console.error('Could not roll back failed restore:', e.message); }
    }
    throw err;
  }
  return {
    storeId,
    restoredProducts: backup.products.length,
    restoredInvoices: (backup.invoices || []).length
  };
}

module.exports = {
  BACKUP_DIR,
  mode,
  readBackupSnapshot,
  exportStore,
  writeBackupFile,
  runDailyBackups,
  listBackups,
  scheduleDailyBackups,
  restoreBackup,
  validateBackup
};
