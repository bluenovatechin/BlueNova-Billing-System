const mongoose = require('mongoose');
const { BUSINESS_TYPES } = require('../../shared/industry');

const storeSchema = new mongoose.Schema({
  // The business (tenant) this store belongs to; every user sees only their business's stores
  businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', index: true },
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
  // 'prefix' -> TP/2026-27/0001   |   'seq_fy' -> 0001/2026-27
  invoiceNumberFormat: { type: String, enum: ['prefix', 'seq_fy'], default: 'prefix' },
  tallyMode: { 
    type: String, 
    enum: ['item', 'accounting'], 
    default: 'item'
  },
  // Send real batch numbers and expiry to Tally (only if the CA keeps batch-wise stock in Tally)
  tallySendBatches: { type: Boolean, default: false },
  // A bill / note cancelled before it reached Tally is still created there, marked Cancelled (keeps the number series)
  tallyKeepCancelled: { type: Boolean, default: false },
  // Books locked up to this date (YYYY-MM-DD): nothing dated on or before it can be added, edited or cancelled
  lockDate: { type: String, default: '' },
  businessType: {
    type: String,
    enum: BUSINESS_TYPES,
    default: 'pharma'
  },
  allowNegativeStock: { type: Boolean, default: false },
  // Credit given when a buyer returns EXPIRED / BROKEN goods (goes to expiry stock, not saleable)
  expiryReturnCredit: {
    basis: { type: String, enum: ['bill_rate', 'purchase_rate', 'mrp'], default: 'bill_rate' },
    percent: { type: Number, default: 100, min: 0, max: 100 }
  },
  // What happens when a credit bill takes a buyer over their credit limit
  creditLimitAction: { type: String, enum: ['warn', 'block'], default: 'warn' },
  printFormat: {
    type: String,
    enum: ['pharma_a4', 'standard_a4', 'a5', 'thermal_80mm', 'thermal_58mm'],
    default: 'pharma_a4'
  },
  logoUrl: { type: String, default: '' }, // /api/assets/<store>/logo?v=… (image kept in StoreAsset)
  appName: { type: String, default: '', trim: true }, // shown instead of "BlueNova" in the menu and browser tab
  // Prefix printed on each kind of document (the counters never depend on it)
  docPrefixes: {
    credit_note: { type: String, default: 'CN' },
    debit_note: { type: String, default: 'DN' },
    expiry_writeoff: { type: String, default: 'WO' },
    receipt: { type: String, default: 'REC' },
    payment: { type: String, default: 'PAY' },
    expense: { type: String, default: 'EXP' },
    purchase: { type: String, default: 'PUR' }
  },
  // Defaults for new bills and items (empty = the industry's own default)
  billDefaults: {
    gstRate: { type: Number, default: null },
    unit: { type: String, default: '' },
    dueDays: { type: Number, default: 21, min: 0, max: 365 },
    billMode: { type: String, enum: ['Cash', 'Credit'], default: 'Cash' },
    printCopies: { type: Number, default: 1, min: 1, max: 3 },
    staffMaxDiscountPercent: { type: Number, default: 100, min: 0, max: 100 }
  },
  // WhatsApp messages; {placeholders} are filled in when sending
  messageTemplates: {
    invoice: { type: String, default: '' },
    statement: { type: String, default: '' },
    reminder: { type: String, default: '' }
  },
  // Extra fields the store adds to items / customers: [{ key, label, showOnBill }]
  customFields: {
    items: [{ key: String, label: String, showOnBill: { type: Boolean, default: false }, _id: false }],
    customers: [{ key: String, label: String, showOnBill: { type: Boolean, default: false }, _id: false }]
  },
  // Rename or hide screens: { "<menu id>": { label, hidden } }
  menuConfig: { type: mongoose.Schema.Types.Mixed, default: {} },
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
    showLicenseNumbers: { type: Boolean, default: true },
    showBank: { type: Boolean, default: true },
    showTerms: { type: Boolean, default: true },
    showFooterNote: { type: Boolean, default: true },
    showPharmacist: { type: Boolean, default: true },
    showTime: { type: Boolean, default: true },
    showCustomerSignature: { type: Boolean, default: true },
    titleText: { type: String, default: '' }, // empty = "Tax Invoice" / "Bill of Supply"
    extraFooter: { type: String, default: '' },
    marginMm: { type: Number, default: 8, min: 3, max: 20 },
    copyLabels: {
      original: { type: String, default: 'Original Copy' },
      duplicate: { type: String, default: 'Duplicate Copy' },
      triplicate: { type: String, default: 'Triplicate Copy' }
    },
    printLanguage: { type: String, enum: ['en', 'gu'], default: 'en' },
    dateFormat: { type: String, enum: ['dd/mm/yyyy', 'dd-mm-yyyy', 'dd-mmm-yyyy', 'yyyy-mm-dd'], default: 'dd/mm/yyyy' },
    numberFormat: { type: String, enum: ['indian', 'plain'], default: 'indian' },
    fontFamily: { type: String, default: 'Arial' },
    showUpiQr: { type: Boolean, default: true },
    layoutPreset: { type: String, enum: ['classic', 'modern', 'compact', 'bold'], default: 'classic' },
    fontSize: { type: String, enum: ['compact', 'normal', 'large'], default: 'normal' },
    logoSize: { type: String, enum: ['sm', 'md', 'lg'], default: 'md' },
    logoAlign: { type: String, enum: ['left', 'center', 'right'], default: 'left' },
    showWatermark: { type: Boolean, default: false },
    showPaidStamp: { type: Boolean, default: false },
    showItemCount: { type: Boolean, default: true },
    showMrpSavings: { type: Boolean, default: false },
    thermalCompact: { type: Boolean, default: false },
    nonBillFooterNote: { type: String, default: '' },
    // Title printed on each kind of document (empty = the standard title)
    docTitles: {
      credit_note: { type: String, default: '' },
      debit_note: { type: String, default: '' },
      receipt: { type: String, default: '' },
      payment: { type: String, default: '' },
      purchase: { type: String, default: '' },
      statement: { type: String, default: '' }
    },
    signatureUrl: { type: String, default: '' },
    stampUrl: { type: String, default: '' },
    // Per print layout, per column: { show: 'auto' | 'always' | 'never', label }
    columns: { type: mongoose.Schema.Types.Mixed, default: {} }
  },
  rolePins: {
    owner: { type: String, default: '' },
    ca: { type: String, default: '' }
  }
}, { timestamps: true, tenantKey: '_id' });

module.exports = mongoose.model('Store', storeSchema);
