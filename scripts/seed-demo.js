#!/usr/bin/env node
/**
 * Seeds comprehensive Pharma Stock ERP & Tally data through the HTTP API:
 *   1 Store: TRICURE LIFE SCIENCE LLP (matching Visual Infotech / MS Billing format)
 *   1 CA: Demo CA with agent token written to .env
 *   6 Medicines with Batch, Expiry, Import date, Pack size, Manufacturer, HSN, Rack, Stock
 *   2 Buyers: NEW JALARAM MEDICAL STORE (Gujarat), Noble Chemist Distributors (Maharashtra)
 *   Invoices with Schedule H / OTC lines, tax breakups, and Tally sync status
 *
 * Usage: node scripts/seed-demo.js
 */
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const SERVER = process.env.SERVER_URL || 'http://localhost:5000';
const COMPANY = process.env.TALLY_COMPANY || 'TRICURE LIFE SCIENCE LLP';
const ENV_PATH = path.join(__dirname, '..', '.env');

async function call(method, url, body) {
  const res = await fetch(SERVER + url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status}: ${json.error}`);
  return json;
}

function setEnv(key, value) {
  let text = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
  const line = `${key}=${value}`;
  text = new RegExp(`^${key}=.*$`, 'm').test(text)
    ? text.replace(new RegExp(`^${key}=.*$`, 'm'), line)
    : text.replace(/\n?$/, '\n') + line + '\n';
  fs.writeFileSync(ENV_PATH, text);
}

async function main() {
  console.log(`Connecting to server at ${SERVER}...`);

  // 1. Create or ensure Store
  const store = await call('POST', '/api/stores', {
    name: 'TRICURE LIFE SCIENCE LLP',
    address: 'FF BLOCK A, SHOP NO A5, LAXMI VILLA GREENS, NARODA, AHMEDABAD-382330',
    state: 'GUJARAT',
    stateCode: '24',
    gstin: '24AAYFT3794L1Z5',
    panNo: 'AAYFT3794L',
    dlNo20B: '20B 258732',
    dlNo21B: '21B 258733',
    fssaiNo: '24551000447',
    phone: '9426040076',
    jurisdiction: 'SUBJECT TO AHMEDABAD JURISDICTION',
    tallyCompanyName: COMPANY,
    invoicePrefix: 'TLS',
    tallyMode: 'item'
  });
  console.log('✓ Store Registered:', store._id, store.name);

  // 2. Create CA and generate Agent Token
  const { ca, rawToken } = await call('POST', '/api/ca', {
    name: 'Demo CA Associates',
    email: `ca-${Date.now()}@bluenovapharma.com`,
    stores: [store._id]
  });
  setEnv('AGENT_TOKEN', rawToken);
  console.log('✓ CA Account Created:', ca.email);
  console.log('✓ Agent Token saved to .env:', rawToken);

  // 3. Register Pharma Medicines with live stock, batch & expiry
  const medicineData = [
    {
      name: 'PNCURE-D CAPSULES',
      composition: 'Pantoprazole Sodium 40mg + Domperidone 30mg',
      manufacturer: 'TALENT HEALTHCARE',
      hsn: '30049039',
      gstRate: 5,
      unit: 'Box',
      packSize: '10',
      price: 25.00,
      taxInclusive: false,
      batchNo: 'TH-0231',
      expiryDate: '2028-04',
      importDate: '2026-04-10',
      currentStock: 5580,
      minStock: 200,
      drugCategory: 'Schedule H',
      rackLocation: 'Rack A-01',
      storageCondition: 'Cool & Dry Place'
    },
    {
      name: 'Augmentin 625 Duo Tablets',
      composition: 'Amoxicillin 500mg + Potassium Clavulanate 125mg',
      manufacturer: 'GlaxoSmithKline Pharmaceuticals',
      hsn: '3004',
      gstRate: 12,
      unit: 'Strip',
      packSize: '10 Tablets/Strip',
      price: 215.50,
      taxInclusive: false,
      batchNo: 'AG-2401',
      expiryDate: '2027-08',
      importDate: '2026-05-10',
      currentStock: 350,
      minStock: 50,
      drugCategory: 'Schedule H',
      rackLocation: 'Rack A-02',
      storageCondition: 'Cool & Dry Place'
    },
    {
      name: 'Dolo 650 Tablets',
      composition: 'Paracetamol 650mg',
      manufacturer: 'Micro Labs Limited',
      hsn: '3004',
      gstRate: 12,
      unit: 'Strip',
      packSize: '15 Tablets/Strip',
      price: 34.20,
      taxInclusive: false,
      batchNo: 'DL-9912',
      expiryDate: '2028-02',
      importDate: '2026-04-15',
      currentStock: 1200,
      minStock: 100,
      drugCategory: 'OTC',
      rackLocation: 'Rack A-04',
      storageCondition: 'Room Temperature (Below 25°C)'
    },
    {
      name: 'Azithral 500 Tablets',
      composition: 'Azithromycin 500mg',
      manufacturer: 'Alembic Pharmaceuticals',
      hsn: '3004',
      gstRate: 12,
      unit: 'Strip',
      packSize: '5 Tablets/Strip',
      price: 132.00,
      taxInclusive: false,
      batchNo: 'AZ-8831',
      expiryDate: '2027-04',
      importDate: '2026-06-01',
      currentStock: 35, // Low stock trigger
      minStock: 50,
      drugCategory: 'Schedule H',
      rackLocation: 'Rack B-11',
      storageCondition: 'Protect from Light'
    },
    {
      name: 'Pan-D Capsules',
      composition: 'Pantoprazole 40mg + Domperidone 30mg',
      manufacturer: 'Alkem Laboratories',
      hsn: '3004',
      gstRate: 12,
      unit: 'Strip',
      packSize: '15 Capsules/Strip',
      price: 199.00,
      taxInclusive: false,
      batchNo: 'PD-5510',
      expiryDate: '2026-12', // Near expiry
      importDate: '2025-01-20',
      currentStock: 85,
      minStock: 30,
      drugCategory: 'Schedule H',
      rackLocation: 'Rack C-01',
      storageCondition: 'Cool & Dry Place'
    },
    {
      name: 'Ascoril LS Syrup',
      composition: 'Levosalbutamol 1mg + Ambroxol 30mg + Guaiphenesin 50mg',
      manufacturer: 'Glenmark Pharmaceuticals',
      hsn: '3004',
      gstRate: 12,
      unit: 'Bottle',
      packSize: '100ml Bottle',
      price: 118.00,
      taxInclusive: false,
      batchNo: 'AS-1102',
      expiryDate: '2027-11',
      importDate: '2026-03-12',
      currentStock: 180,
      minStock: 30,
      drugCategory: 'Schedule H',
      rackLocation: 'Rack D-03',
      storageCondition: 'Room Temperature (Below 25°C)'
    }
  ];

  const products = {};
  for (const m of medicineData) {
    const created = await call('POST', '/api/products', { storeId: store._id, ...m });
    products[m.name] = created;
  }
  console.log(`✓ Seeded ${Object.keys(products).length} Pharma Medicines with stock, batch, and expiry tracking`);

  // 4. Register Buyers with Drug Licenses
  const buyerGujarat = await call('POST', '/api/customers', {
    storeId: store._id,
    name: 'NEW JALARAM MEDICAL STORE',
    buyerId: 'BUY-001',
    area: 'MANINAGAR',
    phone: '9898012345',
    address: 'Shop 4, Laxmi Market, Maninagar, Ahmedabad',
    state: 'GUJARAT',
    stateCode: '24',
    gstin: '24BBBCD3407E1ZN',
    dlNumber: '20B/G-9988, 21B/G-9989'
  });

  const buyerMumbai = await call('POST', '/api/customers', {
    storeId: store._id,
    name: 'Noble Chemist Distributors (Mumbai)',
    buyerId: 'BUY-002',
    area: 'MARINE LINES',
    phone: '9820054321',
    address: '22 Princess Street, Marine Lines, Mumbai',
    state: 'MAHARASHTRA',
    stateCode: '27',
    gstin: '27AABCT1332L1ZV',
    dlNumber: '20B/MH-4421, 21B/MH-4422'
  });
  console.log(`✓ Registered Buyers: ${buyerGujarat.name} and ${buyerMumbai.name}`);

  // 5. Inward Initial Stock in Stock Register
  for (const [prodName, prod] of Object.entries(products)) {
    await call('POST', '/api/stock-register/purchase-entry', {
      storeId: store._id,
      productId: prod._id,
      supplierName: prod.manufacturer || 'Primary Pharma Depot',
      invoiceNumber: `PUR/2026/${Math.floor(1000 + Math.random() * 9000)}`,
      quantity: prod.currentStock,
      purchaseRate: (prod.price * 0.65).toFixed(2),
      batchNo: prod.batchNo,
      expiryDate: prod.expiryDate,
      mrp: prod.price
    });
  }
  console.log('✓ Recorded Inward Stock Transactions in Stock Register');

  // 6. Generate Sample Sales Invoices
  const makeLine = (name, qty, freeQty = 0, discount = 0) => {
    const p = products[name];
    return {
      productId: p._id,
      name: p.name,
      hsn: p.hsn,
      batchNo: p.batchNo,
      expiryDate: p.expiryDate,
      qty,
      freeQty,
      unit: p.unit,
      rate: p.price,
      discount,
      gstRate: p.gstRate,
      taxInclusive: p.taxInclusive
    };
  };

  const invoice1 = await call('POST', '/api/invoices', {
    storeId: store._id,
    customerId: buyerGujarat._id,
    paymentMode: 'credit',
    lines: [
      makeLine('PNCURE-D CAPSULES', 100, 10, 0),
      makeLine('Augmentin 625 Duo Tablets', 20, 0, 50)
    ]
  });

  const invoice2 = await call('POST', '/api/invoices', {
    storeId: store._id,
    customerId: buyerMumbai._id,
    paymentMode: 'credit',
    lines: [
      makeLine('Dolo 650 Tablets', 50, 5, 0),
      makeLine('Ascoril LS Syrup', 15, 0, 0)
    ]
  });

  console.log('\n--- Demo Data Seeding Completed Successfully ---');
  console.log(`Invoice 1: ${invoice1.invoiceNo} | ₹${invoice1.totals.grandTotal} | Status: ${invoice1.tally.status}`);
  console.log(`Invoice 2: ${invoice2.invoiceNo} | ₹${invoice2.totals.grandTotal} | Status: ${invoice2.tally.status}`);
  console.log('Launch the app with: npm start');
}

main().catch((err) => {
  console.error('Seeding error:', err.message);
  process.exit(1);
});
