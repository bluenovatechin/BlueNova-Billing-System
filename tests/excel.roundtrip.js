/**
 * Excel export -> import round trips for every list and store type, on a throwaway database.
 * A file exported from BlueNova must always import back (same store or a new store) without errors.
 * Run with: npm run test:excel   (needs MongoDB at 127.0.0.1:27017)
 */
const mongoose = require('mongoose');
const request = require('supertest');
const ExcelJS = require('exceljs');
const app = require('../server/app');
const DB = `mongodb://127.0.0.1:27017/bluenova_rt_${Date.now()}`;
let TOKEN = '';
const owner = (r) => r.set('Authorization', `Bearer ${TOKEN}`);
const api = () => request(app);
const signIn = async () => { TOKEN = (await request(app).post('/api/auth/signup').send({ name: 'RT', email: `rt${Date.now()}@test.local`, password: 'secret123', businessName: 'RT' })).body.token; };
const exp = (m) => { const d = new Date(); d.setMonth(d.getMonth() + m); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const bin = (r) => r.buffer(true).parse((res, cb) => { const c = []; res.on('data', x => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); });
const problems = [];
const say = (ok, msg) => { console.log(`${ok ? 'OK  ' : 'BAD '} ${msg}`); if (!ok) problems.push(msg); };

async function exportFile(entity, storeId) {
  const r = await bin(owner(api().get(`/api/data/export/${entity}?storeId=${storeId}`)));
  if (r.status !== 200) throw new Error(`export ${entity} ${r.status}`);
  return r.body;
}
async function importFile(entity, storeId, buf, opts = {}, fileName = 'x.xlsx') {
  const r = await owner(api().post(`/api/data/import/${entity}`)).send({ storeId, fileName, fileBase64: buf.toString('base64'), dryRun: true, updateExisting: true, ...opts });
  return r;
}
// What Excel does when a person opens the export and saves it again (types may change)
async function resave(buf) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
async function toCsv(buf) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  return Buffer.from(await wb.csv.writeBuffer());
}

