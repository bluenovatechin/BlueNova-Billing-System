import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Sidebar, { MENU, menuFor, BottomNav } from './components/Sidebar';
import TopHeader, { ShortcutsModal } from './components/TopHeader';
import SetupWizard from './components/SetupWizard';
import DashboardOverview from './components/DashboardOverview';
import GenerateBillScreen from './components/GenerateBillScreen';
import InvoiceList from './components/InvoiceList';
import ItemsScreen from './components/ItemsScreen';
import StockRegisterScreen from './components/StockRegisterScreen';
import BuyersDirectoryScreen from './components/BuyersDirectoryScreen';
import SettingsAndBackupScreen from './components/SettingsAndBackupScreen';
import PurchaseBillsScreen from './components/PurchaseBillsScreen';
import ReturnsNotesScreen from './components/ReturnsNotesScreen';
import PaymentsAndExpensesScreen from './components/PaymentsAndExpensesScreen';
import ReportsAndGstScreen from './components/ReportsAndGstScreen';
import SuppliersScreen from './components/SuppliersScreen';
import { AuthScreen, ChangePasswordModal, AdminModal } from './components/AccountScreens';
import ExpiryStockScreen from './components/ExpiryStockScreen';
import InvoicePrintModal from './components/InvoicePrintModal';
import { ToastHost, Modal, toast } from './components/ui';
import { api, session } from './api';
import { getProfile } from './utils/industry';
import { useT } from './prefs';

const STORE_KEY = 'bluenova_store';

/** Applies the store's brand colour (plus matching hover / light shades) to the whole UI. */
function applyBrandColor(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  const root = document.documentElement.style;
  if (!m) {
    root.removeProperty('--primary');
    root.removeProperty('--primary-hover');
    root.removeProperty('--primary-light');
    return;
  }
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const dark = (c) => Math.max(0, Math.round(c * 0.85));
  root.setProperty('--primary', `#${m[1]}`);
  root.setProperty('--primary-hover', `rgb(${dark(r)}, ${dark(g)}, ${dark(b)})`);
  root.setProperty('--primary-light', `rgba(${r}, ${g}, ${b}, 0.12)`);
}

