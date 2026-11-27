#!/usr/bin/env node
/**
 * Writes a backup of every store to the backup folder right now (also works while the app is closed).
 *
 *   npm run backup
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
const mongoose = require('mongoose');
const { runDailyBackups, BACKUP_DIR } = require('../server/services/backupService');

(async () => {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/store_billing_tally';
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
  const results = await runDailyBackups({ force: true });
  for (const r of results) {
    console.log(r.error ? `✘ ${r.store}: ${r.error}` : `✔ ${r.store}: ${r.file}`);
  }
  console.log(`\nBackup folder: ${BACKUP_DIR}`);
  await mongoose.disconnect();
})().catch(err => {
  console.error('Backup failed:', err.message);
  process.exit(1);
});
