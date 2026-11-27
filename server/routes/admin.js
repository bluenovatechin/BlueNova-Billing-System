// Platform Super Admin (emails in SUPER_ADMIN_EMAILS) — the BlueNova company, not a store owner.
// Sees every business, its owner and team, and can suspend / re-activate, change plan or trial,
// send the owner a password-reset link, and open a new business when public sign-up is closed.
// Store owners never reach any of this: every route below refuses anyone who is not a Super Admin.
const express = require('express');
const router = express.Router();
const { Business, Membership, User, Store, Invoice } = require('../models');
const auth = require('../services/authService');
const { handle, httpError } = require('../utils/http');
const { sendMail, provider, appUrl } = require('../services/mailService');

router.use((req, res, next) => (req.auth?.superAdmin ? next() : res.status(403).json({ error: 'Only the platform administrator can open this' })));

const PLANS = ['trial', 'basic', 'standard', 'pro', 'enterprise'];
const by = (req) => `${req.auth.user.name} <${req.auth.user.email}>`;
function logOn(b, req, action, note = '') {
  b.history = [...(b.history || []), { at: new Date(), by: by(req), action, note: String(note).slice(0, 300) }].slice(-50);
}
async function findBusiness(id) {
  const b = await Business.findById(id);
  if (!b) throw httpError(404, 'Business not found');
  return b;
}

// GET every business with owner, team, stores, activity
router.get('/businesses', handle(async (req, res) => {
  const list = await Business.find().sort({ createdAt: -1 }).limit(2000);
  const ids = list.map(b => b._id);
  const [members, stores] = await Promise.all([
    Membership.find({ businessId: { $in: ids } }),
    Store.find({ businessId: { $in: ids } }).select('_id businessId name gstin state phone businessType')
  ]);
  const users = await User.find({ _id: { $in: members.map(m => m.userId) } }).select('email name status lastLoginAt');
  const since = new Date(Date.now() - 30 * 864e5);
  const storeIds = stores.map(s => s._id);
  const [bills30, billsAll] = await Promise.all([
    Invoice.aggregate([{ $match: { storeId: { $in: storeIds }, date: { $gte: since }, isCancelled: { $ne: true } } }, { $group: { _id: '$storeId', n: { $sum: 1 }, amt: { $sum: '$totals.grandTotal' } } }]),
    Invoice.aggregate([{ $match: { storeId: { $in: storeIds } } }, { $group: { _id: '$storeId', n: { $sum: 1 } } }])
  ]);
  const sumFor = (rows, st, key) => rows.filter(x => st.some(s => String(s._id) === String(x._id))).reduce((a, x) => a + (x[key] || 0), 0);
  res.json(list.map(b => {
    const st = stores.filter(s => String(s.businessId) === String(b._id));
    const ms = members.filter(m => String(m.businessId) === String(b._id));
    const team = ms.map(m => ({ m, u: users.find(u => String(u._id) === String(m.userId)) })).filter(x => x.u);
    const owner = users.find(u => String(u._id) === String(b.ownerUserId));
    const lastActive = team.reduce((max, x) => (x.u.lastLoginAt && (!max || x.u.lastLoginAt > max) ? x.u.lastLoginAt : max), null);
    return {
      _id: b._id, name: b.name, status: b.status, suspendedReason: b.suspendedReason || '', plan: b.plan, trialEndsAt: b.trialEndsAt,
      createdAt: b.createdAt, phone: b.phone || st.find(s => s.phone)?.phone || '', notes: b.notes || '',
      ownerName: owner?.name || '', ownerEmail: owner?.email || '',
      users: team.length,
      roles: { owner: team.filter(x => x.m.role === 'owner').length, salesperson: team.filter(x => x.m.role === 'salesperson').length, ca: team.filter(x => x.m.role === 'ca').length },
      stores: st.map(s => ({ _id: s._id, name: s.name, gstin: s.gstin, state: s.state, type: s.businessType })),
      bills30d: sumFor(bills30, st, 'n'), sales30d: Math.round(sumFor(bills30, st, 'amt')), billsTotal: sumFor(billsAll, st, 'n'),
      lastActive
    };
  }));
}));

// GET one business's team and history
router.get('/businesses/:id', handle(async (req, res) => {
  const b = await findBusiness(req.params.id);
  const ms = await Membership.find({ businessId: b._id }).sort({ createdAt: 1 });
  const users = await User.find({ _id: { $in: ms.map(m => m.userId) } }).select('email name status lastLoginAt createdAt');
  res.json({
    _id: b._id, name: b.name, history: (b.history || []).slice().reverse(),
    team: ms.map(m => {
      const u = users.find(x => String(x._id) === String(m.userId));
      return u && { name: u.name, email: u.email, role: m.role, status: u.status, lastLoginAt: u.lastLoginAt, since: u.createdAt, mainOwner: String(u._id) === String(b.ownerUserId) };
    }).filter(Boolean)
  });
}));

