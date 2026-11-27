/**
 * @file shared/batchFefo.js
 * Pure helper functions for Multi-Batch Pharma Inventory & FEFO (First-Expired, First-Out) allocation.
 */

/**
 * Parses an expiry string ("YYYY-MM", "MM-YY", "MM/YYYY", etc.) into a comparable YYYYMM integer.
 * Missing or unparseable dates sort last (999912).
 */
function parseExpirySortable(expiryStr) {
  if (!expiryStr) return 999912;
  const s = String(expiryStr).trim();
  if (/^\d{4}-\d{2}/.test(s)) {
    const [y, m] = s.split('-');
    return Number(y) * 100 + Number(m);
  }
  if (/^\d{2}[-/]\d{2,4}$/.test(s)) {
    const [m, yRaw] = s.split(/[-/]/);
    const y = Number(yRaw) < 100 ? 2000 + Number(yRaw) : Number(yRaw);
    return y * 100 + Number(m);
  }
  return 999912;
}

/**
 * Sorts batches in FEFO order (earliest expiry first, non-zero qty prioritized).
 */
function sortBatchesFefo(batches = []) {
  return [...batches].sort((a, b) => {
    const expA = parseExpirySortable(a.expiryDate);
    const expB = parseExpirySortable(b.expiryDate);
    if (expA !== expB) return expA - expB;
    return (b.qty || 0) - (a.qty || 0);
  });
}

/**
 * Deducts `qtyNeeded` from a product's `batches` array.
 * If `preferredBatchNo` is provided and exists, deducts from that batch first,
 * then spills over in FEFO order if needed.
 *
 * When the batches don't hold enough stock:
 *   - by default the shortfall is reported in `shortfall` and NOT deducted
 *     (callers decide whether to refuse the sale),
 *   - with `{ allowNegative: true }` the shortfall is booked against the
 *     preferred / earliest batch, which goes negative, so the total stays correct.
 *
 * Returns { updatedBatches, allocations: [{ batchNo, expiryDate, qty }], totalStock, shortfall }.
 */
function allocateBatchesFefo(batches = [], qtyNeeded = 0, preferredBatchNo = '', options = {}) {
  const { allowNegative = false } = options;
  const cloned = batches.map(b => ({ ...(b.toObject ? b.toObject() : b) }));
  let remaining = Number(qtyNeeded || 0);
  const allocations = [];
  const preferred = String(preferredBatchNo || '').toUpperCase();

  if (cloned.length === 0 || remaining <= 0) {
    const totalStock = cloned.reduce((s, b) => s + Number(b.qty || 0), 0);
    return { updatedBatches: cloned, allocations, totalStock, shortfall: remaining > 0 ? remaining : 0 };
  }

  // Order: preferred batch first (if specified), then FEFO
  const orderedIndices = cloned
    .map((b, idx) => ({ b, idx }))
    .sort((x, y) => {
      if (preferred) {
        const xMatch = (x.b.batchNo || '').toUpperCase() === preferred;
        const yMatch = (y.b.batchNo || '').toUpperCase() === preferred;
        if (xMatch && !yMatch) return -1;
        if (!xMatch && yMatch) return 1;
      }
      return parseExpirySortable(x.b.expiryDate) - parseExpirySortable(y.b.expiryDate);
    })
    .map(item => item.idx);

  for (const idx of orderedIndices) {
    if (remaining <= 0) break;
    const batch = cloned[idx];
    const avail = Number(batch.qty || 0);
    if (avail <= 0) continue;

    const take = Math.min(avail, remaining);
    batch.qty = Math.round((avail - take) * 10000) / 10000;
    remaining = Math.round((remaining - take) * 10000) / 10000;
    allocations.push({
      batchNo: batch.batchNo,
      expiryDate: batch.expiryDate || '',
      qty: take
    });
  }

  let shortfall = remaining > 0 ? remaining : 0;
  if (shortfall > 0 && allowNegative) {
    const firstBatch = cloned[orderedIndices[0]];
    firstBatch.qty = Math.round((Number(firstBatch.qty || 0) - shortfall) * 10000) / 10000;
    const existing = allocations.find(a => a.batchNo === firstBatch.batchNo);
    if (existing) existing.qty = Math.round((existing.qty + shortfall) * 10000) / 10000;
    else allocations.push({ batchNo: firstBatch.batchNo, expiryDate: firstBatch.expiryDate || '', qty: shortfall });
    shortfall = 0;
  }

  const totalStock = Math.round(cloned.reduce((s, b) => s + Number(b.qty || 0), 0) * 10000) / 10000;
  return { updatedBatches: cloned, allocations, totalStock, shortfall };
}

/**
 * Adds or updates a batch in `batches` (e.g. Purchase entry or Sales Return)
 * and recomputes totalStock.
 */
function upsertBatchStock(batches = [], { batchNo, expiryDate, importDate, mrp, purchaseRate, saleRate, qtyDelta }) {
  const cloned = batches.map(b => ({ ...(b.toObject ? b.toObject() : b) }));
  const normBatch = String(batchNo || 'DEFAULT').trim().toUpperCase();
  const idx = cloned.findIndex(b => (b.batchNo || '').toUpperCase() === normBatch);

  if (idx >= 0) {
    const existing = cloned[idx];
    existing.qty = Math.round((Number(existing.qty || 0) + Number(qtyDelta || 0)) * 10000) / 10000;
    if (expiryDate) existing.expiryDate = expiryDate;
    if (importDate) existing.importDate = importDate;
    if (mrp !== undefined && Number(mrp) > 0) existing.mrp = Number(mrp);
    if (purchaseRate !== undefined && Number(purchaseRate) > 0) existing.purchaseRate = Number(purchaseRate);
    if (saleRate !== undefined && Number(saleRate) > 0) existing.saleRate = Number(saleRate);
  } else if (Number(qtyDelta || 0) > 0) {
    cloned.push({
      batchNo: normBatch,
      expiryDate: expiryDate || '',
      importDate: importDate || new Date(),
      mrp: Number(mrp || 0),
      purchaseRate: Number(purchaseRate || 0),
      saleRate: Number(saleRate || 0),
      qty: Number(qtyDelta)
    });
  }

  const sorted = sortBatchesFefo(cloned);
  const totalStock = Math.round(sorted.reduce((s, b) => s + Number(b.qty || 0), 0) * 10000) / 10000;
  return { updatedBatches: sorted, totalStock };
}

module.exports = {
  parseExpirySortable,
  sortBatchesFefo,
  allocateBatchesFefo,
  upsertBatchStock
};
