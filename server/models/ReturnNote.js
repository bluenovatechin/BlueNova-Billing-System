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
  partyType: { type: String, enum: ['customer', 'supplier', ''], default: '' },
  partyId: { type: mongoose.Schema.Types.ObjectId, index: true },
  // How the note's value was adjusted against the party's bills; the rest stays as an advance.
  // Notes made before this existed have no onAccount value.
  allocations: [{
    docType: { type: String, enum: ['opening', 'invoice', 'purchase'], required: true },
    docId: { type: mongoose.Schema.Types.ObjectId },
    docNo: { type: String, default: '' },
    amount: { type: Number, required: true }
  }],
  onAccount: { type: Number },
  reason: {
    type: String,
    enum: ['Expiry', 'Damaged', 'Unsold Return', 'Wrong Item', 'Rate Difference', 'Other'],
    default: 'Expiry'
  },
  isCancelled: { type: Boolean, default: false, index: true },
  cancelledAt: { type: Date },
  cancelReason: { type: String, default: '', trim: true },
  isInterState: { type: Boolean, default: false },

  lines: [{
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    name: { type: String, required: true },
    hsn: { type: String, default: '' },
    batchNo: { type: String, default: '', uppercase: true },
    expiryDate: { type: String, default: '' },
    // saleable = back to / out of normal stock; damaged = the expiry / breakage stock
    bucket: { type: String, enum: ['saleable', 'damaged'], default: 'saleable' },
    rateBasis: { type: String, default: '' }, // e.g. "80% of bill rate" for expiry credit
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
    action: { type: String, enum: ['Create', 'Alter', 'Cancel'], default: 'Create' },
    error: { type: String, default: '' },
    syncedAt: { type: Date },
    attempts: { type: Number, default: 0 },
    remoteId: { type: String, index: true },
    lastResponse: { type: String, default: '' }
  }
}, { timestamps: true });

module.exports = mongoose.model('ReturnNote', returnNoteSchema);
