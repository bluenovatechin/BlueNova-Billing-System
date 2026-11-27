/**
 * @file server/tenant.js
 * Business (tenant) isolation at the database layer.
 *
 * Every logged-in request runs inside a context listing the store ids its business may use.
 * A Mongoose plugin adds that limit to EVERY query, update, delete, count and aggregate on
 * store-owned collections, and refuses to save a document for another business's store.
 * So even a route that forgets a check cannot read or change another business's data.
 *
 * Outside a request (daily backups, the Tally agent with its own token) there is no context
 * and nothing is filtered. `unscoped(fn)` runs code without the limit on purpose.
 */
const { AsyncLocalStorage } = require('async_hooks');
const mongoose = require('mongoose');

const als = new AsyncLocalStorage();

/** Runs `fn` with the given scope: { storeIds: [ObjectId|string], businessId, superAdmin }. */
function runScoped(scope, fn) {
  return als.run(scope, fn);
}
function currentScope() {
  return als.getStore() || null;
}
/** Runs `fn` with no business limit (only for checks that must see everything, e.g. ownership tests). */
function unscoped(fn) {
  // A Mongoose query only runs when awaited; run it here, outside the business limit
  return als.exit(() => {
    const r = fn();
    return r && typeof r.exec === 'function' ? r.exec() : r;
  });
}

const idStr = (v) => String(v && v._id ? v._id : v);
const allowedIds = (scope) => (scope.storeIds || []).map(id => new mongoose.Types.ObjectId(String(id)));

function forbidden(msg) {
  const e = new Error(msg || 'This record belongs to another business');
  e.status = 403;
  return e;
}

/**
 * Plugin: limits a schema by its tenant key.
 * key = 'storeId' (most collections), '_id' (stores), 'stores' (CA, an array of store ids).
 */
function tenantPlugin(schema) {
  const key = schema.options.tenantKey || (schema.path('storeId') ? 'storeId' : null);
  if (!key) return;

  const limitQuery = function limitQuery() {
    const scope = currentScope();
    if (!scope || scope.superAdmin) return;
    const v = this.getFilter()[key];
    const single = v != null && (typeof v === 'string' || v instanceof mongoose.Types.ObjectId || v._bsontype === 'ObjectId');
    if (single) {
      // The query names one store: allowed -> as is; another business's -> nothing matches (looks "not found")
      if ((scope.storeIds || []).map(String).includes(String(v))) return;
      if (this.getOptions().upsert) throw forbidden();
      this.where(key).in([]);
      return;
    }
    this.and([{ [key]: { $in: allowedIds(scope) } }]);
  };
  for (const op of ['find', 'findOne', 'findOneAndUpdate', 'findOneAndDelete', 'findOneAndReplace', 'countDocuments',
    'updateOne', 'updateMany', 'deleteOne', 'deleteMany', 'replaceOne', 'distinct']) {
    schema.pre(op, limitQuery);
  }

  schema.pre('aggregate', function limitAggregate() {
    const scope = currentScope();
    if (!scope || scope.superAdmin) return;
    this.pipeline().unshift({ $match: { [key]: { $in: allowedIds(scope) } } });
  });

  const allowed = (scope, value) => {
    const ids = (scope.storeIds || []).map(String);
    const vals = Array.isArray(value) ? value.map(idStr) : [idStr(value)];
    return vals.every(v => ids.includes(v));
  };

  schema.pre('save', function checkSave() {
    const scope = currentScope();
    if (!scope || scope.superAdmin) return;
    if (key === '_id') {
      // A new store joins the business that creates it and becomes usable at once
      if (this.isNew) {
        if (scope.businessId && !this.businessId) this.businessId = scope.businessId;
        scope.storeIds = [...(scope.storeIds || []), this._id];
        return;
      }
      if (!allowed(scope, this._id)) throw forbidden();
      return;
    }
    const v = this.get(key);
    if (v && (Array.isArray(v) ? v.length : true) && !allowed(scope, v)) throw forbidden();
  });

  schema.pre('insertMany', function checkInsertMany(...args) {
    // Mongoose 9 passes (docs); older versions passed (next, docs)
    const next = typeof args[0] === 'function' ? args[0] : null;
    const docs = next ? args[1] : args[0];
    const done = (err) => { if (next) return next(err); if (err) throw err; return undefined; };
    const scope = currentScope();
    if (!scope || scope.superAdmin || key === '_id') return done();
    for (const d of (Array.isArray(docs) ? docs : [docs])) {
      const v = d && d[key];
      if (v && !allowed(scope, v)) return done(forbidden());
    }
    return done();
  });
}

module.exports = { tenantPlugin, runScoped, currentScope, unscoped };
