const mongoose = require('mongoose');

// A compressed daily backup of one store kept INSIDE the database.
// Used on cloud servers (Render) whose disk is wiped on every restart; the Windows edition writes files instead.
const backupSnapshotSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  name: { type: String, required: true },
  day: { type: String, required: true },          // YYYY-MM-DD (Indian time)
  label: { type: String, default: '' },           // '' = automatic daily, 'manual-…'
  bytes: { type: Number, default: 0 },            // size before compression
  invoices: { type: Number, default: 0 },
  products: { type: Number, default: 0 },
  data: { type: Buffer, required: true }          // gzip of the backup JSON
}, { timestamps: true });

backupSnapshotSchema.index({ storeId: 1, createdAt: -1 });

module.exports = mongoose.model('BackupSnapshot', backupSnapshotSchema);
