const {
  parseExpirySortable,
  sortBatchesFefo,
  allocateBatchesFefo,
  upsertBatchStock
} = require('../batchFefo');

describe('Multi-Batch FEFO (First-Expired, First-Out) Inventory Tests', () => {
  test('parseExpirySortable handles YYYY-MM and MM-YY formats', () => {
    expect(parseExpirySortable('2026-12')).toBe(202612);
    expect(parseExpirySortable('04-28')).toBe(202804);
    expect(parseExpirySortable('01/2027')).toBe(202701);
    expect(parseExpirySortable('')).toBe(999912);
  });

  test('sortBatchesFefo orders earliest expiring batch first', () => {
    const batches = [
      { batchNo: 'B-LATE', expiryDate: '2028-09', qty: 100 },
      { batchNo: 'B-SOON', expiryDate: '2026-12', qty: 30 },
      { batchNo: 'B-MID', expiryDate: '2027-05', qty: 50 }
    ];
    const sorted = sortBatchesFefo(batches);
    expect(sorted.map(b => b.batchNo)).toEqual(['B-SOON', 'B-MID', 'B-LATE']);
  });

  test('allocateBatchesFefo deducts from earliest expiry and spills over to next batch', () => {
    const batches = [
      { batchNo: 'B-LATE', expiryDate: '2028-09', qty: 100 },
      { batchNo: 'B-SOON', expiryDate: '2026-12', qty: 30 }
    ];
    const res = allocateBatchesFefo(batches, 45);
    expect(res.allocations).toEqual([
      { batchNo: 'B-SOON', expiryDate: '2026-12', qty: 30 },
      { batchNo: 'B-LATE', expiryDate: '2028-09', qty: 15 }
    ]);
    expect(res.totalStock).toBe(85);
    expect(res.updatedBatches.find(b => b.batchNo === 'B-SOON').qty).toBe(0);
    expect(res.updatedBatches.find(b => b.batchNo === 'B-LATE').qty).toBe(85);
  });

  test('allocateBatchesFefo respects preferredBatchNo before spilling over', () => {
    const batches = [
      { batchNo: 'B-SOON', expiryDate: '2026-12', qty: 30 },
      { batchNo: 'B-PICKED', expiryDate: '2028-01', qty: 50 }
    ];
    const res = allocateBatchesFefo(batches, 20, 'B-PICKED');
    expect(res.allocations).toEqual([
      { batchNo: 'B-PICKED', expiryDate: '2028-01', qty: 20 }
    ]);
    expect(res.totalStock).toBe(60);
  });

  test('upsertBatchStock adds new batch or increments existing batch in FEFO order', () => {
    const start = [{ batchNo: 'B1', expiryDate: '2027-06', qty: 40 }];
    const added = upsertBatchStock(start, { batchNo: 'B2', expiryDate: '2026-11', qtyDelta: 25 });
    expect(added.totalStock).toBe(65);
    expect(added.updatedBatches[0].batchNo).toBe('B2'); // Earlier expiry sorted first

    const incremented = upsertBatchStock(added.updatedBatches, { batchNo: 'B1', qtyDelta: 10 });
    expect(incremented.totalStock).toBe(75);
    expect(incremented.updatedBatches.find(b => b.batchNo === 'B1').qty).toBe(50);
  });
});
