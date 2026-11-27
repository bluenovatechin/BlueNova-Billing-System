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
  dlNumber: { type: String, default: '', trim: true } // e.g. "20 198026, 21 198027"
}, { timestamps: true });

customerSchema.index({ storeId: 1, name: 1 });
customerSchema.index({ storeId: 1, buyerId: 1 });

module.exports = mongoose.model('Customer', customerSchema);
