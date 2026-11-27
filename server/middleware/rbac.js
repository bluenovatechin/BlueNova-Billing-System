/**
 * @file server/middleware/rbac.js
 * Roles, local sessions and PIN security for the offline install.
 *
 * How it works
 * ------------
 * - Roles: owner, salesperson (salesman) and ca (auditor).
 * - "Open mode" (no Owner/CA PIN set on any store): anyone at the PC may pick a role,
 *   exactly like before. The role travels in the `x-user-role` header.
 * - "Locked mode" (at least one PIN set): the server ignores `x-user-role` and only trusts
 *   a signed session token (`x-session` header) that it issued after checking the PIN.
 *   Without a valid token a request is treated as Salesman.
 *
 * Tokens are HMAC-SHA256 signed with a random secret stored in the local database, so they
 * cannot be forged by editing browser storage.
 */
const crypto = require('crypto');
const mongoose = require('mongoose');
const { AuditLog, Store, AppSetting } = require('../models');

const VALID_ROLES = ['owner', 'salesperson', 'ca'];
const SESSION_HOURS = 12;

// ------------------------------------------------------------------ secret

let cachedSecret = process.env.SESSION_SECRET || null;

async function getSecret() {
  if (cachedSecret) return cachedSecret;
  if (mongoose.connection.readyState !== 1) {
    // Unit tests without a DB: a per-process secret is fine
    cachedSecret = crypto.randomBytes(32).toString('hex');
    return cachedSecret;
  }
  let row = await AppSetting.findOne({ key: 'sessionSecret' });
  if (!row) {
    try {
      row = await AppSetting.create({ key: 'sessionSecret', value: crypto.randomBytes(32).toString('hex') });
    } catch {
      row = await AppSetting.findOne({ key: 'sessionSecret' }); // created concurrently
    }
  }
  cachedSecret = row.value;
  return cachedSecret;
}

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function signSession(payload) {
  const secret = await getSecret();
  const body = b64url(JSON.stringify({ ...payload, exp: Date.now() + SESSION_HOURS * 3600 * 1000 }));
  const sig = b64url(crypto.createHmac('sha256', secret).update(body).digest());
  return `${body}.${sig}`;
}

async function verifySession(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const secret = await getSecret();
  const expected = b64url(crypto.createHmac('sha256', secret).update(body).digest());
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    if (!payload.exp || payload.exp < Date.now()) return null;
    if (!VALID_ROLES.includes(payload.role)) return null;
    return payload;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ PINs

/** Salted scrypt hash: "scrypt$<salt>$<hash>" */
function hashPin(pin) {
  if (!pin) return '';
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin).trim(), salt, 32).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

/** Verifies a PIN against a stored hash (also accepts the old unsalted SHA-256 format). */
function checkPin(pin, stored) {
  if (!stored) return true;
  const clean = String(pin || '').trim();
  if (stored.startsWith('scrypt$')) {
    const [, salt, hash] = stored.split('$');
    const test = crypto.scryptSync(clean, salt, 32).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(test), Buffer.from(hash));
  }
  const legacy = crypto.createHash('sha256').update(clean).digest('hex');
  return legacy.length === stored.length && crypto.timingSafeEqual(Buffer.from(legacy), Buffer.from(stored));
}

function isLegacyHash(stored) {
  return Boolean(stored) && !stored.startsWith('scrypt$');
}

// Brute-force protection: 5 wrong PINs lock that store+role for 5 minutes
const failedAttempts = new Map();
const MAX_ATTEMPTS = 5;
const LOCK_MS = 5 * 60 * 1000;

function pinLockStatus(key) {
  const rec = failedAttempts.get(key);
  if (rec && rec.lockedUntil && rec.lockedUntil > Date.now()) {
    return Math.ceil((rec.lockedUntil - Date.now()) / 1000);
  }
  return 0;
}

