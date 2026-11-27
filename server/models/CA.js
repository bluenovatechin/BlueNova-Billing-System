const mongoose = require('mongoose');

// Accounting Note: A CA (Chartered Accountant) manages one or more client stores.
// The agentToken authenticates the local PC Tally Agent against the server.
const caSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String },
  agentToken: { type: String, required: true, unique: true }, // Hashed token (e.g. SHA-256)
  stores: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Store' }]
}, { timestamps: true, tenantKey: 'stores' });

module.exports = mongoose.model('CA', caSchema);
