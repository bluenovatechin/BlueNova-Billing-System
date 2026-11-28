/**
 * One-time fill of "net cost" for stock bought before net cost was recorded.
 * Walks every purchase bill (oldest first, so the latest purchase wins, exactly as a new purchase does)
 * and sets netCost on the matching batch / size-colour / item where it is still empty.
 * Safe to run again: it only fills empty values. Runs at server start-up, outside any business scope.
 */
const { PurchaseBill, Product, AppSetting } = require('../models');

const KEY = 'migration.netCost.v1';
const net = (l) => {
  const units = Number(l.qty || 0) + Number(l.free || 0);
  if (!(units > 0)) return 0;
  return Math.round(((Number(l.qty || 0) * Number(l.rate || 0) - Number(l.discount || 0)) / units) * 10000) / 10000;
};

async function backfillNetCost() {
  if (await AppSetting.exists({ key: KEY })) return 0;
  const bills = await PurchaseBill.find({ isCancelled: { $ne: true } }).sort({ date: 1, createdAt: 1 }).select('lines');
  const latest = new Map(); // productId -> { item, batches: Map, variants: Map }
  for (const b of bills) {
    for (const l of b.lines || []) {
      const c = net(l);
      if (!l.productId || !(c > 0)) continue;
      const k = String(l.productId);
      const e = latest.get(k) || { item: 0, batches: new Map(), variants: new Map() };
      e.item = c;
      if (l.batchNo) e.batches.set(String(l.batchNo).toUpperCase(), c);
      if (l.variantLabel) e.variants.set(String(l.variantLabel).toLowerCase(), c);
      latest.set(k, e);
    }
  }
  let updated = 0;
  for (const [id, e] of latest) {
    const p = await Product.findById(id);
    if (!p) continue;
    let changed = false;
    if (!(Number(p.netCost) > 0)) { p.netCost = e.item; changed = true; }
    for (const list of [p.batches || [], p.damagedBatches || []]) {
      for (const bt of list) {
        const c = e.batches.get(String(bt.batchNo).toUpperCase());
        if (c && !(Number(bt.netCost) > 0)) { bt.netCost = c; changed = true; }
      }
    }
    for (const v of p.variants || []) {
      const c = e.variants.get([v.size, v.color].filter(Boolean).join(' / ').toLowerCase());
      if (c && !(Number(v.netCost) > 0)) { v.netCost = c; changed = true; }
    }
    if (changed) {
      try { await p.save(); updated++; } catch (err) { console.warn(`Net cost for ${p.name}: ${err.message}`); }
    }
  }
  await AppSetting.updateOne({ key: KEY }, { $set: { key: KEY, value: new Date().toISOString() } }, { upsert: true });
  if (updated) console.log(`Net cost filled in for ${updated} item(s) from past purchase bills`);
  return updated;
}

module.exports = { backfillNetCost };
