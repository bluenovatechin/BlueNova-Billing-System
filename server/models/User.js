const mongoose = require('mongoose');

// A person who signs in with email + password.
const userSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  name: { type: String, required: true, trim: true },
  passwordHash: { type: String, required: true },
  status: { type: String, enum: ['active', 'disabled'], default: 'active' },
  // bumped on password change / logout everywhere: older tokens stop working
  tokenVersion: { type: Number, default: 0 },
  resetTokenHash: { type: String, default: '' },
  resetExpires: { type: Date },
  lastLoginAt: { type: Date }
}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);
