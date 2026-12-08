import React, { useState, useEffect, useCallback, useMemo, lazy, Suspense } from 'react';
import Sidebar, { MENU, menuFor, BottomNav } from './components/Sidebar';
import TopHeader, { ShortcutsModal } from './components/TopHeader';
import SetupWizard from './components/SetupWizard';
import DashboardOverview from './components/DashboardOverview';
import SalesmanHome from './components/SalesmanHome';
import GenerateBillScreen from './components/GenerateBillScreen';
import InvoiceList from './components/InvoiceList';
import ItemsScreen from './components/ItemsScreen';
import { AuthScreen, ChangePasswordModal, AdminModal, clearResetFromUrl } from './components/AccountScreens';
import { preloadStoreImages } from './components/StoreImg';
import { ToastHost, Modal, toast, BlueNovaLoader } from './components/ui';

const StockRegisterScreen = lazy(() => import('./components/StockRegisterScreen'));
const BuyersDirectoryScreen = lazy(() => import('./components/BuyersDirectoryScreen'));
const SettingsAndBackupScreen = lazy(() => import('./components/SettingsAndBackupScreen'));
const PurchaseBillsScreen = lazy(() => import('./components/PurchaseBillsScreen'));
const ReturnsNotesScreen = lazy(() => import('./components/ReturnsNotesScreen'));
const PaymentsAndExpensesScreen = lazy(() => import('./components/PaymentsAndExpensesScreen'));
const ReportsAndGstScreen = lazy(() => import('./components/ReportsAndGstScreen'));
const SuppliersScreen = lazy(() => import('./components/SuppliersScreen'));
const ExpiryStockScreen = lazy(() => import('./components/ExpiryStockScreen'));
const PlatformAdminScreen = lazy(() => import('./components/PlatformAdminScreen'));
const HelpScreen = lazy(() => import('./components/HelpScreen'));
const InvoicePrintModal = lazy(() => import('./components/InvoicePrintModal'));
import { NetBanner, SessionWatch, PullToRefresh, GlobalSearch, TrialBanner } from './components/Extras';
import PwaManager from './components/PwaManager';
import { confirmLeave } from './utils/uxState';
import { api, session, invalidateGetCache, openEventStream } from './api';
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
  const [activeTab, setActiveTabRaw] = useState('dashboard');
  // Leaving a screen with unsaved work (e.g. a half-made bill) asks first
  const activeTabRef = React.useRef(activeTab);
  activeTabRef.current = activeTab;
  const setActiveTab = useCallback((tab) => {
    if (tab === activeTabRef.current) return true;
    if (!confirmLeave(t)) return false;
    activeTabRef.current = tab;
    setActiveTabRaw(tab);
    return true;
  }, [t]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [helpGuide, setHelpGuide] = useState(null);
  const [jump, setJump] = useState(null); // { tab, q, n } → that screen fills its search box
  const [showKeys, setShowKeys] = useState(false);
  const [userRole, setUserRole] = useState(session.role);
  const [actorName, setActorName] = useState(session.name);
  const [themeMode, setThemeMode] = useState(() => localStorage.getItem('bluenova_theme') || '');
  const [density, setDensity] = useState(() => localStorage.getItem('bluenova_density') || 'comfortable');
  const [sidebarCollapsed, setSidebarCollapsedState] = useState(() => localStorage.getItem('bluenova_sidebar_collapsed') === '1');
  const setSidebarCollapsed = (v) => {
    setSidebarCollapsedState(prev => {
      const next = typeof v === 'function' ? v(prev) : Boolean(v);
      localStorage.setItem('bluenova_sidebar_collapsed', next ? '1' : '0');
      return next;
    });
  };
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
  const resetToken = new URLSearchParams(window.location.search).get('reset')
    || new URLSearchParams(window.location.hash.replace(/^#/, '')).get('reset');
  const signIn = (token) => { clearResetFromUrl(); session.set({ token }); setLoading(true); setAuthVersion(v => v + 1); };
  const signOut = () => { session.clear(); setMe(null); setStores([]); setLoading(false); };
  useEffect(() => {
    const onOut = () => signOut();
    const onSuspended = () => setSuspended(true);
    window.addEventListener('bluenova:signed-out', onOut);
    window.addEventListener('bluenova:suspended', onSuspended);
    return () => { window.removeEventListener('bluenova:signed-out', onOut); window.removeEventListener('bluenova:suspended', onSuspended); };
  }, []);
  const [suspended, setSuspended] = useState(false);
  // "Step-by-step guide" links anywhere open Help & Guides at that guide
  useEffect(() => {
    const onHelp = (e) => { setHelpGuide({ id: e.detail || null, n: Date.now() }); setMobileNav(false); setActiveTab('help'); window.scrollTo(0, 0); };
    window.addEventListener('bluenova:open-help', onHelp);
    return () => window.removeEventListener('bluenova:open-help', onHelp);
  }, [setActiveTab]);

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
        if (err.status === 401) { session.clear(); setMe(null); } else if (err.code === 'SUSPENDED') setSuspended(true); else setBootError(err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, [loadStores, authVersion]);

  useEffect(() => {
    if (currentStore?._id) localStorage.setItem(STORE_KEY, currentStore._id);
    preloadStoreImages(currentStore); // signature / stamp ready before the first print
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentStore?._id, currentStore?.invoiceConfig?.signatureUrl, currentStore?.invoiceConfig?.stampUrl]);

  // ---------------------------------------------------------------- theme
  const effectiveTheme = themeMode || currentStore?.themeMode || 'light';
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', effectiveTheme);
  }, [effectiveTheme]);
  useEffect(() => {
    if (density === 'compact') document.documentElement.setAttribute('data-density', 'compact');
    else document.documentElement.removeAttribute('data-density');
    localStorage.setItem('bluenova_density', density);
  }, [density]);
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

  // Preload lazy screen chunks while browser is idle so tab switches are instant
  useEffect(() => {
    if (!me || !currentStore?._id) return undefined;
    const warm = () => {
      import('./components/StockRegisterScreen');
      import('./components/BuyersDirectoryScreen');
      import('./components/PaymentsAndExpensesScreen');
      import('./components/ReportsAndGstScreen');
      import('./components/PurchaseBillsScreen');
      import('./components/ReturnsNotesScreen');
      import('./components/SuppliersScreen');
      import('./components/SettingsAndBackupScreen');
    };
    const id = typeof window.requestIdleCallback === 'function'
      ? window.requestIdleCallback(warm, { timeout: 2500 })
      : setTimeout(warm, 1200);
    return () => {
      if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(id);
      else clearTimeout(id);
    };
  }, [me, currentStore?._id]);

  const bumpData = () => setDataVersion(v => v + 1);

  // Tally agent status for this store
  useEffect(() => {
    if (!currentStore?._id) return undefined;
    const check = () => api.getAgentStatus(currentStore._id).then(setAgentStatus).catch(() => setAgentStatus({ isOnline: false }));
    check();
    const t = setInterval(check, 15000);
    return () => clearInterval(t);
  }, [currentStore?._id]);

  // Live SSE updates across counters & tabs
  useEffect(() => {
    if (!me || !currentStore?._id) return undefined;
    let timer = null;
    const stop = openEventStream((ev) => {
      if (ev?.type !== 'store:changed') return;
      invalidateGetCache();
      clearTimeout(timer);
      timer = setTimeout(() => {
        refreshMasters();
        bumpData();
      }, 300);
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [me, currentStore?._id, refreshMasters]);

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
          if (setActiveTab(item.id) && item.id !== 'generate-bill') setEditingInvoice(null);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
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
    if (!confirmLeave(t)) return;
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
    return <BlueNovaLoader fullScreen size="lg" label={t('Loading BlueNova Billing…')} />;
  }
  if (suspended) {
    return (
      <div className="setup-wrap">
        <div className="box-card setup-card">
          <div className="box-card-body">
            <h2 className="page-title">{t('This account is paused')}</h2>
            <div className="notice notice-error">{t('This business account is suspended. Your data is safe. Please contact BlueNova support to re-activate it.')}</div>
            <div className="toolbar-group">
              <button className="btn-action btn-blue" onClick={() => window.location.reload()}>{t('Try again')}</button>
              <button className="btn-action btn-light" onClick={() => { setSuspended(false); signOut(); }}>{t('Sign out')}</button>
            </div>
          </div>
        </div>
      </div>
    );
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

  const common = { store: currentStore, profile, userRole, dataVersion, jump };
  const allowedTabs = menuFor(userRole, profile, currentStore).map(m => m.id);
  const refreshAll = () => { bumpData(); refreshMasters(); };

  return (
    <div className="app-shell" style={{ display: 'flex', minHeight: '100vh' }}>
      <Sidebar
        activeTab={activeTab}
        setActiveTab={(t) => { setMobileNav(false); if (setActiveTab(t) && t !== 'generate-bill') setEditingInvoice(null); }}
        mobileOpen={mobileNav}
        onCloseMobile={() => setMobileNav(false)}
        collapsed={sidebarCollapsed && !isNarrow}
        setCollapsed={setSidebarCollapsed}
        userRole={userRole}
        profile={profile}
        store={currentStore}
        superAdmin={Boolean(me?.superAdmin)}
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
          density={density}
          onChangeDensity={setDensity}
          me={me}
          onSignOut={signOut}
          onChangePassword={() => setAccountModal('password')}
          onOpenAdmin={() => { setMobileNav(false); setActiveTab('platform-admin'); }}
          onOpenMenu={() => setMobileNav(true)}
          onOpenSearch={() => setSearchOpen(true)}
          onSwitchUser={(token) => { if (confirmLeave(t)) { setActiveTabRaw('dashboard'); signIn(token); } }}
          alerts={products
            .filter(p => p.status !== 'inactive' && Number(p.currentStock) <= Number(p.minStock || 0))
            .map(p => ({ kind: 'warn', title: p.name, subtitle: `${t('Low stock')}: ${p.currentStock} ${p.unit} (${t('min')} ${p.minStock || 0})`, tab: 'medicines-db' }))}
          onNavigate={setActiveTab}
        />
        <NetBanner onRetry={refreshAll} />
        <TrialBanner me={me} />

        <main className={`app-main ${activeTab === 'generate-bill' ? 'app-main-pos' : ''}`}>
          <div key={activeTab} className="animate-page-enter">
          <Suspense fallback={<div style={{ padding: '3rem 1rem', display: 'flex', justifyContent: 'center' }}><BlueNovaLoader size="md" label={t('Loading…')} /></div>}>
          {activeTab === 'dashboard' && (userRole === 'salesperson' ? (
            <SalesmanHome
              store={currentStore}
              actorName={actorName}
              dataVersion={dataVersion}
              onNavigate={setActiveTab}
              onPrintInvoice={setPrintingInvoice}
            />
          ) : (
            <DashboardOverview
              {...common}
              products={products}
              onNavigate={setActiveTab}
              onPrintInvoice={setPrintingInvoice}
            />
          ))}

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

          {activeTab === 'platform-admin' && me?.superAdmin && <PlatformAdminScreen />}
          {activeTab === 'help' && <HelpScreen key={helpGuide?.n || 0} userRole={userRole} initialGuide={helpGuide?.id} />}
          {activeTab === 'settings-backup' && (
            <SettingsAndBackupScreen
              {...common}
              onStoreUpdated={onStoreSaved}
              onRoleChanged={onRoleChanged}
              onStoresReload={loadStores}
            />
          )}
          </Suspense>
          </div>
        </main>
      </div>

      {printingInvoice && (
        <Suspense fallback={null}>
          <InvoicePrintModal
            invoice={printingInvoice}
            store={currentStore}
            profile={profile}
            onClose={() => setPrintingInvoice(null)}
          />
        </Suspense>
      )}

      {showKeys && <ShortcutsModal userRole={userRole} profile={profile} store={currentStore} onClose={() => setShowKeys(false)} />}
      <BottomNav activeTab={activeTab} setActiveTab={(t) => { if (setActiveTab(t) && t !== 'generate-bill') setEditingInvoice(null); }} userRole={userRole} profile={profile} store={currentStore} onMore={() => setMobileNav(true)} />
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

      <GlobalSearch
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        store={currentStore}
        allowedTabs={allowedTabs}
        customers={customers}
        products={products}
        profile={profile}
        onOpenInvoice={setPrintingInvoice}
        onJump={(tab, q) => { setActiveTab(tab); setJump({ tab, q, n: Date.now() }); setMobileNav(false); }}
      />
      <SessionWatch />
      <PullToRefresh onRefresh={refreshAll} />
      <PwaManager />
      <ToastHost />
    </div>
  );
}
