const {
  buildPurchaseVoucherXml,
  buildReturnVoucherXml,
  buildPaymentReceiptXml
} = require('../tallyXml');

function sumXmlAmounts(xml) {
  // only the ledger entries balance; bill references / batch / item allocations are detail inside an entry
  xml = xml.replace(/<BILLALLOCATIONS\.LIST>[\s\S]*?<\/BILLALLOCATIONS\.LIST>/g, '')
    .replace(/<ALLINVENTORYENTRIES\.LIST>[\s\S]*?<\/ALLINVENTORYENTRIES\.LIST>/g, (m) => {
      const acc = m.match(/<ACCOUNTINGALLOCATIONS\.LIST>[\s\S]*?<\/ACCOUNTINGALLOCATIONS\.LIST>/);
      return acc ? acc[0] : '';
    });
  const amounts = [...xml.matchAll(/<AMOUNT>(-?[\d.]+)<\/AMOUNT>/g)].map(m => parseFloat(m[1]));
  return Math.round(amounts.reduce((a, b) => a + b, 0) * 100) / 100;
}

describe('Extended Tally XML Builders (Purchase, Returns, Receipts, Payments, Expenses)', () => {
  const store = {
    name: 'TRICURE LIFE SCIENCE LLP',
    state: 'GUJARAT',
    tallyCompanyName: 'TRICURE LIFE SCIENCE LLP'
  };

  const ledgerMap = {
    cgstLedger: 'CGST',
    sgstLedger: 'SGST',
    igstLedger: 'IGST',
    roundOffLedger: 'Round Off',
    cashLedger: 'Cash'
  };

  test('buildPurchaseVoucherXml balances debits and credits to 0', () => {
    const xml = buildPurchaseVoucherXml({
      store,
      ledgerMap,
      bill: {
        _id: 'pur1',
        billNo: 'PUR/2026-27/0001',
        supplierBillNo: 'SUP-99',
        date: new Date('2026-11-26'),
        supplierName: 'Cipla Distributors',
        supplierGstin: '24AAACC1206D1ZM',
        supplierState: 'GUJARAT',
        totals: { taxable: 1000, cgst: 25, sgst: 25, igst: 0, roundOff: 0, grandTotal: 1050 }
      }
    });

    expect(xml).toContain('<VOUCHERTYPENAME>Purchase</VOUCHERTYPENAME>');
    expect(xml).toContain('REMOTEID="crm-pur-pur1"');
    expect(sumXmlAmounts(xml)).toBe(0);
  });

  test('buildReturnVoucherXml balances both Credit Note and Debit Note to 0', () => {
    const cnXml = buildReturnVoucherXml({
      store,
      ledgerMap,
      note: {
        _id: 'cn1',
        noteNo: 'CN/2026-27/0001',
        noteType: 'credit_note',
        date: new Date('2026-11-26'),
        partyName: 'NEW JALARAM MEDICAL STORE',
        reason: 'Unsold Return',
        totals: { taxable: 500, cgst: 12.5, sgst: 12.5, igst: 0, roundOff: 0, grandTotal: 525 }
      }
    });
    expect(cnXml).toContain('<VOUCHERTYPENAME>Credit Note</VOUCHERTYPENAME>');
    expect(sumXmlAmounts(cnXml)).toBe(0);

    const dnXml = buildReturnVoucherXml({
      store,
      ledgerMap,
      note: {
        _id: 'dn1',
        noteNo: 'DN/2026-27/0001',
        noteType: 'debit_note',
        date: new Date('2026-11-26'),
        partyName: 'Cipla Distributors',
        reason: 'Expiry',
        totals: { taxable: 400, cgst: 0, sgst: 0, igst: 48, roundOff: 0, grandTotal: 448 }
      }
    });
    expect(dnXml).toContain('<VOUCHERTYPENAME>Debit Note</VOUCHERTYPENAME>');
    expect(sumXmlAmounts(dnXml)).toBe(0);
  });

  test('buildPaymentReceiptXml balances Receipt, Payment, and Expense vouchers to 0', () => {
    const recXml = buildPaymentReceiptXml({
      store,
      ledgerMap,
      entry: {
        _id: 'v1',
        voucherNo: 'REC/2026-27/0001',
        voucherType: 'Receipt',
        date: new Date('2026-11-26'),
        partyName: 'NEW JALARAM MEDICAL STORE',
        paymentMode: 'cash',
        amount: 2500
      }
    });
    expect(recXml).toContain('<VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME>');
    expect(sumXmlAmounts(recXml)).toBe(0);

    const expXml = buildPaymentReceiptXml({
      store,
      ledgerMap,
      entry: {
        _id: 'v2',
        voucherNo: 'EXP/2026-27/0001',
        voucherType: 'Expense',
        date: new Date('2026-11-26'),
        partyName: 'Transport & Freight',
        ledgerName: 'Transport & Freight',
        paymentMode: 'cash',
        amount: 350
      }
    });
    expect(expXml).toContain('<VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>');
    expect(sumXmlAmounts(expXml)).toBe(0);
  });

  test('cancelled purchase, credit note and receipt are sent as Cancel vouchers by REMOTEID', () => {
    const store = { tallyCompanyName: 'Test Co', state: 'Gujarat' };
    const tally = (id) => ({ remoteId: id, status: 'pending', action: 'Cancel', syncedAt: new Date('2026-06-02') });
    const pur = buildPurchaseVoucherXml({ store, bill: { _id: 'p1', billNo: 'PUR/2026-27/0001', date: '2026-06-01', tally: tally('crm-pur-p1'), cancelReason: 'Duplicate' }, action: 'Cancel' });
    expect(pur).toContain('ACTION="Cancel"');
    expect(pur).toContain('REMOTEID="crm-pur-p1"');
    expect(pur).toContain('<VOUCHERTYPENAME>Purchase</VOUCHERTYPENAME>');
    const cn = buildReturnVoucherXml({ store, note: { _id: 'n1', noteNo: 'CN/2026-27/0001', noteType: 'credit_note', date: '2026-06-01', tally: tally('crm-ret-n1') }, action: 'Cancel' });
    expect(cn).toContain('<VOUCHERTYPENAME>Credit Note</VOUCHERTYPENAME>');
    const rec = buildPaymentReceiptXml({ store, entry: { _id: 'v1', voucherNo: 'REC/2026-27/0001', voucherType: 'Receipt', date: '2026-06-01', tally: tally('crm-vch-v1') }, action: 'Cancel' });
    expect(rec).toContain('<VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME>');
    expect(rec).not.toContain('<AMOUNT>');
  });
});
