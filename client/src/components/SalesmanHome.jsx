import React, { useEffect, useState } from 'react';
import { Plus, Wallet, Package, Users, Receipt } from 'lucide-react';
import { api } from '../api';
import { useT } from '../prefs';
import { inr, fmtDate, localDateStr } from '../utils/format';
import { PageHead, PayBadge, toast } from './ui';

function paidOf(inv) {
  if (Number(inv.paidAmount) > 0) return Number(inv.paidAmount);
  return ['cash', 'upi', 'card'].includes(inv.paymentMode) ? inv.totals.grandTotal : 0;
}

export default function SalesmanHome({ store, actorName, dataVersion, onNavigate, onPrintInvoice }) {
  const t = useT();
  const [invoices, setInvoices] = useState([]);
  const today = localDateStr();

  useEffect(() => {
    api.getInvoices(store._id, { from: today, to: today, includeCancelled: 'false' })
      .then(setInvoices)
      .catch(err => toast.error(err.message));
  }, [store._id, dataVersion, today]);

  const totalSales = invoices.reduce((s, i) => s + Number(i.totals?.grandTotal || 0), 0);
  const collected = invoices.reduce((s, i) => s + paidOf(i), 0);
  const pending = Math.max(0, totalSales - collected);
  const firstName = (actorName || 'Salesman').split(' ')[0];

  return (
    <div style={{ maxWidth: 820, margin: '0 auto' }}>
      <PageHead
        eyebrow={fmtDate(new Date())}
        title={t('Hi, {name}', { name: firstName })}
        subtitle={`${store.name} · ${t('Counter billing')}`}
      />

      <button
        type="button"
        className="btn-action btn-blue"
        style={{ width: '100%', padding: '0.95rem 1.25rem', fontSize: '1rem', borderRadius: 12, marginBottom: '1.15rem' }}
        onClick={() => onNavigate('generate-bill')}
      >
        <Plus size={20} /> {t('New Bill')}
      </button>

      <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', marginBottom: '1.15rem' }}>
        <div className="kpi-card">
          <span className="kpi-label">{t('Sales today')}</span>
          <div className="kpi-value num">{inr(totalSales)}</div>
          <div className="kpi-sub">{invoices.length} {t('bills')}</div>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">{t('Collected today')}</span>
          <div className="kpi-value num text-green">{inr(collected)}</div>
          <div className="kpi-sub">{pending > 0 ? `${inr(pending)} ${t('pending on today’s bills')}` : t('Nothing pending')}</div>
        </div>
      </div>

      <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', marginBottom: '1.25rem' }}>
        <button type="button" className="kpi-card" style={{ textAlign: 'center', cursor: 'pointer' }} onClick={() => onNavigate('returns-notes')}>
          <Wallet size={20} color="var(--primary)" style={{ margin: '0 auto 0.35rem' }} />
          <div className="strong" style={{ fontSize: '0.88rem' }}>{t('Sales Return')}</div>
        </button>
        <button type="button" className="kpi-card" style={{ textAlign: 'center', cursor: 'pointer' }} onClick={() => onNavigate('medicines-db')}>
          <Package size={20} color="var(--primary)" style={{ margin: '0 auto 0.35rem' }} />
          <div className="strong" style={{ fontSize: '0.88rem' }}>{t('Check Stock')}</div>
        </button>
        <button type="button" className="kpi-card" style={{ textAlign: 'center', cursor: 'pointer' }} onClick={() => onNavigate('buyers-stores')}>
          <Users size={20} color="var(--primary)" style={{ margin: '0 auto 0.35rem' }} />
          <div className="strong" style={{ fontSize: '0.88rem' }}>{t('Customers')}</div>
        </button>
      </div>

      <div className="box-card">
        <div className="box-card-header">
          <div className="box-card-title">{t('Today’s Bills')}</div>
          <button type="button" className="link-btn" onClick={() => onNavigate('invoices-history')}>{t('See all')}</button>
        </div>
        <div className="box-card-body" style={{ padding: '0.25rem 1.25rem' }}>
          {invoices.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>
              <Receipt size={26} style={{ opacity: 0.4, marginBottom: '0.4rem' }} />
              <div>{t('No bills created today yet.')}</div>
            </div>
          ) : (
            invoices.slice(0, 8).map(inv => (
              <div
                key={inv._id}
                onClick={() => onPrintInvoice?.(inv)}
                style={{
                  display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                  padding: '0.7rem 0', borderBottom: '1px solid var(--border-light)', cursor: 'pointer'
                }}
              >
                <div>
                  <div className="strong">{inv.customerName || 'Walk-in'}</div>
                  <div className="small muted num">{inv.invoiceNo} · {new Date(inv.createdAt || inv.date).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div className="strong num">{inr(inv.totals?.grandTotal || 0)}</div>
                  <PayBadge status={inv.paymentStatus} />
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
