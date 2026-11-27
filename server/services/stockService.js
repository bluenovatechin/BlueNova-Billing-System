/**
 * @file server/services/stockService.js
 * The ONLY place that changes product stock.
 *
 * Every movement (sale, edit, cancel, purchase, return, write-off, adjustment, opening stock)
 * goes through a StockBatchJob, which:
 *   1. applies the movement in memory (variants -> size/colour qty, batches -> FEFO, else plain qty),
 *   2. refuses overselling unless the store allows negative stock,
 *   3. saves every touched product with an optimistic version check (two counters can't
 *      silently overwrite each other's stock), writes the matching Stock Register rows,
 *   4. and, if anything fails, puts every product back exactly as it was.
 *
 * MongoDB transactions are not used on purpose: a default local (standalone) MongoDB
 * install does not support them.
 */
const { Product, StockTransaction } = require('../models');
const { allocateBatchesFefo, upsertBatchStock, sortBatchesFefo, parseExpirySortable } = require('../../shared/batchFefo');
const { httpError } = require('../utils/http');

const r4 = (n) => Math.round(Number(n || 0) * 10000) / 10000;

function variantLabelOf(v) {
  return [v.size, v.color].filter(Boolean).join(' / ');
}

function plain(list) {
  return (list || []).map(x => (x && x.toObject ? x.toObject() : { ...x }));
}

function snapshot(prod) {
  return {
    currentStock: prod.currentStock,
    batches: plain(prod.batches),
    variants: plain(prod.variants),
    damagedBatches: plain(prod.damagedBatches),
    damagedStock: prod.damagedStock || 0,
    batchNo: prod.batchNo,
    expiryDate: prod.expiryDate,
    exportDate: prod.exportDate,
    importDate: prod.importDate
  };
}

function currentYyyymm() {
  const d = new Date();
  return d.getFullYear() * 100 + (d.getMonth() + 1);
}

/** True when the expiry month is already over (medicine expiring "2026-11" is sellable until 30 Nov). */
function isExpired(expiryDate) {
  if (!expiryDate) return false;
  const v = parseExpirySortable(expiryDate);
  return v !== 999912 && v < currentYyyymm();
}

function refreshActiveBatch(prod) {
  const sorted = sortBatchesFefo(plain(prod.batches));
  const active = sorted.find(b => Number(b.qty) > 0) || sorted[0];
  if (active) {
    prod.batchNo = active.batchNo;
    prod.expiryDate = active.expiryDate || '';
  }
}

function insufficient(prod, available, requested, label) {
  return httpError(409, `Insufficient stock for "${prod.name}"${label ? ` (${label})` : ''}: available ${r4(available)}, requested ${r4(requested)}`);
}

/**
 * Movement in the separate expiry / breakage stock (opts.bucket === 'damaged').
 * Never goes below zero; outward takes the named batch, else the earliest expiry first.
 */
function applyDamagedMovement(prod, delta, opts = {}) {
  const qty = Math.abs(Number(delta || 0));
  const out = delta < 0;
  const batches = plain(prod.damagedBatches);
  const wanted = String(opts.batchNo || '').trim().toUpperCase();
  const allocations = [];
  if (!out) {
    const name = wanted || 'MAIN';
    let b = batches.find(x => String(x.batchNo).toUpperCase() === name);
    if (!b) {
      b = { batchNo: name, expiryDate: opts.expiryDate || '', mrp: 0, purchaseRate: 0, saleRate: 0, qty: 0 };
      batches.push(b);
    }
    b.qty = r4(Number(b.qty || 0) + qty);
    if (!b.expiryDate && opts.expiryDate) b.expiryDate = opts.expiryDate;
    if (Number(opts.mrp) > 0) b.mrp = Number(opts.mrp);
    if (Number(opts.purchaseRate) > 0) b.purchaseRate = Number(opts.purchaseRate);
    if (Number(opts.saleRate) > 0) b.saleRate = Number(opts.saleRate);
    allocations.push({ batchNo: name, expiryDate: b.expiryDate, qty });
  } else {
    const pool = wanted
      ? batches.filter(x => String(x.batchNo).toUpperCase() === wanted)
      : sortBatchesFefo(batches);
    const have = pool.reduce((t, x) => t + Math.max(0, Number(x.qty || 0)), 0);
    if (have < qty - 0.00005) {
      throw httpError(409, `Only ${r4(have)} of "${prod.name}"${wanted ? ` batch ${wanted}` : ''} is in expiry / breakage stock, so ${r4(qty)} cannot be taken out.`);
    }
    let left = qty;
    for (const b of pool) {
      if (left <= 0) break;
      const take = Math.min(left, Math.max(0, Number(b.qty || 0)));
      if (!take) continue;
      const real = batches.find(x => x.batchNo === b.batchNo);
      real.qty = r4(Number(real.qty || 0) - take);
      left = r4(left - take);
      allocations.push({ batchNo: real.batchNo, expiryDate: real.expiryDate, qty: take, mrp: real.mrp, purchaseRate: real.purchaseRate, saleRate: real.saleRate });
    }
  }
  prod.damagedBatches = batches.filter(b => Number(b.qty || 0) > 0);
  prod.damagedStock = r4(prod.damagedBatches.reduce((t, b) => t + Number(b.qty || 0), 0));
  return { allocations };
}

