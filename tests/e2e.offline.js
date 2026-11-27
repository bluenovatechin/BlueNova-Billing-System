/**
 * End-to-end flow against a real local MongoDB (a throwaway database that is dropped afterwards).
 * Run with:  npm run test:e2e   (needs MongoDB running at 127.0.0.1:27017)
 */
const { describe, test, before: beforeAll, after: afterAll } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');
const app = require('../server/app');
const { invalidateSecurityCache } = require('../server/middleware/rbac');

// Minimal jest-style expect on top of node:assert
function expect(actual) {
  return {
    toBe: (v) => assert.strictEqual(actual, v),
    toEqual: (v) => assert.deepStrictEqual(actual, v),
    toBeUndefined: () => assert.strictEqual(actual, undefined),
    toBeGreaterThan: (v) => assert.ok(actual > v, `${actual} should be > ${v}`),
    toHaveLength: (n) => assert.strictEqual(actual.length, n),
    toMatch: (rx) => assert.match(String(actual), rx),
    toBeCloseTo: (v, digits = 2) => assert.ok(Math.abs(actual - v) < Math.pow(10, -digits) / 2, `${actual} should be close to ${v}`)
  };
}

const DB = `mongodb://127.0.0.1:27017/bluenova_e2e_${process.pid}_${Date.now()}`;
let up = false;
const api = () => request(app);
const owner = (r) => r.set('x-user-role', 'owner');

