import React, { useState } from 'react';
import { FileSpreadsheet, Upload, Download, CheckCircle, AlertTriangle } from 'lucide-react';
import { api } from '../api';
import { Modal, toast } from './ui';
import { useT } from '../prefs';

/**
 * "Export to Excel" + "Import from Excel" buttons for items / customers / suppliers.
 * Import is two-step: Check file (nothing saved, every problem listed) -> Import.
 */
export default function ExcelTools({ entity, store, userRole, onDone }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState(null);
  const [updateExisting, setUpdateExisting] = useState(false);
  const [check, setCheck] = useState(null);
  const [busy, setBusy] = useState(false);
  const canImport = userRole === 'owner';
  const canExport = userRole === 'owner' || userRole === 'ca';
  const label = { items: t('items'), customers: t('customers'), suppliers: t('suppliers') }[entity];

  const readFile = (f) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error(t('Could not read the file')));
    r.readAsDataURL(f);
  });

  const run = async (dryRun) => {
    if (!file) return toast.error(t('Choose a file first'));
    setBusy(true);
    try {
      const fileBase64 = await readFile(file);
      const res = await api.importData(entity, { storeId: store._id, fileName: file.name, fileBase64, dryRun, updateExisting });
      if (dryRun) setCheck(res);
      else {
        toast.success(t('Imported: {c} new, {u} updated, {s} skipped', { c: res.created, u: res.updated, s: res.skipped }) + (res.reactivated ? ` · ${t('{n} made active again', { n: res.reactivated })}` : ''));
        setOpen(false);
        setFile(null);
        setCheck(null);
        onDone?.();
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!canExport && !canImport) return null;

  return (
    <>
      {canExport && (
        <button className="btn-action btn-light" onClick={() => api.exportData(entity, store._id).catch(err => toast.error(err.message))} title={t('Download all {x} as an Excel file', { x: label })}>
          <Download size={14} /> {t('Export Excel')}
        </button>
      )}
      {canImport && (
        <button className="btn-action btn-light" onClick={() => { setOpen(true); setCheck(null); setFile(null); }}>
          <Upload size={14} /> {t('Import Excel')}
        </button>
      )}

      {open && (
        <Modal
          title={<span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><FileSpreadsheet size={16} /> {t('Import {x} from Excel', { x: label })}</span>}
          onClose={() => setOpen(false)}
          width={680}
          footer={<>
            <button className="btn-action btn-light" onClick={() => setOpen(false)}>{t('Cancel')}</button>
            <button className="btn-action btn-light" disabled={busy || !file} onClick={() => run(true)}>{busy && !check ? t('Checking…') : t('1. Check file')}</button>
            <button className="btn-action btn-blue" disabled={busy || !check || (check.created + check.updated) === 0} onClick={() => run(false)}>
              {t('2. Import now')}
            </button>
          </>}
        >
          <ol className="small" style={{ paddingLeft: '1.2rem', lineHeight: 1.7, marginBottom: '0.75rem' }}>
            <li>
              {t('Download the template, fill it in Excel and save it.')}{' '}
              <button type="button" className="link-btn" onClick={() => api.downloadTemplate(entity, store._id).catch(err => toast.error(err.message))}>{t('Download template')}</button>
            </li>
            <li>{t('Choose the file and click "Check file". Nothing is saved yet.')}</li>
            <li>{t('If the result looks right, click "Import now".')}</li>
          </ol>
          <input type="file" accept=".xlsx,.csv" className="form-input" onChange={e => { setFile(e.target.files?.[0] || null); setCheck(null); }} />
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: '0.6rem', fontSize: '0.82rem' }}>
            <input type="checkbox" checked={updateExisting} onChange={e => { setUpdateExisting(e.target.checked); setCheck(null); }} />
            {t('Update details of {x} that already exist (same name / GSTIN)', { x: label })}
          </label>
          {entity === 'items' && <div className="form-hint">{t('Stock quantities are added only for new items, so importing the same file twice never doubles stock.')}</div>}

          {check && (
            <div style={{ marginTop: '0.85rem' }}>
              <div className={`notice ${check.errors.length ? 'notice-warn' : 'notice-ok'}`}>
                {check.errors.length ? <AlertTriangle size={16} /> : <CheckCircle size={16} />}
                <div>
                  {t('{r} rows checked: {c} new, {u} will be updated, {s} already exist (skipped), {e} with problems.', { r: check.rows, c: check.created, u: check.updated, s: check.skipped, e: check.errors.length })}
                  {entity === 'items' && check.stockRows > 0 && <div>{t('{n} stock / batch rows will be added as opening stock.', { n: check.stockRows })}</div>}
                  {check.reactivated > 0 && <div>{t('{n} items deleted earlier (inactive) will be made active again.', { n: check.reactivated })}</div>}
                  {check.skippedInactive > 0 && <div className="strong">{t('{n} of the skipped items are inactive (deleted earlier). Tick "Update existing" to bring them back.', { n: check.skippedInactive })}</div>}
                  {check.errors.length > 0 && <div className="small">{t('Rows with problems are left out. Fix them in Excel and import again later.')}</div>}
                </div>
              </div>
              {check.errors.length > 0 && (
                <div className="table-responsive" style={{ maxHeight: 220 }}>
                  <table className="ms-table">
                    <thead><tr><th>{t('Row')}</th><th>{t('Problem')}</th></tr></thead>
                    <tbody>
                      {check.errors.slice(0, 200).map((e, i) => <tr key={i}><td className="mono">{e.row}</td><td className="small">{e.message}</td></tr>)}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
