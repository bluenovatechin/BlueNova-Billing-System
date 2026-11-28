import React from 'react';
import StoreImg from './StoreImg';
import {
  Sparkles, LayoutDashboard, FilePlus2, FileText, Package, TableProperties, Users, Settings,
  ChevronLeft, ChevronRight, ShoppingBag, RotateCcw, Wallet, BarChart3, Truck, CalendarX2, Menu, X, ShieldCheck, BookOpen } from 'lucide-react';
import { useT } from '../prefs';

// Single source of truth for screens, groups, keyboard shortcuts and who may open them
// (the server enforces the same role rules).
export const MENU = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: '', key: 'H', roles: ['owner', 'salesperson', 'ca'] },
  { id: 'generate-bill', label: 'New Bill', icon: FilePlus2, group: 'Sales', key: 'B', roles: ['owner', 'salesperson'] },
  { id: 'invoices-history', label: 'Invoices', icon: FileText, group: 'Sales', key: 'I', roles: ['owner', 'salesperson', 'ca'] },
  { id: 'returns-notes', label: 'Returns & Notes', icon: RotateCcw, group: 'Sales', key: 'N', roles: ['owner', 'salesperson', 'ca'] },
  { id: 'buyers-stores', label: 'Customers', icon: Users, group: 'Sales', key: 'C', roles: ['owner', 'salesperson'] },
  { id: 'medicines-db', label: 'Items', icon: Package, group: 'Stock', key: 'T', roles: ['owner', 'salesperson'], profileLabel: 'itemsMenuLabel' },
  { id: 'purchase-bills', label: 'Purchase Bills', icon: ShoppingBag, group: 'Stock', key: 'P', roles: ['owner', 'ca'] },
  { id: 'suppliers', label: 'Suppliers', icon: Truck, group: 'Stock', key: 'U', roles: ['owner', 'ca'] },
  { id: 'expiry-stock', label: 'Expiry Stock', icon: CalendarX2, group: 'Stock', key: 'E', roles: ['owner', 'ca'], feature: 'expiry' },
  { id: 'stock-register', label: 'Stock Register', icon: TableProperties, group: 'Stock', key: 'S', roles: ['owner', 'salesperson', 'ca'] },
  { id: 'payments-expenses', label: 'Payments & Udhaar', icon: Wallet, group: 'Accounts', key: 'Y', roles: ['owner', 'ca'] },
  { id: 'reports-gst', label: 'Reports & GST', icon: BarChart3, group: 'Accounts', key: 'R', roles: ['owner', 'ca'] },
  { id: 'settings-backup', label: 'Settings & Backup', icon: Settings, group: 'System', key: 'G', roles: ['owner', 'ca'] },
  { id: 'help', label: 'Help & Guides', icon: BookOpen, group: 'System', key: 'L', roles: ['owner', 'salesperson', 'ca'] }
];

/** Screens this role may open in this kind of store (some exist only for e.g. expiry-tracked stock). */
export const menuFor = (userRole, profile, store) => MENU
  .filter(m => m.roles.includes(userRole) && (!m.feature || profile?.features?.[m.feature]) && !store?.menuConfig?.[m.id]?.hidden)
  .map(m => (store?.menuConfig?.[m.id]?.label ? { ...m, customLabel: store.menuConfig[m.id].label } : m));
/** The name shown for a screen: the store's own name for it, else the industry name, else the default. */
export const menuLabel = (m, profile, t) => m.customLabel || (m.profileLabel ? t(profile?.[m.profileLabel] || m.label) : t(m.label));

const BOTTOM = ['dashboard', 'generate-bill', 'invoices-history', 'medicines-db', 'payments-expenses'];

/** Phones: the four main screens + "More" (opens the full menu drawer). */
export function BottomNav({ activeTab, setActiveTab, userRole, profile, store, onMore }) {
  const t = useT();
  const items = menuFor(userRole, profile, store).filter(m => BOTTOM.includes(m.id)).slice(0, 4);
  return (
    <nav className="bottom-nav no-print" aria-label={t('Main')}>
      {items.map(m => {
        const Icon = m.icon;
        return (
          <button key={m.id} type="button" className={activeTab === m.id ? 'active' : ''} onClick={() => setActiveTab(m.id)}>
            <Icon size={20} /><span>{menuLabel(m, profile, t)}</span>
          </button>
        );
      })}
      <button type="button" onClick={onMore}><Menu size={20} /><span>{t('More')}</span></button>
    </nav>
  );
}

export default function Sidebar({ activeTab, setActiveTab, collapsed, setCollapsed, userRole = 'owner', profile, store, mobileOpen = false, onCloseMobile, superAdmin = false }) {
  const t = useT();
  const items = menuFor(userRole, profile, store);
  const groups = [];
  for (const item of items) {
    const g = groups.find(x => x.name === item.group);
    if (g) g.items.push(item);
    else groups.push({ name: item.group, items: [item] });
  }

  return (
    <>
    {mobileOpen && <div className="drawer-backdrop no-print" onClick={onCloseMobile} />}
    <aside className={`app-sidebar no-print ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`} style={{ width: collapsed ? '68px' : '228px' }}>
      <div className="sidebar-header">
        <div className="sidebar-brand">
          {store?.logoUrl
            ? <StoreImg src={store.logoUrl} alt="" style={{ width: 28, height: 28, objectFit: 'contain', borderRadius: 6 }} />
            : <img src="/logo-mark.png" alt="BlueNova" style={{ width: 28, height: 28, objectFit: 'contain' }} />}
          {!collapsed && <span>{store?.appName || 'BlueNova'}</span>}
        </div>
        <button className="sidebar-toggle-btn desktop-only" onClick={() => setCollapsed(!collapsed)} title={collapsed ? t('Expand') : t('Collapse')}>
          {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
        <button className="sidebar-toggle-btn mobile-only" onClick={onCloseMobile} aria-label={t('Close menu')}><X size={18} /></button>
      </div>

      <nav className="sidebar-nav">
        {groups.map(g => (
          <div key={g.name || 'main'} className="nav-group">
            {g.name && !collapsed && <div className="nav-group-title">{t(g.name)}</div>}
            {g.name && collapsed && <div className="nav-group-sep" />}
            {g.items.map(item => {
              const Icon = item.icon;
              const label = menuLabel(item, profile, t);
              return (
                <button
                  key={item.id}
                  className={`nav-item ${activeTab === item.id ? 'active' : ''}`}
                  onClick={() => setActiveTab(item.id)}
                  title={`${label} (Alt+${item.key})`}
                >
                  <Icon size={18} />
                  {!collapsed && <span className="nav-label">{label}</span>}
                  {!collapsed && <kbd className="nav-kbd">Alt {item.key}</kbd>}
                </button>
              );
            })}
          </div>
        ))}
        {superAdmin && (
          <div className="nav-group">
            {!collapsed && <div className="nav-group-title">{t('BlueNova company')}</div>}
            <button className={`nav-item ${activeTab === 'platform-admin' ? 'active' : ''}`} onClick={() => setActiveTab('platform-admin')} title={t('Platform admin')}>
              <ShieldCheck size={18} />
              {!collapsed && <span className="nav-label">{t('Platform admin')}</span>}
            </button>
          </div>
        )}
      </nav>
    </aside>
    </>
  );
}
