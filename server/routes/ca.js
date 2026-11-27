const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { CA, Store } = require('../models');
const { requireRole, recordAudit } = require('../middleware/rbac');
const { handle, httpError } = require('../utils/http');

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function newToken() {
  return 'agt_' + crypto.randomBytes(24).toString('hex');
}

function publicCa(ca) {
  return { _id: ca._id, name: ca.name, email: ca.email, stores: ca.stores, updatedAt: ca.updatedAt };
}

// GET CAs (optionally only the one linked to a store)
router.get('/', requireRole('owner', 'ca'), handle(async (req, res) => {
  const filter = req.query.storeId ? { stores: req.query.storeId } : {};
  const cas = await CA.find(filter).populate('stores', 'name gstin tallyCompanyName').select('-agentToken -password');
  res.json(cas);
}));

/**
 * POST link a CA to a store and issue a fresh agent token.
 * Re-uses the store's existing CA (or a CA with the same email) instead of failing on duplicates.
 */
router.post('/', requireRole('owner'), handle(async (req, res) => {
  const { name, email } = req.body;
  const storeIds = (req.body.stores || (req.body.storeId ? [req.body.storeId] : [])).map(String);
  if (!storeIds.length) throw httpError(400, 'storeId is required');

  const store = await Store.findById(storeIds[0]);
  if (!store) throw httpError(404, 'Store not found');

  let ca = null;
  if (store.caId) ca = await CA.findById(store.caId);
  if (!ca && email) ca = await CA.findOne({ email: String(email).toLowerCase().trim() });

  const rawToken = newToken();
  if (ca) {
    ca.agentToken = hashToken(rawToken);
    if (name) ca.name = name;
    for (const id of storeIds) if (!ca.stores.map(String).includes(id)) ca.stores.push(id);
    await ca.save();
  } else {
    ca = await CA.create({
      name: name || 'Store CA',
      email: (email || `ca-${store._id}@local.bluenova`).toLowerCase().trim(),
      agentToken: hashToken(rawToken),
      stores: storeIds
    });
  }
  await Store.updateMany({ _id: { $in: storeIds } }, { caId: ca._id });
  await recordAudit({ storeId: store._id, actor: req.actor, action: 'ca.token', entityType: 'CA', entityId: ca._id, summary: `Issued new Tally agent token for ${ca.name}` });

  // The raw token is shown once; only its hash is stored
  res.status(201).json({ ca: publicCa(ca), rawToken });
}));

// POST regenerate agent token for a CA (old token stops working immediately)
router.post('/:id/rotate-token', requireRole('owner'), handle(async (req, res) => {
  const ca = await CA.findById(req.params.id);
  if (!ca) throw httpError(404, 'CA not found');
  const rawToken = newToken();
  ca.agentToken = hashToken(rawToken);
  await ca.save();
  res.json({ message: 'Agent token rotated', rawToken, ca: publicCa(ca) });
}));

module.exports = router;
module.exports.hashToken = hashToken;