export default function App() {
  const t = useT();
  const [activeTab, setActiveTab] = useState('dashboard');
  const [showKeys, setShowKeys] = useState(false);
  const [userRole, setUserRole] = useState(session.role);
  const [actorName, setActorName] = useState(session.name);
  const [themeMode, setThemeMode] = useState(() => localStorage.getItem('bluenova_theme') || '');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNav, setMobileNav] = useState(false); // phone: menu drawer open
  const [isNarrow, setIsNarrow] = useState(() => window.matchMedia('(max-width: 900px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const on = () => setIsNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const [stores, setStores] = useState([]);
  const [currentStoreId, setCurrentStoreId] = useState(() => localStorage.getItem(STORE_KEY) || '');
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [printingInvoice, setPrintingInvoice] = useState(null);
  const [editingInvoice, setEditingInvoice] = useState(null);
  const [dataVersion, setDataVersion] = useState(0);
  const [agentStatus, setAgentStatus] = useState({ isOnline: false });
  const [loading, setLoading] = useState(true);
  const [bootError, setBootError] = useState('');
  const [addingStore, setAddingStore] = useState(false);

  const currentStore = useMemo(
    () => stores.find(s => s._id === currentStoreId) || stores[0] || null,
    [stores, currentStoreId]
  );
  // The industry profile with the store's own defaults (Settings → Defaults) laid over it
  const profile = useMemo(() => {
    const base = getProfile(currentStore?.businessType);
    const d = currentStore?.billDefaults || {};
    return {
      ...base,
      units: d.unit && !(base.units || []).includes(d.unit) ? [d.unit, ...(base.units || [])] : base.units,
      defaults: {
        ...base.defaults,
        ...(d.gstRate !== null && d.gstRate !== undefined && d.gstRate !== '' ? { gstRate: Number(d.gstRate) } : {}),
        ...(d.unit ? { unit: d.unit } : {})
      }
    };
  }, [currentStore?.businessType, currentStore?.billDefaults]);

  // ---------------------------------------------------------------- boot
  const loadStores = useCallback(async () => {
    const list = await api.getStores();
    setStores(list);
    return list;
  }, []);

  // Signed-in user (null = show the sign-in screen)
  const [me, setMe] = useState(null);
  const [authVersion, setAuthVersion] = useState(0);
  const [accountModal, setAccountModal] = useState(null); // 'password' | 'admin'
  const resetToken = new URLSearchParams(window.location.search).get('reset');
  const signIn = (token) => { session.set({ token }); setLoading(true); setAuthVersion(v => v + 1); };
  const signOut = () => { session.clear(); setMe(null); setStores([]); setLoading(false); };
  useEffect(() => {
    const onOut = () => signOut();
    window.addEventListener('bluenova:signed-out', onOut);
    return () => window.removeEventListener('bluenova:signed-out', onOut);
  }, []);

  useEffect(() => {
    (async () => {
      setBootError('');
      if (!session.token || resetToken) { setMe(null); setLoading(false); return; }
      try {
        const who = await api.me();
        setMe(who);
        // The server decides the real role (a staff login, or an Owner switched to Salesman on a shared PC)
        setUserRole(who.actingRole || who.role || 'owner');
        setActorName(who.actingName || who.user.name);
        session.set({ role: who.actingRole || who.role, name: who.actingName || who.user.name });
        const list = await loadStores();
        if (list.length && !list.some(s => s._id === localStorage.getItem(STORE_KEY))) {
          setCurrentStoreId(list[0]._id);
        }
      } catch (err) {
        if (err.status === 401) { session.clear(); setMe(null); } else setBootError(err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, [loadStores, authVersion]);

  useEffect(() => {
    if (currentStore?._id) localStorage.setItem(STORE_KEY, currentStore._id);
  }, [currentStore?._id]);

  // ---------------------------------------------------------------- theme
  const effectiveTheme = themeMode || currentStore?.themeMode || 'light';
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', effectiveTheme);
  }, [effectiveTheme]);
  useEffect(() => {
    applyBrandColor(currentStore?.themeColor);
  }, [currentStore?.themeColor]);
  useEffect(() => {
    document.title = currentStore ? `${currentStore.appName || 'BlueNova'} · ${currentStore.name}` : 'BlueNova Billing';
  }, [currentStore?.appName, currentStore?.name]);

  const toggleTheme = () => {
    const next = effectiveTheme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('bluenova_theme', next);
    setThemeMode(next);
  };

  // ---------------------------------------------------------------- data
  const refreshMasters = useCallback(async () => {
    if (!currentStore?._id) return;
    try {
      const [custs, prods] = await Promise.all([
        api.getCustomers(currentStore._id),
        api.getProducts(currentStore._id)
      ]);
      setCustomers(custs);
      setProducts(prods);
    } catch (err) {
      toast.error(err.message);
    }
  }, [currentStore?._id]);

  useEffect(() => {
    setCustomers([]);
    setProducts([]);
    refreshMasters();
  }, [refreshMasters, userRole]);

  const bumpData = () => setDataVersion(v => v + 1);

  // Tally agent status for this store
  useEffect(() => {
    if (!currentStore?._id) return undefined;
    const check = () => api.getAgentStatus(currentStore._id).then(setAgentStatus).catch(() => setAgentStatus({ isOnline: false }));
    check();
    const t = setInterval(check, 15000);
    return () => clearInterval(t);
  }, [currentStore?._id]);

  // Keep the visible tab allowed for the current role
  useEffect(() => {
    const item = MENU.find(m => m.id === activeTab);
    if (item && !menuFor(userRole, profile, currentStore).some(m => m.id === item.id)) setActiveTab('dashboard');
  }, [userRole, activeTab, profile, currentStore]);

  // Alt+letter opens a screen; "?" shows the shortcut list
  useEffect(() => {
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if (e.altKey && !e.ctrlKey && !e.metaKey && /^[a-z]$/i.test(e.key)) {
        const item = menuFor(userRole, profile, currentStore).find(m => m.key === e.key.toUpperCase());
        if (item) {
          e.preventDefault();
          if (item.id !== 'generate-bill') setEditingInvoice(null);
          setActiveTab(item.id);
        }
      } else if (e.key === '?' && !typing) {
        e.preventDefault();
        setShowKeys(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [userRole, profile, currentStore]);

  const onRoleChanged = ({ role, name }) => {
    const item = MENU.find(m => m.id === activeTab);
    if (item && !item.roles.includes(role)) setActiveTab('dashboard');
    setUserRole(role);
    setActorName(name);
    bumpData();
  };

  const onStoreSaved = (updated) => {
    setStores(prev => {
      const exists = prev.some(s => s._id === updated._id);
      return exists ? prev.map(s => (s._id === updated._id ? updated : s)) : [...prev, updated];
    });
  };

  const switchStore = (id) => {
    setCurrentStoreId(id);
    setEditingInvoice(null);
    setActiveTab('dashboard');
    bumpData();
  };

  const startEditInvoice = (inv) => {
    setEditingInvoice(inv);
    setActiveTab('generate-bill');
  };

  // ---------------------------------------------------------------- render
  if (loading) {
    return <div className="setup-wrap muted">{t('Loading BlueNova Billing…')}</div>;
  }
  if (!me && !bootError) {
    return (
      <>
        <AuthScreen onSignedIn={signIn} resetToken={resetToken} />
        <ToastHost />
      </>
    );
  }
  if (bootError) {
    return (
      <div className="setup-wrap">
        <div className="box-card setup-card">
          <div className="box-card-body">
            <h2 className="page-title">{t('Cannot start BlueNova')}</h2>
            <div className="notice notice-error">{t(bootError)}</div>
            <p className="muted">{t('Make sure the BlueNova server window is open and MongoDB is running, then reload this page.')}</p>
            <button className="btn-action btn-blue" onClick={() => window.location.reload()}>{t('Reload')}</button>
          </div>
        </div>
      </div>
    );
  }
  if (!currentStore) {
    return (
      <>
        <SetupWizard
          firstRun
          onSignOut={signOut}
          onCreated={(store) => {
            setStores([store]);
            setCurrentStoreId(store._id);
            toast.success(`Welcome! ${store.name} is ready. Add your items next.`);
          }}
        />
        <ToastHost />
      </>
    );
  }

  const common = { store: currentStore, profile, userRole, dataVersion };

  return (
    <div className="app-shell" style={{ display: 'flex', minHeight: '100vh' }}>
      <Sidebar
        activeTab={activeTab}
        setActiveTab={(t) => { if (t !== 'generate-bill') setEditingInvoice(null); setActiveTab(t); setMobileNav(false); }}
        mobileOpen={mobileNav}
        onCloseMobile={() => setMobileNav(false)}
        collapsed={sidebarCollapsed && !isNarrow}
        setCollapsed={setSidebarCollapsed}
        userRole={userRole}
        profile={profile}
        store={currentStore}
      />

      <div className="main-content-area" style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <TopHeader
          store={currentStore}
          stores={stores}
          profile={profile}
          agentStatus={agentStatus}
          userRole={userRole}
          actorName={actorName}
          onRoleChanged={onRoleChanged}
          onSwitchStore={switchStore}
          onAddStore={() => setAddingStore(true)}
          themeMode={effectiveTheme}
          onToggleTheme={toggleTheme}
          me={me}
          onSignOut={signOut}
          onChangePassword={() => setAccountModal('password')}
          onOpenAdmin={() => setAccountModal('admin')}
          onOpenMenu={() => setMobileNav(true)}
        />

        <main className={`app-main ${activeTab === 'generate-bill' ? 'app-main-pos' : ''}`}>
          {activeTab === 'dashboard' && (
            <DashboardOverview
              {...common}
              products={products}
              onNavigate={setActiveTab}
              onPrintInvoice={setPrintingInvoice}
            />
          )}

          {activeTab === 'generate-bill' && (
            <GenerateBillScreen
              key={editingInvoice?._id || 'new'}
              {...common}
              customers={customers}
              products={products}
              editingInvoice={editingInvoice}
              onDone={(inv, { print } = {}) => {
                refreshMasters();
                bumpData();
                if (print) setPrintingInvoice(inv);
                if (editingInvoice) {
                  setEditingInvoice(null);
                  setActiveTab('invoices-history');
                }
              }}
              onCancelEdit={() => { setEditingInvoice(null); setActiveTab('invoices-history'); }}
              onCustomerAdded={refreshMasters}
            />
          )}

          {activeTab === 'invoices-history' && (
            <InvoiceList
              {...common}
              onPrintInvoice={setPrintingInvoice}
              onEditInvoice={startEditInvoice}
              onChanged={() => { refreshMasters(); bumpData(); }}
            />
          )}

          {activeTab === 'purchase-bills' && (
            <PurchaseBillsScreen {...common} products={products} onRefresh={() => { refreshMasters(); bumpData(); }} />
          )}

          {activeTab === 'returns-notes' && (
            <ReturnsNotesScreen {...common} products={products} customers={customers} onRefresh={() => { refreshMasters(); bumpData(); }} />
          )}

          {activeTab === 'payments-expenses' && (
            <PaymentsAndExpensesScreen {...common} onRefresh={bumpData} />
          )}

          {activeTab === 'reports-gst' && <ReportsAndGstScreen {...common} />}

          {activeTab === 'suppliers' && <SuppliersScreen {...common} />}

          {activeTab === 'expiry-stock' && (
            <ExpiryStockScreen {...common} onRefresh={() => { refreshMasters(); bumpData(); }} />
          )}

          {activeTab === 'medicines-db' && (
            <ItemsScreen {...common} products={products} onRefresh={refreshMasters} />
          )}

          {activeTab === 'stock-register' && (
            <StockRegisterScreen {...common} products={products} onNavigate={setActiveTab} />
          )}

          {activeTab === 'buyers-stores' && (
            <BuyersDirectoryScreen {...common} customers={customers} onRefresh={refreshMasters} />
          )}

          {activeTab === 'settings-backup' && (
            <SettingsAndBackupScreen
              {...common}
              onStoreUpdated={onStoreSaved}
              onRoleChanged={onRoleChanged}
              onStoresReload={loadStores}
            />
          )}
        </main>
      </div>

      {printingInvoice && (
        <InvoicePrintModal
          invoice={printingInvoice}
          store={currentStore}
          profile={profile}
          onClose={() => setPrintingInvoice(null)}
        />
      )}

      {showKeys && <ShortcutsModal userRole={userRole} profile={profile} store={currentStore} onClose={() => setShowKeys(false)} />}
      <BottomNav activeTab={activeTab} setActiveTab={(t) => { if (t !== 'generate-bill') setEditingInvoice(null); setActiveTab(t); }} userRole={userRole} profile={profile} store={currentStore} onMore={() => setMobileNav(true)} />
      {accountModal === 'password' && <ChangePasswordModal onClose={() => setAccountModal(null)} onToken={(tok) => session.set({ token: tok })} />}
      {accountModal === 'admin' && <AdminModal onClose={() => setAccountModal(null)} />}

      {addingStore && (
        <Modal title={t('Add another store')} onClose={() => setAddingStore(false)} width={760}>
          <SetupWizard
            onCreated={(store) => {
              setAddingStore(false);
              onStoreSaved(store);
              switchStore(store._id);
              toast.success(`${store.name} added`);
            }}
          />
        </Modal>
      )}

      <ToastHost />
    </div>
  );
}
