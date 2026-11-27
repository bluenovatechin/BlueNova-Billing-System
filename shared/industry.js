/**
 * @file shared/industry.js
 * Server-side access to the industry profiles (shared/industryProfiles.json).
 * The React client imports the same JSON file, so both sides always agree on
 * which fields, defaults and reports apply to a store's business type.
 */
const data = require('./industryProfiles.json');

const BUSINESS_TYPES = Object.keys(data.profiles);
const GST_RATES = data.gstRates;

function getProfile(businessType) {
  return data.profiles[businessType] || data.profiles.general;
}

module.exports = {
  BUSINESS_TYPES,
  GST_RATES,
  getProfile,
  profiles: data.profiles
};
