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
  ledgerName: { type: String, default: '', trim: true }, // For Expense: e.g. "Transport & Freight", "Cold Storage Power"
  paymentMode: {
    type: String,
    enum: ['cash', 'upi', 'card', 'bank', 'cheque'],
    default: 'cash'
  },
  referenceNo: { type: String, default: '', trim: true }, // UTR / Cheque No
  narration: { type: String, default: '', trim: true },
  amount: { type: Number, required: true, min: 0.01 },

  linkedInvoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice' },
  linkedPurchaseId: { type: mongoose.Schema.Types.ObjectId, ref: 'PurchaseBill' },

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

module.exports = mongoose.model('VoucherEntry', voucherEntrySchema);
