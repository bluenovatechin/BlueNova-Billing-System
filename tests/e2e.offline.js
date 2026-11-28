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
// Every request carries the signed-in user's token (ctx.authToken), like the browser does
const signedIn = (token) => () => {
  const a = request(app);
  return new Proxy(a, {
    get(target, m) {
      const fn = target[m];
      if (['get', 'post', 'put', 'delete', 'patch'].includes(m)) {
        return (url) => {
          const r = fn.call(target, url);
          const tok = typeof token === 'function' ? token() : token;
          return tok ? r.set('Authorization', `Bearer ${tok}`) : r;
        };
      }
      return typeof fn === 'function' ? fn.bind(target) : fn;
    }
  });
};
const api = signedIn(() => ctx.authToken);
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
    const su = await request(app).post('/api/auth/signup').send({ name: 'Test Owner', email: 'owner@test.local', password: 'secret123', businessName: 'Test Business' });
    ctx.authToken = su.body.token;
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
      storeId: ctx.store._id, noteType: 'credit_note', linkedInvoiceId: ctx.inv1._id, reason: 'Unsold Return',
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

  test('numbering continues from another program: 0044/FY', async () => {
    if (!up) return;
    const s = await owner(api().post('/api/stores')).send({ name: 'Seq Pharma', state: 'Gujarat', businessType: 'pharma', invoiceNumberFormat: 'seq_fy' });
    expect(s.status).toBe(201);
    ctx.seq = s.body;
    const set = await owner(api().post(`/api/stores/${ctx.seq._id}/invoice-number`)).send({ nextNumber: 44 });
    expect(set.status).toBe(200);
    expect(set.body.nextInvoiceNo).toMatch(/^0044\/\d{4}-\d{2}$/);
    const inv = await owner(api().post('/api/invoices')).send({ storeId: ctx.seq._id, walkIn: true, lines: [{ name: 'Service', qty: 1, rate: 100, gstRate: 18 }] });
    expect(inv.body.invoiceNo).toBe(set.body.nextInvoiceNo);
    const back = await owner(api().post(`/api/stores/${ctx.seq._id}/invoice-number`)).send({ nextNumber: 10 });
    expect(back.status).toBe(400);
    const lock = await owner(api().put(`/api/stores/${ctx.seq._id}`)).send({ invoiceNumberFormat: 'prefix' });
    expect(lock.status).toBe(400);
  });

  test('one bill line per batch, each with its own batch, MRP and rate; return goes back to that batch', async () => {
    if (!up) return;
    const p = await owner(api().post('/api/products')).send({
      storeId: ctx.store._id, name: 'Multi Batch Tab', price: 30, gstRate: 5,
      batches: [{ batchNo: 'MB1', expiryDate: futureExpiry(6), qty: 5, mrp: 50 }, { batchNo: 'MB2', expiryDate: futureExpiry(20), qty: 10, mrp: 55 }]
    });
    expect(p.status).toBe(201);
    // give MB2 its own sale rate through a purchase
    await owner(api().post('/api/purchases')).send({ storeId: ctx.store._id, supplierName: 'Batch Co', supplierBillNo: 'BC-1',
      lines: [{ productId: p.body._id, qty: 1, rate: 20, saleRate: 40, mrp: 55, gstRate: 5, batchNo: 'MB2', expiryDate: futureExpiry(20) }] });
    const inv = await owner(api().post('/api/invoices')).send({ storeId: ctx.store._id, customerId: ctx.cust._id, invoiceMode: 'Credit',
      lines: [{ productId: p.body._id, qty: 8, rate: 30, schemePercent: 10 }] });
    expect(inv.status).toBe(201);
    const ls = inv.body.lines.filter(l => l.name === 'Multi Batch Tab');
    expect(ls).toHaveLength(2);
    expect(ls[0].batchNo).toBe('MB1');
    expect(ls[0].qty).toBe(5);
    expect(ls[0].mrp).toBe(50);
    expect(ls[1].batchNo).toBe('MB2');
    expect(ls[1].qty).toBe(3);
    expect(ls[1].rate).toBe(40);
    expect(ls[0].discount).toBe(15); // 5 x 30 x 10% scheme
    ctx.mbInv = inv.body;
    ctx.mb = p.body;
    const cn = await owner(api().post('/api/returns')).send({ storeId: ctx.store._id, noteType: 'credit_note', linkedInvoiceId: inv.body._id, reason: 'Unsold Return',
      lines: [{ productId: p.body._id, batchNo: 'MB2', qty: 2 }] });
    expect(cn.status).toBe(201);
    expect(cn.body.lines[0].batchNo).toBe('MB2');
    const after = await api().get(`/api/products/${p.body._id}`);
    expect(after.body.batches.find(b => b.batchNo === 'MB2').qty).toBe(10);
    const tooMany = await owner(api().post('/api/returns')).send({ storeId: ctx.store._id, noteType: 'credit_note', linkedInvoiceId: inv.body._id,
      lines: [{ productId: p.body._id, batchNo: 'MB2', qty: 2 }] });
    expect(tooMany.status).toBe(400);
    ctx.cnMB = cn.body;
  });

  test('cancelling a credit note takes the stock back out and restores the balance', async () => {
    if (!up) return;
    const c = await owner(api().post(`/api/returns/${ctx.cnMB._id}/cancel`)).send({ reason: 'Entered by mistake' });
    expect(c.status).toBe(200);
    expect(c.body.isCancelled).toBe(true);
    const prod = await api().get(`/api/products/${ctx.mb._id}`);
    expect(prod.body.batches.find(b => b.batchNo === 'MB2').qty).toBe(8);
    const inv = await api().get(`/api/invoices/${ctx.mbInv._id}`);
    expect(inv.body.creditedAmount).toBe(0);
  });

  test('suppliers: master, auto-created from a purchase, edit and cancel purchase', async () => {
    if (!up) return;
    const s = await owner(api().post('/api/suppliers')).send({ storeId: ctx.store._id, name: 'Zydus Dist', gstin: '24AAACC1206D1ZM', dlNumber: '20B-9' });
    expect(s.status).toBe(201);
    expect(s.body.state).toBe('Gujarat');
    const dup = await owner(api().post('/api/suppliers')).send({ storeId: ctx.store._id, name: 'zydus dist' });
    expect(dup.status).toBe(409);
    const auto = await api().get(`/api/suppliers?storeId=${ctx.store._id}&search=Batch Co`);
    expect(auto.body).toHaveLength(1);

    const pur = await owner(api().post('/api/purchases')).send({ storeId: ctx.store._id, supplierId: s.body._id, supplierBillNo: 'Z-1',
      lines: [{ productId: ctx.dolo._id, qty: 10, rate: 18, gstRate: 5, batchNo: 'ZB1', expiryDate: futureExpiry(24) }] });
    expect(pur.status).toBe(201);
    expect(pur.body.supplierDlNumber).toBe('20B-9');
    const stock0 = (await api().get(`/api/products/${ctx.dolo._id}`)).body.currentStock;

    // sell 4 from ZB1, then correct the purchase rate: must still work
    await owner(api().post('/api/invoices')).send({ storeId: ctx.store._id, walkIn: true, lines: [{ productId: ctx.dolo._id, qty: 4, batchNo: 'ZB1' }] });
    const edit = await owner(api().put(`/api/purchases/${pur.body._id}`)).send({ supplierId: s.body._id, supplierBillNo: 'Z-1',
      lines: [{ productId: ctx.dolo._id, qty: 10, rate: 17, gstRate: 5, batchNo: 'ZB1', expiryDate: futureExpiry(24) }] });
    expect(edit.status).toBe(200);
    expect(edit.body.lines[0].rate).toBe(17);
    expect((await api().get(`/api/products/${ctx.dolo._id}`)).body.currentStock).toBe(stock0 - 4);

    // cancel blocked by payment, allowed after the payment is cancelled; sold stock cannot be taken back
    const pay = await owner(api().post('/api/vouchers')).send({ storeId: ctx.store._id, voucherType: 'Payment', amount: 50, linkedPurchaseId: pur.body._id });
    const blocked = await owner(api().post(`/api/purchases/${pur.body._id}/cancel`)).send({ reason: 'x' });
    expect(blocked.status).toBe(400);
    const pc = await owner(api().post(`/api/vouchers/${pay.body._id}/cancel`)).send({ reason: 'wrong bill' });
    expect(pc.status).toBe(200);
    expect((await api().get(`/api/purchases/${pur.body._id}`)).body.paidAmount).toBe(0);
    const soldOut = await owner(api().post(`/api/purchases/${pur.body._id}/cancel`)).send({ reason: 'Wrong supplier' });
    expect(soldOut.status).toBe(409); // 4 of ZB1 were already sold
    const pur2 = await owner(api().post('/api/purchases')).send({ storeId: ctx.store._id, supplierId: s.body._id, supplierBillNo: 'Z-2',
      lines: [{ productId: ctx.dolo._id, qty: 6, rate: 18, gstRate: 5, batchNo: 'ZB2', expiryDate: futureExpiry(24) }] });
    const before = (await api().get(`/api/products/${ctx.dolo._id}`)).body.currentStock;
    const ok = await owner(api().post(`/api/purchases/${pur2.body._id}/cancel`)).send({ reason: 'Duplicate entry' });
    expect(ok.status).toBe(200);
    expect(ok.body.tally.status).toBe('skipped');
    expect((await api().get(`/api/products/${ctx.dolo._id}`)).body.currentStock).toBe(before - 6);
  });

  test('Excel: template, export, dry-run, import with batches, re-import does not double stock', async () => {
    if (!up) return;
    const ExcelJS = require('exceljs');
    const tpl = await owner(api().get('/api/data/template/items?storeId=' + ctx.store._id)).buffer(true).parse((res, cb) => {
      const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(tpl.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tpl.body);
    const headers = wb.worksheets[0].getRow(1).values.slice(1);
    const fresh = new ExcelJS.Workbook();
    const ws = fresh.addWorksheet('Items');
    ws.addRow(headers);
    ws.addRow(['Imported Syrup', '3004', 5, 'Bottle', '100ml', 'Cipla', '', 'OTC', 80, 40, 60, 'N', 10, '', '', '', 'IS1', '06/28', '', '', 12]);
    ws.addRow(['Imported Syrup', '', '', '', '', '', '', '', 80, '', '', '', '', '', '', '', 'IS2', '2029-01', '', '', 8]);
    ws.addRow(['Bad Item', '3004', 7, '', '', '', '', '', '', '', 10]);
    const file = (await fresh.xlsx.writeBuffer()).toString('base64');

    const dry = await owner(api().post('/api/data/import/items')).send({ storeId: ctx.store._id, fileName: 'items.xlsx', fileBase64: file, dryRun: true });
    expect(dry.status).toBe(200);
    expect(dry.body.created).toBe(1);
    expect(dry.body.errors).toHaveLength(1);
    expect(dry.body.errors[0].row).toBe(4);
    let list = await api().get(`/api/products?storeId=${ctx.store._id}&search=Imported`);
    expect(list.body).toHaveLength(0);

    const real = await owner(api().post('/api/data/import/items')).send({ storeId: ctx.store._id, fileName: 'items.xlsx', fileBase64: file, dryRun: false });
    expect(real.body.created).toBe(1);
    list = await api().get(`/api/products?storeId=${ctx.store._id}&search=Imported`);
    expect(list.body[0].currentStock).toBe(20);
    expect(list.body[0].batches).toHaveLength(2);
    const again = await owner(api().post('/api/data/import/items')).send({ storeId: ctx.store._id, fileName: 'items.xlsx', fileBase64: file, dryRun: false, updateExisting: true });
    expect(again.body.updated).toBe(1);
    list = await api().get(`/api/products?storeId=${ctx.store._id}&search=Imported`);
    expect(list.body[0].currentStock).toBe(20);

    const exp = await owner(api().get('/api/data/export/customers?storeId=' + ctx.store._id)).buffer(true).parse((res, cb) => {
      const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(exp.body);
    expect(wb2.worksheets[0].getRow(2).getCell(1).value).toBe('Jalaram Medical');
  });

  test('expiry / breakage stock: returns, expiry credit rate, debit note to company, transfer, report, cancel', async () => {
    if (!up) return;
    const s = await owner(api().post('/api/stores')).send({ name: 'Expiry Pharma', state: 'Gujarat', businessType: 'pharma', invoicePrefix: 'EX' });
    const sid = s.body._id;
    ctx.ex = { sid };
    const set = await owner(api().put(`/api/stores/${sid}`)).send({ expiryReturnCredit: { basis: 'bill_rate', percent: 80 } });
    expect(set.status).toBe(200);
    expect(set.body.expiryReturnCredit.percent).toBe(80);
    const bad = await owner(api().put(`/api/stores/${sid}`)).send({ expiryReturnCredit: { basis: 'bill_rate', percent: 120 } });
    expect(bad.status).toBe(400);

    const p = await owner(api().post('/api/products')).send({ storeId: sid, name: 'Expo Tab', manufacturer: 'EXPO LABS', price: 25, purchaseRate: 10, gstRate: 5, unit: 'Strip' });
    const pur = await owner(api().post('/api/purchases')).send({ storeId: sid, supplierName: 'Exp Supplier', supplierBillNo: 'ES-1',
      lines: [{ productId: p.body._id, qty: 50, rate: 10, mrp: 40, saleRate: 25, gstRate: 5, batchNo: 'E1', expiryDate: futureExpiry(12) }] });
    expect(pur.status).toBe(201);
    const c = await owner(api().post('/api/customers')).send({ storeId: sid, name: 'Expiry Buyer', state: 'Gujarat' });
    const inv = await owner(api().post('/api/invoices')).send({ storeId: sid, customerId: c.body._id, invoiceMode: 'Credit', lines: [{ productId: p.body._id, qty: 10, rate: 25 }] });
    expect(inv.status).toBe(201);

    // Expired goods back from the buyer: expiry stock, credited at 80% of the bill rate
    const cn = await owner(api().post('/api/returns')).send({ storeId: sid, noteType: 'credit_note', reason: 'Expiry', linkedInvoiceId: inv.body._id, lines: [{ productId: p.body._id, batchNo: 'E1', qty: 4 }] });
    expect(cn.status).toBe(201);
    expect(cn.body.lines[0].bucket).toBe('damaged');
    expect(cn.body.lines[0].rate).toBe(20);
    expect(cn.body.lines[0].rateBasis).toBe('80% of bill rate');
    // Unsold goods: back to saleable at full rate
    const cn2 = await owner(api().post('/api/returns')).send({ storeId: sid, noteType: 'credit_note', reason: 'Unsold Return', linkedInvoiceId: inv.body._id, lines: [{ productId: p.body._id, batchNo: 'E1', qty: 2 }] });
    expect(cn2.body.lines[0].bucket).toBe('saleable');
    expect(cn2.body.lines[0].rate).toBe(25);
    let prod = (await owner(api().get(`/api/products/${p.body._id}`))).body;
    expect(prod.currentStock).toBe(42);
    expect(prod.damagedStock).toBe(4);
    expect(prod.damagedBatches[0].purchaseRate).toBe(10);
    const sum = (await owner(api().get(`/api/stock-register/summary?storeId=${sid}`))).body.rows.find(r => r.name === 'Expo Tab');
    expect(sum.closing).toBe(42);
    expect(sum.damaged).toBe(4);
    const invAfter = (await owner(api().get(`/api/invoices/${inv.body._id}`))).body;
    expect(invAfter.creditedAmount).toBeCloseTo(cn.body.totals.grandTotal + cn2.body.totals.grandTotal);

    // Send expired goods back to the company (no bill), valued at purchase rate
    const sup = (await owner(api().get(`/api/suppliers?storeId=${sid}`))).body[0];
    const dn = await owner(api().post('/api/returns')).send({ storeId: sid, noteType: 'debit_note', reason: 'Expiry', partyId: sup._id, lines: [{ productId: p.body._id, batchNo: 'E1', qty: 3, bucket: 'damaged' }] });
    expect(dn.status).toBe(201);
    expect(dn.body.lines[0].rate).toBe(10);
    expect(dn.body.partyName).toBe('Exp Supplier');
    const tooMany = await owner(api().post('/api/returns')).send({ storeId: sid, noteType: 'debit_note', reason: 'Expiry', partyId: sup._id, lines: [{ productId: p.body._id, qty: 5, bucket: 'damaged' }] });
    expect(tooMany.status).toBe(409);
    prod = (await owner(api().get(`/api/products/${p.body._id}`))).body;
    expect(prod.currentStock).toBe(42);
    expect(prod.damagedStock).toBe(1);

    // Breakage found in the godown
    const tr = await owner(api().post(`/api/products/${p.body._id}/transfer`)).send({ to: 'damaged', qty: 2, batchNo: 'E1', reason: 'Broken' });
    expect(tr.status).toBe(200);
    expect(tr.body.currentStock).toBe(40);
    expect(tr.body.damagedStock).toBe(3);

    // Sale cannot touch expiry stock
    const sale = await owner(api().post('/api/invoices')).send({ storeId: sid, customerId: c.body._id, invoiceMode: 'Credit', lines: [{ productId: p.body._id, qty: 41, rate: 25 }] });
    expect(sale.status).toBe(409);

    // Expired batch moved in bulk
    const past = new Date(); past.setMonth(past.getMonth() - 2);
    const q = await owner(api().post('/api/products')).send({ storeId: sid, name: 'Old Syrup', manufacturer: 'EXPO LABS', price: 50, purchaseRate: 30, gstRate: 5,
      batches: [{ batchNo: 'OLD1', expiryDate: `${past.getFullYear()}-${String(past.getMonth() + 1).padStart(2, '0')}`, qty: 7 }] });
    const mv = await owner(api().post('/api/products/move-expired')).send({ storeId: sid });
    expect(mv.body.units).toBe(7);
    const q2 = (await owner(api().get(`/api/products/${q.body._id}`))).body;
    expect(q2.currentStock).toBe(0);
    expect(q2.damagedStock).toBe(7);

    const rep = (await owner(api().get(`/api/reports/expiry?storeId=${sid}&months=24`))).body;
    const dmg = rep.rows.find(r => r.name === 'Expo Tab' && r.stock === 'damaged');
    expect(dmg.qty).toBe(3);
    expect(dmg.supplierName).toBe('Exp Supplier');
    expect(dmg.company).toBe('EXPO LABS');
    expect(rep.rows.some(r => r.name === 'Expo Tab' && r.status === 'Expiring')).toBe(true);
    expect(rep.totals.damaged).toBeCloseTo(3 * 10 + 7 * 30);

    // Cancel debit note -> back into expiry stock; cancel expiry credit note -> out of expiry stock
    expect((await owner(api().post(`/api/returns/${dn.body._id}/cancel`)).send({ reason: 'test' })).status).toBe(200);
    expect((await owner(api().post(`/api/returns/${cn.body._id}/cancel`)).send({ reason: 'test' })).status).toBe(200);
    prod = (await owner(api().get(`/api/products/${p.body._id}`))).body;
    expect(prod.damagedStock).toBe(2);
    expect(prod.currentStock).toBe(40);
    const invEnd = (await owner(api().get(`/api/invoices/${inv.body._id}`))).body;
    expect(invEnd.creditedAmount).toBeCloseTo(cn2.body.totals.grandTotal);
  });

  test('collections: opening balance, lump-sum receipt to oldest bills, advance, statement, credit limit', async () => {
    if (!up) return;
    const sid = ctx.ex.sid;
    const c = await owner(api().post('/api/customers')).send({ storeId: sid, name: 'Lump Medical', state: 'Gujarat', openingBalance: 1000, creditLimit: 5000, creditDays: 30 });
    expect(c.status).toBe(201);
    expect(c.body.openingBalance).toBe(1000);
    const cid = c.body._id;
    const bill = async (rate, extra = {}) => owner(api().post('/api/invoices')).send({ storeId: sid, customerId: cid, invoiceMode: 'Credit', lines: [{ name: 'Goods', qty: 1, rate, gstRate: 5 }], ...extra });
    const a = await bill(1000);
    const b = await bill(2000);
    expect(a.body.totals.grandTotal).toBe(1050);
    expect(b.body.totals.grandTotal).toBe(2100);
    // credit days of the buyer set the due date
    expect(Math.round((new Date(a.body.dueDate) - new Date(a.body.date)) / 86400000)).toBe(30);

    const prev = (await owner(api().get(`/api/accounts/allocation-preview?storeId=${sid}&partyType=customer&partyId=${cid}&amount=2500`))).body;
    expect(prev.rows.map(r => r.take)).toEqual([1000, 1050, 450]);

    const r1 = await owner(api().post('/api/vouchers')).send({ storeId: sid, voucherType: 'Receipt', partyId: cid, amount: 2500, paymentMode: 'bank' });
    expect(r1.status).toBe(201);
    expect(r1.body.allocations.map(x => x.amount)).toEqual([1000, 1050, 450]);
    expect(r1.body.onAccount).toBe(0);
    let bal = (await owner(api().get(`/api/accounts/balance?storeId=${sid}&partyType=customer&partyId=${cid}`))).body;
    expect(bal.balance).toBe(1650);
    expect((await owner(api().get(`/api/invoices/${a.body._id}`))).body.paymentStatus).toBe('paid');

    const r2 = await owner(api().post('/api/vouchers')).send({ storeId: sid, voucherType: 'Receipt', partyId: cid, amount: 2000 });
    expect(r2.body.onAccount).toBe(350);
    bal = (await owner(api().get(`/api/accounts/balance?storeId=${sid}&partyType=customer&partyId=${cid}`))).body;
    expect(bal.balance).toBe(-350);
    expect(bal.advance).toBe(350);

    const cbill = await bill(500);
    const ap = await owner(api().post('/api/accounts/apply-advance')).send({ storeId: sid, partyType: 'customer', partyId: cid });
    expect(ap.body.applied).toBe(350);
    bal = (await owner(api().get(`/api/accounts/balance?storeId=${sid}&partyType=customer&partyId=${cid}`))).body;
    expect(bal.balance).toBe(175);

    const st = (await owner(api().get(`/api/accounts/statement?storeId=${sid}&partyType=customer&partyId=${cid}`))).body;
    expect(st.totalDebit).toBe(1000 + 1050 + 2100 + 525);
    expect(st.totalCredit).toBe(4500);
    expect(st.closing).toBe(175);
    expect(st.rows[0].type).toBe('Opening');

    // Cancel the second receipt: its adjustments are undone
    const cx = await owner(api().post(`/api/vouchers/${r2.body._id}/cancel`)).send({ reason: 'bounced' });
    expect(cx.status).toBe(200);
    bal = (await owner(api().get(`/api/accounts/balance?storeId=${sid}&partyType=customer&partyId=${cid}`))).body;
    expect(bal.balance).toBe(1650 + 525);
    expect((await owner(api().get(`/api/invoices/${cbill.body._id}`))).body.paidAmount).toBe(0);

    // Credit limit: block mode stops a bill that crosses it unless the Owner overrides
    await owner(api().put(`/api/customers/${cid}`)).send({ creditLimit: 2500 });
    await owner(api().put(`/api/stores/${sid}`)).send({ creditLimitAction: 'block' });
    const blocked = await bill(500);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toMatch(/Credit limit/);
    const allowed = await bill(500, { overrideCreditLimit: true });
    expect(allowed.status).toBe(201);
    await owner(api().put(`/api/stores/${sid}`)).send({ creditLimitAction: 'warn' });

    // Cancelling a bill paid by a lump sum gives that money back as advance
    const cancelB = await owner(api().post(`/api/invoices/${b.body._id}/cancel`)).send({ reason: 'wrong party' });
    expect(cancelB.status).toBe(200);
    const r1After = (await owner(api().get(`/api/vouchers?storeId=${sid}`))).body.find(v => v._id === r1.body._id);
    expect(r1After.onAccount).toBe(450);

    // Opening balance cannot go below what was already received against it
    const low = await owner(api().put(`/api/customers/${cid}`)).send({ openingBalance: 500 });
    expect(low.status).toBe(400);

    // Supplier: lump-sum payment clears the opening balance first
    const sp = await owner(api().post('/api/suppliers')).send({ storeId: sid, name: 'Old Distributor', state: 'Gujarat', openingBalance: 300 });
    const odp = await owner(api().post('/api/purchases')).send({ storeId: sid, supplierId: sp.body._id, supplierBillNo: 'OD-1', lines: [{ name: 'Gauze', qty: 10, rate: 20, gstRate: 5, unit: 'Nos', batchNo: 'G1', expiryDate: futureExpiry(24) }] });
    assert.equal(odp.status, 201, JSON.stringify(odp.body));
    const pay = await owner(api().post('/api/vouchers')).send({ storeId: sid, voucherType: 'Payment', partyId: sp.body._id, amount: 400 });
    expect(pay.status).toBe(201);
    expect(pay.body.allocations[0].docType).toBe('opening');
    expect(pay.body.allocations[0].amount).toBe(300);
    expect(pay.body.allocations[1].amount).toBe(100);
    const sbal = (await owner(api().get(`/api/accounts/balance?storeId=${sid}&partyType=supplier&partyId=${sp.body._id}`))).body;
    expect(sbal.balance).toBe(110);
    const out = (await owner(api().get(`/api/reports/outstanding?storeId=${sid}`))).body;
    expect(out.receivables.some(r => r.isOpening)).toBe(false); // Lump Medical's opening is fully received
    expect(out.advances.customers).toBe(450);
  });

  test('customization: prefixes, images, design settings, menu, copy settings to another store', async () => {
    if (!up) return;
    const s = (await owner(api().post('/api/stores')).send({ name: 'Brand Store', state: 'Gujarat', businessType: 'pharma' })).body;
    // document prefixes: printed prefix changes, the series continues
    const r1 = await owner(api().post('/api/vouchers')).send({ storeId: s._id, voucherType: 'Expense', partyName: 'Rent', ledgerName: 'Rent', amount: 100 });
    expect(r1.body.voucherNo).toMatch(/^EXP\//);
    const pre = await owner(api().put(`/api/stores/${s._id}`)).send({ docPrefixes: { expense: 'xp', credit_note: 'CRN' } });
    expect(pre.status).toBe(200);
    expect(pre.body.docPrefixes.expense).toBe('XP');
    const r2 = await owner(api().post('/api/vouchers')).send({ storeId: s._id, voucherType: 'Expense', partyName: 'Rent', ledgerName: 'Rent', amount: 100 });
    expect(r2.body.voucherNo).toMatch(/^XP\/.*\/0002$/);
    expect((await owner(api().put(`/api/stores/${s._id}`)).send({ docPrefixes: { receipt: 'CRN' } })).status).toBe(400);
    expect((await owner(api().put(`/api/stores/${s._id}`)).send({ docPrefixes: { receipt: 'A B' } })).status).toBe(400);

    // images: upload, served publicly, inline logo from an old version migrated
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const up1 = await owner(api().post(`/api/stores/${s._id}/assets/signature`)).send({ dataUrl: png });
    expect(up1.status).toBe(200);
    expect(up1.body.invoiceConfig.signatureUrl).toMatch(/^\/api\/assets\//);
    const img = await api().get(up1.body.invoiceConfig.signatureUrl);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    // the signature is private: no link-only access, and another business cannot read it
    expect((await request(app).get(up1.body.invoiceConfig.signatureUrl)).status).toBe(404);
    expect((await owner(api().post(`/api/stores/${s._id}/assets/logo`)).send({ dataUrl: 'data:image/svg+xml;base64,PHN2Zz4=' })).status).toBe(400);
    const old = await owner(api().put(`/api/stores/${s._id}`)).send({ logoUrl: png });
    expect(old.body.logoUrl).toMatch(/^\/api\/assets\/.*\/logo/);

    // design settings validated
    const d = await owner(api().put(`/api/stores/${s._id}`)).send({ appName: 'Tricure Billing', menuConfig: { 'returns-notes': { label: 'Returns', hidden: true }, 'settings-backup': { hidden: true } },
      invoiceConfig: { titleText: 'GST Invoice', marginMm: 10, copyLabels: { original: 'Buyer copy' }, columns: { pharma_a4: { mfg: { show: 'never', label: '' }, rate: { show: 'always', label: 'PTR' } } } } });
    expect(d.status).toBe(200);
    expect(d.body.appName).toBe('Tricure Billing');
    expect(d.body.menuConfig['returns-notes'].hidden).toBe(true);
    expect(d.body.menuConfig['settings-backup'].hidden).toBe(false);
    expect(d.body.invoiceConfig.columns.pharma_a4.rate.label).toBe('PTR');
    expect(d.body.invoiceConfig.signatureUrl).toMatch(/^\/api\/assets\//); // kept while other design fields changed
    expect(d.body.invoiceConfig.footerNote).toBe('Thank you for your business!');
    expect((await owner(api().put(`/api/stores/${s._id}`)).send({ invoiceConfig: { marginMm: 50 } })).status).toBe(400);

    // copy settings to another store
    const file = (await owner(api().get(`/api/stores/${s._id}/settings-export`))).body;
    expect(file.kind).toBe('bluenova-settings');
    expect(file.images.signature).toMatch(/^data:image\/png;base64,/);
    expect(file.settings.gstin).toBeUndefined();
    const t = (await owner(api().post('/api/stores')).send({ name: 'Second Branch', state: 'Gujarat', businessType: 'pharma' })).body;
    const imp = await owner(api().post(`/api/stores/${t._id}/settings-import`)).send(file);
    expect(imp.status).toBe(200);
    expect(imp.body.name).toBe('Second Branch');
    expect(imp.body.appName).toBe('Tricure Billing');
    expect(imp.body.docPrefixes.expense).toBe('XP');
    expect(imp.body.invoiceConfig.columns.pharma_a4.rate.label).toBe('PTR');
    expect(imp.body.invoiceConfig.signatureUrl).toMatch(new RegExp(`^/api/assets/${t._id}/signature`));
    expect((await owner(api().post(`/api/stores/${t._id}/settings-import`)).send({ hello: 1 })).status).toBe(400);
  });

  test('purchase bill payment: paid in full, part paid, pending, then pay later', async () => {
    if (!up) return;
    const sid = ctx.ex.sid;
    const base = (no, payment) => owner(api().post('/api/purchases')).send({ storeId: sid, supplierName: 'Pay Supplier', supplierBillNo: no,
      lines: [{ name: 'Pay Item', qty: 10, rate: 100, gstRate: 5, unit: 'Nos', batchNo: 'P1', expiryDate: futureExpiry(24) }], ...(payment ? { payment } : {}) });
    const full = await base('PS-1', { status: 'paid', mode: 'bank', referenceNo: 'UTR123' });
    expect(full.status).toBe(201);
    expect(full.body.paymentStatus).toBe('paid');
    expect(full.body.payment.voucherNo).toMatch(/\//);
    expect(full.body.payment.amount).toBe(1050);
    expect(full.body.payment.referenceNo).toBe('UTR123');
    const part = await base('PS-2', { status: 'partial', amount: 400, mode: 'cash' });
    expect(part.body.paymentStatus).toBe('partial');
    expect(part.body.paidAmount).toBe(400);
    const pend = await base('PS-3', { status: 'pending' });
    expect(pend.body.paymentStatus).toBe('unpaid');
    expect(pend.body.payment).toBeUndefined();
    expect((await base('PS-4', { status: 'partial', amount: 0 })).status).toBe(400);
    expect((await base('PS-5', { status: 'later' })).status).toBe(400);
    // pay the rest later from the purchase list
    const later = await owner(api().post('/api/vouchers')).send({ storeId: sid, voucherType: 'Payment', linkedPurchaseId: part.body._id, amount: 650, paymentMode: 'upi' });
    expect(later.status).toBe(201);
    const after = (await owner(api().get(`/api/purchases/${part.body._id}`))).body;
    expect(after.paymentStatus).toBe('paid');
    // a paid bill cannot be cancelled until its payment is cancelled
    expect((await owner(api().post(`/api/purchases/${full.body._id}/cancel`)).send({ reason: 'x' })).status).toBe(400);
  });

  test('customization phase 2: defaults, extra fields on bills, print & message settings, Excel columns', async () => {
    if (!up) return;
    const s = (await owner(api().post('/api/stores')).send({ name: 'Phase Two Store', state: 'Gujarat', businessType: 'general' })).body;
    const set = await owner(api().put(`/api/stores/${s._id}`)).send({
      billDefaults: { gstRate: 12, unit: 'Box', dueDays: 45, billMode: 'Credit', printCopies: 2 },
      messageTemplates: { invoice: 'Hi {customer}, bill {invoiceNo} ₹{amount}' },
      customFields: { items: [{ label: 'Salt Group', showOnBill: true }], customers: [{ label: 'Route', showOnBill: true }] },
      invoiceConfig: { printLanguage: 'gu', dateFormat: 'dd-mmm-yyyy', numberFormat: 'plain', fontFamily: 'Calibri', showUpiQr: true, docTitles: { receipt: 'Money Receipt' } },
      printFormat: 'a5'
    });
    expect(set.status).toBe(200);
    expect(set.body.billDefaults.dueDays).toBe(45);
    expect(set.body.customFields.items[0].key).toBe('salt_group');
    expect(set.body.invoiceConfig.docTitles.receipt).toBe('Money Receipt');
    expect(set.body.printFormat).toBe('a5');
    for (const bad of [{ billDefaults: { gstRate: 7 } }, { billDefaults: { printCopies: 5 } }, { invoiceConfig: { fontFamily: 'Comic Sans' } }, { invoiceConfig: { printLanguage: 'fr' } },
      { customFields: { items: [{ label: 'A' }, { label: 'a' }] } }, { printFormat: 'a3' }]) {
      expect((await owner(api().put(`/api/stores/${s._id}`)).send(bad)).status).toBe(400);
    }
    // new items take the store defaults; extra field values are kept, unknown keys dropped
    const p = await owner(api().post('/api/products')).send({ storeId: s._id, name: 'Default Box', price: 100, customFields: { salt_group: 'Antacid', hacker: 'x' } });
    expect(p.status).toBe(201);
    expect(p.body.gstRate).toBe(12);
    expect(p.body.unit).toBe('Box');
    expect(p.body.customFields).toEqual({ salt_group: 'Antacid' });
    const c = await owner(api().post('/api/customers')).send({ storeId: s._id, name: 'Route Buyer', state: 'Gujarat', customFields: { route: 'North-2' } });
    expect(c.body.customFields.route).toBe('North-2');
    // the bill copies them and uses the default due days
    await owner(api().post(`/api/products/${p.body._id}/adjust-stock`)).send({ qty: 10, reason: 'count' });
    const inv = await owner(api().post('/api/invoices')).send({ storeId: s._id, customerId: c.body._id, invoiceMode: 'Credit', lines: [{ productId: p.body._id, qty: 1, rate: 100 }] });
    expect(inv.status).toBe(201);
    expect(inv.body.lines[0].customFields.salt_group).toBe('Antacid');
    expect(inv.body.customerCustomFields.route).toBe('North-2');
    expect(Math.round((new Date(inv.body.dueDate) - new Date(inv.body.date)) / 86400000)).toBe(45);

    // Excel: the extra fields are columns in export / template and are imported
    const ExcelJS = require('exceljs');
    const bin = (r) => r.buffer(true).parse((res, cb) => { const ch = []; res.on('data', x => ch.push(x)); res.on('end', () => cb(null, Buffer.concat(ch))); });
    const ex = await bin(owner(api().get(`/api/data/export/items?storeId=${s._id}`)));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(ex.body);
    const headers = [];
    wb.worksheets[0].getRow(1).eachCell(cell => headers.push(String(cell.value)));
    expect(headers.includes('Salt Group')).toBe(true);
    const col = headers.indexOf('Salt Group') + 1;
    wb.worksheets[0].getRow(2).getCell(col).value = 'Antacid Plus';
    const imp = await owner(api().post('/api/data/import/items')).send({ storeId: s._id, fileName: 'x.xlsx', fileBase64: Buffer.from(await wb.xlsx.writeBuffer()).toString('base64'), dryRun: false, updateExisting: true });
    expect(imp.body.errors).toHaveLength(0);
    expect((await owner(api().get(`/api/products/${p.body._id}`))).body.customFields.salt_group).toBe('Antacid Plus');
    // settings export carries all of it to another store
    const file = (await owner(api().get(`/api/stores/${s._id}/settings-export`))).body;
    expect(file.settings.billDefaults.unit).toBe('Box');
    expect(file.settings.customFields.customers[0].label).toBe('Route');
  });

  test('accounts: sign up, sign in, staff logins, and one business can never see another', async () => {
    if (!up) return;
    const raw = () => request(app);
    expect((await raw().post('/api/auth/signup').send({ name: 'X', email: 'owner@test.local', password: 'secret123', businessName: 'Dup' })).status).toBe(409);
    expect((await raw().post('/api/auth/signup').send({ name: 'X', email: 'bad', password: 'secret123', businessName: 'B' })).status).toBe(400);
    expect((await raw().post('/api/auth/signup').send({ name: 'X', email: 'x@y.in', password: 'short', businessName: 'B' })).status).toBe(400);
    expect((await raw().post('/api/auth/login').send({ email: 'owner@test.local', password: 'wrong-pass' })).status).toBe(401);
    const login = await raw().post('/api/auth/login').send({ email: 'OWNER@test.local', password: 'secret123' });
    expect(login.status).toBe(200);
    const me = await raw().get('/api/auth/me').set('Authorization', `Bearer ${login.body.token}`);
    expect(me.body.role).toBe('owner');
    expect(me.body.storeIds.includes(String(ctx.store._id))).toBe(true);

    // a second business
    const b = await raw().post('/api/auth/signup').send({ name: 'Other Owner', email: 'other@shop.in', password: 'secret456', businessName: 'Other Shop' });
    expect(b.status).toBe(201);
    expect(b.body.adoptedStores).toBe(0);
    const B = signedIn(b.body.token);
    expect((await B().get('/api/stores')).body).toHaveLength(0);
    const bStore = await B().post('/api/stores').send({ name: 'Other Store', state: 'Gujarat', businessType: 'general' });
    expect(bStore.status).toBe(201);
    const bStores = (await B().get('/api/stores')).body;
    expect(bStores.map(s => s.name)).toEqual(['Other Store']);
    // A's data is invisible and untouchable for B
    expect((await B().get(`/api/stores/${ctx.store._id}`)).status).toBe(404);
    expect((await B().get(`/api/products?storeId=${ctx.store._id}`)).body).toHaveLength(0);
    expect((await B().get(`/api/products/${ctx.dolo._id}`)).status).toBe(404);
    expect((await B().get('/api/customers')).body).toHaveLength(0);
    expect((await B().get(`/api/invoices/${ctx.inv1._id}`)).status).toBe(404);
    expect((await B().put(`/api/stores/${ctx.store._id}`)).send ? (await B().put(`/api/stores/${ctx.store._id}`).send({ name: 'Taken' })).status : 404).toBe(404);
    expect((await B().put(`/api/products/${ctx.dolo._id}`).send({ price: 1 })).status).toBe(404);
    expect((await B().post('/api/products').send({ storeId: ctx.store._id, name: 'Sneaky', price: 1 })).status).toBe(404);
    expect((await B().post('/api/invoices').send({ storeId: ctx.store._id, walkIn: true, lines: [{ name: 'x', qty: 1, rate: 1, gstRate: 5 }] })).status).toBe(404);
    expect((await B().get(`/api/reports/outstanding?storeId=${ctx.store._id}`)).body.receivables).toHaveLength(0);
    expect((await B().get(`/api/system/backup/export?storeId=${ctx.store._id}`)).status).toBe(404);
    // A's backup cannot be restored into B
    const aBackup = JSON.parse((await api().get(`/api/system/backup/export?storeId=${ctx.store._id}`)).text);
    expect((await B().post('/api/system/backup/restore').send(aBackup)).status).toBe(403);
    // and A still sees only A
    expect((await api().get('/api/stores')).body.some(s => s.name === 'Other Store')).toBe(false);

    // staff login: own role, cannot switch up, removed staff is signed out
    const add = await api().post('/api/team').send({ name: 'Sales Boy', email: 'sales@test.local', password: 'counter123', role: 'salesperson' });
    expect(add.status).toBe(201);
    const staff = await raw().post('/api/auth/login').send({ email: 'sales@test.local', password: 'counter123' });
    const S = signedIn(staff.body.token);
    expect((await S().get('/api/auth/me')).body.role).toBe('salesperson');
    expect((await S().put(`/api/stores/${ctx.store._id}`).send({ phone: '1' })).status).toBe(403);
    expect((await S().post('/api/system/session').send({ storeId: ctx.store._id, role: 'owner', pin: '' })).status).toBe(410); // old PIN switch retired
    expect((await S().get('/api/team')).status).toBe(403);
    expect((await B().get('/api/team')).body.map(m => m.email)).toEqual(['other@shop.in']);
    const team = (await api().get('/api/team')).body;
    const sid = team.find(m => m.email === 'sales@test.local')._id;
    expect((await B().delete(`/api/team/${sid}`)).status).toBe(404);
    expect((await api().delete(`/api/team/${sid}`)).status).toBe(200);
    expect((await S().get('/api/auth/me')).status).toBe(401);

    // super admin area is closed to normal owners
    expect((await api().get('/api/admin/businesses')).status).toBe(403);
  });

  test('switch user on a shared PC: each person types their own password; owner resets forgotten passwords', async () => {
    if (!up) return;
    const raw = () => request(app);
    await api().post('/api/team').send({ name: 'Counter Boy', email: 'counter@test.local', password: 'counter123', role: 'salesperson' });
    await api().post('/api/team').send({ name: 'Our CA', email: 'ca@test.local', password: 'account123', role: 'ca' });
    const list = (await api().get('/api/auth/switch-list')).body;
    expect(list.map(p => p.email).sort()).toEqual(['ca@test.local', 'counter@test.local', 'owner@test.local']);
    const counter = list.find(p => p.email === 'counter@test.local');
    const ca = list.find(p => p.email === 'ca@test.local');
    const me = list.find(p => p.you);
    // wrong password refused; right password gives THEIR login
    expect((await api().post('/api/auth/switch').send({ userId: counter.userId, password: 'owner-guess' })).status).toBe(401);
    const sw = await api().post('/api/auth/switch').send({ userId: counter.userId, password: 'counter123' });
    expect(sw.status).toBe(200);
    const C = signedIn(sw.body.token);
    const cme = (await C().get('/api/auth/me')).body;
    expect(cme.user.email).toBe('counter@test.local');
    expect(cme.role).toBe('salesperson');
    expect((await C().put(`/api/stores/${ctx.store._id}`).send({ name: 'Hacked' })).status).toBe(403);
    // the salesman cannot switch to the Owner without the Owner's password
    expect((await C().post('/api/auth/switch').send({ userId: me.userId, password: 'counter123' })).status).toBe(401);
    const back = await C().post('/api/auth/switch').send({ userId: me.userId, password: 'secret123' });
    expect(back.status).toBe(200);
    expect((await signedIn(back.body.token)().get('/api/auth/me')).body.role).toBe('owner');
    // nobody from another business can be switched to
    const other = (await raw().post('/api/auth/login').send({ email: 'other@shop.in', password: 'secret456' })).body.token;
    const otherMe = (await signedIn(other)().get('/api/auth/switch-list')).body;
    expect(otherMe.map(p => p.email)).toEqual(['other@shop.in']);
    expect((await api().post('/api/auth/switch').send({ userId: otherMe[0].userId, password: 'secret456' })).status).toBe(401);
    // CA switch works and CA stays CA
    const caTok = (await api().post('/api/auth/switch').send({ userId: ca.userId, password: 'account123' })).body.token;
    expect((await signedIn(caTok)().get('/api/auth/me')).body.role).toBe('ca');
    // forgotten password: owner sets a new one → old one stops working, the person is signed out
    const team = (await api().get('/api/team')).body;
    const cm = team.find(m => m.email === 'counter@test.local');
    expect((await C().post(`/api/team/${cm._id}/password`).send({ password: 'hacker999' })).status).toBe(403);
    expect((await api().post(`/api/team/${cm._id}/password`).send({ password: 'newcounter1' })).status).toBe(200);
    expect((await C().get('/api/auth/me')).status).toBe(401);
    expect((await raw().post('/api/auth/login').send({ email: 'counter@test.local', password: 'counter123' })).status).toBe(401);
    expect((await raw().post('/api/auth/login').send({ email: 'counter@test.local', password: 'newcounter1' })).status).toBe(200);
    // the main owner cannot be demoted or removed by another owner
    await api().post('/api/team').send({ name: 'Partner', email: 'partner@test.local', password: 'partner123', role: 'owner' });
    const P = signedIn((await raw().post('/api/auth/login').send({ email: 'partner@test.local', password: 'partner123' })).body.token);
    const mainId = (await api().get('/api/team')).body.find(m => m.email === 'owner@test.local')._id;
    expect((await P().put(`/api/team/${mainId}`).send({ role: 'salesperson' })).status).toBe(403);
    expect((await P().delete(`/api/team/${mainId}`)).status).toBe(403);
    expect((await P().post(`/api/team/${mainId}/password`).send({ password: 'takeover1' })).status).toBe(403);
    // a forged or missing token is refused
    const forged = await raw().put(`/api/stores/${ctx.store._id}`).set('Authorization', `Bearer ${ctx.authToken.slice(0, -2)}xx`).send({ phone: '1' });
    expect(forged.status).toBe(401);
    expect((await raw().get(`/api/products?storeId=${ctx.store._id}`)).status).toBe(401);
  });

  test('role boundaries: salesman and CA only reach their own work', async () => {
    if (!up) return;
    const raw = () => request(app);
    const S = signedIn((await raw().post('/api/auth/login').send({ email: 'counter@test.local', password: 'newcounter1' })).body.token);
    const CA = signedIn((await raw().post('/api/auth/login').send({ email: 'ca@test.local', password: 'account123' })).body.token);
    const sid = ctx.store._id;
    // salesman: sells, sees customers & items, never purchase rates / money / settings
    expect((await S().get(`/api/products?storeId=${sid}`)).status).toBe(200);
    expect((await S().get(`/api/products?storeId=${sid}`)).body.every(p => p.purchaseRate === undefined)).toBe(true);
    expect((await S().get(`/api/customers?storeId=${sid}`)).status).toBe(200);
    expect((await S().get(`/api/purchases?storeId=${sid}`)).status).toBe(403);
    expect((await S().get(`/api/vouchers?storeId=${sid}`)).status).toBe(403);
    expect((await S().get(`/api/suppliers?storeId=${sid}`)).status).toBe(403);
    expect((await S().get(`/api/accounts/balances?storeId=${sid}&partyType=supplier`)).status).toBe(403);
    expect((await S().get(`/api/accounts/balances?storeId=${sid}&partyType=customer`)).status).toBe(200);
    expect((await S().get(`/api/reports/gst?storeId=${sid}`)).status).toBe(403);
    expect((await S().get(`/api/reports/margins?storeId=${sid}`)).status).toBe(403);
    expect((await S().get(`/api/reports/reorder?storeId=${sid}`)).status).toBe(403);
    expect((await S().get('/api/system/info')).status).toBe(403);
    expect((await S().get(`/api/system/backup/export?storeId=${sid}`)).status).toBe(403);
    expect((await S().get(`/api/stock-register/summary?storeId=${sid}`)).body.totalValue).toBe(undefined);
    expect((await S().post(`/api/invoices/${ctx.inv1._id}/cancel`).send({ reason: 'x' })).status).toBe(403);
    expect((await S().post('/api/vouchers').send({ storeId: sid, type: 'expense', amount: 1 })).status).toBe(403);
    expect((await S().get('/api/admin/businesses')).status).toBe(403);
    // CA: reads accounts and reports, cannot sell, edit or change settings
    expect((await CA().get(`/api/reports/gst?storeId=${sid}`)).status).toBe(200);
    expect((await CA().get(`/api/purchases?storeId=${sid}`)).status).toBe(200);
    expect((await CA().post('/api/invoices').send({ storeId: sid, walkIn: true, lines: [{ name: 'x', qty: 1, rate: 1, gstRate: 5 }] })).status).toBe(403);
    expect((await CA().put(`/api/stores/${sid}`).send({ phone: '1' })).status).toBe(403);
    expect((await CA().post('/api/team').send({ name: 'x', email: 'x@x.in', password: 'xxxxxxxx' })).status).toBe(403);
    expect((await CA().post('/api/system/backup/restore').send({})).status).toBe(403);
    expect((await CA().get('/api/admin/businesses')).status).toBe(403);
  });

  test('cancelling a bill paid at the counter: money returned (receipt cancelled) or kept as advance — statement and balance agree', async () => {
    if (!up) return;
    const sid = ctx.store._id;
    const st = async () => (await api().get(`/api/accounts/statement?storeId=${sid}&partyType=customer&partyId=${ctx.cust._id}`)).body;
    const make = () => owner(api().post('/api/invoices')).send({ storeId: sid, customerId: ctx.cust._id, invoiceMode: 'Credit', paidNow: 10, lines: [{ productId: ctx.dolo._id, qty: 1 }] });
    const before = await st();
    // kept as advance
    const a = await make();
    expect(a.status).toBe(201);
    const ca = await api().post(`/api/invoices/${a.body._id}/cancel`).send({ reason: 'wrong bill', moneyAction: 'advance' });
    expect(ca.status).toBe(200);
    expect(ca.body.money.map(m => m.action)).toEqual(['advance']);
    const s1 = await st();
    expect(Math.abs(s1.closing - (before.closing - 10)) < 0.01).toBe(true);           // customer has ₹10 more credit
    expect(Math.abs(s1.closing - s1.balance.balance) < 0.01).toBe(true);              // statement = balance
    // returned to the customer
    const b = await make();
    const cb = await api().post(`/api/invoices/${b.body._id}/cancel`).send({ reason: 'customer left', moneyAction: 'refund' });
    expect(cb.body.money.map(m => m.action)).toEqual(['refund']);
    const vs = (await api().get(`/api/vouchers?storeId=${sid}`)).body;
    expect(vs.find(v => v.voucherNo === cb.body.money[0].voucherNo).isCancelled).toBe(true);
    const s2 = await st();
    expect(Math.abs(s2.closing - s1.closing) < 0.01).toBe(true);                     // nothing changed for the customer
    expect(Math.abs(s2.closing - s2.balance.balance) < 0.01).toBe(true);
  });

  test('cloud backups are kept inside the database and only this business can download them', async () => {
    if (!up) return;
    const sid = ctx.store._id;
    process.env.BACKUP_STORE = 'db';
    try {
      const run = await api().post('/api/system/backup/run').send({ storeId: sid });
      expect(run.status).toBe(200);
      const list = (await api().get(`/api/system/backup/list?storeId=${sid}`)).body;
      expect(list.mode).toBe('db');
      expect(list.files.length >= 1).toBe(true);
      const dl = await api().get(`/api/system/backup/saved/${list.files[0].id}`);
      expect(dl.status).toBe(200);
      const data = JSON.parse(dl.text);
      expect(String(data.store._id)).toBe(String(sid));
      expect(data.invoices.length > 0).toBe(true);
      const other = (await request(app).post('/api/auth/login').send({ email: 'other@shop.in', password: 'secret456' })).body.token;
      expect((await signedIn(other)().get(`/api/system/backup/saved/${list.files[0].id}`)).status).toBe(404);
      // a saved copy restores like a downloaded file
      expect(data.version !== undefined || data.store !== undefined).toBe(true);
    } finally {
      delete process.env.BACKUP_STORE;
    }
  });

  test('Sales / Purchase Tax Register Excel: heading, one row per bill, totals match, cancelled kept, notes and rate sheets', async () => {
    if (!up) return;
    const ExcelJS = require('exceljs');
    const sid = ctx.store._id;
    const bin = (r) => r.buffer(true).parse((res, cb) => { const d = []; res.on('data', c => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); });
    const sres = await bin(api().get(`/api/reports/register/sales.xlsx?storeId=${sid}`));
    expect(sres.status).toBe(200);
    expect(sres.headers['content-type']).toMatch(/spreadsheetml/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(sres.body);
    expect(wb.worksheets.map(w => w.name)).toEqual(['Sales register', 'Credit notes', 'GST rate-wise']);
    const ws = wb.getWorksheet('Sales register');
    const store = (await api().get(`/api/stores/${sid}`)).body;
    expect(ws.getCell('A1').value).toBe(store.name.toUpperCase());
    expect(String(ws.getCell('A4').value)).toBe('Sales Tax register Datewise');
    expect(ws.getRow(6).values.slice(1, 15)).toEqual(['Sr', 'Bill No', 'Bill Date', 'Party Name', 'GST Tin', 'Gross', 'Disc', 'BaseAmt', 'Taxable', 'CGST', 'SGST', 'IGST', 'Roff', 'Amount']);
    const invs = (await api().get(`/api/invoices?storeId=${sid}`)).body;
    let r = 7; let amt = 0; let cancelled = 0;
    while (ws.getCell(r, 1).value !== 'TOTAL') {
      if (String(ws.getCell(r, 4).value).startsWith('CANCELLED')) cancelled++;
      amt += Number(ws.getCell(r, 14).value || 0);
      r++;
    }
    expect(r - 7).toBe(invs.length);                                       // every bill, cancelled ones too
    expect(cancelled).toBe(invs.filter(i => i.isCancelled).length);
    const live = invs.filter(i => !i.isCancelled).reduce((s, i) => s + i.totals.grandTotal, 0);
    expect(Math.abs(amt - live) < 0.05).toBe(true);
    expect(Math.abs(Number(ws.getCell(r, 14).value) - live) < 0.05).toBe(true);  // TOTAL row
    // purchase register
    const pres = await bin(api().get(`/api/reports/register/purchase.xlsx?storeId=${sid}`));
    expect(pres.status).toBe(200);
    const pwb = new ExcelJS.Workbook();
    await pwb.xlsx.load(pres.body);
    expect(pwb.worksheets.map(w => w.name)).toEqual(['Purchase register', 'Debit notes', 'GST rate-wise']);
    expect(String(pwb.getWorksheet('Purchase register').getCell('A4').value)).toBe('Purchase Tax register Datewise');
    // salesman cannot download registers; another business gets nothing of ours
    const S = signedIn((await request(app).post('/api/auth/login').send({ email: 'counter@test.local', password: 'newcounter1' })).body.token);
    expect((await S().get(`/api/reports/register/sales.xlsx?storeId=${sid}`)).status).toBe(403);
    const other = signedIn((await request(app).post('/api/auth/login').send({ email: 'other@shop.in', password: 'secret456' })).body.token);
    expect((await other().get(`/api/reports/register/sales.xlsx?storeId=${sid}`)).status).toBe(404);
  });

  test('salesman returns need the original bill; Owner may record a return without a bill', async () => {
    if (!up) return;
    const sid = ctx.store._id;
    const S = signedIn((await request(app).post('/api/auth/login').send({ email: 'counter@test.local', password: 'newcounter1' })).body.token);
    const free = { storeId: sid, noteType: 'credit_note', partyId: ctx.cust._id, partyType: 'customer', reason: 'Other', lines: [{ productId: ctx.dolo._id, qty: 1, rate: 10, gstRate: 12 }] };
    const r1 = await S().post('/api/returns').send(free);
    expect(r1.status).toBe(403);
    expect(r1.body.error).toMatch(/Owner/);
    // against a bill the salesman may return what that bill sold
    const inv = await owner(api().post('/api/invoices')).send({ storeId: sid, customerId: ctx.cust._id, invoiceMode: 'Credit', lines: [{ productId: ctx.dolo._id, qty: 2 }] });
    const line = inv.body.lines[0];
    const r2 = await S().post('/api/returns').send({ storeId: sid, noteType: 'credit_note', linkedInvoiceId: inv.body._id, reason: 'Other',
      lines: [{ productId: ctx.dolo._id, name: line.name, qty: 1, rate: line.rate, gstRate: line.gstRate, batchNo: line.batchNo, expiryDate: line.expiryDate }] });
    expect(r2.status).toBe(201);
    // the Owner can still record one without a bill
    expect((await api().post('/api/returns').send(free)).status).toBe(201);
  });

  test('Tally by file: masters + vouchers for every document type, Owner/CA only', async () => {
    if (!up) return;
    const sid = ctx.store._id;
    const m = await api().get(`/api/tally-export/masters.xml?storeId=${sid}`);
    expect(m.status).toBe(200);
    expect(m.text).toMatch(/<LEDGER /);
    expect(m.text).toMatch(/<STOCKITEM /);
    const v = await api().get(`/api/tally-export/vouchers.xml?storeId=${sid}`);
    expect(v.status).toBe(200);
    for (const type of ['Sales', 'Purchase', 'Credit Note', 'Receipt']) expect(v.text).toMatch(new RegExp(`VCHTYPE="${type}"`));
    // only purchases
    const p = await api().get(`/api/tally-export/vouchers.xml?storeId=${sid}&types=purchase`);
    expect(p.text).toMatch(/VCHTYPE="Purchase"/);
    expect(/VCHTYPE="Sales"/.test(p.text)).toBe(false);
    // nothing in an empty period
    expect((await api().get(`/api/tally-export/vouchers.xml?storeId=${sid}&from=2001-01-01&to=2001-01-31`)).status).toBe(404);
    const S = signedIn((await request(app).post('/api/auth/login').send({ email: 'counter@test.local', password: 'newcounter1' })).body.token);
    expect((await S().get(`/api/tally-export/vouchers.xml?storeId=${sid}`)).status).toBe(403);
  });

  test('net cost: free goods and scheme/discount lower the real cost used for profit and stock value', async () => {
    if (!up) return;
    const sid = ctx.store._id;
    // 30 + 5 free at ₹40, Sch 2 %, Disc 5 %  → taxable 1117.20 for 35 units → ₹31.92 each
    const pb = await api().post('/api/purchases').send({ storeId: sid, supplierName: 'Cost Test Pharma', supplierBillNo: 'CT-1', date: new Date().toISOString().slice(0, 10),
      lines: [{ name: 'Costtest Tab', qty: 30, free: 5, rate: 40, schemePercent: 2, discountPercent: 5, gstRate: 12, batchNo: 'CT1', expiryDate: futureExpiry(18), mrp: 60, saleRate: 50 }] });
    expect(pb.status).toBe(201);
    const prod = (await api().get(`/api/products?storeId=${sid}`)).body.find(x => x.name === 'Costtest Tab');
    expect(prod.purchaseRate).toBe(40);                       // bill rate kept
    expect(prod.netCost).toBe(31.92);                         // real cost per unit
    expect(prod.batches.find(b => b.batchNo === 'CT1').netCost).toBe(31.92);
    // stock value uses the real cost
    const sum = (await api().get(`/api/stock-register/summary?storeId=${sid}`)).body;
    const row = sum.rows.find(r => r.name === 'Costtest Tab');
    expect(Math.abs(row.value - 35 * 31.92) < 0.05).toBe(true);
    // sell 10: cost in the margin report is 10 × 31.92
    const inv = await owner(api().post('/api/invoices')).send({ storeId: sid, walkIn: true, invoiceMode: 'Cash', lines: [{ productId: prod._id, qty: 10 }] });
    expect(inv.status).toBe(201);
    const m = (await api().get(`/api/reports/margins?storeId=${sid}`)).body;
    const it = (m.items || []).find(x => x.name === 'Costtest Tab');
    expect(Math.abs(it.cost - 319.2) < 0.05).toBe(true);
    // the salesman never sees cost
    const S = signedIn((await request(app).post('/api/auth/login').send({ email: 'counter@test.local', password: 'newcounter1' })).body.token);
    const sp = (await S().get(`/api/products?storeId=${sid}`)).body.find(x => x.name === 'Costtest Tab');
    expect(sp.netCost).toBe(undefined);
    expect(sp.batches[0].netCost).toBe(undefined);
    // old stock (bought before net cost existed) is filled in once from its purchase bills
    const { Product, AppSetting } = require('../server/models');
    await Product.updateOne({ _id: prod._id }, { $set: { netCost: 0, 'batches.$[].netCost': 0 } });
    await AppSetting.deleteOne({ key: 'migration.netCost.v1' });
    await require('../server/services/costBackfill').backfillNetCost();
    const after = await Product.findById(prod._id);
    expect(after.netCost).toBe(31.92);
    expect(after.batches.find(b => b.batchNo === 'CT1').netCost).toBe(31.92);
  });

  test('a return without a bill must belong to a saved customer / supplier', async () => {
    if (!up) return;
    const sid = ctx.store._id;
    const r = await api().post('/api/returns').send({ storeId: sid, noteType: 'credit_note', partyName: 'Typed Name Only', reason: 'Other', lines: [{ productId: ctx.dolo._id, qty: 1, rate: 10, gstRate: 12 }] });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Pick the customer/);
  });

  test('audit readiness: audit pack, batch trace, books lock, records never deleted', async () => {
    if (!up) return;
    const ExcelJS = require('exceljs');
    const sid = ctx.store._id;
    const bin = (r) => r.buffer(true).parse((res, cb) => { const d = []; res.on('data', c => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); });

    // Audit pack: one Excel with every register
    const pack = await bin(api().get(`/api/reports/audit-pack.xlsx?storeId=${sid}`));
    expect(pack.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(pack.body);
    const names = wb.worksheets.map(w => w.name);
    for (const n of ['Summary', 'Sales register', 'Credit notes', 'Purchase register', 'Debit notes', 'HSN summary', 'Document series', 'Stock summary', 'Batch stock', 'Schedule H', 'Cash & bank book', 'Outstanding', 'Expiry write-offs', 'Activity log']) {
      expect(names.includes(n)).toBe(true);
    }
    const series = wb.getWorksheet('Document series');
    const invRow = [7, 8, 9, 10].map(r => series.getRow(r)).find(r => r.getCell(1).value === 'Invoices for outward supply');
    const invs = (await api().get(`/api/invoices?storeId=${sid}`)).body;
    expect(invRow.getCell(5).value).toBe(invs.length);
    expect(invRow.getCell(6).value).toBe(invs.filter(i => i.isCancelled).length);
    // a salesman cannot download it
    const S = signedIn((await request(app).post('/api/auth/login').send({ email: 'counter@test.local', password: 'newcounter1' })).body.token);
    expect((await S().get(`/api/reports/audit-pack.xlsx?storeId=${sid}`)).status).toBe(403);

    // Batch trace: where batch CT1 came from and where it went
    const tr = (await api().get(`/api/reports/batch-trace?storeId=${sid}&batch=ct1`)).body;
    expect(tr.purchases[0].party).toBe('Cost Test Pharma');
    expect(tr.purchases[0].qty).toBe(30);
    expect(tr.sales.reduce((s, r) => s + r.qty, 0) >= 10).toBe(true);
    expect(tr.stock[0].item).toBe('Costtest Tab');

    // Books lock: nothing on or before the lock date can be added, edited or cancelled
    const today = new Date().toISOString().slice(0, 10);
    expect((await api().put(`/api/stores/${sid}`).send({ lockDate: '2999-01-01' })).status).toBe(400); // not in the future
    expect((await api().put(`/api/stores/${sid}`).send({ lockDate: today })).status).toBe(200);
    const bill = await owner(api().post('/api/invoices')).send({ storeId: sid, walkIn: true, invoiceMode: 'Cash', lines: [{ productId: ctx.dolo._id, qty: 1 }] });
    expect(bill.status).toBe(400);
    expect(bill.body.error).toMatch(/locked/);
    const liveInv = invs.find(i => !i.isCancelled);
    expect((await api().post(`/api/invoices/${liveInv._id}/cancel`).send({ reason: 'x' })).status).toBe(400);
    expect((await api().post('/api/vouchers').send({ storeId: sid, voucherType: 'Expense', ledgerName: 'Tea', amount: 10, paymentMode: 'cash' })).status).toBe(400);
    const logs = (await api().get(`/api/system/audit-logs?storeId=${sid}`)).body;
    expect((logs.logs || logs).some(l => /Books locked up to/.test(l.summary))).toBe(true);
    expect((await api().put(`/api/stores/${sid}`).send({ lockDate: '' })).status).toBe(200);    // unlock (audited)
    expect((await owner(api().post('/api/invoices')).send({ storeId: sid, walkIn: true, invoiceMode: 'Cash', lines: [{ productId: ctx.dolo._id, qty: 1 }] })).status).toBe(201);

    // Records are never deleted: a customer with bills becomes inactive; a store with history cannot be deleted
    const del = await api().delete(`/api/customers/${ctx.cust._id}`);
    if (del.status === 200) {
      expect(del.body.deactivated).toBe(true);
      expect((await api().get(`/api/customers/${ctx.cust._id}`)).body.status).toBe('inactive');
      await api().put(`/api/customers/${ctx.cust._id}`).send({ status: 'active' });
    } else {
      expect(del.status).toBe(400); // still owes money
    }
    expect((await api().delete(`/api/stores/${sid}`)).status).toBe(400);
  });

  test('Tally: money taken with a bill knows its bill number; cancelled-before-sync kept when the store wants it', async () => {
    if (!up) return;
    const sid = ctx.store._id;
    const inv = await owner(api().post('/api/invoices')).send({ storeId: sid, customerId: ctx.cust._id, invoiceMode: 'Credit', paidNow: 20, lines: [{ productId: ctx.dolo._id, qty: 1 }] });
    expect(inv.status).toBe(201);
    const vs = (await api().get(`/api/vouchers?storeId=${sid}`)).body;
    expect(vs.find(v => String(v.linkedInvoiceId) === String(inv.body._id)).linkedDocNo).toBe(inv.body.invoiceNo);
    // never synced + store keeps cancelled → queued for Tally as Cancel
    await api().put(`/api/stores/${sid}`).send({ tallyKeepCancelled: true });
    const c = await api().post(`/api/invoices/${inv.body._id}/cancel`).send({ reason: 'test', moneyAction: 'refund' });
    expect(c.body.tally.status).toBe('pending');
    expect(c.body.tally.action).toBe('Cancel');
    await api().put(`/api/stores/${sid}`).send({ tallyKeepCancelled: false });
    // optional Tally ledgers can be set and cleared
    const lm = await api().put(`/api/ledger-map/${sid}`).send({ inputCgstLedger: 'Input CGST', upiLedger: 'GPay', purchaseLedgers: { 12: 'Purchase @12%' } });
    expect(lm.body.inputCgstLedger).toBe('Input CGST');
    expect(lm.body.purchaseLedgers['12']).toBe('Purchase @12%');
    const cleared = await api().put(`/api/ledger-map/${sid}`).send({ upiLedger: '', purchaseLedgers: { 12: '' } });
    expect(cleared.body.upiLedger).toBe('');
    expect(cleared.body.purchaseLedgers['12']).toBe(undefined);
  });

  test('platform admin: sees every business, suspends one (its people are locked out), creates a business', async () => {
    if (!up) return;
    const raw = () => request(app);
    process.env.SUPER_ADMIN_EMAILS = 'owner@test.local';
    try {
      const list = (await api().get('/api/admin/businesses')).body;
      expect(list.length).toBe(2);
      const other = list.find(b => b.name === 'Other Shop');
      expect(other.ownerEmail).toBe('other@shop.in');
      const otherTok = (await raw().post('/api/auth/login').send({ email: 'other@shop.in', password: 'secret456' })).body.token;
      expect((await api().post(`/api/admin/businesses/${other._id}/status`).send({ status: 'suspended', reason: 'payment pending' })).status).toBe(200);
      const blocked = await signedIn(otherTok)().get('/api/stores');
      expect(blocked.status).toBe(403);
      expect(blocked.body.code).toBe('SUSPENDED');
      expect((await api().post(`/api/admin/businesses/${other._id}/status`).send({ status: 'active' })).status).toBe(200);
      expect((await signedIn(otherTok)().get('/api/stores')).status).toBe(200);
      expect((await api().post(`/api/admin/businesses/${other._id}/plan`).send({ plan: 'pro', extendTrialDays: 30 })).status).toBe(200);
      const d = (await api().get(`/api/admin/businesses/${other._id}`)).body;
      expect(d.history.map(h => h.action)).toEqual(['Account changed', 'Re-activated', 'Suspended']);
      expect(d.team.map(m => m.email)).toEqual(['other@shop.in']);
      // the other owner is not an admin
      expect((await signedIn(otherTok)().get('/api/admin/businesses')).status).toBe(403);
      // open a business while sign-up is closed
      process.env.ALLOW_SIGNUP = 'false';
      expect((await raw().post('/api/auth/signup').send({ name: 'N', email: 'new@shop.in', password: 'secret789', businessName: 'New' })).status).toBe(403);
      expect((await api().post('/api/admin/businesses').send({ businessName: 'New Shop', ownerName: 'Neha', email: 'new@shop.in', password: 'secret789' })).status).toBe(201);
      const n = await raw().post('/api/auth/login').send({ email: 'new@shop.in', password: 'secret789' });
      expect(n.status).toBe(200);
      expect((await signedIn(n.body.token)().get('/api/auth/me')).body.role).toBe('owner');
      expect((await signedIn(n.body.token)().get('/api/stores')).body).toHaveLength(0);
    } finally {
      delete process.env.SUPER_ADMIN_EMAILS;
      delete process.env.ALLOW_SIGNUP;
    }
  });

  test('remember me, token renewal and reset link address', async () => {
    if (!up) return;
    const raw = () => request(app);
    const short = await raw().post('/api/auth/login').send({ email: 'owner@test.local', password: 'secret123', remember: false });
    const exp = (tok) => JSON.parse(Buffer.from(tok.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()).exp;
    expect(exp(short.body.token) - Date.now() < 13 * 3600 * 1000).toBe(true);
    const long = await raw().post('/api/auth/login').send({ email: 'owner@test.local', password: 'secret123' });
    expect(exp(long.body.token) - Date.now() > 29 * 24 * 3600 * 1000).toBe(true);
    // a fresh token is not renewed; CORS exposes the renewal header
    const r = await raw().get('/api/auth/me').set('Authorization', `Bearer ${long.body.token}`);
    expect(r.headers['x-auth-token']).toBe(undefined);
    // the reset email link points at the site that asked (when allowed) — read from the server log
    const logs = [];
    const orig = console.log;
    console.log = (...a) => logs.push(a.join(' '));
    try {
      process.env.CORS_ORIGIN = 'https://shop.example.com';
      await raw().post('/api/auth/forgot').set('Origin', 'https://shop.example.com').send({ email: 'owner@test.local' });
      await raw().post('/api/auth/forgot').set('Origin', 'https://evil.example.com').send({ email: 'owner@test.local' });
    } finally {
      console.log = orig;
      delete process.env.CORS_ORIGIN;
    }
    const links = logs.join('\n').match(/https?:\/\/[^\s]+\?reset=[a-f0-9]+/g) || [];
    expect(links.length).toBe(2);
    expect(links[0].startsWith('https://shop.example.com/?reset=')).toBe(true);
    expect(links[1].startsWith('https://evil.example.com')).toBe(false);
  });

  test('backup -> restore keeps data and invoice numbering', async () => {
    if (!up) return;
    const auth = (r) => r;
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
    const auth = (r) => r;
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
    expect(batch.purchaseBills.length).toBeGreaterThan(0);
    expect(batch.store.rolePins).toBeUndefined();
    const ack = await api().post('/api/agent/ack').set('Authorization', `Bearer ${t2.body.rawToken}`)
      .send({ docId: batch.invoices[0]._id, docType: 'invoice', status: 'synced' });
    expect(ack.status).toBe(200);
  });
});
