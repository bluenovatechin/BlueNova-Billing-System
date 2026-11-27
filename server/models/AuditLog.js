const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  actorName: { type: String, default: 'Owner', trim: true },
  actorRole: { type: String, default: 'owner', trim: true },
  action: { type: String, required: true, trim: true }, // e.g. invoice.create, stock.adjust, pin.update
  entityType: { type: String, default: 'System', trim: true },
  entityId: { type: String, default: '' },
  summary: { type: String, required: true, trim: true }
}, { timestamps: true });

auditLogSchema.index({ storeId: 1, createdAt: -1 });

module.exports = mongoose.model('AuditLog', auditLogSchema);
