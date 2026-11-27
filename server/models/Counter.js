const mongoose = require('mongoose');

// Accounting Note: Under GST Rule 46(b), a consecutive serial number unique for a financial year
// must be maintained for all tax invoices. A Mongo atomic counter guarantees no gaps or duplicates.
const counterSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  financialYear: { type: String, required: true },
  seq: { type: Number, default: 0 }
});

counterSchema.index({ storeId: 1, financialYear: 1 }, { unique: true });

module.exports = mongoose.model('Counter', counterSchema);
