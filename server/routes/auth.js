// Sign up, sign in, password change / reset, and the signed-in user's profile.
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { User, Business, Membership } = require('../models');
const auth = require('../services/authService');
const { unscoped } = require('../tenant');
const { handle, httpError } = require('../utils/http');
const { recordAudit } = require('../middleware/rbac');
const { sendMail, mailConfigured, appUrl } = require('../services/mailService');

const notifyPasswordChanged = (user) => sendMail({
  to: user.email,
  subject: 'Your BlueNova password was changed',
  text: `Hello ${user.name},\n\nThe password of your BlueNova account (${user.email}) was just changed. All other devices were signed out.\n\nIf this was not you, use "Forgot password?" on the sign-in page at once, or contact your store owner.\n\n${appUrl()}`
});

// ---- simple per-IP limit on sign-in style requests (20 per 15 minutes)
const hits = new Map();
function limit(req) {
  const key = `${req.ip}:${req.path}`;
  const now = Date.now();
  const list = (hits.get(key) || []).filter(t => now - t < 15 * 60 * 1000);
  if (list.length >= 20) throw httpError(429, 'Too many attempts. Please wait 15 minutes and try again.');
  list.push(now);
  hits.set(key, list);
}
const signupOpen = () => String(process.env.ALLOW_SIGNUP || 'true').toLowerCase() !== 'false';
const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

router.get('/config', (req, res) => res.json({ signup: signupOpen(), emailReset: mailConfigured() }));

// POST create a business and its owner account
router.post('/signup', handle(async (req, res) => {
  limit(req);
  if (!signupOpen()) throw httpError(403, 'New sign-ups are closed. Ask the administrator for an account.');
  const email = auth.validEmail(req.body.email);
  const name = String(req.body.name || '').trim().slice(0, 80);
  const businessName = String(req.body.businessName || '').trim().slice(0, 120);
  if (!name) throw httpError(400, 'Enter your name');
  if (!businessName) throw httpError(400, 'Enter your business name');
  auth.validatePassword(req.body.password);
  const result = await unscoped(async () => {
    if (await User.exists({ email })) throw httpError(409, 'An account with this email already exists. Sign in instead.');
    const user = await User.create({ email, name, passwordHash: auth.hashPassword(req.body.password), lastLoginAt: new Date() });
    const business = await Business.create({ name: businessName, ownerUserId: user._id, trialEndsAt: new Date(Date.now() + 14 * 864e5) });
    await Membership.create({ userId: user._id, businessId: business._id, role: 'owner' });
    const adopted = await auth.adoptOrphanStores(business._id, email);
    return { user, adopted };
  });
  sendMail({
    to: result.user.email,
    subject: 'Welcome to BlueNova Billing',
    text: `Hello ${result.user.name},\n\nYour BlueNova account for ${businessName} is ready. Sign in any time at:\n${appUrl()}\n\nEmail: ${result.user.email}\n\nNext: create your store, add your items, and add your staff under Settings → Security & Staff.`
  }); // not awaited: sign-up never waits for email
  res.status(201).json({ token: await auth.issueToken(result.user), adoptedStores: result.adopted });
}));

// POST sign in
router.post('/login', handle(async (req, res) => {
  limit(req);
  const email = String(req.body.email || '').trim().toLowerCase();
  const user = await unscoped(() => User.findOne({ email }));
  if (!user || !auth.checkPassword(req.body.password, user.passwordHash)) throw httpError(401, 'Wrong email or password');
  if (user.status !== 'active') throw httpError(403, 'This account is disabled. Ask your store owner.');
  user.lastLoginAt = new Date();
  await user.save();
  res.json({ token: await auth.issueToken(user, null, '', { short: req.body.remember === false }) });
}));

// GET who am I (needs sign-in)
router.get('/me', handle(async (req, res) => {
  res.json(auth.publicMe(req.auth));
}));

// POST change my password (signs out other devices)
router.post('/change-password', handle(async (req, res) => {
  const user = req.auth.user;
  if (!auth.checkPassword(req.body.currentPassword, user.passwordHash)) throw httpError(400, 'Current password is wrong');
  auth.validatePassword(req.body.newPassword);
  user.passwordHash = auth.hashPassword(req.body.newPassword);
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  await user.save();
  notifyPasswordChanged(user);
  res.json({ token: await auth.issueToken(user, null, '', { short: req.auth.short }) });
}));

// ---------------------------------------------------------------- Switch user (shared counter PC)
// Everyone has their own login. To hand the PC to someone else, they pick their name and type
// THEIR OWN password; the PC is then signed in as them, with their role and stores only.

