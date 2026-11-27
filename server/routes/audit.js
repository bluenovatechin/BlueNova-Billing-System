const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const { Store, StaffUser, AuditLog } = require('../models');
const {
  requireRole, recordAudit, signSession, hashPin, checkPin, isLegacyHash, pinLockStatus,
  registerPinFailure, clearPinFailures, isSecurityEnabled, invalidateSecurityCache, VALID_ROLES
} = require('../middleware/rbac');
const backup = require('../services/backupService');
const { handle, httpError } = require('../utils/http');
const { unscoped } = require('../tenant');

const PIN_RX = /^\d{4,6}$/;

// GET who am I + whether PIN lock is active
router.get('/session', handle(async (req, res) => {
  res.json({ actor: req.actor, securityEnabled: await isSecurityEnabled() });
}));

/**
 * POST start a session for a role. Owner / CA need their PIN when one is set.
 * Returns a signed token the browser sends as `x-session`.
 */
router.post('/session', handle(async (req, res) => {
  // Retired: every person now has their own login. Use the account menu → Switch user (POST /api/auth/switch).
  if (process.env.ALLOW_PIN_SWITCH !== 'true') {
    throw httpError(410, 'Role PINs were replaced by personal logins. Use the account menu → Switch user; each person types their own password.');
  }
  const { storeId, role, pin } = req.body;
  if (!VALID_ROLES.includes(role)) throw httpError(400, 'Unknown role');
  const name = String(req.body.name || '').trim().slice(0, 80) ||
    (role === 'owner' ? 'Owner' : role === 'ca' ? 'CA / Auditor' : 'Salesman');

  if (role !== 'salesperson') {
    if (!storeId) throw httpError(400, 'storeId is required');
    const store = await Store.findById(storeId);
    if (!store) throw httpError(404, 'Store not found');
    const stored = store.rolePins?.[role] || '';
    if (stored) {
      const key = `${storeId}:${role}`;
      const wait = pinLockStatus(key);
      if (wait) throw httpError(429, `Too many wrong PINs. Try again in ${Math.ceil(wait / 60)} minute(s).`);
      if (!checkPin(pin, stored)) {
        const left = registerPinFailure(key);
        throw httpError(401, left > 0 ? `Wrong PIN. ${left} attempt(s) left.` : 'Wrong PIN. Locked for 5 minutes.');
      }
      clearPinFailures(key);
      if (isLegacyHash(stored)) {
        await Store.updateOne({ _id: storeId }, { $set: { [`rolePins.${role}`]: hashPin(pin) } });
      }
    }
  }

  // Only an Owner's login can switch roles; the new sign-in token carries the role (Owner = no limit)
  if (req.actor?.baseRole !== 'owner') throw httpError(403, 'Only an Owner login can switch roles. Staff sign in with their own account.');
  const { issueToken } = require('../services/authService');
  const token = await issueToken(req.auth.user, role === 'owner' ? null : role, role === 'owner' ? '' : name, { short: req.auth.short });
  await recordAudit({ storeId, actor: { role, name }, action: 'session.start', entityType: 'Session', summary: `${name} signed in as ${role}` });
  res.json({ token, role, name });
}));

// Legacy: verify PIN only
router.post('/verify-pin', handle(async (req, res) => {
  const { storeId, role, pin } = req.body;
  if (!storeId || !role) throw httpError(400, 'storeId and role are required');
  const store = await Store.findById(storeId);
  if (!store) throw httpError(404, 'Store not found');
  const stored = store.rolePins?.[role] || '';
  if (!stored) return res.json({ valid: true, pinRequired: false });
  const key = `${storeId}:${role}`;
  if (pinLockStatus(key)) throw httpError(429, 'Too many wrong PINs. Try again later.');
  if (!checkPin(pin, stored)) {
    registerPinFailure(key);
    throw httpError(401, 'Invalid PIN');
  }
  clearPinFailures(key);
  res.json({ valid: true, pinRequired: true });
}));

// GET whether PIN locks are set for a store (never returns hashes)
router.get('/pin-status', handle(async (req, res) => {
  const { storeId } = req.query;
  if (!storeId) throw httpError(400, 'storeId is required');
  const store = await Store.findById(storeId);
  if (!store) throw httpError(404, 'Store not found');
  res.json({
    hasOwnerPin: Boolean(store.rolePins?.owner),
    hasCaPin: Boolean(store.rolePins?.ca),
    securityEnabled: await isSecurityEnabled()
  });
}));

// POST set / clear PINs (Owner). Fields left undefined are unchanged; "" clears.
router.post('/set-pins', requireRole('owner'), handle(async (req, res) => {
  const { storeId, ownerPin, caPin } = req.body;
  const store = await Store.findById(storeId);
  if (!store) throw httpError(404, 'Store not found');
  const update = {};
  for (const [role, value] of [['owner', ownerPin], ['ca', caPin]]) {
    if (value === undefined || value === null) continue;
    const v = String(value).trim();
    if (v && !PIN_RX.test(v)) throw httpError(400, 'PIN must be 4 to 6 digits');
    update[`rolePins.${role}`] = v ? hashPin(v) : '';
  }
  if (update['rolePins.ca'] && !update['rolePins.owner'] && !store.rolePins?.owner) {
    throw httpError(400, 'Set an Owner PIN first, otherwise anyone could switch to Owner and change the CA PIN');
  }
  await Store.updateOne({ _id: storeId }, { $set: update });
  invalidateSecurityCache();
  await recordAudit({ storeId, actor: req.actor, action: 'security.pins_updated', entityType: 'Store', entityId: storeId, summary: 'Updated Owner/CA PIN settings' });
  res.json({ ok: true, securityEnabled: await isSecurityEnabled() });
}));

