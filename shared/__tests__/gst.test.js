const {
  validateGSTIN,
  resolveStateCode,
  getFinancialYear,
  formatInvoiceNumber,
  calculateGstInvoice,
  numberToWordsINR
} = require('../gst');

describe('GST Calculator & Utilities Unit Tests', () => {
  const storeGujarat = {
    name: 'SuperMart Gujarat',
    state: 'Gujarat',
    stateCode: '24',
    gstin: '24AAACC1206D1ZM'
  };

  const customerGujarat = {
    name: 'Ahmedabad Retailer',
    state: 'Gujarat',
    stateCode: '24',
    gstin: '24BBBCD3407E1ZN'
  };

  const customerMaharashtra = {
    name: 'Mumbai Trader',
    state: 'Maharashtra',
    stateCode: '27',
    gstin: '27AABCT1332L1ZV'
  };

  describe('GSTIN Validation & State Resolution', () => {
    test('validates valid 15-character GSTIN', () => {
      const res = validateGSTIN('24AAACC1206D1ZM');
      expect(res.valid).toBe(true);
      expect(res.stateCode).toBe('24');
      expect(res.stateName).toBe('Gujarat');
      expect(res.pan).toBe('AAACC1206D');
    });

    test('rejects invalid GSTIN length or structure', () => {
      expect(validateGSTIN('12345').valid).toBe(false);
      expect(validateGSTIN('99AAACC1206D1ZM').valid).toBe(false); // Unknown state code 99
      expect(validateGSTIN('').valid).toBe(false);
      expect(validateGSTIN(null).valid).toBe(false);
    });

    test('resolves state code by name and code', () => {
      expect(resolveStateCode('Gujarat')).toBe('24');
      expect(resolveStateCode('maharashtra')).toBe('27');
      expect(resolveStateCode('07')).toBe('07'); // Delhi
      expect(resolveStateCode('Unknown')).toBeNull();
    });
  });

  describe('Financial Year & Invoice Numbering', () => {
    test('calculates correct FY for April-December dates', () => {
      expect(getFinancialYear('2026-04-01')).toBe('2026-27');
      expect(getFinancialYear('2026-11-26')).toBe('2026-27');
      expect(getFinancialYear('2026-12-31')).toBe('2026-27');
    });

    test('calculates correct FY for January-March dates (accounting rule)', () => {
      expect(getFinancialYear('2027-01-01')).toBe('2026-27');
      expect(getFinancialYear('2027-03-31')).toBe('2026-27');
      expect(getFinancialYear('2026-02-15')).toBe('2025-26');
    });

    test('formats invoice numbers with prefix and sequence padding', () => {
      expect(formatInvoiceNumber('ST1', '2026-27', 1)).toBe('ST1/2026-27/0001');
      expect(formatInvoiceNumber('INV', '2026-27', 42)).toBe('INV/2026-27/0042');
      expect(formatInvoiceNumber('BL', '2026-27', 9999)).toBe('BL/2026-27/9999');
    });
  });

  describe('Intra-State Supply (CGST + SGST split)', () => {
    test('splits 18% GST into 9% CGST and 9% SGST for same-state B2B', () => {
      const invoice = calculateGstInvoice({
        store: storeGujarat,
        customer: customerGujarat,
        lines: [
          {
            qty: 2,
            rate: 500, // Total = 1000
            discount: 0,
            gstRate: 18,
            taxInclusive: false
          }
        ]
      });

      expect(invoice.isInterState).toBe(false);
      expect(invoice.lines[0].taxable).toBe(1000);
      expect(invoice.lines[0].cgst).toBe(90); // 9% of 1000
      expect(invoice.lines[0].sgst).toBe(90); // 9% of 1000
      expect(invoice.lines[0].igst).toBe(0);
      expect(invoice.lines[0].lineTotal).toBe(1180);

      expect(invoice.totals.taxable).toBe(1000);
      expect(invoice.totals.cgst).toBe(90);
      expect(invoice.totals.sgst).toBe(90);
      expect(invoice.totals.igst).toBe(0);
      expect(invoice.totals.roundOff).toBe(0);
      expect(invoice.totals.grandTotal).toBe(1180);
    });

    test('treats B2C walk-in customer as Intra-State', () => {
      const invoice = calculateGstInvoice({
        store: storeGujarat,
        customer: { walkIn: true },
        lines: [
          {
            qty: 1,
            rate: 200,
            discount: 0,
            gstRate: 5,
            taxInclusive: false
          }
        ]
      });

      expect(invoice.isInterState).toBe(false);
      expect(invoice.totals.taxable).toBe(200);
      expect(invoice.totals.cgst).toBe(5); // 2.5% of 200
      expect(invoice.totals.sgst).toBe(5); // 2.5% of 200
      expect(invoice.totals.igst).toBe(0);
      expect(invoice.totals.grandTotal).toBe(210);
    });
  });

  describe('Inter-State Supply (100% IGST)', () => {
    test('applies full 18% IGST when customer is in different state', () => {
      const invoice = calculateGstInvoice({
        store: storeGujarat,
        customer: customerMaharashtra,
        lines: [
          {
            qty: 5,
            rate: 1000, // 5000
            discount: 200, // Taxable = 4800
            gstRate: 18,
            taxInclusive: false
          }
        ]
      });

      expect(invoice.isInterState).toBe(true);
      expect(invoice.lines[0].taxable).toBe(4800);
      expect(invoice.lines[0].cgst).toBe(0);
      expect(invoice.lines[0].sgst).toBe(0);
      expect(invoice.lines[0].igst).toBe(864); // 18% of 4800
      expect(invoice.totals.grandTotal).toBe(5664);
    });
  });

  describe('Tax-Inclusive (MRP) Line Math', () => {
    test('correctly extracts taxable base from tax-inclusive price', () => {
      // 1 item at 118 inclusive of 18% GST -> base = 100, CGST = 9, SGST = 9
      const invoice = calculateGstInvoice({
        store: storeGujarat,
        customer: customerGujarat,
        lines: [
          {
            qty: 1,
            rate: 118,
            discount: 0,
            gstRate: 18,
            taxInclusive: true
          }
        ]
      });

      expect(invoice.lines[0].taxable).toBe(100);
      expect(invoice.lines[0].cgst).toBe(9);
      expect(invoice.lines[0].sgst).toBe(9);
      expect(invoice.totals.grandTotal).toBe(118);
    });

    test('handles tax-inclusive with quantity and line discount', () => {
      // 2 items at 236 each = 472, discount 200 = 272 net gross.
      // 272 / 1.18 = 230.51 taxable
      // CGST = 230.51 * 0.09 = 20.75
      // SGST = 230.51 * 0.09 = 20.75
      // Total = 230.51 + 41.50 = 272.01
      // Round off = -0.01 -> Grand total = 272.00
      const invoice = calculateGstInvoice({
        store: storeGujarat,
        customer: customerGujarat,
        lines: [
          {
            qty: 2,
            rate: 236,
            discount: 200,
            gstRate: 18,
            taxInclusive: true
          }
        ]
      });

      expect(invoice.lines[0].taxable).toBe(230.51);
      expect(invoice.lines[0].cgst).toBe(20.75);
      expect(invoice.lines[0].sgst).toBe(20.75);
      expect(invoice.totals.totalBeforeRoundOff).toBe(272.01);
      expect(invoice.totals.roundOff).toBe(-0.01);
      expect(invoice.totals.grandTotal).toBe(272);
    });
  });

  describe('Multi-Rate Bill (0%, 5%, 12%, 18%, 28%)', () => {
    test('calculates correct taxable and tax breakups for mixed GST rates', () => {
      const invoice = calculateGstInvoice({
        store: storeGujarat,
        customer: customerGujarat,
        lines: [
          { qty: 1, rate: 100, discount: 0, gstRate: 0, taxInclusive: false },   // Exempt / Nil
          { qty: 2, rate: 50, discount: 0, gstRate: 5, taxInclusive: false },    // 100 @ 5% -> 2.50 + 2.50
          { qty: 1, rate: 200, discount: 0, gstRate: 12, taxInclusive: false },  // 200 @ 12% -> 12 + 12
          { qty: 1, rate: 500, discount: 50, gstRate: 18, taxInclusive: false }, // 450 @ 18% -> 40.50 + 40.50
          { qty: 1, rate: 1000, discount: 0, gstRate: 28, taxInclusive: false }  // 1000 @ 28% -> 140 + 140
        ]
      });

      expect(invoice.totals.taxable).toBe(100 + 100 + 200 + 450 + 1000); // 1850
      expect(invoice.totals.cgst).toBe(0 + 2.50 + 12.00 + 40.50 + 140.00); // 195.00
      expect(invoice.totals.sgst).toBe(0 + 2.50 + 12.00 + 40.50 + 140.00); // 195.00
      expect(invoice.totals.igst).toBe(0);
      expect(invoice.totals.discount).toBe(50);
      expect(invoice.totals.grandTotal).toBe(1850 + 195 + 195); // 2240
      expect(invoice.totals.roundOff).toBe(0);
    });
  });

  describe('Round-off (+ and -)', () => {
    test('handles negative round-off when total ends in .40', () => {
      // Taxable = 100.34, tax = 0 -> 100.34 -> grandTotal = 100, roundOff = -0.34
      const invoice = calculateGstInvoice({
        store: storeGujarat,
        customer: { walkIn: true },
        lines: [
          { qty: 1, rate: 100.34, discount: 0, gstRate: 0, taxInclusive: false }
        ]
      });
      expect(invoice.totals.totalBeforeRoundOff).toBe(100.34);
      expect(invoice.totals.roundOff).toBe(-0.34);
      expect(invoice.totals.grandTotal).toBe(100);
    });

    test('handles positive round-off when total ends in .60', () => {
      // Taxable = 100.60, tax = 0 -> 100.60 -> grandTotal = 101, roundOff = +0.40
      const invoice = calculateGstInvoice({
        store: storeGujarat,
        customer: { walkIn: true },
        lines: [
          { qty: 1, rate: 100.60, discount: 0, gstRate: 0, taxInclusive: false }
        ]
      });
      expect(invoice.totals.totalBeforeRoundOff).toBe(100.60);
      expect(invoice.totals.roundOff).toBe(0.40);
      expect(invoice.totals.grandTotal).toBe(101);
    });
  });

  describe('Number to Words INR', () => {
    test('converts Indian rupees and paise to English words', () => {
      expect(numberToWordsINR(0)).toBe('Zero Rupees Only');
      expect(numberToWordsINR(1180)).toBe('One Thousand One Hundred Eighty Rupees Only');
      expect(numberToWordsINR(25450.75)).toBe('Twenty Five Thousand Four Hundred Fifty Rupees and Seventy Five Paise Only');
      expect(numberToWordsINR(12500000)).toBe('One Crore Twenty Five Lakh Rupees Only');
    });
  });
});
