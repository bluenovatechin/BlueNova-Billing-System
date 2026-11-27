const http = require('http');
const MockTallyServer = require('../../mock-tally/server');
const { 
  buildVoucherXml, 
  buildMastersEnvelope, 
  parseImportResponse, 
  esc, 
  tallyDate 
} = require('../tallyXml');

describe('Tally Integration & Mock Tally Server Tests', () => {
  let mockTally;
  const testPort = 9876;
  const tallyUrl = `http://localhost:${testPort}`;

  const mockStore = {
    _id: '507f1f77bcf86cd799439011',
    name: 'TRICURE LIFE SCIENCE LLP',
    state: 'Gujarat',
    stateCode: '24',
    gstin: '24AAYFT3794L1Z5',
    invoicePrefix: 'TLS',
    tallyCompanyName: 'TRICURE LIFE SCIENCE LLP',
    tallyMode: 'item'
  };

  const mockLedgerMap = {
    salesByRate: { 5: 'Sales @5%', 12: 'Sales @12%', 18: 'Sales @18%' },
    cgst: 'CGST',
    sgst: 'SGST',
    igst: 'IGST',
    roundOff: 'Round Off',
    discountAllowed: 'Discount Allowed',
    cash: 'Cash'
  };

  const mockInvoice = {
    _id: '607f1f77bcf86cd799439022',
    storeId: mockStore._id,
    invoiceNo: 'TLS/2026-27/0043',
    date: new Date('2026-11-26'),
    customerName: 'NEW JALARAM MEDICAL STORE',
    customerGstin: '24BBBCD3407E1ZN',
    customerState: 'Gujarat',
    isInterState: false,
    paymentMode: 'credit',
    lines: [
      {
        name: 'PNCURE-D CAPSULES',
        hsn: '30049039',
        qty: 10,
        unit: 'Box',
        rate: 25.00,
        discount: 0,
        gstRate: 5,
        taxable: 250.00,
        cgst: 6.25,
        sgst: 6.25,
        igst: 0,
        total: 262.50
      }
    ],
    totals: {
      taxable: 250.00,
      cgst: 6.25,
      sgst: 6.25,
      igst: 0,
      discount: 0,
      roundOff: 0.50,
      grandTotal: 263.00
    },
    tally: {
      status: 'pending'
    }
  };

  beforeAll(async () => {
    mockTally = new MockTallyServer(testPort);
    await mockTally.start();
  });

  afterAll(async () => {
    if (mockTally) {
      await mockTally.stop();
    }
  });

  beforeEach(() => {
    mockTally.clearHistory();
  });

  test('Mock Tally responds to GET with Server Running status', async () => {
    const res = await fetch(tallyUrl);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('TallyPrime Server is Running');
  });

  test('Mock Tally responds to company list export query', async () => {
    const exportXml = `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>ClaudeCompanyList</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES>
<TDL><TDLMESSAGE><COLLECTION NAME="ClaudeCompanyList"><TYPE>Company</TYPE><FETCH>NAME</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;

    const res = await fetch(tallyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml' },
      body: exportXml
    });

    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain('<COMPANY NAME="TRICURE LIFE SCIENCE LLP"');
    expect(text).toContain('<COMPANY NAME="BlueNova Test Traders"');
  });

  test('Mock Tally accepts masters import and records XML', async () => {
    const mastersXml = buildMastersEnvelope({
      store: mockStore,
      ledgerMap: mockLedgerMap,
      invoices: [mockInvoice]
    });

    const res = await fetch(tallyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml' },
      body: mastersXml
    });

    expect(res.status).toBe(200);
    const text = await res.text();
    const result = parseImportResponse(text);
    expect(result.created).toBeGreaterThanOrEqual(1);
    expect(result.errors).toBe(0);
    expect(mockTally.importedMasters.length).toBe(1);
  });

  test('Mock Tally accepts balanced sales voucher import (Create)', async () => {
    const voucherXml = buildVoucherXml({
      store: mockStore,
      ledgerMap: mockLedgerMap,
      invoice: mockInvoice,
      action: 'Create'
    });

    const res = await fetch(tallyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml' },
      body: voucherXml
    });

    expect(res.status).toBe(200);
    const text = await res.text();
    const result = parseImportResponse(text);
    expect(result.ok).toBe(true);
    expect(result.created).toBe(1);
    expect(result.errors).toBe(0);
    expect(result.lastVchId).toBe('1001');
    expect(mockTally.importedVouchers.length).toBe(1);
  });

  test('Mock Tally accepts voucher alteration (Alter)', async () => {
    const alteredInvoice = {
      ...mockInvoice,
      tally: { status: 'synced', syncedAt: new Date() }
    };

    const voucherXml = buildVoucherXml({
      store: mockStore,
      ledgerMap: mockLedgerMap,
      invoice: alteredInvoice,
      action: 'Alter'
    });

    const res = await fetch(tallyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml' },
      body: voucherXml
    });

    expect(res.status).toBe(200);
    const text = await res.text();
    const result = parseImportResponse(text);
    expect(result.ok).toBe(true);
    expect(result.altered).toBe(1);
    expect(result.errors).toBe(0);
  });

  test('Mock Tally rejects unbalanced voucher where debits != credits', async () => {
    // Deliberately unbalanced voucher
    const unbalancedXml = `<ENVELOPE>
  <BODY>
    <IMPORTDATA>
      <REQUESTDATA>
        <TALLYMESSAGE>
          <VOUCHER VCHTYPE="Sales" ACTION="Create">
            <LEDGERENTRIES.LIST>
              <LEDGERNAME>Customer</LEDGERNAME>
              <AMOUNT>-500.00</AMOUNT>
            </LEDGERENTRIES.LIST>
            <LEDGERENTRIES.LIST>
              <LEDGERNAME>Sales</LEDGERNAME>
              <AMOUNT>400.00</AMOUNT>
            </LEDGERENTRIES.LIST>
          </VOUCHER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;

    const res = await fetch(tallyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml' },
      body: unbalancedXml
    });

    expect(res.status).toBe(200);
    const text = await res.text();
    const result = parseImportResponse(text);
    expect(result.ok).toBe(false);
    expect(result.errors).toBe(1);
    expect(result.messages.length).toBeGreaterThan(0);
    expect(result.messages[0]).toContain('totals do not balance to zero');
  });

  test('Mock Tally returns simulated error when failNext is set', async () => {
    mockTally.setFailNext(true, 'Database deadlock in TallyPrime');

    const voucherXml = buildVoucherXml({
      store: mockStore,
      ledgerMap: mockLedgerMap,
      invoice: mockInvoice,
      action: 'Create'
    });

    const res = await fetch(tallyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml' },
      body: voucherXml
    });

    const text = await res.text();
    const result = parseImportResponse(text);
    expect(result.ok).toBe(false);
    expect(result.errors).toBe(1);
    expect(result.messages[0]).toBe('Database deadlock in TallyPrime');
  });
});
