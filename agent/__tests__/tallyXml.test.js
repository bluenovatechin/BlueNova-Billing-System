const { buildVoucherXml, buildMastersEnvelope, parseImportResponse, tallyDate, esc } = require('../tallyXml');
const { calculateGstInvoice } = require('../../shared/gst');

const store = { name: 'S', state: 'Gujarat', stateCode: '24', tallyCompanyName: 'BlueNova Test Traders', tallyMode: 'item' };
const ledgerMap = {
  salesLedgers: { 0: 'Sales @0%', 5: 'Sales @5%', 12: 'Sales @12%', 18: 'Sales @18%', 28: 'Sales @28%' },
  cgstLedger: 'CGST', sgstLedger: 'SGST', igstLedger: 'IGST', roundOffLedger: 'Round Off', cashLedger: 'Cash', perRateTaxLedgers: {}
};

function makeInvoice(customer, lines, extra = {}) {
  const r = calculateGstInvoice({ store, customer, lines });
  return {
    _id: 'abc123', invoiceNo: 'BNT/2026-27/0001', date: new Date(2026, 10, 26),
    customerName: customer.name || 'Walk-in Customer', customerState: customer.state || 'Gujarat',
    customerGstin: customer.gstin || '', walkIn: Boolean(customer.walkIn), paymentMode: 'cash',
    lines: r.lines, totals: r.totals, isInterState: r.isInterState, tally: { remoteId: 'crm-abc123' }, ...extra
  };
}

