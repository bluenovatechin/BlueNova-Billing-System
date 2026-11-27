const mongoose = require('mongoose');

const staffUserSchema = new mongoose.Schema({
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  name: { type: String, required: true, trim: true },
  email: { type: String, trim: true, lowercase: true, default: '' },
  phone: { type: String, trim: true, default: '' },
  role: {
    type: String,
    enum: ['owner', 'salesperson', 'ca'],
    default: 'salesperson',
    required: true
  },
  pinHash: { type: String, default: '' },
  passwordHash: { type: String, default: '' }, // Ready for future cloud JWT login
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

module.exports = mongoose.model('StaffUser', staffUserSchema);
