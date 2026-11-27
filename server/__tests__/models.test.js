const mongoose = require('mongoose');
const {
  Store,
  Customer,
  Product,
  Invoice,
  CA,
  TallyLedgerMap,
  Counter
} = require('../models');

describe('Mongoose Models Schema Validation & Accounting Constraints', () => {
  describe('Store Model', () => {
    test('validates valid Store with default tallyMode and prefix', () => {
      const store = new Store({
        name: 'Apollo Pharmacy',
        address: 'CG Road, Ahmedabad',
        state: 'Gujarat',
        stateCode: '24',
        gstin: '24AAACC1206D1ZM',
        tallyCompanyName: 'Apollo Pharmacy Ltd'
      });
      const err = store.validateSync();
      expect(err).toBeUndefined();
      expect(store.tallyMode).toBe('item'); // Default is item mode
      expect(store.invoicePrefix).toBe('INV'); // Default prefix
    });

    test('rejects store without required fields (name, state, stateCode, tallyCompanyName)', () => {
      const store = new Store({});
      const err = store.validateSync();
      expect(err).toBeDefined();
      expect(err.errors.name).toBeDefined();
      expect(err.errors.state).toBeDefined();
      expect(err.errors.stateCode).toBeDefined();
      expect(err.errors.tallyCompanyName).toBeDefined();
    });

    test('enforces tallyMode enum constraint', () => {
      const store = new Store({
        name: 'Test',
        state: 'Gujarat',
        stateCode: '24',
        tallyCompanyName: 'Test Co',
        tallyMode: 'invalid_mode'
      });
      const err = store.validateSync();
      expect(err).toBeDefined();
      expect(err.errors.tallyMode).toBeDefined();
    });
  });

  describe('Customer Model', () => {
    test('validates customer with GSTIN and state', () => {
      const customer = new Customer({
        storeId: new mongoose.Types.ObjectId(),
        name: 'Rajesh Trading Co',
        phone: '9876543210',
        state: 'Gujarat',
        stateCode: '24',
        gstin: '24BBBCD3407E1ZN'
      });
      const err = customer.validateSync();
      expect(err).toBeUndefined();
    });

    test('allows B2C customer without GSTIN', () => {
      const customer = new Customer({
        storeId: new mongoose.Types.ObjectId(),
        name: 'Walk-in Cash Buyer',
        state: 'Gujarat'
      });
      const err = customer.validateSync();
      expect(err).toBeUndefined();
      expect(customer.gstin).toBe('');
    });
  });

  describe('Product Model', () => {
    test('validates standard product with valid GST rate (18%) and unit', () => {
      const product = new Product({
        storeId: new mongoose.Types.ObjectId(),
        name: 'LED Monitor 24 inch',
        hsn: '8528',
        gstRate: 18,
        unit: 'Nos',
        price: 8500,
        taxInclusive: false
      });
      const err = product.validateSync();
      expect(err).toBeUndefined();
      expect(product.taxInclusive).toBe(false);
    });

    test('rejects a GST rate that is not a valid slab', () => {
      const product = new Product({
        storeId: new mongoose.Types.ObjectId(),
        name: 'Gold Ring',
        hsn: '7113',
        gstRate: 7, // 7% is not a GST slab
        unit: 'Pcs',
        price: 50000
      });
      const err = product.validateSync();
      expect(err).toBeDefined();
      expect(err.errors.gstRate).toBeDefined();
    });
  });

  describe('Invoice Model', () => {
    test('validates invoice with complete lines, totals, and pending Tally sync', () => {
      const invoice = new Invoice({
        storeId: new mongoose.Types.ObjectId(),
        invoiceNo: 'INV/2026-27/0001',
        financialYear: '2026-27',
        customerName: 'Gujarat Traders',
        customerState: 'Gujarat',
        customerStateCode: '24',
        customerGstin: '24AAACC1206D1ZM',
        lines: [
          {
            name: 'Wireless Mouse',
            hsn: '8471',
            qty: 2,
            unit: 'Nos',
            rate: 500,
            discount: 0,
            gstRate: 18,
            taxable: 1000,
            cgst: 90,
            sgst: 90,
            igst: 0,
            lineTotal: 1180
          }
        ],
        totals: {
          taxable: 1000,
          cgst: 90,
          sgst: 90,
          igst: 0,
          discount: 0,
          totalBeforeRoundOff: 1180,
          roundOff: 0,
          grandTotal: 1180
        },
        paymentMode: 'upi',
        isInterState: false,
        tally: {
          status: 'pending',
          remoteId: 'crm-test-123'
        }
      });

      const err = invoice.validateSync();
      expect(err).toBeUndefined();
      expect(invoice.tally.status).toBe('pending');
      expect(invoice.isInterState).toBe(false);
    });
  });

  describe('TallyLedgerMap Model', () => {
    test('initializes default standard Indian accounting ledgers', () => {
      const map = new TallyLedgerMap({
        storeId: new mongoose.Types.ObjectId()
      });
      const err = map.validateSync();
      expect(err).toBeUndefined();
      expect(map.cgstLedger).toBe('CGST');
      expect(map.sgstLedger).toBe('SGST');
      expect(map.igstLedger).toBe('IGST');
      expect(map.roundOffLedger).toBe('Round Off');
      expect(map.discountLedger).toBe('Discount Allowed');
      expect(map.cashLedger).toBe('Cash');
      expect(map.salesLedgers.get('18')).toBe('Sales @18%');
    });
  });

  describe('Counter Model', () => {
    test('stores storeId, financialYear, and seq', () => {
      const counter = new Counter({
        storeId: new mongoose.Types.ObjectId(),
        financialYear: '2026-27',
        seq: 42
      });
      const err = counter.validateSync();
      expect(err).toBeUndefined();
      expect(counter.seq).toBe(42);
    });
  });
});
