const mongoose = require('mongoose');
const { createInvoice, updateInvoice, retryInvoiceSync } = require('../services/invoiceService');
const { Store, Customer, Invoice, Counter, TallyLedgerMap } = require('../models');

describe('Invoice Service Business Rules & Workflow Tests', () => {
  const mockStoreId = new mongoose.Types.ObjectId();
  const mockCustomerId = new mongoose.Types.ObjectId();

  const mockStore = {
    _id: mockStoreId,
    name: 'Shreeji Electronics',
    state: 'Gujarat',
    stateCode: '24',
    gstin: '24AAACC1206D1ZM',
    invoicePrefix: 'SE',
    tallyCompanyName: 'Shreeji Electronics Gujarat',
    tallyMode: 'item'
  };

  const mockCustomer = {
    _id: mockCustomerId,
    storeId: mockStoreId,
    name: 'Patel Infotech',
    phone: '9898012345',
    address: 'Ashram Road, Ahmedabad',
    state: 'Gujarat',
    stateCode: '24',
    gstin: '24BBBCD3407E1ZN'
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('createInvoice assigns atomic sequential invoice number and formats per financial year', async () => {
    jest.spyOn(Store, 'findById').mockResolvedValue(mockStore);
    jest.spyOn(TallyLedgerMap, 'findOne').mockResolvedValue({ storeId: mockStoreId });
    jest.spyOn(Customer, 'findOne').mockResolvedValue(mockCustomer);
    jest.spyOn(Counter, 'findOneAndUpdate').mockResolvedValue({ seq: 7 });

    const saveSpy = jest.spyOn(Invoice.prototype, 'save').mockImplementation(async function () {
      return this;
    });

    const invoice = await createInvoice({
      storeId: mockStoreId,
      customerId: mockCustomerId,
      date: new Date('2026-06-15'), // FY 2026-27
      lines: [
        {
          name: 'Optical Mouse',
          hsn: '8471',
          qty: 2,
          unit: 'Nos',
          rate: 500,
          discount: 0,
          gstRate: 18,
          taxInclusive: false
        }
      ],
      paymentMode: 'upi'
    });

    expect(invoice.invoiceNo).toBe('SE/2026-27/0007');
    expect(invoice.financialYear).toBe('2026-27');
    expect(invoice.totals.grandTotal).toBe(1180);
    expect(invoice.tally.status).toBe('pending');
    expect(invoice.tally.remoteId).toMatch(/^crm-/);
    expect(saveSpy).toHaveBeenCalledTimes(1);
  });

  test('createInvoice applies IGST for out-of-state customer', async () => {
    const outOfStateCustomer = {
      _id: new mongoose.Types.ObjectId(),
      storeId: mockStoreId,
      name: 'Delhi Distributors',
      state: 'Delhi',
      stateCode: '07',
      gstin: '07AAAAA0000A1Z5'
    };

    jest.spyOn(Store, 'findById').mockResolvedValue(mockStore);
    jest.spyOn(TallyLedgerMap, 'findOne').mockResolvedValue({ storeId: mockStoreId });
    jest.spyOn(Customer, 'findOne').mockResolvedValue(outOfStateCustomer);
    jest.spyOn(Counter, 'findOneAndUpdate').mockResolvedValue({ seq: 1 });
    jest.spyOn(Invoice.prototype, 'save').mockImplementation(async function () {
      return this;
    });

    const invoice = await createInvoice({
      storeId: mockStoreId,
      customerId: outOfStateCustomer._id,
      date: new Date('2026-07-01'),
      lines: [
        {
          name: 'Keyboard',
          hsn: '8471',
          qty: 1,
          rate: 1000,
          discount: 0,
          gstRate: 18,
          taxInclusive: false
        }
      ]
    });

    expect(invoice.isInterState).toBe(true);
    expect(invoice.totals.igst).toBe(180);
    expect(invoice.totals.cgst).toBe(0);
    expect(invoice.totals.sgst).toBe(0);
  });

  test('updateInvoice recalculates GST and resets tally.status to pending for Alter', async () => {
    const existingInvoice = new Invoice({
      _id: new mongoose.Types.ObjectId(),
      storeId: mockStoreId,
      invoiceNo: 'SE/2026-27/0001',
      financialYear: '2026-27',
      customerName: 'Patel Infotech',
      customerState: 'Gujarat',
      customerStateCode: '24',
      lines: [
        {
          name: 'Mouse',
          hsn: '8471',
          qty: 1,
          unit: 'Nos',
          rate: 500,
          discount: 0,
          gstRate: 18,
          taxable: 500,
          cgst: 45,
          sgst: 45,
          igst: 0,
          lineTotal: 590
        }
      ],
      totals: {
        taxable: 500,
        cgst: 45,
        sgst: 45,
        igst: 0,
        discount: 0,
        totalBeforeRoundOff: 590,
        roundOff: 0,
        grandTotal: 590
      },
      tally: {
        status: 'synced', // previously synced to Tally
        syncedAt: new Date()
      }
    });

    jest.spyOn(Invoice, 'findById').mockResolvedValue(existingInvoice);
    jest.spyOn(Store, 'findById').mockResolvedValue(mockStore);
    jest.spyOn(existingInvoice, 'save').mockResolvedValue(existingInvoice);

    // Update with 2 items instead of 1
    const updated = await updateInvoice(existingInvoice._id, {
      lines: [
        {
          name: 'Mouse',
          hsn: '8471',
          qty: 2,
          unit: 'Nos',
          rate: 500,
          discount: 0,
          gstRate: 18,
          taxInclusive: false
        }
      ]
    });

    expect(updated.totals.taxable).toBe(1000);
    expect(updated.totals.grandTotal).toBe(1180);
    // Accounting Rule: When invoice is modified after sync, status reverts to pending
    expect(updated.tally.status).toBe('pending');
    expect(updated.tally.error).toBe('');
  });

  test('retryInvoiceSync resets a failed invoice back to pending', async () => {
    const failedInvoice = new Invoice({
      _id: new mongoose.Types.ObjectId(),
      storeId: mockStoreId,
      invoiceNo: 'SE/2026-27/0002',
      financialYear: '2026-27',
      customerName: 'Walk-in',
      lines: [],
      totals: { taxable: 100, cgst: 0, sgst: 0, igst: 0, discount: 0, totalBeforeRoundOff: 100, roundOff: 0, grandTotal: 100 },
      tally: {
        status: 'failed',
        error: 'Ledger Sales @18% not found in Tally'
      }
    });

    jest.spyOn(Invoice, 'findById').mockResolvedValue(failedInvoice);
    jest.spyOn(failedInvoice, 'save').mockResolvedValue(failedInvoice);

    const retried = await retryInvoiceSync(failedInvoice._id);
    expect(retried.tally.status).toBe('pending');
    expect(retried.tally.error).toBe('');
  });
});
