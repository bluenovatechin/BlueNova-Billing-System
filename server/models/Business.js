const mongoose = require('mongoose');

// A customer business (tenant). Owns one or more stores; its data is invisible to every other business.
const businessSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  ownerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  status: { type: String, enum: ['active', 'suspended'], default: 'active', index: true },
  plan: { type: String, default: 'trial' },
  trialEndsAt: { type: Date },
  phone: { type: String, default: '' },
  notes: { type: String, default: '' },          // platform admin's private notes (never shown to the business)
  suspendedReason: { type: String, default: '' },
  // What the platform admin changed (who, when, what) — newest last, last 50 kept
  history: [{ _id: false, at: Date, by: String, action: String, note: String }]
}, { timestamps: true });

module.exports = mongoose.model('Business', businessSchema);
