const mongoose = require('mongoose');
const { GST_RATES } = require('../../shared/industry');

const productSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  hsn: { type: String, default: '', trim: true },
  sku: { type: String, default: '', trim: true, uppercase: true, index: true },
  barcode: { type: String, default: '', trim: true, index: true },
  status: { type: String, enum: ['active', 'inactive'], default: 'active', index: true },
  name: { type: String, required: true, trim: true },
  // `manufacturer` / `packSize` are canonical; `mfg` / `pack` are legacy aliases kept in sync
  mfg: { type: String, default: '', trim: true },
  manufacturer: { type: String, default: '', trim: true },
  pack: { type: String, default: '', trim: true },
  packSize: { type: String, default: '', trim: true },
  
  // Pricing
  mrp: { type: Number, default: 0, min: 0 }, // e.g. 90.00
  purchaseRate: { type: Number, default: 0, min: 0 }, // e.g. 11.00 — rate on the supplier bill
  // Real cost of one unit: (qty x rate - scheme/discount) / (qty + free), before GST (ITC).
  // Used for profit and stock value; the bill rate above stays for returns and purchase screens.
  netCost: { type: Number, default: 0, min: 0 },
  price: { type: Number, required: true, min: 0 }, // Sale Rate (S. Rate) e.g. 25.00
  saleRate: { type: Number, min: 0 },
  gstRate: { type: Number, required: true, enum: GST_RATES, default: 5 },
  unit: { type: String, required: true, default: 'Nos', trim: true },
  taxInclusive: { type: Boolean, default: false },

  // Batch & Stock (FEFO multi-batch + active summary fields)
  // Goes below zero only when the store enables "Allow Negative Stock Billing"
  currentStock: { type: Number, default: 0 },
  minStock: { type: Number, default: 0, min: 0 },
  batchNo: { type: String, default: '', trim: true, uppercase: true }, // Active/earliest-expiry batch
  expiryDate: { type: String, default: '', trim: true }, // e.g. "04-28" or "2028-04"
  importDate: { type: Date, default: Date.now },
  exportDate: { type: Date },
  batches: [{
    batchNo: { type: String, required: true, trim: true, uppercase: true },
    expiryDate: { type: String, default: '', trim: true },
    importDate: { type: Date, default: Date.now },
    mrp: { type: Number, default: 0, min: 0 },
    purchaseRate: { type: Number, default: 0, min: 0 },
    netCost: { type: Number, default: 0, min: 0 },
    saleRate: { type: Number, default: 0, min: 0 },
    qty: { type: Number, default: 0 }
  }],

  // Expiry / breakage stock: returned-expired or broken goods kept apart from saleable stock
  // (never sold, never counted in currentStock) until it goes back to the company or is written off
  damagedStock: { type: Number, default: 0 },
  damagedBatches: [{
    batchNo: { type: String, required: true, trim: true, uppercase: true },
    expiryDate: { type: String, default: '', trim: true },
    mrp: { type: Number, default: 0, min: 0 },
    purchaseRate: { type: Number, default: 0, min: 0 },
    netCost: { type: Number, default: 0, min: 0 },
    saleRate: { type: Number, default: 0, min: 0 },
    qty: { type: Number, default: 0 }
  }],

  // The store's own extra fields: { "<key>": "value" }
  customFields: { type: mongoose.Schema.Types.Mixed, default: {} },

  // Pharma / Industry specific metadata
  composition: { type: String, default: '', trim: true },
  drugCategory: { type: String, default: '', trim: true },
  rackLocation: { type: String, default: '', trim: true },
  storageCondition: { type: String, default: '', trim: true },
  warrantyMonths: { type: Number, default: 0, min: 0 }, // For Electronics / Hardware

  // Clothing / Apparel / Footwear Variants
  variants: [{
    size: { type: String, default: '', trim: true },
    color: { type: String, default: '', trim: true },
    sku: { type: String, default: '', trim: true, uppercase: true },
    barcode: { type: String, default: '', trim: true },
    mrp: { type: Number, default: 0, min: 0 },
    purchaseRate: { type: Number, default: 0, min: 0 },
    netCost: { type: Number, default: 0, min: 0 },
    saleRate: { type: Number, default: 0, min: 0 },
    qty: { type: Number, default: 0 }
  }]
}, { timestamps: true, optimisticConcurrency: true });

productSchema.pre('validate', function syncAliases() {
  if (!this.manufacturer && this.mfg) this.manufacturer = this.mfg;
  this.mfg = this.manufacturer || '';
  if (!this.packSize && this.pack) this.packSize = this.pack;
  this.pack = this.packSize || '';
  this.saleRate = this.price;
});

productSchema.index({ storeId: 1, name: 1 });
productSchema.index({ storeId: 1, batchNo: 1 });
productSchema.index({ storeId: 1, hsn: 1 });

module.exports = mongoose.model('Product', productSchema);
