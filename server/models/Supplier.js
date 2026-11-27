const mongoose = require('mongoose');

// Companies / distributors the store buys from (pharma: their drug licence must be on record).
const supplierSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  supplierCode: { type: String, default: '', trim: true },
  name: { type: String, required: true, trim: true },
  contactPerson: { type: String, default: '', trim: true },
  phone: { type: String, default: '', trim: true },
  email: { type: String, default: '', trim: true },
  address: { type: String, default: '', trim: true },
  state: { type: String, default: '', trim: true },
  stateCode: { type: String, default: '', trim: true },
  gstin: { type: String, default: '', trim: true, uppercase: true },
  dlNumber: { type: String, default: '', trim: true },
  fssaiNo: { type: String, default: '', trim: true },
  paymentTermsDays: { type: Number, default: 30, min: 0 },
  // Balance brought over from the old software (what we owed this supplier on the day we started)
  openingBalance: { type: Number, default: 0, min: 0 },
  openingPaid: { type: Number, default: 0, min: 0 },
  status: { type: String, enum: ['active', 'inactive'], default: 'active' }
}, { timestamps: true });

supplierSchema.index({ storeId: 1, name: 1 });

module.exports = mongoose.model('Supplier', supplierSchema);
