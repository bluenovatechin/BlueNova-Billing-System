require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
// Bill dates, financial year (1 April) and daily backups follow Indian time even on a cloud server in UTC
// (Render). Without this a bill made at 1 AM IST would get yesterday's date. Override with TZ if ever needed.
process.env.TZ = process.env.TZ || 'Asia/Kolkata';
const mongoose = require('mongoose');
const app = require('./app');
const { scheduleDailyBackups, BACKUP_DIR } = require('./services/backupService');

const PORT = Number(process.env.PORT || 5000);
// 127.0.0.1 = only this PC can open the app. Set HOST=0.0.0.0 in .env to allow other
// billing counters on the shop's local network (then also set Owner/CA PINs).
const HOST = process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1');
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/store_billing_tally';

async function start() {
  try {
    await mongoose.connect(MONGODB_URI, {
      serverSelectionTimeoutMS: 8000,
      maxPoolSize: Number(process.env.MONGO_POOL_SIZE || 25)
    });
  } catch (err) {
    console.error('\nCould not connect to MongoDB:', err.message);
    console.error('Check that the "MongoDB" Windows service is running (services.msc) and MONGODB_URI in .env is correct.\n');
    process.exit(1);
  }
  console.log(`Connected to MongoDB (${mongoose.connection.name})`);

  // Make sure unique indexes exist (invoice numbers etc.)
  await Promise.all(Object.values(mongoose.models).map(m => m.createIndexes().catch(e => console.warn(`Index sync ${m.modelName}: ${e.message}`))));

  const server = app.listen(PORT, HOST, () => {
    console.log(`BlueNova Billing running at http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}`);
    console.log(`Daily backups folder: ${BACKUP_DIR}`);
  });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use. BlueNova may already be running — open http://localhost:${PORT}`);
    } else {
      console.error(err);
    }
    process.exit(1);
  });

  // Run one-time cost backfill non-blocking after boot (skip in multi-instance cloud with SKIP_BOOT_BACKFILL=true)
  if (process.env.SKIP_BOOT_BACKFILL !== 'true') {
    require('./services/costBackfill').backfillNetCost().catch(e => console.warn('Net cost backfill:', e.message));
  }

  // Allow disabling local disk backup cron on multi-instance cloud servers (DISABLE_LOCAL_BACKUP_CRON=true)
  if (process.env.DISABLE_LOCAL_BACKUP_CRON !== 'true') {
    scheduleDailyBackups();
  }

  const shutdown = async () => {
    server.close();
    await mongoose.disconnect().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start();
