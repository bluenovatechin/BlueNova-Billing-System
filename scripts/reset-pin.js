#!/usr/bin/env node
/**
 * Emergency: removes the Owner and CA PINs of every store on this PC.
 * Only someone with access to this computer's BlueNova folder can run it.
 *
 *   npm run reset-pin
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
const mongoose = require('mongoose');
const { Store, AuditLog } = require('../server/models');

(async () => {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/store_billing_tally';
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
  const stores = await Store.find();
  for (const s of stores) {
    await Store.updateOne({ _id: s._id }, { $set: { 'rolePins.owner': '', 'rolePins.ca': '' } });
    await AuditLog.create({ storeId: s._id, actorName: 'reset-pin script', actorRole: 'owner', action: 'security.pins_reset', entityType: 'Store', entityId: String(s._id), summary: 'PINs removed with the reset-pin script on the server PC' });
    console.log(`PINs removed for: ${s.name}`);
  }
  console.log('\nDone. Restart BlueNova, switch to Owner and set a new PIN in Settings → Security.');
  await mongoose.disconnect();
})().catch(err => {
  console.error('Failed:', err.message);
  process.exit(1);
});