/**
 * Applies one movement to an in-memory product document.
 * @param {object} prod      Product mongoose doc (or plain object in unit tests)
 * @param {number} delta     +qty in, -qty out
 * @param {object} opts      { batchNo, expiryDate, variantLabel, mrp, purchaseRate, saleRate, importDate,
 *                             allowNegative, blockExpired, batchAllocations }
 * @returns {{ allocations: Array<{batchNo, expiryDate, qty}> }}
 */
function applyMovement(prod, delta, opts = {}) {
  const qty = Math.abs(Number(delta || 0));
  if (!qty) return { allocations: [] };
  if (opts.bucket === 'damaged') return applyDamagedMovement(prod, delta, opts);
  const out = delta < 0;
  const allowNegative = Boolean(opts.allowNegative);
  const hasVariants = Array.isArray(prod.variants) && prod.variants.length > 0;

  // ---- Size / colour variants (apparel)
  if (hasVariants) {
    const label = String(opts.variantLabel || '').trim().toLowerCase();
    if (!label) throw httpError(400, `Select the size / colour for "${prod.name}"`);
    const variants = plain(prod.variants);
    const v = variants.find(x => variantLabelOf(x).toLowerCase() === label);
    if (!v) throw httpError(400, `Size / colour "${opts.variantLabel}" does not exist for "${prod.name}"`);
    if (out && !allowNegative && Number(v.qty || 0) < qty) throw insufficient(prod, v.qty || 0, qty, variantLabelOf(v));
    v.qty = r4(Number(v.qty || 0) + delta);
    if (!out) {
      if (Number(opts.purchaseRate) > 0) v.purchaseRate = Number(opts.purchaseRate);
      if (Number(opts.mrp) > 0) v.mrp = Number(opts.mrp);
    }
    prod.variants = variants;
    prod.currentStock = r4(variants.reduce((s, x) => s + Number(x.qty || 0), 0));
    return { allocations: [{ batchNo: '', expiryDate: '', qty, variantLabel: variantLabelOf(v) }] };
  }

  let batches = plain(prod.batches);
  const usesBatches = batches.length > 0 || (!out && opts.batchNo) || (!out && opts.batchAllocations?.some(a => a.batchNo));

  // ---- Batch tracked (pharma / FMCG)
  if (usesBatches) {
    // Legacy product that had stock but no batch rows yet: keep that stock as an OPENING batch
    const batchTotal = batches.reduce((s, b) => s + Number(b.qty || 0), 0);
    const untracked = r4(Number(prod.currentStock || 0) - batchTotal);
    if (untracked !== 0) {
      const name = batches.length === 0 && prod.batchNo ? prod.batchNo : 'OPENING';
      ({ updatedBatches: batches } = upsertBatchStock(batches, {
        batchNo: name,
        expiryDate: batches.length === 0 ? prod.expiryDate : '',
        qtyDelta: untracked
      }));
      if (untracked < 0 && !batches.some(b => b.batchNo === name)) {
        batches.push({ batchNo: name, expiryDate: '', qty: untracked });
      }
    }

    if (out) {
      const preferred = String(opts.batchNo || '').toUpperCase();
      let pool = batches;
      let parked = [];
      if (opts.blockExpired) {
        const chosen = preferred && batches.find(b => String(b.batchNo).toUpperCase() === preferred);
        if (chosen && isExpired(chosen.expiryDate)) {
          throw httpError(400, `Batch ${chosen.batchNo} of "${prod.name}" expired (${chosen.expiryDate}) and cannot be sold`);
        }
        parked = batches.filter(b => isExpired(b.expiryDate));
        pool = batches.filter(b => !isExpired(b.expiryDate));
        if (pool.length === 0) pool = [{ batchNo: preferred || 'MAIN', expiryDate: '', qty: 0 }];
      }
      if (opts.exactBatch && preferred) {
        // Undoing a purchase / return: the stock must come out of that very batch
        const exact = batches.find(b => String(b.batchNo).toUpperCase() === preferred);
        const have = exact ? Number(exact.qty || 0) : 0;
        if (!allowNegative && have < qty) {
          throw httpError(409, `Only ${r4(have)} of "${prod.name}" batch ${preferred} is left (the rest was already sold or returned), so ${r4(qty)} cannot be taken back.`);
        }
        pool = exact ? [exact] : [{ batchNo: preferred, expiryDate: '', qty: 0 }];
        const others = batches.filter(b => String(b.batchNo).toUpperCase() !== preferred);
        const res1 = allocateBatchesFefo(pool, qty, preferred, { allowNegative: true });
        batches = sortBatchesFefo([...res1.updatedBatches, ...others]);
        prod.batches = batches;
        prod.currentStock = r4(batches.reduce((s, b) => s + Number(b.qty || 0), 0));
        refreshActiveBatch(prod);
        return { allocations: res1.allocations };
      }
      const res = allocateBatchesFefo(pool, qty, preferred, { allowNegative });
      if (res.shortfall > 0) {
        const available = pool.reduce((s, b) => s + Math.max(0, Number(b.qty || 0)), 0);
        const expiredQty = parked.reduce((s, b) => s + Math.max(0, Number(b.qty || 0)), 0);
        const err = insufficient(prod, available, qty);
        if (expiredQty > 0) err.message += ` (${r4(expiredQty)} more in expired batches)`;
        throw err;
      }
      batches = sortBatchesFefo([...res.updatedBatches, ...parked]);
      prod.batches = batches;
      prod.currentStock = r4(batches.reduce((s, b) => s + Number(b.qty || 0), 0));
      refreshActiveBatch(prod);
      return { allocations: res.allocations };
    }

    // inward: back into the exact batches it came from, or into the named batch
    const targets = opts.batchAllocations && opts.batchAllocations.length
      ? opts.batchAllocations
      : [{ batchNo: opts.batchNo || 'MAIN', expiryDate: opts.expiryDate || '', qty }];
    const allocations = [];
    for (const t of targets) {
      ({ updatedBatches: batches } = upsertBatchStock(batches, {
        batchNo: t.batchNo || 'MAIN',
        expiryDate: t.expiryDate || opts.expiryDate || '',
        importDate: opts.importDate,
        mrp: opts.mrp,
        purchaseRate: opts.purchaseRate,
        saleRate: opts.saleRate,
        qtyDelta: Number(t.qty)
      }));
      allocations.push({ batchNo: String(t.batchNo || 'MAIN').toUpperCase(), expiryDate: t.expiryDate || opts.expiryDate || '', qty: Number(t.qty) });
    }
    prod.batches = batches;
    prod.currentStock = r4(batches.reduce((s, b) => s + Number(b.qty || 0), 0));
    refreshActiveBatch(prod);
    return { allocations };
  }

  // ---- Plain quantity
  const before = Number(prod.currentStock || 0);
  if (out && !allowNegative && before < qty) throw insufficient(prod, before, qty);
  prod.currentStock = r4(before + delta);
  return { allocations: [] };
}

