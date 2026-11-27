/**
 * @file server/services/authService.js
 * Email + password accounts: password hashing, sign-in tokens, and what a signed-in user may use.
 */
const crypto = require('crypto');
const { User, Membership, Business, Store } = require('../models');
const { signSession, verifySession } = require('../middleware/rbac');
const { unscoped } = require('../tenant');
const { httpError } = require('../utils/http');

const TOKEN_DAYS = 30;          // "Remember me" (renewed while in use)
const SHORT_HOURS = 12;         // not remembered: ends 12 h after the last use
const superAdmins = () => String(process.env.SUPER_ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}
function checkPassword(password, stored) {
  const [kind, salt, hash] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const got = crypto.scryptSync(String(password || ''), salt, 64);
  const want = Buffer.from(hash, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
function validatePassword(p) {
  if (String(p || '').length < 8) throw httpError(400, 'Password must be at least 8 characters');
}
function validEmail(e) {
  const v = String(e || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || v.length > 120) throw httpError(400, 'Enter a valid email address');
  return v;
}

/** cap: an Owner's login limited to a lower role (quick switch on a shared counter PC). */
/** Sign-in token. opts.short = "Remember me" was off (12 hours instead of 30 days). */
async function issueToken(user, cap = null, capName = '', opts = {}) {
  const short = Boolean(opts.short);
  return signSession({ kind: 'auth', uid: String(user._id), v: user.tokenVersion || 0, ...(cap ? { cap, capName } : {}), ...(short ? { s: 1 } : {}) },
    short ? SHORT_HOURS : TOKEN_DAYS * 24);
}

/** Hours a token lives (used for sliding renewal). */
const tokenLifeHours = (short) => (short ? SHORT_HOURS : TOKEN_DAYS * 24);

/** Reads the Bearer token: returns { user, membership, business, storeIds, superAdmin } or null. */
async function authenticate(header) {
  const token = String(header || '').replace(/^Bearer\s+/i, '');
  const payload = await verifySession(token);
  if (!payload || payload.kind !== 'auth') return null;
  return unscoped(async () => {
    const user = await User.findById(payload.uid);
    if (!user || user.status !== 'active' || (user.tokenVersion || 0) !== payload.v) return null;
    const superAdmin = superAdmins().includes(user.email);
    const membership = await Membership.findOne({ userId: user._id });
    const business = membership ? await Business.findById(membership.businessId) : null;
    let storeIds = [];
    if (business) {
      const all = (await Store.find({ businessId: business._id }).select('_id')).map(s => s._id);
      storeIds = membership.storeIds?.length ? all.filter(id => membership.storeIds.map(String).includes(String(id))) : all;
    }
    return { user, membership, business, storeIds, superAdmin, cap: payload.cap || null, capName: payload.capName || '', short: Boolean(payload.s), exp: payload.exp };
  });
}

/** What the browser needs after sign-in. */
function publicMe(auth) {
  return {
    user: { _id: auth.user._id, email: auth.user.email, name: auth.user.name },
    business: auth.business ? { _id: auth.business._id, name: auth.business.name, status: auth.business.status, plan: auth.business.plan, trialEndsAt: auth.business.trialEndsAt } : null,
    role: auth.membership?.role || null,
    actingRole: auth.membership?.role === 'owner' && auth.cap ? auth.cap : (auth.membership?.role || null),
    actingName: auth.membership?.role === 'owner' && auth.cap ? auth.capName : auth.user.name,
    storeIds: auth.storeIds.map(String),
    superAdmin: auth.superAdmin
  };
}

/**
 * Stores created before accounts existed (or on a local install) have no business.
 * The first business ever created takes them over, so existing data is not lost.
 */
/**
 * Old data (stores made before logins existed) joins the FIRST business — but on a server with
 * SUPER_ADMIN_EMAILS set (the live site) only when that first account is a platform admin,
 * so a stranger who signs up first can never take over existing data.
 */
async function adoptOrphanStores(businessId, email = '') {
  const admins = superAdmins();
  if (admins.length && !admins.includes(String(email).toLowerCase())) return 0;
  return unscoped(async () => {
    if ((await Business.countDocuments()) !== 1) return 0;
    const r = await Store.updateMany({ $or: [{ businessId: null }, { businessId: { $exists: false } }] }, { $set: { businessId } });
    return r.modifiedCount || 0;
  });
}

module.exports = { tokenLifeHours, hashPassword, checkPassword, validatePassword, validEmail, issueToken, authenticate, publicMe, adoptOrphanStores, superAdmins };
