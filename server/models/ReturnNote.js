const mongoose = require('mongoose');
const { GST_RATES } = require('../../shared/industry');

const returnNoteSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  noteNo: { type: String, required: true, index: true }, // CN/2026-27/0001 or DN/2026-27/0001 or EXP/2026-27/0001
  noteType: {
    type: String,
    enum: ['credit_note', 'debit_note', 'expiry_writeoff'],
    required: true
  },
  financialYear: { type: String, required: true },
  date: { type: Date, required: true, default: Date.now },

  partyName: { type: String, required: true, trim: true },
  partyGstin: { type: String, default: '', uppercase: true, trim: true },
  partyState: { type: String, default: '', trim: true },
  originalInvoiceNo: { type: String, default: '', trim: true },
  linkedInvoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', index: true },
  linkedPurchaseId: { type: mongoose.Schema.Types.ObjectId, ref: 'PurchaseBill', index: true },
  reason: {
    type: String,
    enum: ['Expiry', 'Damaged', 'Unsold Return', 'Wrong Item', 'Rate Difference', 'Other'],
    default: 'Expiry'
  },
  isInterState: { type: Boolean, default: false },

  lines: [{
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    name: { type: String, required: true },
    hsn: { type: String, default: '' },
    batchNo: { type: String, default: '', uppercase: true },
    expiryDate: { type: String, default: '' },
    qty: { type: Number, required: true, min: 0.0001 },
    unit: { type: String, default: 'Nos' },
    variantLabel: { type: String, default: '' },
    rate: { type: Number, required: true, min: 0 },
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
    totalBeforeRoundOff: { type: Number, default: 0 },
    roundOff: { type: Number, default: 0 },
    grandTotal: { type: Number, required: true }
  },

  tally: {
    // skipped = nothing to send (internal write-off, or cancelled before it ever reached Tally)
    status: { type: String, enum: ['pending', 'synced', 'failed', 'skipped'], default: 'pending', index: true },
    error: { type: String, default: '' },
    syncedAt: { type: Date },
    attempts: { type: Number, default: 0 },
    remoteId: { type: String, index: true },
    lastResponse: { type: String, default: '' }
  }
}, { timestamps: true });

module.exports = mongoose.model('ReturnNote', returnNoteSchema);
