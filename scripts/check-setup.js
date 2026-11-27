#!/usr/bin/env node
/**
 * Start-up checks used by Start-BlueNova.bat:
 *   - .env exists (created from .env.example on first run)
 *   - MongoDB is reachable
 *   - the screens are built
 * Exit code 0 = ready.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const envPath = path.join(root, '.env');
if (!fs.existsSync(envPath)) {
  fs.copyFileSync(path.join(root, '.env.example'), envPath);
  console.log('Created .env from .env.example');
}
require('dotenv').config({ path: envPath, quiet: true });

(async () => {
  // Is a BlueNova server already running on this port (possibly an old version)?
  const port = Number(process.env.PORT || 5000);
  for (const host of ['127.0.0.1', '[::1]']) {
    try {
      const r = await fetch(`http://${host}:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
      const j = await r.json().catch(() => ({}));
      console.log(`✘ Something is already running on port ${port} (${j.service || 'unknown program'}).`);
      console.log('  Close the other BlueNova server window (or restart the PC), then start again.');
      process.exit(2);
    } catch { /* nothing listening there: good */ }
  }

  let ok = true;
  const mongoose = require('mongoose');
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/store_billing_tally';
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    console.log('✔ MongoDB is running');
    await mongoose.disconnect();
  } catch (err) {
    ok = false;
    console.log('✘ MongoDB is not reachable:', err.message);
    console.log('  Open "Services" (services.msc), find "MongoDB Server" and click Start. Set Startup type = Automatic.');
  }
  if (!fs.existsSync(path.join(root, 'client', 'dist', 'index.html'))) {
    ok = false;
    console.log('✘ App screens are not built. Run:  npm run setup');
  } else {
    console.log('✔ App screens are built');
  }
  process.exit(ok ? 0 : 1);
})();
