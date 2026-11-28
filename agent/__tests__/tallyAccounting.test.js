/**
 * Tally accounting details a CA relies on:
 * goods move on purchases and returns, bill-wise references, input GST and rate-wise purchase ledgers,
 * a ledger per payment mode, real batch / expiry (when turned on), cancelled bills kept as cancelled.
 */
const {
  buildMastersEnvelope, buildVoucherXml, buildPurchaseVoucherXml, buildReturnVoucherXml, buildPaymentReceiptXml,
  buildCancelVoucherXml, expiryText, cashOrBankLedger
} = require('../tallyXml');

const store = { name: 'TRICURE', state: 'Gujarat', tallyCompanyName: 'TRICURE LIFE SCIENCE LLP', tallyMode: 'item' };
const ledgerMap = {
  cgstLedger: 'Output CGST', sgstLedger: 'Output SGST', igstLedger: 'Output IGST',
  inputCgstLedger: 'Input CGST', inputSgstLedger: 'Input SGST', inputIgstLedger: 'Input IGST',
  purchaseLedger: 'Purchase Account', purchaseLedgers: { 12: 'Purchase @12%' },
  bankLedger: 'HDFC Bank', upiLedger: 'GPay - HDFC', roundOffLedger: 'Round Off', cashLedger: 'Cash'
};

