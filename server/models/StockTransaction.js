const mongoose = require('mongoose');

const STOCK_TX_TYPES = [
  'Opening Stock', 'Sales Invoice', 'Invoice Edited', 'Invoice Cancelled',
  'Purchase Inward', 'Sales Return', 'Purchase/Expiry Return', 'Expiry Write-Off',
  'Stock Adjustment',
  // legacy values kept so records created by older versions still validate
  'Purchase Entry', 'Manual Adjustment', 'Return'
];

const stockTransactionSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
  date: { type: Date, default: Date.now, index: true },
  medicineName: { type: String, required: true }, // item name (field name kept for backward compatibility)
  batchNo: { type: String, default: '' },
  variantLabel: { type: String, default: '' },
  type: { type: String, enum: STOCK_TX_TYPES, default: 'Sales Invoice' },
  reference: { type: String, default: '' }, // e.g. invoice / bill / note number
  qtyChange: { type: Number, required: true }, // negative = out, positive = in
  balance: { type: Number, required: true }, // product stock right after this movement
  note: { type: String, default: '' },
  actorName: { type: String, default: '' }
}, { timestamps: true });

stockTransactionSchema.index({ storeId: 1, date: -1 });
stockTransactionSchema.index({ storeId: 1, productId: 1, date: 1 });

const StockTransaction = mongoose.model('StockTransaction', stockTransactionSchema);
StockTransaction.TYPES = STOCK_TX_TYPES;
module.exports = StockTransaction;
