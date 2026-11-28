const mongoose = require('mongoose');

const customerSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  buyerId: { type: String, default: '', trim: true }, // e.g. "A00853" or "A1"
  name: { type: String, required: true, trim: true }, // e.g. "DHYAN MEDICAL STORES, MODASA"
  area: { type: String, default: '', trim: true }, // e.g. "MODASA DEEP AREA"
  phone: { type: String, default: '', trim: true },
  address: { type: String, default: '', trim: true },
  state: { type: String, required: true, trim: true, default: 'GUJARAT' },
  stateCode: { type: String, trim: true, default: '24' },
  gstin: { type: String, trim: true, uppercase: true, default: '' }, // e.g. "24EEHPP3990F1Z8"
  dlNumber: { type: String, default: '', trim: true }, // e.g. "20 198026, 21 198027"
  creditLimit: { type: Number, default: 0, min: 0 }, // 0 = no limit
  creditDays: { type: Number, default: 0, min: 0 }, // default due days for this buyer's credit bills
  // Balance brought over from the old software (what the buyer owed on the day we started)
  openingBalance: { type: Number, default: 0, min: 0 },
  openingPaid: { type: Number, default: 0, min: 0 },
  customFields: { type: mongoose.Schema.Types.Mixed, default: {} }, // the store's own extra fields
  // Customers with bills are never deleted (records must stay for audits); they are made inactive
  status: { type: String, enum: ['active', 'inactive'], default: 'active' }
}, { timestamps: true });

customerSchema.index({ storeId: 1, name: 1 });
customerSchema.index({ storeId: 1, buyerId: 1 });

module.exports = mongoose.model('Customer', customerSchema);
