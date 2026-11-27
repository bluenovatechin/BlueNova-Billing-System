// The business's people: the Owner adds staff logins, sets their role and stores, resets passwords.
const express = require('express');
const router = express.Router();
const { User, Membership, Store, Business } = require('../models');
const auth = require('../services/authService');
const { unscoped } = require('../tenant');
const { requireRole, recordAudit } = require('../middleware/rbac');
const { handle, httpError } = require('../utils/http');
const { sendMail, appUrl } = require('../services/mailService');

const ROLES = ['owner', 'salesperson', 'ca'];

async function myStoreIds(req, ids) {
  const own = (await Store.find({}).select('_id')).map(s => String(s._id)); // limited to this business
  const list = (Array.isArray(ids) ? ids : []).map(String);
  if (list.some(id => !own.includes(id))) throw httpError(400, 'Choose stores of your own business');
  return list;
}

async function memberOf(req, id, { protectCreator = true } = {}) {
  const m = await unscoped(() => Membership.findOne({ _id: id, businessId: req.actor.businessId }));
  if (!m) throw httpError(404, 'Team member not found');
  // The person who created the business can only be changed by themselves
  if (protectCreator) {
    const biz = await unscoped(() => Business.findById(req.actor.businessId).select('ownerUserId'));
    if (biz?.ownerUserId && String(biz.ownerUserId) === String(m.userId) && String(m.userId) !== String(req.actor.userId)) {
      throw httpError(403, 'This is the main owner of the business. Only they can change their own login.');
    }
  }
  return m;
}

// GET everyone in my business
router.get('/', requireRole('owner'), handle(async (req, res) => {
  const list = await unscoped(async () => {
    const biz = await Business.findById(req.actor.businessId).select('ownerUserId');
    const ms = await Membership.find({ businessId: req.actor.businessId }).sort({ createdAt: 1 });
    const users = await User.find({ _id: { $in: ms.map(m => m.userId) } });
    return ms.map(m => {
      const u = users.find(x => String(x._id) === String(m.userId));
      return { _id: m._id, userId: m.userId, name: u?.name, email: u?.email, status: u?.status, role: m.role, storeIds: m.storeIds, lastLoginAt: u?.lastLoginAt, you: String(m.userId) === String(req.actor.userId), mainOwner: String(biz?.ownerUserId) === String(m.userId) };
    });
  });
  res.json(list);
}));

// POST add a staff login (the Owner gives them the first password)
router.post('/', requireRole('owner'), handle(async (req, res) => {
  const email = auth.validEmail(req.body.email);
  const name = String(req.body.name || '').trim().slice(0, 80);
  if (!name) throw httpError(400, 'Enter the name');
  const role = ROLES.includes(req.body.role) ? req.body.role : 'salesperson';
  auth.validatePassword(req.body.password);
  const storeIds = await myStoreIds(req, req.body.storeIds);
  const member = await unscoped(async () => {
    if (await User.exists({ email })) throw httpError(409, 'This email already has an account (it may belong to another business)');
    const user = await User.create({ email, name, passwordHash: auth.hashPassword(req.body.password) });
    return Membership.create({ userId: user._id, businessId: req.actor.businessId, role, storeIds });
  });
  // Tells the new person where to sign in (the password itself is never emailed)
  sendMail({
    to: email,
    subject: 'You have been added to BlueNova Billing',
    text: `Hello ${name},\n\n${req.actor.name} added you to their BlueNova account as ${role === 'ca' ? 'CA / Accountant' : role === 'owner' ? 'Owner' : 'Salesman'}.\n\nSign in at: ${appUrl()}\nEmail: ${email}\nPassword: the one ${req.actor.name} gave you. Please change it after signing in (account menu → Change password).`
  });
  await recordAudit({ storeId: (await Store.findOne({}))?._id, actor: req.actor, action: 'team.add', entityType: 'User', entityId: member.userId, summary: `Added ${name} (${email}) as ${role}` });
  res.status(201).json({ ok: true });
}));

// PUT change role / stores / active
router.put('/:id', requireRole('owner'), handle(async (req, res) => {
  const m = await memberOf(req, req.params.id);
  const isSelf = String(m.userId) === String(req.actor.userId);
  if (req.body.role !== undefined) {
    if (!ROLES.includes(req.body.role)) throw httpError(400, 'Unknown role');
    if (isSelf && req.body.role !== 'owner') throw httpError(400, 'You cannot remove your own Owner role');
    m.role = req.body.role;
  }
  if (req.body.storeIds !== undefined) m.storeIds = await myStoreIds(req, req.body.storeIds);
  await unscoped(() => m.save());
  if (req.body.status !== undefined) {
    if (isSelf) throw httpError(400, 'You cannot disable your own login');
    await unscoped(() => User.updateOne({ _id: m.userId }, { $set: { status: req.body.status === 'disabled' ? 'disabled' : 'active' }, $inc: { tokenVersion: 1 } }));
  }
  res.json({ ok: true });
}));

// POST set a new password for a staff member
router.post('/:id/password', requireRole('owner'), handle(async (req, res) => {
  const m = await memberOf(req, req.params.id);
  auth.validatePassword(req.body.password);
  await unscoped(() => User.updateOne({ _id: m.userId }, { $set: { passwordHash: auth.hashPassword(req.body.password) }, $inc: { tokenVersion: 1 } }));
  await recordAudit({ storeId: (await Store.findOne({}))?._id, actor: req.actor, action: 'team.password', entityType: 'User', entityId: m.userId, summary: 'Owner set a new password' });
  res.json({ ok: true });
}));

// POST email them a "set a new password" link (when they forgot it)
router.post('/:id/send-reset', requireRole('owner'), handle(async (req, res) => {
  const m = await memberOf(req, req.params.id);
  const user = await unscoped(() => User.findById(m.userId));
  if (!user || user.status !== 'active') throw httpError(400, 'This login is disabled');
  const r = await require('./auth').sendResetEmail(user, req, req.actor.name);
  if (!r.ok) throw httpError(503, `The email could not be sent (${r.error}). Set a new password for them instead.`);
  res.json({ ok: true, email: user.email });
}));

// DELETE remove someone from the business (their login is closed)
router.delete('/:id', requireRole('owner'), handle(async (req, res) => {
  const m = await memberOf(req, req.params.id);
  if (String(m.userId) === String(req.actor.userId)) throw httpError(400, 'You cannot remove yourself');
  await unscoped(async () => {
    await Membership.deleteOne({ _id: m._id });
    await User.updateOne({ _id: m.userId }, { $set: { status: 'disabled' }, $inc: { tokenVersion: 1 } });
  });
  res.json({ ok: true });
}));

module.exports = router;
