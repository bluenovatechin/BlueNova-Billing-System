const API_ORIGIN = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');
const API_BASE = `${API_ORIGIN}/api`;

// ------------------------------------------------------------ session (role) state
// token = the sign-in token (Authorization: Bearer). A quick role switch replaces it with a limited one.
const KEYS = { role: 'bluenova_role', name: 'bluenova_actor_name', token: 'bluenova_auth' };

export const session = {
  get role() { return localStorage.getItem(KEYS.role) || 'owner'; },
  get name() { return localStorage.getItem(KEYS.name) || ''; },
  get token() { return localStorage.getItem(KEYS.token) || ''; },
  set({ role, name, token }) {
    if (role) localStorage.setItem(KEYS.role, role);
    if (name !== undefined) localStorage.setItem(KEYS.name, name || '');
    if (token !== undefined) {
      if (token) localStorage.setItem(KEYS.token, token);
      else localStorage.removeItem(KEYS.token);
    }
  },
  clear() {
    localStorage.removeItem(KEYS.token);
  }
};

function authHeaders() {
  return session.token ? { Authorization: `Bearer ${session.token}` } : {};
}

async function fetchJson(url, options = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${url}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...authHeaders(), ...options.headers }
    });
  } catch {
    throw new Error('Cannot reach the BlueNova server. Is it running? (Start-BlueNova.bat)');
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    if (res.status === 401 && data?.code === 'AUTH_REQUIRED' && !url.startsWith('/auth/')) {
      window.dispatchEvent(new Event('bluenova:signed-out'));
    }
    // A 404 that is not JSON means the server running is an older BlueNova version without this feature
    const outdated = res.status === 404 && !data;
    const err = new Error(outdated
      ? 'The BlueNova server running on this PC is an old version. Close the old server window and start Start-BlueNova.bat again.'
      : ((data && data.error) || `Server error (${res.status})`));
    err.outdated = outdated;
    err.status = res.status;
    throw err;
  }
  return data;
}

/** Downloads a file from the API (keeps the session header, unlike window.open). */
async function download(url, fallbackName) {
  const res = await fetch(`${API_BASE}${url}`, { headers: authHeaders() });
  if (!res.ok) {
    let msg = `Download failed (${res.status})`;
    try { msg = (await res.json()).error || msg; } catch { /* not JSON */ }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = /filename="?([^"]+)"?/.exec(disposition);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = match ? match[1] : fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

const qs = (obj) => {
  const clean = Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  return new URLSearchParams(clean).toString();
};
const post = (url, data) => fetchJson(url, { method: 'POST', body: JSON.stringify(data || {}) });
const put = (url, data) => fetchJson(url, { method: 'PUT', body: JSON.stringify(data || {}) });
const del = (url) => fetchJson(url, { method: 'DELETE' });

