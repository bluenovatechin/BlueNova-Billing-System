const API_BASE = '/api';

// ------------------------------------------------------------ session (role) state
const KEYS = { role: 'bluenova_role', name: 'bluenova_actor_name', token: 'bluenova_session' };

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

function defaultName(role) {
  return role === 'owner' ? 'Owner' : role === 'ca' ? 'CA / Auditor' : 'Salesman';
}

function authHeaders() {
  const role = session.role;
  const headers = {
    'x-user-role': role,
    'x-user-name': session.name || defaultName(role)
  };
  if (session.token) headers['x-session'] = session.token;
  return headers;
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
  // Stores
  getStores: () => fetchJson('/stores'),
  getStore: (id) => fetchJson(`/stores/${id}`),
  createStore: (data) => post('/stores', data),
  updateStore: (id, data) => put(`/stores/${id}`, data),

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
  retryPurchaseBill: (id) => post(`/purchases/${id}/retry`),

  // Returns
  getReturnNotes: (storeId, query = {}) => fetchJson(`/returns?${qs({ storeId, ...query })}`),
  createReturnNote: (data) => post('/returns', data),
  retryReturnNote: (id) => post(`/returns/${id}/retry`),

  // Vouchers
  getVouchers: (storeId, query = {}) => fetchJson(`/vouchers?${qs({ storeId, ...query })}`),
  createVoucher: (data) => post('/vouchers', data),
  retryVoucher: (id) => post(`/vouchers/${id}/retry`),

  // Reports
  getOutstandingReport: (storeId) => fetchJson(`/reports/outstanding?${qs({ storeId })}`),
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