/**
 * Collects stock movements for one business document and commits them all-or-nothing.
 */
class StockBatchJob {
  constructor({ storeId, actor, date, reference = '', allowNegative = false, blockExpired = false }) {
    this.storeId = storeId;
    this.actor = actor;
    this.date = date || new Date();
    this.reference = reference;
    this.allowNegative = allowNegative;
    this.blockExpired = blockExpired;
    this.products = new Map(); // id -> { doc, before }
    this.ledger = [];
    this.savedDocs = [];
    this.insertedLedgerIds = [];
  }

  async load(productId) {
    const key = String(productId);
    if (this.products.has(key)) return this.products.get(key).doc;
    const doc = await Product.findById(productId);
    if (!doc) throw httpError(404, 'Item not found (it may have been deleted)');
    if (doc.storeId && this.storeId && String(doc.storeId) !== String(this.storeId)) {
      throw httpError(400, `Item "${doc.name}" belongs to a different store`);
    }
    this.products.set(key, { doc, before: snapshot(doc) });
    return doc;
  }

  /** Registers a product created inside this job so a rollback deletes it again. */
  adopt(doc) {
    this.products.set(String(doc._id), { doc, before: null, created: true });
  }

  /**
   * @param {object} doc     product
   * @param {number} delta   +in / -out
   * @param {object} info    { type, note, batchNo, expiryDate, variantLabel, mrp, purchaseRate, batchAllocations, sale }
   */
  move(doc, delta, info = {}) {
    const { allocations } = applyMovement(doc, delta, {
      ...info,
      allowNegative: info.allowNegative ?? this.allowNegative,
      blockExpired: info.sale ? this.blockExpired : false
    });
    const damaged = info.bucket === 'damaged';
    if (!damaged) {
      if (delta < 0) doc.exportDate = this.date;
      else doc.importDate = this.date;
    }

    const batchText = allocations.filter(a => a.batchNo).map(a => a.batchNo).join(', ') || info.batchNo || '';
    this.ledger.push({
      storeId: this.storeId,
      productId: doc._id,
      date: this.date,
      medicineName: doc.name,
      batchNo: String(batchText).toUpperCase(),
      variantLabel: info.variantLabel || '',
      type: info.type,
      reference: info.reference || this.reference,
      bucket: damaged ? 'damaged' : 'saleable',
      qtyChange: r4(delta),
      balance: r4(damaged ? doc.damagedStock : doc.currentStock),
      note: info.note || '',
      actorName: this.actor?.name || ''
    });
    return allocations;
  }

