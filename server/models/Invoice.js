const mongoose = require('mongoose');
const { GST_RATES } = require('../../shared/industry');

const invoiceSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  invoiceNo: { type: String, required: true, index: true }, // e.g. 0043/2026-27
  financialYear: { type: String, required: true }, // e.g. 2026-27
  date: { type: Date, required: true, default: Date.now },
  dueDate: { type: Date }, // e.g. 21 days later
  transporterName: { type: String, default: 'DIRECT', trim: true },
  lrNumber: { type: String, default: '', trim: true },
  lrDate: { type: String, default: '', trim: true },
  invoiceMode: { type: String, enum: ['Credit', 'Cash', 'UPI', 'Card'], default: 'Credit' },
  taxSystem: { type: String, default: 'Auto (Based on GSTIN)', trim: true },

  // Buyer Details
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer' },
  walkIn: { type: Boolean, default: false },
  buyerId: { type: String, default: '', trim: true },
  customerName: { type: String, required: true, trim: true }, // e.g. "DHYAN MEDICAL STORES, MODASA"
  area: { type: String, default: '', trim: true },
  customerPhone: { type: String, default: '', trim: true },
  customerAddress: { type: String, default: '', trim: true },
  customerState: { type: String, default: 'GUJARAT', trim: true },
  customerStateCode: { type: String, default: '24', trim: true },
  customerGstin: { type: String, default: '', uppercase: true, trim: true },
  customerDlNumber: { type: String, default: '', trim: true },
  customerCustomFields: { type: mongoose.Schema.Types.Mixed, default: {} },

  lines: [{
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    name: { type: String, required: true },
    hsn: { type: String, default: '' },
    unit: { type: String, default: 'Nos' },
    mfg: { type: String, default: '' },
    pack: { type: String, default: '' },
    composition: { type: String, default: '' },
    customFields: { type: mongoose.Schema.Types.Mixed, default: {} },
    drugCategory: { type: String, default: '' },
    batchNo: { type: String, default: '' },
    expiryDate: { type: String, default: '' },
    // Exactly which batches qty+free came out of, so edits / cancels / returns put stock back correctly
    batchAllocations: [{ _id: false, batchNo: String, expiryDate: String, qty: Number }],
    variantLabel: { type: String, default: '' }, // e.g. "L / Navy Blue" for Clothing
    serialNo: { type: String, default: '' }, // e.g. IMEI / Serial for Electronics
    warrantyMonths: { type: Number, default: 0 },
    qty: { type: Number, required: true, min: 0.0001 },
    free: { type: Number, default: 0, min: 0 },
    mrp: { type: Number, default: 0 },
    rate: { type: Number, required: true, min: 0 }, // S. Rate
    unitCost: { type: Number, default: 0, min: 0 }, // Snapshot of purchase cost at time of sale
    schemePercent: { type: Number, default: 0, min: 0, max: 100 },
    discountPercent: { type: Number, default: 0, min: 0 },
    discount: { type: Number, default: 0, min: 0 },
    gstRate: { type: Number, required: true, enum: GST_RATES, default: 5 },
    taxInclusive: { type: Boolean, default: false },
    taxable: { type: Number, required: true },
    cgst: { type: Number, default: 0 },
    sgst: { type: Number, default: 0 },
    igst: { type: Number, default: 0 },
    lineTotal: { type: Number, required: true }
  }],

  totals: {
    grossAmount: { type: Number, default: 0 },
    totalDiscount: { type: Number, default: 0 },
    taxable: { type: Number, required: true },
    cgst: { type: Number, default: 0 },
    sgst: { type: Number, default: 0 },
    igst: { type: Number, default: 0 },
    discount: { type: Number, default: 0 },
    totalBeforeRoundOff: { type: Number, required: true },
    roundOff: { type: Number, default: 0 },
    grandTotal: { type: Number, required: true }
  },

  paymentMode: {
    type: String,
    enum: ['cash', 'upi', 'card', 'credit'],
    default: 'credit'
  },
  paidAmount: { type: Number, default: 0, min: 0 },
  // Sum of credit notes (sales returns) raised against this invoice; reduces the customer's balance
  creditedAmount: { type: Number, default: 0, min: 0 },
  // Ledger debited in Tally: cash/bank ledger for fully-paid walk-in sales, otherwise the customer ledger
  tallyPartyLedger: { type: String, default: '' },
  notes: { type: String, default: '', trim: true },
  paymentStatus: {
    type: String,
    enum: ['unpaid', 'partial', 'paid'],
    default: 'unpaid',
    index: true
  },
  isInterState: { type: Boolean, required: true, default: false },

  tally: {
    status: {
      type: String,
      enum: ['pending', 'synced', 'failed', 'skipped'],
      default: 'pending',
      index: true
    },
    action: { type: String, enum: ['Create', 'Alter', 'Cancel'], default: 'Create' },
    error: { type: String, default: '' },
    syncedAt: { type: Date },
    attempts: { type: Number, default: 0 },
    remoteId: { type: String, index: true },
    lastResponse: { type: String, default: '' }
  },
  isCancelled: { type: Boolean, default: false, index: true },
  cancelledAt: { type: Date },
  cancelReason: { type: String, default: '', trim: true },
  createdBy: { type: String, default: '' },
  createdByRole: { type: String, default: 'owner' },
  updatedBy: { type: String, default: '' }
}, { timestamps: true });

invoiceSchema.index({ storeId: 1, financialYear: 1, invoiceNo: 1 }, { unique: true });

module.exports = mongoose.model('Invoice', invoiceSchema);
