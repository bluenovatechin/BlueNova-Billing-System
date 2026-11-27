const mongoose = require('mongoose');

// A user's place in a business: role, and which stores (empty = all stores of the business).
const membershipSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  businessId: { type: mongoose.Schema.Types.ObjectId, ref: 'Business', required: true, index: true },
  role: { type: String, enum: ['owner', 'salesperson', 'ca'], required: true },
  storeIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Store' }]
}, { timestamps: true });

module.exports = mongoose.model('Membership', membershipSchema);