// Sum every <AMOUNT> at ledger level (party + credits) — must be zero for a balanced voucher.
function ledgerBalance(xml) {
  const inv = [...xml.matchAll(/<ACCOUNTINGALLOCATIONS\.LIST>[\s\S]*?<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].map((m) => Number(m[1]));
  const led = [...xml.matchAll(/<LEDGERENTRIES\.LIST>[\s\S]*?<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].map((m) => Number(m[1]));
  return Math.round([...inv, ...led].reduce((a, b) => a + b, 0) * 100) / 100 + 0;
}

describe('Tally XML builder', () => {
  test('tallyDate formats YYYYMMDD', () => {
    expect(tallyDate(new Date(2026, 3, 5))).toBe('20260405');
  });

  test('escapes XML special characters', () => {
    expect(esc('A & B <C>')).toBe('A &amp; B &lt;C&gt;');
  });

  test('walk-in intra-state voucher posts to Cash with CGST+SGST and balances', () => {
    const inv = makeInvoice({ walkIn: true }, [
      { name: 'LED Bulb 9W', hsn: '8539', qty: 3, unit: 'Nos', rate: 120, gstRate: 18 },
      { name: 'Rice', hsn: '1006', qty: 1, unit: 'Nos', rate: 450, gstRate: 5 }
    ]);
    const xml = buildVoucherXml({ store, ledgerMap, invoice: inv });
    expect(xml).toContain('<PARTYLEDGERNAME>Cash</PARTYLEDGERNAME>');
    expect(xml).toContain('<LEDGERNAME>CGST</LEDGERNAME>');
    expect(xml).toContain('<LEDGERNAME>SGST</LEDGERNAME>');
    expect(xml).not.toContain('<LEDGERNAME>IGST</LEDGERNAME>');
    expect(xml).toContain(`<AMOUNT>-${inv.totals.grandTotal.toFixed(2)}</AMOUNT>`);
    expect(xml).toContain('REMOTEID="crm-abc123"');
    expect(ledgerBalance(xml)).toBe(0);
  });

  test('inter-state B2B voucher uses IGST and party GSTIN, and balances', () => {
    const inv = makeInvoice({ name: 'Mehta Distributors', state: 'Maharashtra', gstin: '27AACCM5678E1Z9' }, [
      { name: 'Notebook', hsn: '4820', qty: 25, unit: 'Nos', rate: 65, gstRate: 12 }
    ]);
    const xml = buildVoucherXml({ store, ledgerMap, invoice: inv });
    expect(inv.isInterState).toBe(true);
    expect(xml).toContain('<LEDGERNAME>IGST</LEDGERNAME>');
    expect(xml).not.toContain('<LEDGERNAME>CGST</LEDGERNAME>');
    expect(xml).toContain('<PARTYGSTIN>27AACCM5678E1Z9</PARTYGSTIN>');
    expect(xml).toContain('<PLACEOFSUPPLY>Maharashtra</PLACEOFSUPPLY>');
    expect(ledgerBalance(xml)).toBe(0);
  });

  test('negative round-off is posted as a debit and voucher still balances', () => {
    // 2 × 2499 incl. 18% → taxable 4235.59, tax 762.41... produces a round-off
    const inv = makeInvoice({ name: 'Patel', state: 'Gujarat', gstin: '24AABCP1234D1Z2' }, [
      { name: 'Fan', hsn: '8414', qty: 2, unit: 'Nos', rate: 2499, gstRate: 18, taxInclusive: true },
      { name: 'Bulb', hsn: '8539', qty: 10, unit: 'Nos', rate: 120, discount: 50, gstRate: 18 }
    ]);
    const xml = buildVoucherXml({ store, ledgerMap, invoice: inv });
    if (inv.totals.roundOff !== 0) expect(xml).toContain('<LEDGERNAME>Round Off</LEDGERNAME>');
    expect(ledgerBalance(xml)).toBe(0);
  });

  test('Alter action is emitted when requested', () => {
    const inv = makeInvoice({ walkIn: true }, [{ name: 'X', hsn: '1', qty: 1, unit: 'Nos', rate: 100, gstRate: 18 }]);
    expect(buildVoucherXml({ store, ledgerMap, invoice: inv, action: 'Alter' })).toContain('ACTION="Alter"');
  });

  test('refuses to build an unbalanced voucher', () => {
    const inv = makeInvoice({ walkIn: true }, [{ name: 'X', hsn: '1', qty: 1, unit: 'Nos', rate: 100, gstRate: 18 }]);
    inv.totals.grandTotal += 5;
    expect(() => buildVoucherXml({ store, ledgerMap, invoice: inv })).toThrow(/does not balance/);
  });

  test('masters envelope includes units before stock items, tax ledgers and debtor', () => {
    const inv = makeInvoice({ name: 'Patel', state: 'Gujarat', gstin: '24AABCP1234D1Z2' }, [
      { name: 'Fan', hsn: '8414', qty: 1, unit: 'Nos', rate: 100, gstRate: 18 }
    ]);
    const xml = buildMastersEnvelope({ store, ledgerMap, invoices: [inv] });
    expect(xml.indexOf('<UNIT NAME="Nos"')).toBeLessThan(xml.indexOf('<STOCKITEM NAME="Fan"'));
    expect(xml).toContain('<GSTDUTYHEAD>Central Tax</GSTDUTYHEAD>');
    expect(xml).toContain('<LEDGER NAME="Patel" ACTION="Create">');
    expect(xml).toContain('<PARENT>Sundry Debtors</PARENT>');
  });
});

describe('Tally response parser', () => {
  test('successful create', () => {
    const r = parseImportResponse('<RESPONSE><CREATED>1</CREATED><ALTERED>0</ALTERED><DELETED>0</DELETED><LASTVCHID>42</LASTVCHID><ERRORS>0</ERRORS><EXCEPTIONS>0</EXCEPTIONS></RESPONSE>');
    expect(r).toMatchObject({ ok: true, created: 1, lastVchId: '42' });
  });

  test('error with line error message', () => {
    const r = parseImportResponse('<RESPONSE><LINEERROR>Ledger \'Foo\' does not exist!</LINEERROR><CREATED>0</CREATED><ERRORS>1</ERRORS><EXCEPTIONS>0</EXCEPTIONS></RESPONSE>');
    expect(r.ok).toBe(false);
    expect(r.messages[0]).toMatch(/does not exist/);
  });
});
