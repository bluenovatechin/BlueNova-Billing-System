// Business isolation: must be registered before any model is compiled
require('mongoose').plugin(require('../tenant').tenantPlugin);

const Store = require('./Store');
const Customer = require('./Customer');
const Product = require('./Product');
const Invoice = require('./Invoice');
const CA = require('./CA');
const TallyLedgerMap = require('./TallyLedgerMap');
const Counter = require('./Counter');
const StockTransaction = require('./StockTransaction');
const PurchaseBill = require('./PurchaseBill');
const ReturnNote = require('./ReturnNote');
const VoucherEntry = require('./VoucherEntry');
const StaffUser = require('./StaffUser');
const AuditLog = require('./AuditLog');
const AppSetting = require('./AppSetting');
const Supplier = require('./Supplier');
const StoreAsset = require('./StoreAsset');
const BackupSnapshot = require('./BackupSnapshot');
const Business = require('./Business');
const User = require('./User');
const Membership = require('./Membership');

module.exports = {
  Store,
  Customer,
  Product,
  Invoice,
  CA,
  TallyLedgerMap,
  Counter,
  StockTransaction,
  PurchaseBill,
  ReturnNote,
  VoucherEntry,
  StaffUser,
  AuditLog,
  AppSetting,
  Supplier,
  StoreAsset,
  BackupSnapshot,
  Business,
  User,
  Membership
};
