const mongoose = require('mongoose');

// Small key/value store for install-level settings (e.g. the session signing secret).
const appSettingSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  value: { type: mongoose.Schema.Types.Mixed }
}, { timestamps: true });

module.exports = mongoose.model('AppSetting', appSettingSchema);