// GET the people of my business who can sign in on this PC
router.get('/switch-list', handle(async (req, res) => {
  if (!req.actor?.businessId) return res.json([]);
  const list = await unscoped(async () => {
    const ms = await Membership.find({ businessId: req.actor.businessId }).sort({ createdAt: 1 });
    const users = await User.find({ _id: { $in: ms.map(m => m.userId) }, status: 'active' }).select('name email');
    return ms.map(m => {
      const u = users.find(x => String(x._id) === String(m.userId));
      return u ? { userId: u._id, name: u.name, email: u.email, role: m.role, you: String(u._id) === String(req.auth.user._id) } : null;
    }).filter(Boolean);
  });
  res.json(list);
}));

// POST switch to another person of the same business with their password
router.post('/switch', handle(async (req, res) => {
  limit(req);
  if (!req.actor?.businessId) throw httpError(403, 'Your account is not linked to a business.');
  const target = await unscoped(async () => {
    const m = await Membership.findOne({ userId: req.body.userId, businessId: req.actor.businessId });
    const u = m ? await User.findById(m.userId) : null;
    return u && u.status === 'active' ? u : null;
  });
  // Same answer for "not in your team" and "wrong password"
  if (!target || !auth.checkPassword(req.body.password, target.passwordHash)) throw httpError(401, 'Wrong password for this person');
  target.lastLoginAt = new Date();
  await unscoped(() => target.save());
  await recordAudit({ storeId: req.body.storeId || undefined, actor: req.actor, action: 'session.switch', entityType: 'User', entityId: target._id, summary: `${req.auth.user.name} handed the PC to ${target.name}` }).catch(() => {});
  res.json({ token: await auth.issueToken(target, null, '', { short: req.auth.short }) });
}));

// POST sign out on every device
router.post('/logout-all', handle(async (req, res) => {
  req.auth.user.tokenVersion = (req.auth.user.tokenVersion || 0) + 1;
  await req.auth.user.save();
  res.json({ ok: true });
}));

/**
 * Website address for links in emails. APP_URL wins. Without it we use the site that asked
 * (only if it is in CORS_ORIGIN, so nobody can make the link point to their own site),
 * else this server itself (Windows edition serves the screens from the same address).
 */
function linkBase(req) {
  if (appUrl()) return appUrl();
  const allowed = String(process.env.CORS_ORIGIN || '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
  const origin = String(req.get('origin') || '').replace(/\/+$/, '');
  if (origin && allowed.includes(origin)) return origin;
  return `${req.protocol}://${req.get('host')}`;
}

/** Emails a one-hour "set a new password" link. Used by Forgot password and by the Owner for staff. */
async function sendResetEmail(user, req, byName = '') {
  const token = crypto.randomBytes(24).toString('hex');
  user.resetTokenHash = sha(token);
  user.resetExpires = new Date(Date.now() + 60 * 60 * 1000);
  await unscoped(() => user.save());
  const link = `${linkBase(req)}/?reset=${token}`;
  return sendMail({
    to: user.email,
    subject: 'Reset your BlueNova password',
    text: `Hello ${user.name},\n\n${byName ? `${byName} asked BlueNova to send you a link to set a new password.` : 'Someone (hopefully you) asked to reset your BlueNova password.'}\nOpen this link within 1 hour to set a new password:\n${link}\n\nIf you did not expect this, ignore this email; your password stays the same.`
  });
}

// POST forgot password: e-mails a reset link when e-mail is set up (RESEND_API_KEY); same answer either way
router.post('/forgot', handle(async (req, res) => {
  limit(req);
  const email = String(req.body.email || '').trim().toLowerCase();
  const user = await unscoped(() => User.findOne({ email, status: 'active' }));
  if (user) await sendResetEmail(user, req);
  res.json({ ok: true, message: 'If an account exists for that email, a reset link has been sent. Staff can also ask their store owner to reset the password.' });
}));

// POST set a new password with the emailed token
router.post('/reset', handle(async (req, res) => {
  limit(req);
  auth.validatePassword(req.body.password);
  const user = await unscoped(() => User.findOne({ resetTokenHash: sha(req.body.token || ''), resetExpires: { $gt: new Date() } }));
  if (!req.body.token || !user) throw httpError(400, 'This reset link is invalid or has expired. Ask for a new one.');
  user.passwordHash = auth.hashPassword(req.body.password);
  user.resetTokenHash = '';
  user.resetExpires = undefined;
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  await user.save();
  notifyPasswordChanged(user);
  res.json({ token: await auth.issueToken(user) });
}));

module.exports = router;
module.exports.sendResetEmail = sendResetEmail;
