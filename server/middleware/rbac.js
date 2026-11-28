/**
 * @file server/middleware/rbac.js
 * Sign-in check, roles and business isolation for every API request.
 *
 * How it works
 * ------------
 * - Every /api request (except health, sign-up/sign-in/reset and the Tally agent) needs a sign-in
 *   token: `Authorization: Bearer <token>`. Role headers sent by the browser are NOT trusted.
 * - The role comes from the person's Membership (owner, salesperson, ca); routes check it with requireRole().
 * - The request then runs inside its business's scope (server/tenant.js), so it only sees that business's data.
 * - The old PIN role switch (x-session) is retired; people switch with their own password (/api/auth/switch).
 *
 * Tokens are HMAC-SHA256 signed with SESSION_SECRET (or a random secret stored in the database),
 * so they cannot be forged by editing browser storage.
 */
const crypto = require('crypto');
const mongoose = require('mongoose');
const { AuditLog, Store, AppSetting } = require('../models');
const { runScoped, currentScope } = require('../tenant');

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

async function signSession(payload, hours = SESSION_HOURS) {
  const secret = await getSecret();
  const body = b64url(JSON.stringify({ ...payload, exp: Date.now() + hours * 3600 * 1000 }));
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
    if (payload.kind !== 'auth' && !VALID_ROLES.includes(payload.role)) return null;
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

// Per business: is a role PIN set on any of its stores?
const lockCache = new Map();

async function isSecurityEnabled() {
  if (mongoose.connection.readyState !== 1) return false;
  const key = String(currentScope()?.businessId || 'none');
  const hit = lockCache.get(key);
  if (hit && Date.now() - hit.at < 15000) return hit.value;
  const exists = await Store.exists({
    $or: [{ 'rolePins.owner': { $nin: ['', null] } }, { 'rolePins.ca': { $nin: ['', null] } }]
  });
  lockCache.set(key, { value: Boolean(exists), at: Date.now() });
  return Boolean(exists);
}

function invalidateSecurityCache() {
  lockCache.clear();
}

// ------------------------------------------------------------------ middleware

function defaultName(role) {
  return role === 'owner' ? 'Owner' : role === 'ca' ? 'CA / Auditor' : 'Salesman';
}

// Requests that work without signing in
const OPEN_PATHS = [/^\/api\/health$/, /^\/api\/auth\/(signup|login|forgot|reset|config)$/];

/**
 * Every other request needs a signed-in user (Authorization: Bearer <token>).
 * The user's business decides which stores the request may touch (enforced in the database layer,
 * see server/tenant.js). On a shared counter PC an Owner's login can act as Salesman / CA through
 * the quick PIN switch (x-session); staff logins always keep their own role.
 */
async function attachActor(req, res, next) {
  try {
    const path = req.originalUrl.split('?')[0];
    if (req.method === 'OPTIONS') return next();
    if (OPEN_PATHS.some(rx => rx.test(path))) return next();
    const { authenticate } = require('../services/authService');
    const auth = await authenticate(req.headers.authorization);
    if (!auth) return res.status(401).json({ error: 'Please sign in again.', code: 'AUTH_REQUIRED' });
    if (auth.business && auth.business.status !== 'active' && !auth.superAdmin) {
      return res.status(403).json({ error: 'This business account is suspended. Please contact support.', code: 'SUSPENDED' });
    }
    const base = auth.membership?.role || null;
    const adminArea = path.startsWith('/api/admin');
    if (!base && !(auth.superAdmin && adminArea)) {
      return res.status(403).json({ error: 'Your account is not linked to a business.', code: 'NO_BUSINESS' });
    }
    // An Owner's login switched down on a shared PC carries the lower role inside the token itself
    const capped = base === 'owner' && VALID_ROLES.includes(auth.cap);
    const role = capped ? auth.cap : (base || 'owner');
    const name = (capped && auth.capName) || auth.user.name;
    req.auth = auth;
    // Sliding renewal: while someone keeps working, hand out a fresh token (X-Auth-Token) so
    // they are not signed out in the middle of the day. Renew after 1/12 of the life (1 h or 2.5 days at most 1 day).
    const { tokenLifeHours, issueToken } = require('../services/authService');
    const lifeMs = tokenLifeHours(auth.short) * 3600 * 1000;
    if (auth.exp && lifeMs - (auth.exp - Date.now()) > Math.min(lifeMs / 12, 24 * 3600 * 1000)) {
      res.setHeader('X-Auth-Token', await issueToken(auth.user, auth.cap, auth.capName, { short: auth.short }));
    }
    req.actor = { role, name, userId: auth.user._id, baseRole: base, businessId: auth.business?._id, viaSession: capped };
    // Super Admin sees every business only in the admin area; elsewhere they work in their own business
    runScoped({ storeIds: auth.storeIds, businessId: auth.business?._id, superAdmin: Boolean(auth.superAdmin && adminArea) }, () => next());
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
  delete copy.netCost;
  if (Array.isArray(copy.batches)) {
    copy.batches = copy.batches.map(b => {
      const bc = { ...b };
      delete bc.purchaseRate;
      delete bc.netCost;
      return bc;
    });
  }
  if (Array.isArray(copy.damagedBatches)) {
    copy.damagedBatches = copy.damagedBatches.map(b => {
      const bc = { ...b };
      delete bc.purchaseRate;
      delete bc.netCost;
      return bc;
    });
  }
  if (Array.isArray(copy.variants)) {
    copy.variants = copy.variants.map(v => {
      const vc = { ...v };
      delete vc.purchaseRate;
      delete vc.netCost;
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