function registerPinFailure(key) {
  const rec = failedAttempts.get(key) || { count: 0, lockedUntil: 0 };
  if (rec.lockedUntil && rec.lockedUntil <= Date.now()) {
    rec.count = 0;
    rec.lockedUntil = 0;
  }
  rec.count += 1;
  if (rec.count >= MAX_ATTEMPTS) rec.lockedUntil = Date.now() + LOCK_MS;
  failedAttempts.set(key, rec);
  return MAX_ATTEMPTS - rec.count;
}

function clearPinFailures(key) {
  failedAttempts.delete(key);
}

// ------------------------------------------------------------------ lock mode

let lockCache = { value: false, at: 0 };

async function isSecurityEnabled() {
  if (mongoose.connection.readyState !== 1) return false;
  if (Date.now() - lockCache.at < 15000) return lockCache.value;
  const exists = await Store.exists({
    $or: [{ 'rolePins.owner': { $nin: ['', null] } }, { 'rolePins.ca': { $nin: ['', null] } }]
  });
  lockCache = { value: Boolean(exists), at: Date.now() };
  return lockCache.value;
}

function invalidateSecurityCache() {
  lockCache = { value: false, at: 0 };
}

// ------------------------------------------------------------------ middleware

function defaultName(role) {
  return role === 'owner' ? 'Owner' : role === 'ca' ? 'CA / Auditor' : 'Salesman';
}

async function attachActor(req, res, next) {
  try {
    const session = await verifySession(req.headers['x-session']);
    if (session) {
      req.actor = { role: session.role, name: session.name || defaultName(session.role), viaSession: true };
      return next();
    }
    const locked = await isSecurityEnabled();
    if (locked) {
      req.actor = { role: 'salesperson', name: 'Salesman', viaSession: false };
      return next();
    }
    const rawRole = String(req.headers['x-user-role'] || 'owner').toLowerCase();
    const role = VALID_ROLES.includes(rawRole) ? rawRole : 'owner';
    const name = String(req.headers['x-user-name'] || defaultName(role)).slice(0, 80);
    req.actor = { role, name };
    next();
  } catch (err) {
    next(err);
  }
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    const role = req.actor?.role || 'owner';
    if (!allowedRoles.includes(role)) {
      return res.status(403).json({
        error: `Access denied for role '${role}'. Required: ${allowedRoles.join(' or ')}`
      });
    }
    next();
  };
}

function sanitizeProductForRole(productObj, role) {
  if (role !== 'salesperson') return productObj;
  const copy = productObj.toObject ? productObj.toObject() : { ...productObj };
  delete copy.purchaseRate;
  if (Array.isArray(copy.batches)) {
    copy.batches = copy.batches.map(b => {
      const bc = { ...b };
      delete bc.purchaseRate;
      return bc;
    });
  }
  if (Array.isArray(copy.damagedBatches)) {
    copy.damagedBatches = copy.damagedBatches.map(b => {
      const bc = { ...b };
      delete bc.purchaseRate;
      return bc;
    });
  }
  if (Array.isArray(copy.variants)) {
    copy.variants = copy.variants.map(v => {
      const vc = { ...v };
      delete vc.purchaseRate;
      return vc;
    });
  }
  return copy;
}

async function recordAudit({ storeId, actor, action, entityType, entityId, summary }) {
  if (!storeId || mongoose.connection.readyState !== 1) return;
  try {
    await AuditLog.create({
      storeId,
      actorName: actor?.name || 'Owner',
      actorRole: actor?.role || 'owner',
      action,
      entityType: entityType || 'System',
      entityId: entityId ? String(entityId) : '',
      summary
    });
  } catch {
    // Audit logging must never block the business operation
  }
}

module.exports = {
  VALID_ROLES,
  attachActor,
  requireRole,
  sanitizeProductForRole,
  recordAudit,
  signSession,
  verifySession,
  hashPin,
  checkPin,
  isLegacyHash,
  pinLockStatus,
  registerPinFailure,
  clearPinFailures,
  isSecurityEnabled,
  invalidateSecurityCache
};