// POST suspend / re-activate (suspended = nobody of that business can sign in or use the API)
router.post('/businesses/:id/status', handle(async (req, res) => {
  const b = await findBusiness(req.params.id);
  const status = req.body.status === 'suspended' ? 'suspended' : 'active';
  b.status = status;
  b.suspendedReason = status === 'suspended' ? String(req.body.reason || '').slice(0, 300) : '';
  logOn(b, req, status === 'suspended' ? 'Suspended' : 'Re-activated', req.body.reason);
  await b.save();
  res.json({ ok: true, status: b.status });
}));

// POST change plan / trial end / notes
router.post('/businesses/:id/plan', handle(async (req, res) => {
  const b = await findBusiness(req.params.id);
  const changes = [];
  if (req.body.plan !== undefined) {
    if (!PLANS.includes(req.body.plan)) throw httpError(400, `Plan must be one of: ${PLANS.join(', ')}`);
    if (b.plan !== req.body.plan) changes.push(`plan ${b.plan} → ${req.body.plan}`);
    b.plan = req.body.plan;
  }
  if (req.body.extendTrialDays) {
    const days = Math.max(1, Math.min(365, Number(req.body.extendTrialDays) || 0));
    const from = b.trialEndsAt && b.trialEndsAt > new Date() ? b.trialEndsAt : new Date();
    b.trialEndsAt = new Date(from.getTime() + days * 864e5);
    changes.push(`trial +${days} days (to ${b.trialEndsAt.toISOString().slice(0, 10)})`);
  }
  if (req.body.notes !== undefined) { b.notes = String(req.body.notes).slice(0, 1000); changes.push('notes updated'); }
  if (req.body.phone !== undefined) { b.phone = String(req.body.phone).slice(0, 30); changes.push('phone updated'); }
  logOn(b, req, 'Account changed', changes.join('; '));
  await b.save();
  res.json({ ok: true, plan: b.plan, trialEndsAt: b.trialEndsAt });
}));

// POST email the main owner a link to set a new password
router.post('/businesses/:id/owner-reset', handle(async (req, res) => {
  const b = await findBusiness(req.params.id);
  const owner = b.ownerUserId ? await User.findById(b.ownerUserId) : null;
  if (!owner) throw httpError(400, 'This business has no owner login');
  const r = await require('./auth').sendResetEmail(owner, req, 'BlueNova support');
  if (!r.ok) throw httpError(503, `The email could not be sent: ${r.error}`);
  logOn(b, req, 'Owner reset link sent', owner.email);
  await b.save();
  res.json({ ok: true, email: owner.email });
}));

// POST open a new business with its owner login (works even when public sign-up is closed)
router.post('/businesses', handle(async (req, res) => {
  const email = auth.validEmail(req.body.email);
  const ownerName = String(req.body.ownerName || '').trim().slice(0, 80);
  const name = String(req.body.businessName || '').trim().slice(0, 120);
  if (!ownerName || !name) throw httpError(400, 'Enter the business name and the owner name');
  auth.validatePassword(req.body.password);
  if (await User.exists({ email })) throw httpError(409, 'This email already has an account');
  const plan = PLANS.includes(req.body.plan) ? req.body.plan : 'trial';
  const user = await User.create({ email, name: ownerName, passwordHash: auth.hashPassword(req.body.password) });
  const b = new Business({ name, ownerUserId: user._id, plan, phone: String(req.body.phone || '').slice(0, 30), trialEndsAt: new Date(Date.now() + (Number(req.body.trialDays) || 14) * 864e5) });
  logOn(b, req, 'Created by platform admin', `${ownerName} <${email}>`);
  await b.save();
  await Membership.create({ userId: user._id, businessId: b._id, role: 'owner' });
  sendMail({
    to: email,
    subject: 'Your BlueNova Billing account is ready',
    text: `Hello ${ownerName},\n\nYour BlueNova account for ${name} is ready.\nSign in at: ${appUrl()}\nEmail: ${email}\nPassword: the one we gave you. Please change it after signing in (account menu → Change password).\n\nNext: create your store, add your items and add your staff under Settings → Security & Staff.`
  });
  res.status(201).json({ ok: true, _id: b._id });
}));

// POST send a test email to check the email setup (shows the exact error if it fails)
router.post('/test-email', handle(async (req, res) => {
  const to = String(req.body.to || req.auth.user.email).trim();
  const r = await sendMail({
    to,
    subject: 'BlueNova test email',
    text: `This is a test from BlueNova Billing.\nIf you can read this, password reset and account emails work.\n\nSent through: ${provider() || 'none'}\nApp address in links: ${appUrl() || '(APP_URL is not set)'}`
  });
  res.json({ ...r, to, appUrl: appUrl() });
}));

module.exports = router;
