const mongoose = require('mongoose');

// A customer business (tenant). Owns one or more stores; its data is invisible to every other business.
const businessSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  ownerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  status: { type: String, enum: ['active', 'suspended'], default: 'active', index: true },
  plan: { type: String, default: 'trial' },
  trialEndsAt: { type: Date }
}, { timestamps: true });

module.exports = mongoose.model('Business', businessSchema);
