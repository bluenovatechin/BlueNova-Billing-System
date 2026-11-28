const mongoose = require('mongoose');

const voucherEntrySchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  voucherNo: { type: String, required: true, index: true }, // REC/2026-27/0001, PAY/..., EXP/...
  voucherType: {
    type: String,
    enum: ['Receipt', 'Payment', 'Expense'],
    required: true
  },
  financialYear: { type: String, required: true },
  date: { type: Date, required: true, default: Date.now },

  partyName: { type: String, required: true, trim: true }, // Customer / Supplier / Expense Ledger
  partyId: { type: mongoose.Schema.Types.ObjectId },
  partyType: { type: String, enum: ['customer', 'supplier', ''], default: '' },
  // Lump-sum receipt / payment: how it was spread over the party's oldest bills
  allocations: [{
    docType: { type: String, enum: ['opening', 'invoice', 'purchase'], required: true },
    docId: { type: mongoose.Schema.Types.ObjectId },
    docNo: { type: String, default: '' },
    amount: { type: Number, required: true }
  }],
  onAccount: { type: Number, default: 0 }, // part not yet adjusted against any bill (advance)
  linkedDocNo: { type: String, default: '' }, // bill no. this money was taken with (Tally bill reference)
  ledgerName: { type: String, default: '', trim: true }, // For Expense: e.g. "Transport & Freight", "Cold Storage Power"
  paymentMode: {
    type: String,
    enum: ['cash', 'upi', 'card', 'bank', 'cheque'],
    default: 'cash'
  },
  referenceNo: { type: String, default: '', trim: true }, // UTR / Cheque No
  narration: { type: String, default: '', trim: true },
  amount: { type: Number, required: true, min: 0.01 },

  isCancelled: { type: Boolean, default: false, index: true },
  cancelledAt: { type: Date },
  cancelReason: { type: String, default: '', trim: true },
  linkedInvoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice' },
  linkedPurchaseId: { type: mongoose.Schema.Types.ObjectId, ref: 'PurchaseBill' },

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

module.exports = mongoose.model('VoucherEntry', voucherEntrySchema);
