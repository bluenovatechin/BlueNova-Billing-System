const mongoose = require('mongoose');
const { GST_RATES } = require('../../shared/industry');

const purchaseBillSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  billNo: { type: String, required: true, index: true }, // Internal ref e.g. PUR/2026-27/0001
  supplierBillNo: { type: String, required: true, trim: true }, // Supplier's invoice number
  financialYear: { type: String, required: true },
  date: { type: Date, required: true, default: Date.now },
  dueDate: { type: Date },

  supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', index: true },
  supplierName: { type: String, required: true, trim: true },
  supplierDlNumber: { type: String, default: '', trim: true },
  supplierGstin: { type: String, default: '', uppercase: true, trim: true },
  supplierState: { type: String, default: '', trim: true },
  supplierPhone: { type: String, default: '', trim: true },
  supplierAddress: { type: String, default: '', trim: true },
  isInterState: { type: Boolean, default: false },

  lines: [{
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    name: { type: String, required: true },
    hsn: { type: String, default: '' },
    batchNo: { type: String, default: '', uppercase: true },
    expiryDate: { type: String, default: '' },
    qty: { type: Number, required: true, min: 0.0001 },
    free: { type: Number, default: 0, min: 0 },
    unit: { type: String, default: 'Nos' },
    variantLabel: { type: String, default: '' },
    mrp: { type: Number, default: 0 },
    rate: { type: Number, required: true, min: 0 }, // Purchase rate
    schemePercent: { type: Number, default: 0 },
    discountPercent: { type: Number, default: 0 },
    saleRate: { type: Number, default: 0 },
    discount: { type: Number, default: 0 },
    gstRate: { type: Number, enum: GST_RATES, default: 5 },
    taxable: { type: Number, required: true },
    cgst: { type: Number, default: 0 },
    sgst: { type: Number, default: 0 },
    igst: { type: Number, default: 0 },
    lineTotal: { type: Number, required: true }
  }],

  totals: {
    taxable: { type: Number, required: true },
    cgst: { type: Number, default: 0 },
    sgst: { type: Number, default: 0 },
    igst: { type: Number, default: 0 },
    discount: { type: Number, default: 0 },
    totalBeforeRoundOff: { type: Number, default: 0 },
    roundOff: { type: Number, default: 0 },
    grandTotal: { type: Number, required: true }
  },

  isCancelled: { type: Boolean, default: false, index: true },
  cancelledAt: { type: Date },
  cancelReason: { type: String, default: '', trim: true },
  paidAmount: { type: Number, default: 0, min: 0 },
  // Sum of debit notes (purchase returns) against this bill; reduces what we owe the supplier
  debitedAmount: { type: Number, default: 0, min: 0 },
  paymentStatus: { type: String, enum: ['unpaid', 'partial', 'paid'], default: 'unpaid' },

  tally: {
    // skipped = nothing to send (internal write-off, or cancelled before it ever reached Tally)
    status: { type: String, enum: ['pending', 'synced', 'failed', 'skipped'], default: 'pending', index: true },
    action: { type: String, enum: ['Create', 'Alter', 'Cancel'], default: 'Create' },
    error: { type: String, default: '' },
    syncedAt: { type: Date },
    attempts: { type: Number, default: 0 },
    remoteId: { type: String, index: true },
    lastResponse: { type: String, default: '' }
  }
}, { timestamps: true });

module.exports = mongoose.model('PurchaseBill', purchaseBillSchema);