// GET staff profiles (names shown in the audit log)
router.get('/users', requireRole('owner'), handle(async (req, res) => {
  const { storeId } = req.query;
  const users = await StaffUser.find(storeId ? { storeId } : {}).select('-pinHash -passwordHash').sort({ createdAt: 1 });
  res.json(users);
}));

router.post('/users', requireRole('owner'), handle(async (req, res) => {
  const { storeId, name, email, phone, role } = req.body;
  if (!String(name || '').trim()) throw httpError(400, 'Staff name is required');
  const user = await StaffUser.create({
    storeId,
    name: String(name).trim(),
    email: email || '',
    phone: phone || '',
    role: VALID_ROLES.includes(role) ? role : 'salesperson'
  });
  await recordAudit({ storeId, actor: req.actor, action: 'user.create', entityType: 'StaffUser', entityId: user._id, summary: `Added ${user.role} profile: ${user.name}` });
  res.status(201).json({ _id: user._id, storeId: user.storeId, name: user.name, role: user.role, phone: user.phone, isActive: user.isActive });
}));

router.delete('/users/:id', requireRole('owner'), handle(async (req, res) => {
  const user = await StaffUser.findByIdAndDelete(req.params.id);
  if (user) await recordAudit({ storeId: user.storeId, actor: req.actor, action: 'user.delete', entityType: 'StaffUser', entityId: user._id, summary: `Removed staff profile ${user.name}` });
  res.json({ ok: true });
}));

// GET audit log entries (Owner & CA)
router.get('/audit-logs', requireRole('owner', 'ca'), handle(async (req, res) => {
  const { storeId } = req.query;
  if (!storeId) throw httpError(400, 'storeId is required');
  const limit = Math.min(Number(req.query.limit) || 300, 2000);
  res.json(await AuditLog.find({ storeId }).sort({ createdAt: -1 }).limit(limit));
}));

// GET app / install info
router.get('/info', requireRole('owner', 'ca'), handle(async (req, res) => {
  res.json({
    database: mongoose.connection.name,
    backupDir: backup.mode() === 'db' ? '' : backup.BACKUP_DIR,
    backupMode: backup.mode(),
    autoBackup: process.env.AUTO_BACKUP !== 'off',
    host: process.env.HOST || '127.0.0.1',
    port: Number(process.env.PORT || 5000)
  });
}));

// GET download a full JSON backup of one store (Owner & CA)
router.get('/backup/export', requireRole('owner', 'ca'), handle(async (req, res) => {
  const { storeId } = req.query;
  if (!storeId) throw httpError(400, 'storeId is required');
  const payload = await backup.exportStore(storeId);
  await recordAudit({ storeId, actor: req.actor, action: 'backup.export', entityType: 'Store', entityId: storeId, summary: `Downloaded backup (${payload.invoices.length} invoices, ${payload.products.length} items)` });
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="bluenova-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  res.send(JSON.stringify(payload));
}));

// GET list of automatic backups on this PC
router.get('/backup/list', requireRole('owner', 'ca'), handle(async (req, res) => {
  const store = await Store.findById(req.query.storeId);
  if (!store) throw httpError(404, 'Store not found');
  res.json(await backup.listBackups(store));
}));

// GET download one automatic backup kept in the database (cloud)
router.get('/backup/saved/:id', requireRole('owner', 'ca'), handle(async (req, res) => {
  const snap = await backup.readBackupSnapshot(req.params.id); // tenant-limited: only this business's stores
  if (!snap) throw httpError(404, 'Backup not found');
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="${snap.name.replace(/[^\w.-]+/g, '-')}"`);
  res.send(snap.json);
}));

// POST write a backup to the backup folder right now
router.post('/backup/run', requireRole('owner'), handle(async (req, res) => {
  const { storeId } = req.body;
  const result = await backup.writeBackupFile(storeId, `manual-${Date.now()}`);
  await recordAudit({ storeId, actor: req.actor, action: 'backup.run', entityType: 'Store', entityId: storeId, summary: `Saved backup to ${result.file}` });
  res.json(result);
}));

// POST restore a backup (Owner). Body parser for this route allows large files (see app.js).
router.post('/backup/restore', requireRole('owner'), handle(async (req, res) => {
  const sid = req.body?.store?._id;
  if (!sid) throw httpError(400, 'This is not a BlueNova backup file');
  const mine = await Store.exists({ _id: sid }); // limited to this business
  const anywhere = await unscoped(() => Store.exists({ _id: sid }));
  if (!mine && anywhere) throw httpError(403, 'This backup belongs to another business and cannot be restored here.');
  req.body.store.businessId = req.actor.businessId; // a restored store always joins this business
  const result = await backup.restoreBackup(req.body);
  invalidateSecurityCache();
  await recordAudit({ storeId: result.storeId, actor: req.actor, action: 'backup.restore', entityType: 'Store', entityId: result.storeId, summary: `Restored backup (${result.restoredProducts} items, ${result.restoredInvoices} invoices)` });
  res.json({ ok: true, ...result });
}));

module.exports = router;
