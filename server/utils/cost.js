/**
 * What one unit really cost us (for profit and stock value).
 * Prefers the net cost (bill rate less scheme / discount, spread over free goods) and falls back
 * to the bill purchase rate for stock entered before net cost existed or typed in by hand.
 */
const pick = (x) => (x && Number(x.netCost) > 0 ? Number(x.netCost) : (x && Number(x.purchaseRate) > 0 ? Number(x.purchaseRate) : 0));

function variantLabel(v) {
  return [v.size, v.color].filter(Boolean).join(' / ').toLowerCase();
}

/** @param {object} product  @param {{batchNo?: string, variantLabel?: string}} where */
function unitCost(product, where = {}) {
  if (!product) return 0;
  const batchNo = String(where.batchNo || '').toUpperCase();
  if (batchNo) {
    const b = (product.batches || []).find(x => String(x.batchNo).toUpperCase() === batchNo)
      || (product.damagedBatches || []).find(x => String(x.batchNo).toUpperCase() === batchNo);
    if (pick(b)) return pick(b);
  }
  if (where.variantLabel && product.variants?.length) {
    const v = product.variants.find(x => variantLabel(x) === String(where.variantLabel).toLowerCase());
    if (pick(v)) return pick(v);
  }
  return pick(product);
}

/** Value of the saleable stock at cost, batch by batch (or by size/colour). */
function stockValue(product) {
  const qty = Math.max(0, Number(product.currentStock || 0));
  if (!qty) return 0;
  const parts = (product.batches?.length ? product.batches : product.variants?.length ? product.variants : []);
  const counted = parts.reduce((s, x) => s + Math.max(0, Number(x.qty || 0)), 0);
  let value = parts.reduce((s, x) => s + Math.max(0, Number(x.qty || 0)) * (pick(x) || pick(product)), 0);
  // stock not held in any batch (or an item without batches) at the item's cost
  if (counted < qty) value += (qty - counted) * pick(product);
  return Math.round(value * 100) / 100;
}

module.exports = { unitCost, stockValue };