(async () => {
  await mongoose.connect(DB);
  await signIn();
  try {
    // ---------------- pharma store with every kind of item
    const s = (await owner(api().post('/api/stores')).send({ name: 'RT Pharma', state: 'Gujarat', businessType: 'pharma' })).body;
    const mk = (b) => owner(api().post('/api/products')).send({ storeId: s._id, ...b });
    const a = await mk({ name: 'Batch Med', price: 30, purchaseRate: 20, mrp: 40, gstRate: 5, hsn: '30049039', packSize: '10', manufacturer: 'ACME', drugCategory: 'Schedule H', batches: [{ batchNo: 'B1', expiryDate: exp(10), qty: 10, mrp: 40 }, { batchNo: 'B2', expiryDate: exp(20), qty: 5, mrp: 42 }] });
    say(a.status === 201, `create batch item (${a.status} ${a.body.error || ''})`);
    const b = await mk({ name: 'Plain Notebook', price: 65, gstRate: 12, hsn: '0401', unit: 'Nos' });
    say(b.status === 201, `create plain item (${b.status} ${b.body.error || ''})`);
    // stock without a batch (allowed for non-drug items via adjust)
    const adj = await owner(api().post(`/api/products/${b.body._id}/adjust-stock`)).send({ qty: 7, reason: 'count' });
    say(adj.status === 200, `adjust plain stock (${adj.status} ${adj.body.error || ''})`);
    await mk({ name: 'Zero Stock Syrup', price: 50, gstRate: 5, drugCategory: 'OTC' });
    const c1 = await owner(api().post('/api/customers')).send({ storeId: s._id, name: 'Shree Medical', state: 'Gujarat', phone: '09876543210', gstin: '24BBBCD3407E1ZN', openingBalance: 500, creditLimit: 10000, creditDays: 30 });
    say(c1.status === 201, `create customer (${c1.status} ${c1.body.error || ''})`);
    await owner(api().post('/api/customers')).send({ storeId: s._id, name: 'Walk Patient', state: 'Gujarat', phone: '9000000001' });
    await owner(api().post('/api/suppliers')).send({ storeId: s._id, name: 'Big Distributor', state: 'Gujarat', gstin: '24AAACC1206D1ZM', dlNumber: '20B-1', openingBalance: 1200, paymentTermsDays: 45 });

    const s2 = (await owner(api().post('/api/stores')).send({ name: 'RT Fresh', state: 'Gujarat', businessType: 'pharma' })).body;

    for (const entity of ['items', 'customers', 'suppliers']) {
      const file = await exportFile(entity, s._id);
      const variants = { xlsx: file, 'resaved xlsx': await resave(file), csv: await toCsv(file) };
      for (const [kind, buf] of Object.entries(variants)) {
        const name = kind === 'csv' ? 'x.csv' : 'x.xlsx';
        const same = await importFile(entity, s._id, buf, {}, name);
        say(same.status === 200 && same.body.errors.length === 0 && same.body.created === 0,
          `${entity} ${kind} -> same store: ${same.status} created=${same.body.created} updated=${same.body.updated} errors=${JSON.stringify(same.body.errors || same.body.error)}`);
        const fresh = await importFile(entity, s2._id, buf, {}, name);
        say(fresh.status === 200 && fresh.body.errors.length === 0,
          `${entity} ${kind} -> fresh store (dry run): ${fresh.status} created=${fresh.body.created} errors=${JSON.stringify(fresh.body.errors || fresh.body.error)}`);
      }
    }
    // real import into the fresh store and compare
    for (const entity of ['suppliers', 'customers', 'items']) {
      const r = await importFile(entity, s2._id, await exportFile(entity, s._id), { dryRun: false });
      say(r.status === 200 && r.body.errors.length === 0, `${entity} real import into fresh store: created=${r.body.created} errors=${JSON.stringify(r.body.errors)}`);
    }
    const p1 = (await owner(api().get(`/api/products?storeId=${s._id}`))).body;
    const p2 = (await owner(api().get(`/api/products?storeId=${s2._id}`))).body;
    for (const x of p1) {
      const y = p2.find(q => q.name === x.name);
      if (!y) { say(false, `item ${x.name} missing after import`); continue; }
      const same = ['price', 'mrp', 'purchaseRate', 'gstRate', 'hsn', 'unit', 'packSize', 'manufacturer', 'drugCategory', 'currentStock'].filter(k => String(x[k] ?? '') !== String(y[k] ?? ''));
      say(same.length === 0, `item ${x.name} identical after round trip${same.length ? ` — differs: ${same.map(k => `${k} ${x[k]} -> ${y[k]}`).join(', ')}` : ''}`);
      const bx = (x.batches || []).map(q => `${q.batchNo}:${q.expiryDate}:${q.qty}`).sort().join(' ');
      const by = (y.batches || []).map(q => `${q.batchNo}:${q.expiryDate}:${q.qty}`).sort().join(' ');
      say(bx === by, `item ${x.name} batches ${bx} -> ${by}`);
    }
    const c2 = (await owner(api().get(`/api/customers?storeId=${s2._id}`))).body;
    const sh = c2.find(c => c.name === 'Shree Medical');
    say(sh && sh.phone === '09876543210' && sh.openingBalance === 500 && sh.creditLimit === 10000 && sh.creditDays === 30, `customer fields kept: ${sh && JSON.stringify({ phone: sh.phone, ob: sh.openingBalance, cl: sh.creditLimit, cd: sh.creditDays })}`);
    const sp2 = (await owner(api().get(`/api/suppliers?storeId=${s2._id}`))).body[0];
    say(sp2 && sp2.openingBalance === 1200 && sp2.paymentTermsDays === 45 && sp2.dlNumber === '20B-1', `supplier fields kept: ${sp2 && JSON.stringify({ ob: sp2.openingBalance, d: sp2.paymentTermsDays, dl: sp2.dlNumber })}`);

    // ---------------- templates import cleanly (examples are not imported by accident)
    for (const entity of ['items', 'customers', 'suppliers']) {
      const t = await bin(owner(api().get(`/api/data/template/${entity}?storeId=${s2._id}`)));
      const r = await importFile(entity, s2._id, t.body);
      say((r.status === 400 && /no data rows/.test(r.body.error)) || (r.status === 200 && r.body.created === 0), `${entity} template as downloaded imports nothing by accident: ${r.status} ${JSON.stringify(r.body.errors || r.body.error)}`);
    }
    {
      // Expiry typed in Excel as 04/28 becomes the date 28-Apr-<this year>
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Items');
      ws.addRow(['Item Name', 'Sale Rate', 'Batch No', 'Expiry', 'Stock Qty', 'Drug Category']);
      ws.addRow(['Typed Date Med', 20, 'TD1', new Date(new Date().getFullYear(), 3, 28), 5, 'OTC']);
      const r = await importFile('items', s2._id, Buffer.from(await wb.xlsx.writeBuffer()), { dryRun: false });
      const m = (await owner(api().get(`/api/products?storeId=${s2._id}`))).body.find(x => x.name === 'Typed Date Med');
      say(r.body.errors.length === 0 && m && m.batches[0].expiryDate === '2028-04', `typed 04/28 read as ${m && m.batches[0] && m.batches[0].expiryDate} ${JSON.stringify(r.body.errors)}`);
    }

    // ---------------- an item deleted earlier (kept inactive) comes back when the file is imported
    {
      const del = await owner(api().delete(`/api/products/${b.body._id}`));
      say(del.body.deactivated === true, `item with history made inactive on delete (${JSON.stringify(del.body)})`);
      const f1 = await exportFile('items', s._id);
      const wb = new ExcelJS.Workbook(); await wb.xlsx.load(f1);
      const hdr = []; wb.worksheets[0].getRow(1).eachCell((c, i) => { hdr[i] = String(c.value); });
      const statusCol = hdr.findIndex(h => /^Status/.test(h || ''));
      let exported = '';
      wb.worksheets[0].eachRow((row, n) => { if (n > 1 && row.getCell(1).value === 'Plain Notebook') exported = String(row.getCell(statusCol).value); });
      say(exported === 'Inactive', `export shows Status Inactive (${exported})`);
      // the user's case: file without a Status column, Update existing ticked -> active again
      wb.worksheets[0].spliceColumns(statusCol, 1);
      const noStatus = Buffer.from(await wb.xlsx.writeBuffer());
      const chk = await importFile('items', s._id, noStatus);
      say(chk.body.reactivated === 1, `check reports 1 item made active again (${chk.body.reactivated})`);
      await importFile('items', s._id, noStatus, { dryRun: false });
      const back = (await owner(api().get(`/api/products/${b.body._id}`))).body;
      say(back.status === 'active', `inactive item active again after import (${back.status})`);
      // not ticking Update existing tells the user why nothing changed
      await owner(api().delete(`/api/products/${b.body._id}`));
      const skip = await importFile('items', s._id, noStatus, { updateExisting: false });
      say(skip.body.skippedInactive === 1, `skipped inactive item is reported (${skip.body.skippedInactive})`);
    }

    // ---------------- apparel store with sizes
    const ap = (await owner(api().post('/api/stores')).send({ name: 'RT Apparel', state: 'Gujarat', businessType: 'apparel' })).body;
    const v = await owner(api().post('/api/products')).send({ storeId: ap._id, name: 'Cotton Shirt', price: 799, gstRate: 5, variants: [{ size: 'M', color: 'Blue', qty: 4 }, { size: 'L', color: 'Blue', qty: 2 }] });
    say(v.status === 201, `create variant item (${v.status} ${v.body.error || ''})`);
    const apF = await exportFile('items', ap._id);
    const same = await importFile('items', ap._id, apF);
    say(same.body.errors.length === 0 && same.body.created === 0, `apparel items -> same store: ${JSON.stringify(same.body)}`);
    const ap2 = (await owner(api().post('/api/stores')).send({ name: 'RT Apparel 2', state: 'Gujarat', businessType: 'apparel' })).body;
    const r = await importFile('items', ap2._id, apF, { dryRun: false });
    const got = (await owner(api().get(`/api/products?storeId=${ap2._id}`))).body[0];
    say(r.body.errors.length === 0 && got && got.currentStock === 6 && got.variants.length === 2, `apparel into fresh store: ${JSON.stringify(r.body.errors)} stock=${got && got.currentStock} variants=${got && got.variants.length}`);
  } catch (e) {
    console.log('CRASH', e.stack);
    problems.push('crash');
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    console.log(problems.length ? `\n${problems.length} PROBLEM(S)` : '\nALL GOOD');
    process.exitCode = problems.length ? 1 : 0;
  }
})();
