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
  const tryConnect = async (ms) => {
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: ms });
      await mongoose.disconnect();
      return true;
    } catch (err) {
      return err;
    }
  };

  let result = await tryConnect(4000);
  // MongoDB installed as a plain folder (not a Windows service): start it ourselves
  const exe = process.env.MONGOD_EXE;
  if (result !== true && exe && fs.existsSync(exe)) {
    const dbPath = process.env.MONGOD_DBPATH || path.join(path.dirname(path.dirname(path.dirname(exe))), 'data');
    const logPath = process.env.MONGOD_LOGPATH || path.join(path.dirname(dbPath), 'log', 'mongod.log');
    fs.mkdirSync(dbPath, { recursive: true });
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    console.log('… Starting MongoDB');
    const { spawn } = require('child_process');
    const child = spawn(exe, ['--dbpath', dbPath, '--logpath', logPath, '--logappend', '--bind_ip', '127.0.0.1', '--port', '27017'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    child.unref();
    for (let i = 0; i < 10 && result !== true; i++) {
      await new Promise(r => setTimeout(r, 1500));
      result = await tryConnect(1500);
    }
  }

  if (result === true) {
    console.log('✔ MongoDB is running');
  } else {
    ok = false;
    console.log('✘ MongoDB is not reachable:', result.message);
    console.log('  If MongoDB is installed as a service: open "Services" (services.msc), start "MongoDB Server", set Startup type = Automatic.');
    console.log('  If MongoDB is a plain folder: set MONGOD_EXE in .env to the full path of mongod.exe.');
  }
  if (!fs.existsSync(path.join(root, 'client', 'dist', 'index.html'))) {
    ok = false;
    console.log('✘ App screens are not built. Run:  npm run setup');
  } else {
    console.log('✔ App screens are built');
  }
  process.exit(ok ? 0 : 1);
})();