export const api = {
  // Accounts
  authConfig: () => fetchJson('/auth/config'),
  signup: (data) => post('/auth/signup', data),
  login: (data) => post('/auth/login', data),
  me: () => fetchJson('/auth/me'),
  changePassword: (data) => post('/auth/change-password', data),
  logoutAll: () => post('/auth/logout-all'),
  forgotPassword: (email) => post('/auth/forgot', { email }),
  resetPassword: (token, password) => post('/auth/reset', { token, password }),
  getTeam: () => fetchJson('/team'),
  addTeamMember: (data) => post('/team', data),
  updateTeamMember: (id, data) => put(`/team/${id}`, data),
  setTeamPassword: (id, password) => post(`/team/${id}/password`, { password }),
  removeTeamMember: (id) => del(`/team/${id}`),
  getBusinesses: () => fetchJson('/admin/businesses'),
  setBusinessStatus: (id, status) => post(`/admin/businesses/${id}/status`, { status }),
  sendTestEmail: (to) => post('/admin/test-email', { to }),

  // Stores
  getStores: () => fetchJson('/stores'),
  getStore: (id) => fetchJson(`/stores/${id}`),
  createStore: (data) => post('/stores', data),
  updateStore: (id, data) => put(`/stores/${id}`, data),
  uploadStoreImage: (id, kind, dataUrl) => post(`/stores/${id}/assets/${kind}`, { dataUrl }),
  removeStoreImage: (id, kind) => del(`/stores/${id}/assets/${kind}`),
  exportSettings: (id) => fetchJson(`/stores/${id}/settings-export`),
  importSettings: (id, file) => post(`/stores/${id}/settings-import`, file),
  getInvoiceNumbering: (id) => fetchJson(`/stores/${id}/invoice-number`),
  setNextInvoiceNumber: (id, nextNumber) => post(`/stores/${id}/invoice-number`, { nextNumber }),

  // Suppliers
  getSuppliers: (storeId) => fetchJson(`/suppliers?${qs({ storeId })}`),
  createSupplier: (data) => post('/suppliers', data),
  updateSupplier: (id, data) => put(`/suppliers/${id}`, data),
  deleteSupplier: (id) => del(`/suppliers/${id}`),

  // Excel import / export
  importData: (entity, data) => post(`/data/import/${entity}`, data),
  exportData: (entity, storeId) => download(`/data/export/${entity}?${qs({ storeId })}`, `bluenova-${entity}.xlsx`),
  downloadTemplate: (entity, storeId) => download(`/data/template/${entity}?${qs({ storeId })}`, `bluenova-${entity}-template.xlsx`),

  // Customers
  getCustomers: (storeId) => fetchJson(`/customers?${qs({ storeId })}`),
  createCustomer: (data) => post('/customers', data),
  updateCustomer: (id, data) => put(`/customers/${id}`, data),
  deleteCustomer: (id) => del(`/customers/${id}`),

  // Items
  getProducts: (storeId, query = {}) => fetchJson(`/products?${qs({ storeId, ...query })}`),
  getProduct: (id) => fetchJson(`/products/${id}`),
  createProduct: (data) => post('/products', data),
  updateProduct: (id, data) => put(`/products/${id}`, data),
  adjustStock: (id, data) => post(`/products/${id}/adjust-stock`, data),
  deleteProduct: (id) => del(`/products/${id}`),

  // Invoices
  getInvoices: (storeId, query = {}) => fetchJson(`/invoices?${qs({ storeId, ...query })}`),
  getInvoice: (id) => fetchJson(`/invoices/${id}`),
  nextInvoiceNumber: (storeId, date) => fetchJson(`/invoices/next-number?${qs({ storeId, date })}`),
  previewInvoice: (data) => post('/invoices/preview', data),
  createInvoice: (data) => post('/invoices', data),
  updateInvoice: (id, data) => put(`/invoices/${id}`, data),
  cancelInvoice: (id, reason) => post(`/invoices/${id}/cancel`, { reason }),
  retryInvoice: (id) => post(`/invoices/${id}/retry`),
  downloadInvoiceXml: (id, invoiceNo) => download(`/invoices/${id}/tally-xml`, `tally-${invoiceNo}.xml`),
  downloadBulkXml: (storeId, query = {}) => download(`/invoices/tally-xml?${qs({ storeId, ...query })}`, 'tally-invoices.xml'),

  // Ledger mapping
  getLedgerMap: (storeId) => fetchJson(`/ledger-map/${storeId}`),
  updateLedgerMap: (storeId, data) => put(`/ledger-map/${storeId}`, data),

  // CA & Tally agent
  getCAs: (storeId) => fetchJson(`/ca?${qs({ storeId })}`),
  issueAgentToken: (data) => post('/ca', data),
  rotateAgentToken: (caId) => post(`/ca/${caId}/rotate-token`),
  getAgentStatus: (storeId) => fetchJson(`/agent/heartbeat-status?${qs({ storeId })}`),

  // Stock register
  getStockLedger: (storeId, query = {}) => fetchJson(`/stock-register/ledger?${qs({ storeId, ...query })}`),
  getStockSummary: (storeId, query = {}) => fetchJson(`/stock-register/summary?${qs({ storeId, ...query })}`),

  // Purchases
  getPurchaseBills: (storeId, query = {}) => fetchJson(`/purchases?${qs({ storeId, ...query })}`),
  createPurchaseBill: (data) => post('/purchases', data),
  updatePurchaseBill: (id, data) => put(`/purchases/${id}`, data),
  cancelPurchaseBill: (id, reason) => post(`/purchases/${id}/cancel`, { reason }),
  retryPurchaseBill: (id) => post(`/purchases/${id}/retry`),

  // Returns
  getReturnNotes: (storeId, query = {}) => fetchJson(`/returns?${qs({ storeId, ...query })}`),
  createReturnNote: (data) => post('/returns', data),
  cancelReturnNote: (id, reason) => post(`/returns/${id}/cancel`, { reason }),
  retryReturnNote: (id) => post(`/returns/${id}/retry`),

  // Vouchers
  getVouchers: (storeId, query = {}) => fetchJson(`/vouchers?${qs({ storeId, ...query })}`),
  createVoucher: (data) => post('/vouchers', data),
  cancelVoucher: (id, reason) => post(`/vouchers/${id}/cancel`, { reason }),
  retryVoucher: (id) => post(`/vouchers/${id}/retry`),

  // Reports
  getOutstandingReport: (storeId) => fetchJson(`/reports/outstanding?${qs({ storeId })}`),
  getExpiryReport: (storeId, months) => fetchJson(`/reports/expiry?${qs({ storeId, months })}`),
  moveExpiredStock: (storeId) => post('/products/move-expired', { storeId }),
  transferStock: (id, data) => post(`/products/${id}/transfer`, data),
  getPartyBalances: (storeId, partyType) => fetchJson(`/accounts/balances?${qs({ storeId, partyType })}`),
  getPartyBalance: (storeId, partyType, partyId) => fetchJson(`/accounts/balance?${qs({ storeId, partyType, partyId })}`),
  getStatement: (storeId, partyType, partyId, range = {}) => fetchJson(`/accounts/statement?${qs({ storeId, partyType, partyId, ...range })}`),
  getAllocationPreview: (storeId, partyType, partyId, amount) => fetchJson(`/accounts/allocation-preview?${qs({ storeId, partyType, partyId, amount })}`),
  applyAdvance: (storeId, partyType, partyId) => post('/accounts/apply-advance', { storeId, partyType, partyId }),
  getGstReport: (storeId, from, to) => fetchJson(`/reports/gst?${qs({ storeId, from, to })}`),
  getScheduleHReport: (storeId, from, to) => fetchJson(`/reports/schedule-h?${qs({ storeId, from, to })}`),
  getMarginsReport: (storeId, from, to) => fetchJson(`/reports/margins?${qs({ storeId, from, to })}`),
  getReorderReport: (storeId) => fetchJson(`/reports/reorder?${qs({ storeId })}`),

  // System, sessions, PINs, staff, audit, backups
  getSession: () => fetchJson('/system/session'),
  startSession: (data) => post('/system/session', data),
  getPinStatus: (storeId) => fetchJson(`/system/pin-status?${qs({ storeId })}`),
  setPins: (data) => post('/system/set-pins', data),
  getAuditLogs: (storeId) => fetchJson(`/system/audit-logs?${qs({ storeId })}`),
  getStaffUsers: (storeId) => fetchJson(`/system/users?${qs({ storeId })}`),
  createStaffUser: (data) => post('/system/users', data),
  deleteStaffUser: (id) => del(`/system/users/${id}`),
  getSystemInfo: () => fetchJson('/system/info'),
  listBackups: (storeId) => fetchJson(`/system/backup/list?${qs({ storeId })}`),
  runBackup: (storeId) => post('/system/backup/run', { storeId }),
  downloadBackup: (storeId) => download(`/system/backup/export?${qs({ storeId })}`, 'bluenova-backup.json'),
  restoreBackup: (data) => post('/system/backup/restore', data),

  getHealth: () => fetchJson('/health')
};
