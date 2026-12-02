const mongoose = require('mongoose');
const { attachActor, requireRole, sanitizeProductForRole } = require('../middleware/rbac');
const { createInvoice } = require('../services/invoiceService');
const { Store, Customer, Product, Invoice, Counter, TallyLedgerMap, StockTransaction } = require('../models');

describe('RBAC Permissions, Negative-Stock Guard & Partial Payment Tests', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('attachActor & requireRole enforce role access and block salesperson from owner/ca routes', async () => {
    // A role header alone is no longer trusted: without a sign-in token the request is refused
    const req = { method: 'GET', originalUrl: '/api/products', headers: { 'x-user-role': 'owner', 'x-user-name': 'Ramesh' } };
    const res = {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(data) { this.body = data; return this; }
    };
    const next = jest.fn();

    await attachActor(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
    expect(res.body.code).toBe('AUTH_REQUIRED');

    // A signed-in salesman is kept out of owner / CA routes
    req.actor = { role: 'salesperson', name: 'Ramesh' };
    res.statusCode = 200;

    const guard = requireRole('owner', 'ca');
    const next2 = jest.fn();
    guard(req, res, next2);
    expect(next2).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
    expect(res.body.error).toContain('Access denied');
  });

  test('sanitizeProductForRole strips purchaseRate for salesperson but preserves for owner/ca', () => {
    const prod = { name: 'Dolo 650', price: 34, purchaseRate: 18, batches: [{ batchNo: 'B1', purchaseRate: 18, qty: 10 }] };
    const forSales = sanitizeProductForRole(prod, 'salesperson');
    expect(forSales.purchaseRate).toBeUndefined();
    expect(forSales.batches[0].purchaseRate).toBeUndefined();

    const forOwner = sanitizeProductForRole(prod, 'owner');
    expect(forOwner.purchaseRate).toBe(18);
  });

  test('createInvoice blocks overselling when allowNegativeStock is false', async () => {
    const storeId = new mongoose.Types.ObjectId();
    const productId = new mongoose.Types.ObjectId();

    jest.spyOn(Store, 'findById').mockResolvedValue({
      _id: storeId,
      name: 'BlueNova Grocery',
      state: 'Gujarat',
      stateCode: '24',
      invoicePrefix: 'BG',
      allowNegativeStock: false
    });
    jest.spyOn(TallyLedgerMap, 'findOne').mockResolvedValue({ storeId });
    jest.spyOn(Counter, 'findOneAndUpdate').mockResolvedValue({ seq: 1 });
    jest.spyOn(Product, 'findById').mockResolvedValue({
      _id: productId,
      name: 'Basmati Rice 5kg',
      currentStock: 3,
      price: 450
    });

    await expect(createInvoice({
      storeId,
      walkIn: true,
      lines: [{ productId, name: 'Basmati Rice 5kg', hsn: '1006', qty: 5, rate: 450, gstRate: 5 }]
    })).rejects.toThrow(/Insufficient stock/);
  });

  test('createInvoice supports partial payment at checkout and marks paymentStatus partial', async () => {
    const storeId = new mongoose.Types.ObjectId();
    jest.spyOn(Store, 'findById').mockResolvedValue({
      _id: storeId,
      name: 'BlueNova Apparel',
      state: 'Gujarat',
      stateCode: '24',
      invoicePrefix: 'BA',
      businessType: 'apparel'
    });
    jest.spyOn(TallyLedgerMap, 'findOne').mockResolvedValue({ storeId });
    jest.spyOn(Counter, 'findOneAndUpdate').mockResolvedValue({ seq: 2 });
    jest.spyOn(Invoice.prototype, 'save').mockImplementation(async function () { return this; });

    const inv = await createInvoice({
      storeId,
      walkIn: true,
      invoiceMode: 'Credit',
      paidNow: 400,
      lines: [{ name: 'Cotton Shirt', variantLabel: 'L / Blue', hsn: '6205', qty: 1, rate: 1000, gstRate: 5 }]
    });

    expect(inv.totals.grandTotal).toBe(1050);
    expect(inv.paidAmount).toBe(400);
    expect(inv.paymentStatus).toBe('partial');
  });

  test('createInvoice enforces staffMaxDiscountPercent for salesperson and snapshots unitCost', async () => {
    const storeId = new mongoose.Types.ObjectId();
    const productId = new mongoose.Types.ObjectId();

    jest.spyOn(Store, 'findById').mockResolvedValue({
      _id: storeId,
      name: 'BlueNova Store',
      state: 'Gujarat',
      stateCode: '24',
      invoicePrefix: 'BN',
      allowNegativeStock: true,
      billDefaults: { staffMaxDiscountPercent: 5 }
    });
    jest.spyOn(TallyLedgerMap, 'findOne').mockResolvedValue({ storeId });
    jest.spyOn(Counter, 'findOneAndUpdate').mockResolvedValue({ seq: 3 });
    jest.spyOn(Product, 'findById').mockResolvedValue({
      _id: productId,
      name: 'Dolo 650',
      currentStock: 100,
      price: 34,
      purchaseRate: 19.5,
      batches: []
    });
    jest.spyOn(Product.prototype, 'save').mockImplementation(async function () { return this; });
    jest.spyOn(Product, 'findByIdAndUpdate').mockResolvedValue({});
    jest.spyOn(StockTransaction, 'insertMany').mockResolvedValue([]);
    jest.spyOn(Invoice.prototype, 'save').mockImplementation(async function () { return this; });

    // Salesperson giving 10% (> 5% cap) is blocked
    await expect(createInvoice({
      storeId,
      walkIn: true,
      _actor: { role: 'salesperson', name: 'Ramesh' },
      lines: [{ productId, name: 'Dolo 650', hsn: '3004', qty: 1, rate: 100, discountPercent: 10, gstRate: 12 }]
    })).rejects.toThrow(/staff limit/i);

    // Owner giving 10% succeeds and snapshots unitCost = 19.5
    const inv = await createInvoice({
      storeId,
      walkIn: true,
      _actor: { role: 'owner', name: 'Owner' },
      lines: [{ productId, name: 'Dolo 650', hsn: '3004', qty: 1, rate: 100, discountPercent: 10, gstRate: 12 }]
    });
    expect(inv.lines[0].unitCost).toBe(19.5);
    expect(inv.createdByRole).toBe('owner');
  });
});
