const mongoose = require('mongoose');
const { BUSINESS_TYPES } = require('../../shared/industry');

const storeSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  address: { type: String, default: '', trim: true },
  state: { type: String, required: true, trim: true },
  stateCode: { type: String, required: true, trim: true }, // e.g. "24"
  gstin: { type: String, trim: true, uppercase: true, default: '' },
  panNo: { type: String, trim: true, uppercase: true, default: '' },
  dlNo20B: { type: String, default: '', trim: true },
  dlNo21B: { type: String, default: '', trim: true },
  fssaiNo: { type: String, default: '', trim: true },
  phone: { type: String, default: '', trim: true },
  email: { type: String, default: '', trim: true },
  jurisdiction: { type: String, default: '', trim: true },
  // Printed on invoices (all optional)
  bankName: { type: String, default: '', trim: true },
  bankAccountNo: { type: String, default: '', trim: true },
  bankIfsc: { type: String, default: '', trim: true, uppercase: true },
  bankBranch: { type: String, default: '', trim: true },
  upiId: { type: String, default: '', trim: true },
  pharmacistName: { type: String, default: '', trim: true },
  pharmacistRegNo: { type: String, default: '', trim: true },
  tallyCompanyName: { type: String, required: true, trim: true },
  caId: { type: mongoose.Schema.Types.ObjectId, ref: 'CA' },
  invoicePrefix: { type: String, default: 'INV', uppercase: true, trim: true },
  tallyMode: { 
    type: String, 
    enum: ['item', 'accounting'], 
    default: 'item' 
  },
  businessType: {
    type: String,
    enum: BUSINESS_TYPES,
    default: 'pharma'
  },
  allowNegativeStock: { type: Boolean, default: false },
  printFormat: {
    type: String,
    enum: ['pharma_a4', 'standard_a4', 'thermal_80mm'],
    default: 'pharma_a4'
  },
  logoUrl: { type: String, default: '' }, // Base64 Data URL for offline logo
  themeColor: { type: String, default: '#2563eb' },
  themeMode: { type: String, enum: ['light', 'dark'], default: 'light' },
  invoiceConfig: {
    accentColor: { type: String, default: '#0f172a' },
    headerBgColor: { type: String, default: '#f8fafc' },
    tagline: { type: String, default: '' },
    footerNote: { type: String, default: 'Thank you for your business!' },
    termsText: { type: String, default: 'Goods once sold will not be taken back.' },
    showLogo: { type: Boolean, default: true },
    showGstTable: { type: Boolean, default: true },
    showAmountInWords: { type: Boolean, default: true },
    showSignature: { type: Boolean, default: true },
    showLicenseNumbers: { type: Boolean, default: true }
  },
  rolePins: {
    owner: { type: String, default: '' },
    ca: { type: String, default: '' }
  }
}, { timestamps: true });

module.exports = mongoose.model('Store', storeSchema);
