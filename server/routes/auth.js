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
    const adopted = await auth.adoptOrphanStores(business._id);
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
  res.json({ token: await auth.issueToken(user) });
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
  res.json({ token: await auth.issueToken(user) });
}));

// POST sign out on every device
router.post('/logout-all', handle(async (req, res) => {
  req.auth.user.tokenVersion = (req.auth.user.tokenVersion || 0) + 1;
  await req.auth.user.save();
  res.json({ ok: true });
}));

// POST forgot password: e-mails a reset link when e-mail is set up (RESEND_API_KEY); same answer either way
router.post('/forgot', handle(async (req, res) => {
  limit(req);
  const email = String(req.body.email || '').trim().toLowerCase();
  const user = await unscoped(() => User.findOne({ email, status: 'active' }));
  if (user) {
    const token = crypto.randomBytes(24).toString('hex');
    user.resetTokenHash = sha(token);
    user.resetExpires = new Date(Date.now() + 60 * 60 * 1000);
    await user.save();
    const link = `${appUrl()}/?reset=${token}`;
    await sendMail({
      to: user.email,
      subject: 'Reset your BlueNova password',
      text: `Hello ${user.name},\n\nOpen this link within 1 hour to set a new password:\n${link}\n\nIf you did not ask for this, ignore this email; your password stays the same.`
    });
  }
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