  setReference(ref) {
    this.reference = ref;
    for (const row of this.ledger) {
      if (!row.reference) row.reference = ref;
    }
  }

  async commit() {
    try {
      for (const { doc } of this.products.values()) {
        if (typeof doc.save !== 'function') continue; // plain objects in unit tests
        await doc.save();
        this.savedDocs.push(doc);
      }
      if (this.ledger.length && typeof StockTransaction.insertMany === 'function') {
        const rows = await StockTransaction.insertMany(this.ledger);
        this.insertedLedgerIds = rows.map(r => r._id);
      }
    } catch (err) {
      await this.rollback();
      if (err.name === 'VersionError') {
        const e = httpError(409, 'Stock was changed by another counter at the same moment. Please try again.');
        e.retryable = true;
        throw e;
      }
      throw err;
    }
  }

  async rollback() {
    for (const doc of this.savedDocs.reverse()) {
      const entry = this.products.get(String(doc._id));
      try {
        if (entry?.created) {
          await Product.deleteOne({ _id: doc._id });
        } else if (entry?.before) {
          doc.set(entry.before);
          await doc.save();
        }
      } catch (e) {
        console.error(`Stock rollback failed for ${doc.name}:`, e.message);
      }
    }
    this.savedDocs = [];
    if (this.insertedLedgerIds.length) {
      try {
        await StockTransaction.deleteMany({ _id: { $in: this.insertedLedgerIds } });
      } catch (e) {
        console.error('Stock ledger rollback failed:', e.message);
      }
      this.insertedLedgerIds = [];
    }
  }
}

/** Runs `fn` again (up to 3 times) when two counters edited the same item at the same moment. */
async function withStockRetry(fn) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (!err.retryable) throw err;
      lastErr = err;
    }
  }
  throw lastErr;
}

module.exports = {
  applyMovement,
  StockBatchJob,
  withStockRetry,
  variantLabelOf,
  isExpired,
  snapshot
};
