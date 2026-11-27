import React from 'react';
import {
  Sparkles, LayoutDashboard, FilePlus2, FileText, Package, TableProperties, Users, Settings,
  ChevronLeft, ChevronRight, ShoppingBag, RotateCcw, Wallet, BarChart3
} from 'lucide-react';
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
  { id: 'stock-register', label: 'Stock Register', icon: TableProperties, group: 'Stock', key: 'S', roles: ['owner', 'salesperson', 'ca'] },
  { id: 'payments-expenses', label: 'Payments & Udhaar', icon: Wallet, group: 'Accounts', key: 'Y', roles: ['owner', 'ca'] },
  { id: 'reports-gst', label: 'Reports & GST', icon: BarChart3, group: 'Accounts', key: 'R', roles: ['owner', 'ca'] },
  { id: 'settings-backup', label: 'Settings & Backup', icon: Settings, group: 'System', key: 'G', roles: ['owner', 'ca'] }
];

export default function Sidebar({ activeTab, setActiveTab, collapsed, setCollapsed, userRole = 'owner', profile, store }) {
  const t = useT();
  const items = MENU.filter(m => m.roles.includes(userRole));
  const groups = [];
  for (const item of items) {
    const g = groups.find(x => x.name === item.group);
    if (g) g.items.push(item);
    else groups.push({ name: item.group, items: [item] });
  }

  return (
    <aside className={`app-sidebar no-print ${collapsed ? 'collapsed' : ''}`} style={{ width: collapsed ? '68px' : '228px' }}>
      <div className="sidebar-header">
        <div className="sidebar-brand">
          {store?.logoUrl
            ? <img src={store.logoUrl} alt="" style={{ width: 28, height: 28, objectFit: 'contain', borderRadius: 6 }} />
            : <Sparkles size={20} style={{ color: 'var(--primary)' }} />}
          {!collapsed && <span>BlueNova</span>}
        </div>
        <button className="sidebar-toggle-btn" onClick={() => setCollapsed(!collapsed)} title={collapsed ? t('Expand') : t('Collapse')}>
          {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
      </div>

      <nav className="sidebar-nav">
        {groups.map(g => (
          <div key={g.name || 'main'} className="nav-group">
            {g.name && !collapsed && <div className="nav-group-title">{t(g.name)}</div>}
            {g.name && collapsed && <div className="nav-group-sep" />}
            {g.items.map(item => {
              const Icon = item.icon;
              const label = item.profileLabel ? t(profile?.[item.profileLabel] || item.label) : t(item.label);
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
      </nav>
    </aside>
  );
}