/** Ledger-level sum must be 0 (bill references / item details are inside entries). */
function balance(xml) {
  const flat = xml.replace(/<BILLALLOCATIONS\.LIST>[\s\S]*?<\/BILLALLOCATIONS\.LIST>/g, '')
    .replace(/<ALLINVENTORYENTRIES\.LIST>[\s\S]*?<\/ALLINVENTORYENTRIES\.LIST>/g, (m) => (m.match(/<ACCOUNTINGALLOCATIONS\.LIST>[\s\S]*?<\/ACCOUNTINGALLOCATIONS\.LIST>/) || [''])[0]);
  const sum = [...flat.matchAll(/<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].reduce((s, m) => s + parseFloat(m[1]), 0);
  return Math.round(sum * 100) / 100 + 0; // -0 → 0
}

const line = (o = {}) => ({ name: 'Dolo 650', hsn: '3004', unit: 'Strip', qty: 30, free: 5, rate: 40, taxable: 1117.2, gstRate: 12, cgst: 67.03, sgst: 67.03, igst: 0, batchNo: 'B11', expiryDate: '2027-04', ...o });
const bill = {
  _id: 'p1', billNo: 'PUR/2026-27/0007', supplierBillNo: 'MS-552', date: '2026-11-20', supplierName: 'Medi Supply', supplierGstin: '24AAACM1234F1Z5', supplierState: 'Gujarat',
  lines: [line()], totals: { taxable: 1117.2, cgst: 67.03, sgst: 67.03, igst: 0, roundOff: -0.26, grandTotal: 1251 }
};

describe('Tally accounting details', () => {
  test('purchase moves goods INTO Tally stock, uses rate-wise purchase + input GST ledgers, new bill reference', () => {
    const xml = buildPurchaseVoucherXml({ store, ledgerMap, bill });
    expect(xml).toContain('<ISINVOICE>Yes</ISINVOICE>');
    expect(xml).toMatch(/<ALLINVENTORYENTRIES\.LIST><STOCKITEMNAME>Dolo 650<\/STOCKITEMNAME><ISDEEMEDPOSITIVE>Yes<\/ISDEEMEDPOSITIVE>/);
    expect(xml).toContain('<ACTUALQTY> 35 Strip</ACTUALQTY>');     // free goods come in too
    expect(xml).toContain('<BILLEDQTY> 30 Strip</BILLEDQTY>');
    expect(xml).toContain('<LEDGERNAME>Purchase @12%</LEDGERNAME>');
    expect(xml).toContain('<LEDGERNAME>Input CGST</LEDGERNAME>');
    expect(xml).not.toContain('Output CGST');
    expect(xml).toMatch(/<BILLALLOCATIONS\.LIST><NAME>PUR\/2026-27\/0007<\/NAME><BILLTYPE>New Ref<\/BILLTYPE><AMOUNT>1251\.00<\/AMOUNT>/);
    expect(balance(xml)).toBe(0);
  });

  test('accounting mode purchase still balances (no stock lines)', () => {
    const xml = buildPurchaseVoucherXml({ store: { ...store, tallyMode: 'accounting' }, ledgerMap, bill });
    expect(xml).not.toContain('ALLINVENTORYENTRIES');
    expect(balance(xml)).toBe(0);
  });

  test('sale: new bill reference for a customer, none for cash', () => {
    const inv = { _id: 'i1', invoiceNo: '0044/2026-27', date: '2026-11-21', customerName: 'Shree Medical', customerState: 'Gujarat', paymentMode: 'credit',
      lines: [line({ qty: 10, free: 0, taxable: 400, cgst: 24, sgst: 24 })], totals: { taxable: 400, cgst: 24, sgst: 24, igst: 0, roundOff: 0, grandTotal: 448 } };
    const xml = buildVoucherXml({ store, ledgerMap, invoice: inv });
    expect(xml).toMatch(/<BILLALLOCATIONS\.LIST><NAME>0044\/2026-27<\/NAME><BILLTYPE>New Ref<\/BILLTYPE><AMOUNT>-448\.00<\/AMOUNT>/);
    const cash = buildVoucherXml({ store, ledgerMap, invoice: { ...inv, walkIn: true, customerName: 'Walk-in', tallyPartyLedger: 'Cash' } });
    expect(cash).not.toContain('BILLALLOCATIONS');
  });

  test('receipt settles bills one by one; the rest is On Account; UPI goes to its own bank ledger', () => {
    const entry = { _id: 'v1', voucherNo: 'REC/2026-27/0003', voucherType: 'Receipt', date: '2026-11-25', partyName: 'Shree Medical', paymentMode: 'upi', amount: 1000,
      allocations: [{ docType: 'opening', docNo: 'Opening balance', amount: 100 }, { docType: 'invoice', docNo: '0044/2026-27', amount: 448 }, { docType: 'invoice', docNo: '0045/2026-27', amount: 300 }], onAccount: 152 };
    const xml = buildPaymentReceiptXml({ store, ledgerMap, entry });
    expect(xml).toContain('<LEDGERNAME>GPay - HDFC</LEDGERNAME>');
    expect(xml).toMatch(/<NAME>0044\/2026-27<\/NAME><BILLTYPE>Agst Ref<\/BILLTYPE><AMOUNT>448\.00<\/AMOUNT>/);
    expect(xml).toMatch(/<NAME>0045\/2026-27<\/NAME><BILLTYPE>Agst Ref<\/BILLTYPE><AMOUNT>300\.00<\/AMOUNT>/);
    expect(xml).toMatch(/<BILLTYPE>On Account<\/BILLTYPE><AMOUNT>252\.00<\/AMOUNT>/); // opening 100 + advance 152
    expect(balance(xml)).toBe(0);
    // money taken with the bill: against that bill
    const atBill = buildPaymentReceiptXml({ store, ledgerMap, entry: { ...entry, allocations: [], onAccount: 0, amount: 448, linkedDocNo: '0044/2026-27', paymentMode: 'cash' } });
    expect(atBill).toMatch(/<NAME>0044\/2026-27<\/NAME><BILLTYPE>Agst Ref<\/BILLTYPE>/);
    expect(atBill).toContain('<LEDGERNAME>Cash</LEDGERNAME>');
  });

  test('payment to supplier references the purchase bill (debit side)', () => {
    const xml = buildPaymentReceiptXml({ store, ledgerMap, entry: { _id: 'v2', voucherNo: 'PAY/2026-27/0001', voucherType: 'Payment', date: '2026-11-26', partyName: 'Medi Supply', paymentMode: 'cheque', amount: 1251,
      allocations: [{ docType: 'purchase', docNo: 'PUR/2026-27/0007', amount: 1251 }] } });
    expect(xml).toMatch(/<NAME>PUR\/2026-27\/0007<\/NAME><BILLTYPE>Agst Ref<\/BILLTYPE><AMOUNT>-1251\.00<\/AMOUNT>/);
    expect(xml).toContain('<LEDGERNAME>HDFC Bank</LEDGERNAME>');   // no cheque ledger set → main bank
    expect(balance(xml)).toBe(0);
  });

  test('credit note brings goods back into Tally stock against the original bill', () => {
    const note = { _id: 'n1', noteNo: 'CN/2026-27/0002', noteType: 'credit_note', date: '2026-11-27', partyName: 'Shree Medical', reason: 'Expiry', originalInvoiceNo: '0044/2026-27',
      lines: [line({ qty: 2, free: 0, taxable: 80, cgst: 4.8, sgst: 4.8 })], totals: { taxable: 80, cgst: 4.8, sgst: 4.8, igst: 0, roundOff: 0.4, grandTotal: 90 },
      allocations: [{ docType: 'invoice', docNo: '0044/2026-27', amount: 90 }] };
    const xml = buildReturnVoucherXml({ store, ledgerMap, note });
    expect(xml).toMatch(/<STOCKITEMNAME>Dolo 650<\/STOCKITEMNAME><ISDEEMEDPOSITIVE>Yes<\/ISDEEMEDPOSITIVE>/);
    expect(xml).toMatch(/<NAME>0044\/2026-27<\/NAME><BILLTYPE>Agst Ref<\/BILLTYPE><AMOUNT>90\.00<\/AMOUNT>/);
    expect(balance(xml)).toBe(0);
    // debit note: goods go OUT, input GST reversed
    const dn = buildReturnVoucherXml({ store, ledgerMap, note: { ...note, noteType: 'debit_note', partyName: 'Medi Supply', allocations: [{ docType: 'purchase', docNo: 'PUR/2026-27/0007', amount: 90 }] } });
    expect(dn).toMatch(/<STOCKITEMNAME>Dolo 650<\/STOCKITEMNAME><ISDEEMEDPOSITIVE>No<\/ISDEEMEDPOSITIVE>/);
    expect(dn).toContain('<LEDGERNAME>Input CGST</LEDGERNAME>');
    expect(balance(dn)).toBe(0);
  });

  test('real batch and expiry only when the store turns it on', () => {
    const off = buildPurchaseVoucherXml({ store, ledgerMap, bill });
    expect(off).toContain('<BATCHNAME>Primary Batch</BATCHNAME>');
    const on = buildPurchaseVoucherXml({ store: { ...store, tallySendBatches: true }, ledgerMap, bill });
    expect(on).toContain('<BATCHNAME>B11</BATCHNAME>');
    expect(on).toContain('<EXPIRYPERIOD P="30-Apr-2027">30-Apr-2027</EXPIRYPERIOD>');
    // a sale taken from two batches is split
    const inv = { _id: 'i2', invoiceNo: '0050/2026-27', date: '2026-11-28', customerName: 'Shree Medical', paymentMode: 'credit',
      lines: [line({ qty: 10, free: 0, taxable: 400, cgst: 24, sgst: 24, batchNo: '', batchAllocations: [{ batchNo: 'B11', qty: 6, expiryDate: '2027-04' }, { batchNo: 'B12', qty: 4, expiryDate: '2027-09' }] })],
      totals: { taxable: 400, cgst: 24, sgst: 24, igst: 0, roundOff: 0, grandTotal: 448 } };
    const sale = buildVoucherXml({ store: { ...store, tallySendBatches: true }, ledgerMap, invoice: inv });
    expect(sale).toMatch(/<BATCHNAME>B11<\/BATCHNAME>[\s\S]*<AMOUNT>240\.00<\/AMOUNT>/);
    expect(sale).toMatch(/<BATCHNAME>B12<\/BATCHNAME>[\s\S]*<AMOUNT>160\.00<\/AMOUNT>/);
    const masters = buildMastersEnvelope({ store: { ...store, tallySendBatches: true }, ledgerMap, purchaseBills: [bill] });
    expect(masters).toContain('<ISBATCHWISEON>Yes</ISBATCHWISEON>');
  });

  test('masters: supplier is bill-wise, rate-wise purchase ledger affects stock, input GST and all bank ledgers created', () => {
    const xml = buildMastersEnvelope({ store, ledgerMap, purchaseBills: [bill], voucherEntries: [{ voucherType: 'Receipt', partyName: 'Shree Medical', paymentMode: 'upi' }] });
    expect(xml).toMatch(/<LEDGER NAME="Medi Supply" ACTION="Create">[\s\S]*?<PARENT>Sundry Creditors<\/PARENT><ISBILLWISEON>Yes<\/ISBILLWISEON>/);
    expect(xml).toMatch(/<LEDGER NAME="Purchase @12%"[\s\S]*?<AFFECTSSTOCK>Yes<\/AFFECTSSTOCK>/);
    expect(xml).toContain('<LEDGER NAME="Input CGST"');
    expect(xml).toContain('<LEDGER NAME="GPay - HDFC"');
    expect(xml).toContain('<STOCKITEM NAME="Dolo 650"');
  });

  test('a bill cancelled before it reached Tally is created as a cancelled voucher; a synced one is cancelled', () => {
    const never = buildCancelVoucherXml({ store, invoice: { _id: 'x', invoiceNo: '0046/2026-27', date: '2026-11-22', tally: { status: 'pending', action: 'Cancel' }, cancelReason: 'Wrong party' } });
    expect(never).toContain('ACTION="Create"');
    expect(never).toContain('<ISCANCELLED>Yes</ISCANCELLED>');
    const synced = buildCancelVoucherXml({ store, invoice: { _id: 'y', invoiceNo: '0047/2026-27', date: '2026-11-22', tally: { status: 'pending', action: 'Cancel', syncedAt: new Date() } } });
    expect(synced).toContain('ACTION="Cancel"');
    expect(synced).not.toContain('ISCANCELLED');
  });

  test('helpers', () => {
    expect(expiryText('2027-04')).toBe('30-Apr-2027');
    expect(expiryText('02/28')).toBe('29-Feb-2028');
    expect(expiryText('')).toBe('');
    expect(cashOrBankLedger(ledgerMap, 'card')).toBe('HDFC Bank');
    expect(cashOrBankLedger(ledgerMap, 'upi')).toBe('GPay - HDFC');
  });
});
