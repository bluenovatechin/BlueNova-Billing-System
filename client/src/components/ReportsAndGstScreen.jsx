import React, { useEffect, useState } from 'react';
import { FileSpreadsheet, ShieldAlert, TrendingUp, ShoppingCart, Download, Info, Archive, PackageSearch, Wallet, Users } from 'lucide-react';
import { AuditPackCard, BatchTrace } from './AuditTools';
import { api } from '../api';
import { useT } from '../prefs';
import { inr, fmtDate, monthRange, financialYearRange, downloadCsv } from '../utils/format';
import { DateRange, Empty, toast, HelpLink } from './ui';

const taxSum = (t) => (t?.cgst || 0) + (t?.sgst || 0) + (t?.igst || 0);

export default function ReportsAndGstScreen({ store, profile, dataVersion }) {
  const t = useT();
  const showScheduleH = profile.features.scheduleH;
  const [tab, setTab] = useState('gst');
  const [range, setRange] = useState(monthRange());
  const [gst, setGst] = useState(null);
  const [scheduleH, setScheduleH] = useState([]);
  const [margins, setMargins] = useState(null);
  const [reorder, setReorder] = useState(null);
  const [collections, setCollections] = useState(null);
  const [staffActivity, setStaffActivity] = useState(null);

  useEffect(() => {
    let alive = true;
    const { from, to } = range;
    const jobs = [
      tab === 'gst' && api.getGstReport(store._id, from, to).then(r => alive && setGst(r)),
      tab === 'schedule-h' && api.getScheduleHReport(store._id, from, to).then(r => alive && setScheduleH(r)),
      tab === 'margins' && api.getMarginsReport(store._id, from, to).then(r => alive && setMargins(r)),
      tab === 'collections' && api.getCollectionsReport(store._id, from, to).then(r => alive && setCollections(r)),
      tab === 'staff' && api.getStaffActivityReport(store._id, from, to).then(r => alive && setStaffActivity(r)),
      tab === 'reorder' && api.getReorderReport(store._id).then(r => alive && setReorder(r))
    ].filter(Boolean);
    Promise.all(jobs).catch(err => toast.error(err.message));
    return () => { alive = false; };
  }, [store._id, range, tab, dataVersion]);

  const period = `${range.from || 'start'}_to_${range.to || 'today'}`;

  const exportGst = (kind) => {
    if (!gst) return;
    if (kind === 'hsn') {
      downloadCsv(`HSN-Summary-${period}.csv`, ['HSN', 'UQC', 'GST %', 'Total Qty', 'Taxable Value', 'IGST', 'CGST', 'SGST', 'Total Tax'],
        gst.hsnSummary.map(h => [h.hsn, h.unit, h.gstRate, h.qty, h.taxable, h.igst, h.cgst, h.sgst, (h.igst + h.cgst + h.sgst).toFixed(2)]));
    } else if (kind === 'b2b') {
      downloadCsv(`B2B-Invoices-${period}.csv`, ['GSTIN', 'Customer', 'Invoice No', 'Date', 'Invoice Value', 'Place of Supply', 'Taxable', 'IGST', 'CGST', 'SGST'],
        gst.b2b.map(r => [r.gstin, r.customerName, r.invoiceNo, new Date(r.date).toLocaleDateString('en-IN'), r.grandTotal, r.state, r.taxable, r.igst, r.cgst, r.sgst]));
    } else if (kind === 'b2c') {
      downloadCsv(`B2C-Invoices-${period}.csv`, ['Invoice No', 'Date', 'Customer', 'Place of Supply', 'Type', 'Invoice Value', 'Taxable', 'IGST', 'CGST', 'SGST'],
        gst.b2c.map(r => [r.invoiceNo, new Date(r.date).toLocaleDateString('en-IN'), r.customerName, r.state, r.isInterState && r.grandTotal > 100000 ? 'B2CL' : 'B2CS', r.grandTotal, r.taxable, r.igst, r.cgst, r.sgst]));
    } else if (kind === 'rate') {
      downloadCsv(`Rate-wise-${period}.csv`, ['GST %', 'Taxable', 'IGST', 'CGST', 'SGST'],
        gst.rateSummary.map(r => [r.gstRate, r.taxable, r.igst, r.cgst, r.sgst]));
    }
  };

  return (
    <div>
      <div className="toolbar">
        <div>
          <h1 className="page-title">Reports & GST</h1>
          <p className="page-subtitle">{t('Figures for your CA — always cross-check with Tally before filing returns')}</p>
        </div>
        {tab !== 'reorder' && (
          <div className="toolbar-group">
            <DateRange from={range.from} to={range.to} onChange={setRange} />
            <button className="btn-action btn-light btn-sm" onClick={() => setRange(monthRange())}>{t('This month')}</button>
            <button className="btn-action btn-light btn-sm" onClick={() => { const d = new Date(); d.setMonth(d.getMonth() - 1); setRange(monthRange(d)); }}>{t('Last month')}</button>
            <button className="btn-action btn-light btn-sm" onClick={() => setRange(financialYearRange())}>{t('This FY')}</button>
          </div>
        )}
      </div>

      <div className="tabs">
        <button className={`btn-action ${tab === 'gst' ? 'btn-blue' : 'btn-light'}`} onClick={() => setTab('gst')}><FileSpreadsheet size={14} /> {t('GST Summary')}</button>
        {showScheduleH && <button className={`btn-action ${tab === 'schedule-h' ? 'btn-blue' : 'btn-light'}`} onClick={() => setTab('schedule-h')}><ShieldAlert size={14} /> {t('Schedule H Register')}</button>}
        <button className={`btn-action ${tab === 'margins' ? 'btn-blue' : 'btn-light'}`} onClick={() => setTab('margins')}><TrendingUp size={14} /> {t('Profit & Margins')}</button>
        <button className={`btn-action ${tab === 'collections' ? 'btn-blue' : 'btn-light'}`} onClick={() => setTab('collections')}><Wallet size={14} /> {t('Collections')}</button>
        <button className={`btn-action ${tab === 'staff' ? 'btn-blue' : 'btn-light'}`} onClick={() => setTab('staff')}><Users size={14} /> {t('Staff Activity')}</button>
        <button className={`btn-action ${tab === 'reorder' ? 'btn-blue' : 'btn-light'}`} onClick={() => setTab('reorder')}><ShoppingCart size={14} /> {t('Reorder List')}</button>
        <button className={`btn-action ${tab === 'audit' ? 'btn-blue' : 'btn-light'}`} onClick={() => setTab('audit')}><Archive size={14} /> {t('Audit pack')}</button>
        {profile.features.batch && <button className={`btn-action ${tab === 'trace' ? 'btn-blue' : 'btn-light'}`} onClick={() => setTab('trace')}><PackageSearch size={14} /> {t('Batch trace')}</button>}
      </div>

      {tab === 'audit' && <AuditPackCard store={store} range={range} setRange={setRange} />}
      {tab === 'trace' && profile.features.batch && <BatchTrace store={store} profile={profile} />}

      {tab === 'gst' && gst && (
        <div>
          <div className="kpi-grid" style={{ marginBottom: '1.25rem' }}>
            <div className="kpi-card">
              <span className="kpi-label">{t('Output GST (sales − credit notes)')}</span>
              <div className="kpi-value">{inr(taxSum(gst.outwardTax))}</div>
              <div className="kpi-sub">Taxable {inr(gst.outwardTax.taxable, 0)} · CN tax −{inr(taxSum(gst.creditNoteTax))}</div>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">{t('Input tax credit (net)')}</span>
              <div className="kpi-value text-green">{inr(taxSum(gst.inputTaxCredit))}</div>
              <div className="kpi-sub">Purchases {inr(taxSum(gst.grossItc))} − debit notes {inr(taxSum(gst.debitNoteTax))} − reversal {inr(taxSum(gst.itcReversal))}</div>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">{t('Net GST payable (estimate)')}</span>
              <div className="kpi-value text-primary">{inr(gst.netGstPayable.cgst + gst.netGstPayable.sgst + gst.netGstPayable.igst)}</div>
              <div className="kpi-sub">CGST {inr(gst.netGstPayable.cgst)} · SGST {inr(gst.netGstPayable.sgst)} · IGST {inr(gst.netGstPayable.igst)}</div>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">{t('Documents issued')}</span>
              <div className="kpi-value">{gst.documentsIssued.total}</div>
              <div className="kpi-sub">{gst.documentsIssued.from || '—'} → {gst.documentsIssued.to || '—'} · {gst.documentsIssued.cancelled} cancelled</div>
            </div>
          </div>

          <div className="notice">
            <Info size={16} />
            <div>
              B2B {gst.b2bCount} · B2C large (inter-state &gt; ₹1 lakh) {gst.b2clCount} · B2C small {gst.b2csCount} · Credit notes {gst.creditNotesCount} · Debit notes {gst.debitNotesCount}
              {gst.unregisteredPurchases.count > 0 && <> · <strong>{gst.unregisteredPurchases.count}</strong> purchase bill(s) worth {inr(gst.unregisteredPurchases.value, 0)} have no supplier GSTIN, so no ITC is counted on them.</>}
              {gst.writeOffCount > 0 && <> · ITC of {inr(taxSum(gst.itcReversal))} on {gst.writeOffCount} write-off(s) must be reversed.</>}
              {' '}Net payable here ignores opening ITC balance, RCM and interest — your CA files the final figures.
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr', gap: '1.25rem' }}>
            <div className="box-card">
              <div className="box-card-header"><div className="box-card-title">{t('Rate-wise outward (net)')}</div><button className="btn-action btn-light btn-sm" onClick={() => exportGst('rate')}><Download size={13} /> CSV</button></div>
              <table className="ms-table">
                <thead><tr><th>{t('GST %')}</th><th className="right">{t('Taxable')}</th><th className="right">{t('Tax')}</th></tr></thead>
                <tbody>
                  {gst.rateSummary.length === 0 && <Empty colSpan={3}>{t('No sales')}</Empty>}
                  {gst.rateSummary.map(r => <tr key={r.gstRate}><td className="strong">{r.gstRate}%</td><td className="right">{inr(r.taxable)}</td><td className="right">{inr(taxSum(r))}</td></tr>)}
                </tbody>
              </table>
            </div>
            <div className="box-card">
              <div className="box-card-header">
                <div className="box-card-title">{t('HSN summary (GSTR-1 Table 12)')} <HelpLink guide="ca">{t('What to send to your CA')}</HelpLink></div>
                <div className="toolbar-group">
                  <button className="btn-action btn-light btn-sm" onClick={() => exportGst('hsn')}><Download size={13} /> {t('HSN CSV')}</button>
                  <button className="btn-action btn-light btn-sm" onClick={() => exportGst('b2b')}><Download size={13} /> {t('B2B CSV')}</button>
                  <button className="btn-action btn-light btn-sm" onClick={() => exportGst('b2c')}><Download size={13} /> {t('B2C CSV')}</button>
                </div>
              </div>
              <div className="table-responsive">
                <table className="ms-table">
                  <thead><tr><th>HSN</th><th>UQC</th><th className="center">{t('Rate')}</th><th className="right">{t('Qty')}</th><th className="right">{t('Taxable')}</th><th className="right">IGST</th><th className="right">CGST</th><th className="right">SGST</th></tr></thead>
                  <tbody>
                    {gst.hsnSummary.length === 0 && <Empty colSpan={8}>{t('No sales in this period')}</Empty>}
                    {gst.hsnSummary.map((h, i) => (
                      <tr key={i}>
                        <td className="mono strong">{h.hsn || <span className="text-red">{t('missing')}</span>}</td>
                        <td className="small">{h.unit}</td>
                        <td className="center"><span className="ms-badge ms-badge-blue">{h.gstRate}%</span></td>
                        <td className="right">{h.qty}</td>
                        <td className="right">{inr(h.taxable)}</td>
                        <td className="right">{inr(h.igst)}</td>
                        <td className="right">{inr(h.cgst)}</td>
                        <td className="right">{inr(h.sgst)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="box-card">
            <div className="box-card-header"><div className="box-card-title">B2B invoices ({gst.b2bCount})</div></div>
            <div className="table-responsive">
              <table className="ms-table">
                <thead><tr><th>{t('Invoice')}</th><th>{t('Date')}</th><th>{t('Customer')}</th><th>GSTIN</th><th>{t('State')}</th><th className="right">{t('Taxable')}</th><th className="right">{t('Tax')}</th><th className="right">{t('Total')}</th></tr></thead>
                <tbody>
                  {gst.b2b.length === 0 && <Empty colSpan={8}>{t('No B2B invoices')}</Empty>}
                  {gst.b2b.map(r => (
                    <tr key={r.invoiceNo}><td className="mono strong">{r.invoiceNo}</td><td>{fmtDate(r.date)}</td><td>{r.customerName}</td><td className="mono small">{r.gstin}</td><td>{r.state}</td><td className="right">{inr(r.taxable)}</td><td className="right">{inr(r.cgst + r.sgst + r.igst)}</td><td className="right strong">{inr(r.grandTotal)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'schedule-h' && showScheduleH && (
        <div className="box-card">
          <div className="box-card-header">
            <div className="box-card-title">{t('Schedule H / H1 / X sales register')}</div>
            <button className="btn-action btn-light btn-sm" onClick={() => downloadCsv(`Schedule-H-${period}.csv`, ['Date', 'Invoice', 'Buyer', 'Buyer DL', 'Medicine', 'Category', 'Batch', 'Expiry', 'Qty'], scheduleH.map(r => [new Date(r.date).toLocaleDateString('en-IN'), r.invoiceNo, r.buyerName, r.buyerDlNumber, r.medicineName, r.drugCategory, r.batchNo, r.expiryDate, r.qty]))}>
              <Download size={13} /> CSV
            </button>
          </div>
          <div className="table-responsive">
            <table className="ms-table">
              <thead><tr><th>{t('Date')}</th><th>{t('Invoice')}</th><th>{t('Buyer / Patient')}</th><th>{t('Buyer DL')}</th><th>{t('Medicine')}</th><th>{t('Category')}</th><th>{t('Batch · Exp')}</th><th className="right">{t('Qty')}</th></tr></thead>
              <tbody>
                {scheduleH.length === 0 && <Empty colSpan={8}>{t('No scheduled-drug sales in this period (set the drug category on each medicine)')}</Empty>}
                {scheduleH.map((r, i) => (
                  <tr key={i}>
                    <td>{fmtDate(r.date)}</td>
                    <td className="mono strong">{r.invoiceNo}</td>
                    <td>{r.buyerName}</td>
                    <td className="mono small">{r.buyerDlNumber || <span className="text-amber">{t('missing')}</span>}</td>
                    <td>{r.medicineName}</td>
                    <td><span className="ms-badge ms-badge-amber">{r.drugCategory}</span></td>
                    <td className="mono small">{r.batchNo || '—'} · {r.expiryDate || '—'}</td>
                    <td className="right strong">{r.qty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'margins' && margins && (
        <div>
          <div className="kpi-grid" style={{ marginBottom: '1.25rem' }}>
            <div className="kpi-card">
              <span className="kpi-label">{t('Gross sales − Returns')}</span>
              <div className="kpi-value">{inr(margins.totalRevenue, 0)}</div>
              <div className="kpi-sub">Gross {inr(margins.grossRevenue ?? margins.totalRevenue, 0)} · Returned {inr(margins.returnsRevenue || 0, 0)}</div>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">{t('Cost of goods (incl. free qty)')}</span>
              <div className="kpi-value">{inr(margins.totalCost, 0)}</div>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">{t('Gross profit')}</span>
              <div className="kpi-value text-green">{inr(margins.totalProfit, 0)}</div>
              <div className="kpi-sub">{margins.overallMarginPercent}% margin</div>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">{t('Write-offs & Expenses')}</span>
              <div className="kpi-value text-red">{inr((margins.writeOffLoss || 0) + (margins.totalExpenses || 0), 0)}</div>
              <div className="kpi-sub">Write-off {inr(margins.writeOffLoss || 0, 0)} · Exp {inr(margins.totalExpenses || 0, 0)}</div>
            </div>
            <div className="kpi-card">
              <span className="kpi-label">{t('Net Profit / Loss')}</span>
              <div className={`kpi-value ${(margins.netProfit ?? margins.totalProfit) >= 0 ? 'text-green' : 'text-red'}`}>
                {inr(margins.netProfit ?? margins.totalProfit, 0)}
              </div>
              <div className="kpi-sub">After returns, write-offs & expenses</div>
            </div>
          </div>
          {margins.itemsWithoutCost > 0 && (
            <div className="notice notice-warn">{margins.itemsWithoutCost} item(s) have no purchase rate, so their profit is overstated. Enter purchase bills or set the purchase rate on the item.</div>
          )}
          <div className="box-card">
            <div className="table-responsive">
              <table className="ms-table">
                <thead><tr><th>{t('Item')}</th><th className="right">{t('Sold qty')}</th><th className="right">{t('Returned')}</th><th className="right">{t('Free qty')}</th><th className="right">{t('Net revenue')}</th><th className="right">{t('Cost')}</th><th className="right">{t('Profit')}</th><th className="right">{t('Margin')}</th></tr></thead>
                <tbody>
                  {margins.items.length === 0 && <Empty colSpan={8}>{t('No sales in this period')}</Empty>}
                  {margins.items.map((it, i) => (
                    <tr key={i}>
                      <td className="strong">{it.name}{it.missingCost && <span className="small text-amber"> {t('· no cost')}</span>}</td>
                      <td className="right">{it.soldQty}</td>
                      <td className="right text-red">{it.returnedQty ? `${it.returnedQty} (${inr(it.returnedValue || 0)})` : '0'}</td>
                      <td className="right text-amber">{it.freeQty}</td>
                      <td className="right">{inr(it.revenue)}</td>
                      <td className="right">{inr(it.cost)}</td>
                      <td className={`right strong ${it.profit >= 0 ? 'text-green' : 'text-red'}`}>{inr(it.profit)}</td>
                      <td className="right"><span className="ms-badge ms-badge-blue">{it.marginPercent}%</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'reorder' && reorder && (
        <div className="box-card">
          <div className="box-card-header">
            <div className="box-card-title">Items at or below their low-stock level, grouped by {profile.mfgLabel.toLowerCase()}</div>
            <button className="btn-action btn-light btn-sm" onClick={() => downloadCsv('Reorder-List.csv', [profile.mfgLabel, 'Item', 'HSN', 'In stock', 'Min', 'Suggested qty', 'Est. cost'],
              Object.entries(reorder.byManufacturer).flatMap(([m, list]) => list.map(p => [m, p.name, p.hsn, p.currentStock, p.minStock, p.suggestedOrderQty, p.estimatedCost])))}>
              <Download size={13} /> CSV
            </button>
          </div>
          <div className="box-card-body">
            {Object.keys(reorder.byManufacturer).length === 0 && <div className="muted center">{t('All items are above their minimum stock.')}</div>}
            {Object.entries(reorder.byManufacturer).map(([mfg, list]) => (
              <div key={mfg} style={{ marginBottom: '1.25rem' }}>
                <div className="strong" style={{ marginBottom: '0.4rem' }}>{mfg}</div>
                <table className="ms-table">
                  <thead><tr><th>{t('Item')}</th><th>HSN</th><th className="right">{t('In stock')}</th><th className="right">{t('Min')}</th><th className="right">{t('Order qty')}</th><th className="right">{t('Est. cost')}</th></tr></thead>
                  <tbody>
                    {list.map(p => (
                      <tr key={p._id}>
                        <td className="strong">{p.name}</td>
                        <td className="mono">{p.hsn}</td>
                        <td className="right text-red strong">{p.currentStock} {p.unit}</td>
                        <td className="right">{p.minStock}</td>
                        <td className="right strong text-primary">{p.suggestedOrderQty}</td>
                        <td className="right">{inr(p.estimatedCost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'collections' && collections && (
        <div>
          <div className="kpi-grid" style={{ marginBottom: '1.25rem' }}>
            <div className="kpi-card">
              <span className="kpi-label">{t('Total Collected')}</span>
              <div className="kpi-value num text-green">{inr(collections.total)}</div>
            </div>
            {Object.entries(collections.byMethod || {}).map(([m, val]) => (
              <div key={m} className="kpi-card">
                <span className="kpi-label" style={{ textTransform: 'uppercase' }}>{m}</span>
                <div className="kpi-value num">{inr(val)}</div>
              </div>
            ))}
          </div>
          <div className="box-card">
            <div className="table-responsive">
              <table className="ms-table">
                <thead><tr><th>{t('Date')}</th><th>{t('Reference')}</th><th>{t('Party')}</th><th>{t('Type')}</th><th>{t('Mode')}</th><th className="right">{t('Amount')}</th></tr></thead>
                <tbody>
                  {collections.rows.length === 0 && <Empty colSpan={6}>{t('No collections in this period')}</Empty>}
                  {collections.rows.map((r, i) => (
                    <tr key={i}>
                      <td>{fmtDate(r.date)}</td>
                      <td className="mono strong">{r.ref}</td>
                      <td>{r.party}</td>
                      <td>{r.kind}</td>
                      <td><span className="ms-badge ms-badge-gray" style={{ textTransform: 'uppercase' }}>{r.method}</span></td>
                      <td className="right strong num text-green">{inr(r.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'staff' && staffActivity && (
        <div className="box-card">
          <div className="box-card-header"><div className="box-card-title">{t('Staff Activity Summary')}</div></div>
          <div className="table-responsive">
            <table className="ms-table">
              <thead><tr><th>{t('Staff / User')}</th><th>{t('Role')}</th><th className="right">{t('Bills')}</th><th className="right">{t('Cancelled')}</th><th className="right">{t('Returns')}</th><th className="right">{t('Sales Total')}</th><th className="right">{t('Collected')}</th></tr></thead>
              <tbody>
                {staffActivity.rows.length === 0 && <Empty colSpan={7}>{t('No staff activity in this period')}</Empty>}
                {staffActivity.rows.map((r, i) => (
                  <tr key={i}>
                    <td className="strong">{r.name}</td>
                    <td><span className="ms-badge ms-badge-blue" style={{ textTransform: 'uppercase' }}>{r.role}</span></td>
                    <td className="right num">{r.bills}</td>
                    <td className="right num text-red">{r.cancelled}</td>
                    <td className="right num text-amber">{r.returnsCount}</td>
                    <td className="right strong num">{inr(r.salesTotal)}</td>
                    <td className="right strong num text-green">{inr(r.collected)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