function futureExpiry(months) {
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

beforeAll(async () => {
  try {
    await mongoose.connect(DB, { serverSelectionTimeoutMS: 2500 });
    await Promise.all(Object.values(mongoose.models).map(m => m.createIndexes()));
    up = true;
  } catch (err) {
    up = false;
    console.warn('E2E MongoDB connection failed:', err.message);
  }
});

afterAll(async () => {
  if (up) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

const ctx = {};

describe('Offline store end-to-end flow', () => {
  test('local MongoDB is reachable', () => {
    expect(up).toBe(true);
  });

  test('first-run store setup (pharma) and industry defaults', async () => {
    if (!up) return;
    const res = await api().post('/api/stores').send({
      name: 'Test Pharma', state: 'Gujarat', gstin: '24AAACC1206D1ZM', businessType: 'pharma', invoicePrefix: 'TP'
    });
    expect(res.status).toBe(201);
    expect(res.body.stateCode).toBe('24');
    expect(res.body.printFormat).toBe('pharma_a4');
    expect(res.body.rolePins).toBeUndefined();
    ctx.store = res.body;
  });

  test('items with opening stock are logged in the stock register', async () => {
    if (!up) return;
    const a = await owner(api().post('/api/products')).send({
      storeId: ctx.store._id, name: 'Dolo 650', price: 30, purchaseRate: 20, gstRate: 5, unit: 'Strip',
      drugCategory: 'Schedule H', currentStock: 100, batchNo: 'b1', expiryDate: futureExpiry(18)
    });
    expect(a.status).toBe(201);
    expect(a.body.currentStock).toBe(100);
    expect(a.body.batches[0].batchNo).toBe('B1');
    expect(a.body.manufacturer).toBe('');
    ctx.dolo = a.body;

    const dup = await owner(api().post('/api/products')).send({ storeId: ctx.store._id, name: 'dolo 650', price: 1 });
    expect(dup.status).toBe(409);

    const old = await owner(api().post('/api/products')).send({
      storeId: ctx.store._id, name: 'Old Syrup', price: 50, gstRate: 5, currentStock: 10, batchNo: 'X1', expiryDate: '2020-01'
    });
    ctx.old = old.body;

    const ledger = await api().get(`/api/stock-register/ledger?storeId=${ctx.store._id}`);
    expect(ledger.body.filter(t => t.type === 'Opening Stock')).toHaveLength(2);
  });

  test('customer keeps buyer id, area and DL number', async () => {
    if (!up) return;
    const c = await owner(api().post('/api/customers')).send({
      storeId: ctx.store._id, name: 'Jalaram Medical', buyerId: 'B-7', area: 'Naroda', dlNumber: '20B-1', state: 'Gujarat', gstin: '24BBBCD3407E1ZN'
    });
    expect(c.status).toBe(201);
    expect(c.body.buyerId).toBe('B-7');
    expect(c.body.dlNumber).toBe('20B-1');
    ctx.cust = c.body;
    const search = await api().get(`/api/customers?storeId=${ctx.store._id}&search=(`);
    expect(search.status).toBe(200);
  });

  test('preview matches create; stock, FEFO and ledger update', async () => {
    if (!up) return;
    const body = {
      storeId: ctx.store._id, customerId: ctx.cust._id, invoiceMode: 'Credit',
      lines: [{ productId: ctx.dolo._id, qty: 10, free: 2, discountPercent: 10 }]
    };
    const next = await api().get(`/api/invoices/next-number?storeId=${ctx.store._id}`);
    const prev = await api().post('/api/invoices/preview').send(body);
    expect(prev.status).toBe(200);
    const inv = await owner(api().post('/api/invoices')).send(body);
    expect(inv.status).toBe(201);
    expect(inv.body.invoiceNo).toBe(next.body.invoiceNo);
    expect(inv.body.totals.grandTotal).toBe(prev.body.totals.grandTotal);
    expect(inv.body.totals.grossAmount).toBe(300);
    expect(inv.body.totals.totalDiscount).toBe(30);
    expect(inv.body.lines[0].batchNo).toBe('B1');
    expect(inv.body.lines[0].unit).toBe('Strip');
    expect(inv.body.paymentStatus).toBe('unpaid');
    ctx.inv1 = inv.body;
    const p = await api().get(`/api/products/${ctx.dolo._id}`);
    expect(p.body.currentStock).toBe(88);
  });

  test('overselling is refused without touching stock or the invoice series', async () => {
    if (!up) return;
    const before = await api().get(`/api/invoices/next-number?storeId=${ctx.store._id}`);
    const res = await owner(api().post('/api/invoices')).send({
      storeId: ctx.store._id, walkIn: true, lines: [{ productId: ctx.dolo._id, qty: 1 }, { productId: ctx.dolo._id, qty: 1000 }]
    });
    expect(res.status).toBe(409);
    const p = await api().get(`/api/products/${ctx.dolo._id}`);
    expect(p.body.currentStock).toBe(88);
    const after = await api().get(`/api/invoices/next-number?storeId=${ctx.store._id}`);
    expect(after.body.invoiceNo).toBe(before.body.invoiceNo);
  });

  test('expired batches cannot be sold', async () => {
    if (!up) return;
    const res = await owner(api().post('/api/invoices')).send({ storeId: ctx.store._id, walkIn: true, lines: [{ productId: ctx.old._id, qty: 1 }] });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/expired/);
  });

  test('invalid GST slab and empty bills are rejected', async () => {
    if (!up) return;
    const a = await owner(api().post('/api/invoices')).send({ storeId: ctx.store._id, walkIn: true, lines: [{ name: 'X', qty: 1, rate: 10, gstRate: 7 }] });
    expect(a.status).toBe(400);
    const b = await owner(api().post('/api/invoices')).send({ storeId: ctx.store._id, walkIn: true, lines: [] });
    expect(b.status).toBe(400);
  });

  test('editing an invoice re-balances stock', async () => {
    if (!up) return;
    const res = await owner(api().put(`/api/invoices/${ctx.inv1._id}`)).send({
      lines: [{ productId: ctx.dolo._id, qty: 5, free: 0, rate: 30 }]
    });
    expect(res.status).toBe(200);
    expect(res.body.totals.taxable).toBe(150);
    const p = await api().get(`/api/products/${ctx.dolo._id}`);
    expect(p.body.currentStock).toBe(95);
  });

  test('linked credit note: qty limit, stock back, balance reduced, cancel blocked', async () => {
    if (!up) return;
    const cn = await owner(api().post('/api/returns')).send({
      storeId: ctx.store._id, noteType: 'credit_note', linkedInvoiceId: ctx.inv1._id, reason: 'Damaged',
      lines: [{ productId: ctx.dolo._id, qty: 3 }]
    });
    expect(cn.status).toBe(201);
    expect(cn.body.noteNo).toMatch(/^CN\//);
    expect(cn.body.lines[0].rate).toBe(30);
    const p = await api().get(`/api/products/${ctx.dolo._id}`);
    expect(p.body.currentStock).toBe(98);
    const tooMany = await owner(api().post('/api/returns')).send({
      storeId: ctx.store._id, noteType: 'credit_note', linkedInvoiceId: ctx.inv1._id, lines: [{ productId: ctx.dolo._id, qty: 3 }]
    });
    expect(tooMany.status).toBe(400);
    const out = await owner(api().get(`/api/reports/outstanding?storeId=${ctx.store._id}`));
    const row = out.body.receivables.find(r => r.invoiceNo === ctx.inv1.invoiceNo);
    expect(row.balance).toBeCloseTo(158 - 95, 0);
    const cancel = await owner(api().post(`/api/invoices/${ctx.inv1._id}/cancel`)).send({ reason: 'x' });
    expect(cancel.status).toBe(400);
  });

  test('cancel puts stock back; never-synced invoice is skipped for Tally', async () => {
    if (!up) return;
    const inv = await owner(api().post('/api/invoices')).send({ storeId: ctx.store._id, walkIn: true, invoiceMode: 'Cash', lines: [{ productId: ctx.dolo._id, qty: 4 }] });
    expect(inv.status).toBe(201);
    expect(inv.body.paymentStatus).toBe('paid');
    expect(inv.body.tallyPartyLedger).toBe('Cash');
    const c = await owner(api().post(`/api/invoices/${inv.body._id}/cancel`)).send({ reason: 'Wrong bill' });
    expect(c.status).toBe(200);
    expect(c.body.isCancelled).toBe(true);
    expect(c.body.tally.status).toBe('skipped');
    const p = await api().get(`/api/products/${ctx.dolo._id}`);
    expect(p.body.currentStock).toBe(98);
  });

  test('purchase bill: new item, batch rules, duplicate bill blocked, ITC', async () => {
    if (!up) return;
    const noBatch = await owner(api().post('/api/purchases')).send({
      storeId: ctx.store._id, supplierName: 'Cipla Dist', supplierBillNo: 'S-1', lines: [{ name: 'Azee 500', qty: 10, rate: 50, gstRate: 5 }]
    });
    expect(noBatch.status).toBe(400);
    const body = {
      storeId: ctx.store._id, supplierName: 'Cipla Dist', supplierBillNo: 'S-1', supplierGstin: '27AABCT1332L1ZV',
      lines: [{ name: 'Azee 500', qty: 10, free: 2, rate: 50, mrp: 80, gstRate: 5, batchNo: 'AZ1', expiryDate: futureExpiry(20) },
        { productId: ctx.dolo._id, qty: 20, rate: 19, gstRate: 5, batchNo: 'B2', expiryDate: futureExpiry(30) }]
    };
    const pur = await owner(api().post('/api/purchases')).send(body);
    expect(pur.status).toBe(201);
    expect(pur.body.isInterState).toBe(true);
    ctx.pur = pur.body;
    const dup = await owner(api().post('/api/purchases')).send(body);
    expect(dup.status).toBe(409);
    const prods = await api().get(`/api/products?storeId=${ctx.store._id}`);
    const azee = prods.body.find(p => p.name === 'Azee 500');
    expect(azee.currentStock).toBe(12);
    const dolo = prods.body.find(p => p.name === 'Dolo 650');
    expect(dolo.currentStock).toBe(118);
  });

  test('receipts cannot exceed the balance', async () => {
    if (!up) return;
    const big = await owner(api().post('/api/vouchers')).send({ storeId: ctx.store._id, voucherType: 'Receipt', amount: 99999, linkedInvoiceId: ctx.inv1._id });
    expect(big.status).toBe(400);
    const ok = await owner(api().post('/api/vouchers')).send({ storeId: ctx.store._id, voucherType: 'Receipt', amount: 63, paymentMode: 'upi', linkedInvoiceId: ctx.inv1._id });
    expect(ok.status).toBe(201);
    const inv = await api().get(`/api/invoices/${ctx.inv1._id}`);
    expect(inv.body.paymentStatus).toBe('paid');
  });

  test('stock summary and GST report are consistent', async () => {
    if (!up) return;
    const sum = await api().get(`/api/stock-register/summary?storeId=${ctx.store._id}`);
    const dolo = sum.body.rows.find(r => r.name === 'Dolo 650');
    expect(dolo.closing).toBe(118);
    expect(dolo.opening + dolo.inward - dolo.outward).toBeCloseTo(dolo.closing, 5);
    const gst = await owner(api().get(`/api/reports/gst?storeId=${ctx.store._id}`));
    expect(gst.status).toBe(200);
    expect(gst.body.creditNotesCount).toBe(1);
    expect(gst.body.documentsIssued.cancelled).toBe(1);
    expect(gst.body.outwardTax.taxable).toBeCloseTo(150 - 90, 2);
    expect(gst.body.inputTaxCredit.igst).toBeGreaterThan(0);
  });

  test('switching industry changes defaults', async () => {
    if (!up) return;
    const res = await owner(api().put(`/api/stores/${ctx.store._id}`)).send({ businessType: 'electronics' });
    expect(res.status).toBe(200);
    expect(res.body.businessType).toBe('electronics');
    const p = await owner(api().post('/api/products')).send({ storeId: ctx.store._id, name: 'LED Bulb 9W', price: 99, drugCategory: 'Schedule H' });
    expect(p.body.gstRate).toBe(18);
    expect(p.body.drugCategory).toBe('');
    await owner(api().put(`/api/stores/${ctx.store._id}`)).send({ businessType: 'pharma' });
  });

  test('PIN lock: server ignores role header without a valid session', async () => {
    if (!up) return;
    const set = await owner(api().post('/api/system/set-pins')).send({ storeId: ctx.store._id, ownerPin: '4321' });
    expect(set.status).toBe(200);
    invalidateSecurityCache();
    const blocked = await owner(api().put(`/api/stores/${ctx.store._id}`)).send({ name: 'Hacked' });
    expect(blocked.status).toBe(403);
    const wrong = await api().post('/api/system/session').send({ storeId: ctx.store._id, role: 'owner', pin: '0000' });
    expect(wrong.status).toBe(401);
    const good = await api().post('/api/system/session').send({ storeId: ctx.store._id, role: 'owner', pin: '4321', name: 'Ravi' });
    expect(good.status).toBe(200);
    ctx.token = good.body.token;
    const allowed = await api().put(`/api/stores/${ctx.store._id}`).set('x-session', ctx.token).send({ phone: '99999' });
    expect(allowed.status).toBe(200);
    const forged = await api().put(`/api/stores/${ctx.store._id}`).set('x-session', ctx.token.slice(0, -2) + 'xx').send({ phone: '1' });
    expect(forged.status).toBe(403);
  });

  test('backup -> restore keeps data and invoice numbering', async () => {
    if (!up) return;
    const auth = (r) => r.set('x-session', ctx.token);
    const exp = await auth(api().get(`/api/system/backup/export?storeId=${ctx.store._id}`));
    expect(exp.status).toBe(200);
    const backup = JSON.parse(exp.text);
    expect(backup.counters.length).toBeGreaterThan(0);
    const nextBefore = await api().get(`/api/invoices/next-number?storeId=${ctx.store._id}`);
    const res = await auth(api().post('/api/system/backup/restore')).send(backup);
    expect(res.status).toBe(200);
    expect(res.body.restoredInvoices).toBe(backup.invoices.length);
    const nextAfter = await api().get(`/api/invoices/next-number?storeId=${ctx.store._id}`);
    expect(nextAfter.body.invoiceNo).toBe(nextBefore.body.invoiceNo);
    const bad = await auth(api().post('/api/system/backup/restore')).send({ hello: 1 });
    expect(bad.status).toBe(400);
  });

  test('Tally agent: token, pending documents, ack', async () => {
    if (!up) return;
    const auth = (r) => r.set('x-session', ctx.token);
    const t1 = await auth(api().post('/api/ca')).send({ storeId: ctx.store._id, name: 'My CA' });
    expect(t1.status).toBe(201);
    const t2 = await auth(api().post('/api/ca')).send({ storeId: ctx.store._id, name: 'My CA' });
    expect(t2.status).toBe(201); // second click works (rotates), no duplicate-email error
    const old = await api().get('/api/agent/pending').set('Authorization', `Bearer ${t1.body.rawToken}`);
    expect(old.status).toBe(401);
    const pending = await api().get('/api/agent/pending').set('Authorization', `Bearer ${t2.body.rawToken}`);
    expect(pending.status).toBe(200);
    const batch = pending.body[0];
    expect(batch.invoices.length).toBeGreaterThan(0);
    expect(batch.purchaseBills.length).toBe(1);
    expect(batch.store.rolePins).toBeUndefined();
    const ack = await api().post('/api/agent/ack').set('Authorization', `Bearer ${t2.body.rawToken}`)
      .send({ docId: batch.invoices[0]._id, docType: 'invoice', status: 'synced' });
    expect(ack.status).toBe(200);
  });
});
