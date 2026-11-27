// Platform Super Admin (emails in SUPER_ADMIN_EMAILS): see every business, suspend or re-activate.
const express = require('express');
const router = express.Router();
const { Business, Membership, User, Store, Invoice } = require('../models');
const { handle, httpError } = require('../utils/http');
const { sendMail, provider, appUrl } = require('../services/mailService');

router.use((req, res, next) => (req.auth?.superAdmin ? next() : res.status(403).json({ error: 'Only the platform administrator can open this' })));

router.get('/businesses', handle(async (req, res) => {
  const list = await Business.find().sort({ createdAt: -1 }).limit(1000);
  const ids = list.map(b => b._id);
  const [members, stores] = await Promise.all([
    Membership.find({ businessId: { $in: ids } }),
    Store.find({ businessId: { $in: ids } }).select('_id businessId name')
  ]);
  const owners = await User.find({ _id: { $in: list.map(b => b.ownerUserId).filter(Boolean) } }).select('email name');
  const since = new Date(Date.now() - 30 * 864e5);
  const bills = await Invoice.aggregate([{ $match: { storeId: { $in: stores.map(s => s._id) }, date: { $gte: since } } }, { $group: { _id: '$storeId', n: { $sum: 1 } } }]);
  res.json(list.map(b => {
    const st = stores.filter(s => String(s.businessId) === String(b._id));
    const owner = owners.find(u => String(u._id) === String(b.ownerUserId));
    return {
      _id: b._id, name: b.name, status: b.status, plan: b.plan, trialEndsAt: b.trialEndsAt, createdAt: b.createdAt,
      owner: owner ? `${owner.name} <${owner.email}>` : '',
      users: members.filter(m => String(m.businessId) === String(b._id)).length,
      stores: st.map(s => s.name),
      bills30d: bills.filter(x => st.some(s => String(s._id) === String(x._id))).reduce((a, x) => a + x.n, 0)
    };
  }));
}));

router.post('/businesses/:id/status', handle(async (req, res) => {
  const status = req.body.status === 'suspended' ? 'suspended' : 'active';
  const b = await Business.findByIdAndUpdate(req.params.id, { $set: { status } }, { new: true });
  if (!b) throw httpError(404, 'Business not found');
  res.json({ ok: true, status: b.status });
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
