const mongoose = require('mongoose');

// Store images (logo, signature, stamp) kept in the database so they travel with backups.
const storeAssetSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  kind: { type: String, enum: ['logo', 'signature', 'stamp'], required: true },
  mime: { type: String, enum: ['image/png', 'image/jpeg', 'image/webp'], required: true },
  base64: { type: String, required: true }
}, { timestamps: true });

storeAssetSchema.index({ storeId: 1, kind: 1 }, { unique: true });

module.exports = mongoose.model('StoreAsset', storeAssetSchema);
