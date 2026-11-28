import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Trash2, Save, Printer, RotateCcw, Check, AlertTriangle, UserPlus, Share2, X, Search, ChevronDown, ChevronUp, User } from 'lucide-react';
import { api } from '../api';
import { numberToWordsINR } from '../utils/words';
import { GST_RATES, STATES, stateByName, variantLabelOf, daysToExpiry } from '../utils/industry';
import { inr, localDateStr, addDays } from '../utils/format';
import { Modal, Field, ComboBox, toast } from './ui';
import { useT } from '../prefs';
import { fillTemplate, templateOf } from '../utils/printFormat';
import { setDirty, getRecent, pushRecent, saveDraft, loadDraft } from '../utils/uxState';

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
let rowSeq = 1;
const MODES = [['Cash', 'Cash'], ['UPI', 'UPI'], ['Card', 'Card'], ['Credit', 'Credit']];

function blankBuyer(state) {
  return { name: '', phone: '', gstin: '', state, address: '', dlNumber: '', area: '', buyerId: '' };
}

/** Earliest-expiry batch that still has stock and is not expired (what FEFO would sell first). */
function fefoBatch(p) {
  return (p.batches || [])
    .filter(b => Number(b.qty) > 0)
    .map(b => ({ ...b, days: daysToExpiry(b.expiryDate) }))
    .filter(b => b.days === null || b.days >= 0)
    .sort((a, b) => (a.days ?? 99999) - (b.days ?? 99999))[0] || null;
}

function rowFromProduct(p, profile, extra = {}) {
  // Pharma / FMCG: start on the FEFO batch with that batch's own rate and MRP
  const b = profile.features.batch && !extra.variantLabel ? fefoBatch(p) : null;
  return {
    key: rowSeq++,
    productId: p._id,
    name: p.name,
    hsn: p.hsn || '',
    unit: p.unit || profile.defaults.unit,
    batchNo: '',
    expiryDate: '',
    variantLabel: '',
    serialNo: '',
    warrantyMonths: profile.features.warranty && p.warrantyMonths ? String(p.warrantyMonths) : '',
    qty: '1',
    free: '',
    rate: String(b && Number(b.saleRate) > 0 ? b.saleRate : (p.price ?? p.saleRate ?? 0)),
    mrp: String((b && Number(b.mrp) > 0 ? b.mrp : p.mrp) || ''),
    schemePercent: '',
    discountPercent: '',
    gstRate: String(p.gstRate ?? profile.defaults.gstRate),
    taxInclusive: Boolean(p.taxInclusive),
    ...(b ? { batchNo: b.batchNo, expiryDate: b.expiryDate || '' } : {}),
    ...extra
  };
}

function freeRow(name, profile) {
  return {
    key: rowSeq++, productId: '', name, hsn: profile.defaults.hsn || '', unit: profile.defaults.unit, batchNo: '', expiryDate: '',
    variantLabel: '', serialNo: '', warrantyMonths: '', qty: '1', free: '', rate: '', mrp: '', schemePercent: '', discountPercent: '',
    gstRate: String(profile.defaults.gstRate), taxInclusive: false
  };
}

/** Same maths as shared/gst.js on the server (kept identical on purpose). */
function calcLine(r, isInterState) {
  const qty = Number(r.qty || 0);
  const rate = Number(r.rate || 0);
  const gstRate = Number(r.gstRate || 0);
  const gross = qty * rate;
  const kept = (1 - Number(r.schemePercent || 0) / 100) * (1 - Number(r.discountPercent || 0) / 100);
  const discount = kept < 1 ? round2(gross * (1 - kept)) : 0;
  const net = gross - discount;
  const taxable = r.taxInclusive ? round2(gstRate ? (net * 100) / (100 + gstRate) : net) : round2(net);
  const cgst = isInterState ? 0 : round2(taxable * (gstRate / 2) / 100);
  const igst = isInterState ? round2(taxable * gstRate / 100) : 0;
  return { gross, discount, taxable, cgst, sgst: cgst, igst, total: round2(taxable + cgst + cgst + igst), gstRate };
}

export default function GenerateBillScreen({ store, profile, userRole, customers, products, editingInvoice, onDone, onCancelEdit, onCustomerAdded }) {
  const t = useT();
  const f = profile.features;
  const isEdit = Boolean(editingInvoice);
  const today = localDateStr();

  // ---------------------------------------------------------------- state
  const [invoiceDate, setInvoiceDate] = useState(today);
  const [dueDate, setDueDate] = useState(addDays(today, store.billDefaults?.dueDays ?? 21));
  const [invoiceMode, setInvoiceMode] = useState(store.billDefaults?.billMode || 'Cash');
  const [taxSystem, setTaxSystem] = useState('Auto (Based on GSTIN)');
  const [transporterName, setTransporterName] = useState('');
  const [lrNumber, setLrNumber] = useState('');
  const [lrDate, setLrDate] = useState('');
  const [notes, setNotes] = useState('');
  const [showDetails, setShowDetails] = useState(false);
  const [nextNo, setNextNo] = useState('');

  const [customerId, setCustomerId] = useState('');
  const [buyer, setBuyer] = useState(blankBuyer(store.state));
  const [custQuery, setCustQuery] = useState('');
  const [showBuyerMore, setShowBuyerMore] = useState(false);
  const [newCustomer, setNewCustomer] = useState(null);

  const [rows, setRows] = useState([]);
  const [search, setSearch] = useState('');
  const [paidNow, setPaidNow] = useState('');
  const [warnings, setWarnings] = useState([]);
  const [serverError, setServerError] = useState('');
  const [saving, setSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState(null);
  const savingRef = useRef(false);
  const searchRef = useRef(null);
  const custRef = useRef(null);
  const qtyRefs = useRef({});
  const focusQtyKey = useRef(null);

  const activeProducts = useMemo(() => products.filter(p => p.status !== 'inactive'), [products]);
  const productById = useMemo(() => new Map(products.map(p => [p._id, p])), [products]);

  // Load an invoice for editing
  useEffect(() => {
    if (!editingInvoice) return;
    const inv = editingInvoice;
    setInvoiceDate(localDateStr(inv.date));
    setDueDate(inv.dueDate ? localDateStr(inv.dueDate) : '');
    setInvoiceMode(inv.invoiceMode || 'Credit');
    setTaxSystem(inv.taxSystem || 'Auto (Based on GSTIN)');
    setTransporterName(inv.transporterName === 'DIRECT' ? '' : (inv.transporterName || ''));
    setLrNumber(inv.lrNumber || '');
    setLrDate(inv.lrDate || '');
    setNotes(inv.notes || '');
    setCustomerId(inv.customerId || '');
    setBuyer({
      name: inv.customerName, phone: inv.customerPhone || '', gstin: inv.customerGstin || '', state: inv.customerState || store.state,
      address: inv.customerAddress || '', dlNumber: inv.customerDlNumber || '', area: inv.area || '', buyerId: inv.buyerId || ''
    });
    setRows(inv.lines.map(l => ({
      key: rowSeq++,
      productId: l.productId || '',
      name: l.name,
      hsn: l.hsn || '',
      unit: l.unit || '',
      batchNo: (l.batchAllocations?.length > 1 ? '' : l.batchNo) || '',
      expiryDate: l.expiryDate || '',
      variantLabel: l.variantLabel || '',
      serialNo: l.serialNo || '',
      warrantyMonths: l.warrantyMonths ? String(l.warrantyMonths) : '',
      qty: String(l.qty),
      free: l.free ? String(l.free) : '',
      rate: String(l.rate),
      mrp: l.mrp ? String(l.mrp) : '',
      schemePercent: l.schemePercent ? String(l.schemePercent) : '',
      discountPercent: l.discountPercent ? String(l.discountPercent) : '',
      gstRate: String(l.gstRate),
      taxInclusive: Boolean(l.taxInclusive)
    })));
    editSnapshot.current = null; // taken on the next render, once the rows are in
  }, [editingInvoice, store.state]);

  // ---------------------------------------------------------------- unsaved work, drafts, recent lists
  const editSnapshot = useRef(null);
  const rowsSig = (list) => JSON.stringify(list.map(({ key, ...r }) => r));
  useEffect(() => {
    if (isEdit && editSnapshot.current === null && rows.length) editSnapshot.current = rowsSig(rows);
  });
  const editChanged = isEdit && editSnapshot.current !== null && rowsSig(rows) !== editSnapshot.current;
  // Editing a saved bill: warn before leaving with changes. A new bill is kept as a draft instead.
  useEffect(() => { setDirty('bill', editChanged, 'Your changes to this bill are not saved. Leave and lose them?'); }, [editChanged]);
  useEffect(() => () => setDirty('bill', false), []);

  // Draft: a new bill survives a reload, a closed browser or moving to another screen
  const [draftOffer, setDraftOffer] = useState(() => {
    if (editingInvoice) return null;
    const d = loadDraft(store._id);
    return d && d.rows?.length ? d : null;
  });
  useEffect(() => {
    if (isEdit) return undefined;
    if (!rows.length) { if (!draftOffer) saveDraft(store._id, null); return undefined; }
    const id = setTimeout(() => saveDraft(store._id, {
      rows, customerId, buyer, invoiceMode, paidNow, notes, transporterName, lrNumber, lrDate, dueDate, taxSystem
    }), 400);
    return () => clearTimeout(id);
  }, [rows, customerId, buyer, invoiceMode, paidNow, notes, transporterName, lrNumber, lrDate, dueDate, taxSystem, isEdit, store._id, draftOffer]);
  const restoreDraft = () => {
    const d = draftOffer;
    setRows(d.rows.map(r => ({ ...r, key: rowSeq++ })));
    if (d.customerId && customers.some(c => c._id === d.customerId)) setCustomerId(d.customerId); else setCustomerId('');
    setBuyer(d.buyer || blankBuyer(store.state));
    setInvoiceMode(d.invoiceMode || 'Cash');
    setPaidNow(d.paidNow ?? '');
    setNotes(d.notes || ''); setTransporterName(d.transporterName || ''); setLrNumber(d.lrNumber || ''); setLrDate(d.lrDate || '');
    if (d.dueDate) setDueDate(d.dueDate);
    if (d.taxSystem) setTaxSystem(d.taxSystem);
    setDraftOffer(null);
    toast.info(t('Draft restored. Check rates and stock before saving.'));
  };
  const discardDraft = () => { setDraftOffer(null); if (!rows.length) saveDraft(store._id, null); };

  const recentCustomers = useMemo(() => getRecent(store._id, 'customers').map(id => customers.find(c => c._id === id)).filter(Boolean).slice(0, 6),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [customers, store._id, lastSaved]);
  const recentItems = useMemo(() => getRecent(store._id, 'items').map(id => products.find(p => p._id === id && p.status !== 'inactive')).filter(Boolean).slice(0, 8),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [products, store._id, lastSaved]);

  useEffect(() => {
    if (isEdit) return;
    api.nextInvoiceNumber(store._id, invoiceDate).then(r => setNextNo(r.invoiceNo)).catch(() => setNextNo(''));
  }, [store._id, invoiceDate, isEdit, lastSaved]);

  // Focus the qty box of a row that was just added
  useEffect(() => {
    if (focusQtyKey.current && qtyRefs.current[focusQtyKey.current]) {
      qtyRefs.current[focusQtyKey.current].focus();
      qtyRefs.current[focusQtyKey.current].select();
      focusQtyKey.current = null;
    }
  }, [rows]);

  useEffect(() => { if (!isEdit) searchRef.current?.focus(); }, [isEdit]);

  // ---------------------------------------------------------------- GST place of supply
  const walkIn = !customerId && !buyer.gstin;
  const buyerCode = buyer.gstin && buyer.gstin.length >= 2 ? buyer.gstin.slice(0, 2) : stateByName(buyer.state)?.code;
  let isInterState = Boolean(!walkIn && buyerCode && buyerCode !== store.stateCode);
  if (taxSystem.startsWith('Inter')) isInterState = true;
  if (taxSystem.startsWith('Intra')) isInterState = false;

  const calc = rows.map(r => calcLine(r, isInterState));
  const totals = useMemo(() => {
    const tt = { gross: 0, discount: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, qty: 0 };
    rows.forEach((r, i) => {
      if (!(Number(r.qty) > 0)) return;
      const c = calc[i];
      tt.gross += c.gross; tt.discount += c.discount; tt.taxable += c.taxable; tt.cgst += c.cgst; tt.sgst += c.sgst; tt.igst += c.igst;
      tt.qty += Number(r.qty) + Number(r.free || 0);
    });
    const before = round2(tt.taxable + tt.cgst + tt.sgst + tt.igst);
    const grand = Math.round(before);
    return { ...tt, before, grand, roundOff: round2(grand - before) };
  }, [rows, calc]);

  const paidValue = paidNow === '' ? (invoiceMode === 'Credit' ? 0 : totals.grand) : Number(paidNow);
  const balance = round2(totals.grand - paidValue);

  // ---------------------------------------------------------------- server preview (stock warnings, GSTIN errors)
  const linesPayload = useCallback(() => rows
    .filter(r => r.name.trim() && Number(r.qty) > 0)
    .map(r => ({
      productId: r.productId || undefined,
      name: r.name.trim(),
      hsn: r.hsn,
      unit: r.unit || undefined,
      batchNo: r.batchNo,
      expiryDate: r.expiryDate,
      variantLabel: r.variantLabel,
      serialNo: r.serialNo,
      warrantyMonths: Number(r.warrantyMonths || 0),
      qty: Number(r.qty),
      free: Number(r.free || 0),
      rate: Number(r.rate || 0),
      mrp: Number(r.mrp || 0),
      schemePercent: Number(r.schemePercent || 0),
      discountPercent: Number(r.discountPercent || 0),
      gstRate: Number(r.gstRate === '' ? profile.defaults.gstRate : r.gstRate),
      taxInclusive: Boolean(r.taxInclusive)
    })), [rows, profile.defaults.gstRate]);

  const buyerPayload = () => (customerId
    ? { customerId }
    : {
      walkIn: !buyer.gstin,
      customerName: buyer.name.trim() || 'Walk-in Customer',
      customerPhone: buyer.phone,
      customerGstin: buyer.gstin,
      customerState: buyer.state,
      customerAddress: buyer.address,
      customerDlNumber: buyer.dlNumber,
      area: buyer.area,
      buyerId: buyer.buyerId
    });

  useEffect(() => {
    if (isEdit) return undefined;
    const lines = linesPayload();
    if (!lines.length) {
      setWarnings([]);
      setServerError('');
      return undefined;
    }
    const timer = setTimeout(() => {
      api.previewInvoice({ storeId: store._id, ...buyerPayload(), taxSystem, lines })
        .then(r => { setWarnings(r.warnings || []); setServerError(''); })
        .catch(err => setServerError(err.message));
    }, 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linesPayload, customerId, buyer.gstin, buyer.state, taxSystem, store._id, isEdit]);

  // ---------------------------------------------------------------- items
  const updateRow = (key, patch) => setRows(prev => prev.map(r => (r.key === key ? { ...r, ...patch } : r)));
  const removeRow = (key) => setRows(prev => prev.filter(r => r.key !== key));

  const itemMatches = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) {
      // Nothing typed yet: the items billed most recently come first
      const recentIds = getRecent(store._id, 'items');
      const recent = recentIds.map(id => activeProducts.find(p => p._id === id)).filter(Boolean);
      return [...recent, ...activeProducts.filter(p => !recentIds.includes(p._id))].slice(0, 40);
    }
    const exact = activeProducts.filter(p => (p.barcode || '').toLowerCase() === s || (p.sku || '').toLowerCase() === s
      || (p.variants || []).some(v => (v.barcode || '').toLowerCase() === s || (v.sku || '').toLowerCase() === s));
    if (exact.length) return exact;
    return activeProducts.filter(p => p.name.toLowerCase().includes(s) || (p.composition || '').toLowerCase().includes(s)
      || (p.manufacturer || '').toLowerCase().includes(s) || (p.hsn || '').startsWith(s)).slice(0, 40);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProducts, search, store._id, lastSaved]);

  const addProduct = (p) => {
    const code = search.trim().toLowerCase();
    const variant = (p.variants || []).find(v => (v.barcode || '').toLowerCase() === code || (v.sku || '').toLowerCase() === code);
    const label = variant ? variantLabelOf(variant) : '';
    setRows(prev => {
      // Scanning the same item again adds 1 (not for serial-numbered goods)
      const same = !f.serial && prev.find(r => r.productId === p._id && r.variantLabel === label);
      if (same) {
        focusQtyKey.current = same.key;
        return prev.map(r => (r.key === same.key ? { ...r, qty: String(Number(r.qty || 0) + 1) } : r));
      }
      const row = rowFromProduct(p, profile, label ? { variantLabel: label, ...(variant.saleRate ? { rate: String(variant.saleRate) } : {}) } : {});
      focusQtyKey.current = row.key;
      return [...prev, row];
    });
    setSearch('');
  };

  const addFreeText = () => {
    const name = search.trim();
    if (!name) return;
    const row = freeRow(name, profile);
    focusQtyKey.current = row.key;
    setRows(prev => [...prev, row]);
    setSearch('');
  };

  const backToSearch = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      searchRef.current?.focus();
    }
  };

  // ---------------------------------------------------------------- customer
  const custMatches = useMemo(() => {
    const q = custQuery.trim().toLowerCase();
    const live = customers.filter(c => c.status !== 'inactive');
    if (!q) return live.slice(0, 30);
    return live.filter(c => c.name.toLowerCase().includes(q) || (c.phone || '').includes(q)
      || (c.gstin || '').toLowerCase().includes(q) || (c.area || '').toLowerCase().includes(q)).slice(0, 30);
  }, [customers, custQuery]);

  // Buyer's running balance and credit limit, shown on the customer card
  const [custBal, setCustBal] = useState(null);
  useEffect(() => {
    setCustBal(null);
    if (!customerId || isEdit) return;
    api.getPartyBalance(store._id, 'customer', customerId).then(setCustBal).catch(() => {});
  }, [customerId, isEdit, store._id]);
  const afterBill = custBal ? round2(custBal.balance + Math.max(0, balance)) : 0;
  const overLimit = Boolean(custBal && custBal.creditLimit > 0 && balance > 0.5 && afterBill > custBal.creditLimit + 0.5);

  const selectCustomer = (c) => {
    if (Number(c.creditDays) > 0) setDueDate(addDays(invoiceDate, Number(c.creditDays)));
    setCustomerId(c._id);
    setBuyer({ name: c.name, phone: c.phone || '', gstin: c.gstin || '', state: c.state || store.state, address: c.address || '', dlNumber: c.dlNumber || '', area: c.area || '', buyerId: c.buyerId || '' });
    setCustQuery('');
    if (invoiceMode === 'Cash' && paidNow === '') { /* keep cash; owner can switch to credit */ }
    searchRef.current?.focus();
  };

  const setWalkIn = () => {
    setCustomerId('');
    setBuyer(blankBuyer(store.state));
    setCustQuery('');
  };

  // ---------------------------------------------------------------- save
  const resetForm = () => {
    setRows([]);
    setPaidNow('');
    setNotes('');
    setTransporterName('');
    setLrNumber('');
    setLrDate('');
    setWarnings([]);
    setServerError('');
    setWalkIn();
    setInvoiceMode(store.billDefaults?.billMode || 'Cash');
    setInvoiceDate(localDateStr());
    setDueDate(addDays(localDateStr(), store.billDefaults?.dueDays ?? 21));
    setTimeout(() => searchRef.current?.focus(), 50);
  };

  const save = async (andPrint = false, fromKeyboard = false) => {
    if (savingRef.current) return;
    const lines = linesPayload();
    if (!lines.length) return fromKeyboard ? undefined : toast.error(t('Add at least one item with a quantity'));
    const noRate = rows.find(r => !r.productId && Number(r.qty) > 0 && !(Number(r.rate) > 0));
    if (noRate) return toast.error(t('Enter the rate for "{name}"', { name: noRate.name }));
    if (f.variants) {
      const missing = rows.find(r => r.productId && productById.get(r.productId)?.variants?.length && !r.variantLabel && Number(r.qty) > 0);
      if (missing) return toast.error(t('Choose the size / colour for "{name}"', { name: missing.name }));
    }
    if (!isEdit && balance > 0.5 && !customerId && !buyer.name.trim()) {
      return toast.error(t('This bill is not fully paid. Enter the customer name and phone (or pick a saved customer) to record the udhaar.'));
    }

    let overrideCreditLimit = false;
    if (!isEdit && overLimit) {
      const msg = t('{name} will owe {amt} after this bill — credit limit is {limit}.', { name: buyer.name, amt: inr(afterBill), limit: inr(custBal.creditLimit, 0) });
      if (store.creditLimitAction === 'block') {
        if (userRole !== 'owner') return toast.error(`${msg} ${t('Take payment, or ask the Owner to allow it.')}`);
        if (!window.confirm(`${msg}\n\n${t('Allow this bill anyway?')}`)) return;
        overrideCreditLimit = true;
      } else if (!window.confirm(`${msg}\n\n${t('Save the bill anyway?')}`)) return;
    }

    savingRef.current = true;
    setSaving(true);
    try {
      let inv;
      setDirty('bill', false);
      if (isEdit) {
        inv = await api.updateInvoice(editingInvoice._id, { lines, date: invoiceDate, dueDate, transporterName, lrNumber, lrDate, notes });
        toast.success(t('Invoice {no} updated', { no: inv.invoiceNo }));
      } else {
        inv = await api.createInvoice({
          storeId: store._id,
          ...buyerPayload(),
          date: invoiceDate,
          dueDate,
          transporterName,
          lrNumber,
          lrDate,
          notes,
          invoiceMode,
          paymentMode: invoiceMode.toLowerCase(),
          paidNow: paidNow === '' ? undefined : Number(paidNow),
          taxSystem,
          lines,
          ...(overrideCreditLimit ? { overrideCreditLimit: true } : {})
        });
        toast.success(t('Invoice {no} saved (₹{amt}). Queued for Tally.', { no: inv.invoiceNo, amt: inv.totals.grandTotal }));
        pushRecent(store._id, 'customers', [inv.customerId]);
        pushRecent(store._id, 'items', rows.map(r => r.productId), 12);
        setDraftOffer(null);
        saveDraft(store._id, null);
        setLastSaved(inv);
        resetForm();
      }
      onDone?.(inv, { print: andPrint });
    } catch (err) {
      toast.error(err.message);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'F8') { e.preventDefault(); saveRef.current(false, true); }
      else if (e.key === 'F9') { e.preventDefault(); saveRef.current(true, true); }
      else if (e.key === 'F2') { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === 'F4') { e.preventDefault(); custRef.current?.focus(); }
      else if (e.key === 'Insert') { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const shareWhatsApp = (inv) => {
    const bal = Math.max(0, inv.totals.grandTotal - (inv.paidAmount || 0) - (inv.creditedAmount || 0));
    const text = fillTemplate(templateOf(store, 'invoice'), {
      store: store.name, customer: inv.customerName, invoiceNo: inv.invoiceNo, date: new Date(inv.date).toLocaleDateString('en-IN'),
      amount: inv.totals.grandTotal.toFixed(2), words: numberToWordsINR(inv.totals.grandTotal), paid: Number(inv.paidAmount || 0).toFixed(2),
      balance: bal.toFixed(2), dueDate: bal > 0 && inv.dueDate ? new Date(inv.dueDate).toLocaleDateString('en-IN') : '', upi: bal > 0 ? (store.upiId || '') : '', phone: store.phone || ''
    });
    const phone = (inv.customerPhone || '').replace(/\D/g, '');
    const url = phone.length >= 10 ? `https://wa.me/91${phone.slice(-10)}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank');
  };

  const batchOptions = (p) => (p?.batches || [])
    .filter(b => Number(b.qty) > 0)
    .map(b => ({ ...b, days: daysToExpiry(b.expiryDate) }))
    .sort((a, b) => (a.days ?? 99999) - (b.days ?? 99999));

  const showFree = f.batch || f.drugCategory;
  // The chosen batch holds less than the quantity: the server splits the line over the next batches
  const batchShort = (p, r) => {
    if (!p || !r.batchNo || !f.batch) return false;
    const b = (p.batches || []).find(x => x.batchNo === r.batchNo);
    return b && Number(r.qty || 0) + Number(r.free || 0) > Number(b.qty || 0);
  };

  // ---------------------------------------------------------------- render
  return (
    <div className="pos">
      {/* ============================ LEFT: header + items */}
      <div className="pos-left">
        <div className="pos-panel pos-head">
          <div className="pos-title">
            {isEdit ? t('Edit invoice') : t('New Bill')}
            <small className="mono">{isEdit ? editingInvoice.invoiceNo : (nextNo || '…')}</small>
          </div>
          <div>
            <label className="form-label">{t('Date')}</label>
            <input type="date" className="form-input" value={invoiceDate} max={today} onChange={e => setInvoiceDate(e.target.value)} />
          </div>
          <div>
            <label className="form-label">{t('Tax type')}</label>
            <select className="form-input" value={taxSystem} onChange={e => setTaxSystem(e.target.value)} disabled={isEdit}>
              <option value="Auto (Based on GSTIN)">{t('Auto (by state)')}</option>
              <option value="Intra-State (CGST + SGST)">CGST + SGST</option>
              <option value="Inter-State (IGST)">IGST</option>
            </select>
          </div>
          <button type="button" className="details-toggle" onClick={() => setShowDetails(s => !s)}>
            {t('More details')} {showDetails ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
          {isEdit && <button className="btn-action btn-light btn-sm" onClick={() => { setDirty('bill', false); onCancelEdit(); }}><X size={13} /> {t('Cancel editing')}</button>}
          {showDetails && (
            <div className="form-grid g5" style={{ width: '100%', marginBottom: 0 }}>
              <Field label={t('Due date')}><input type="date" className="form-input" value={dueDate} onChange={e => setDueDate(e.target.value)} /></Field>
              <Field label={t('Transporter')}><input className="form-input" value={transporterName} onChange={e => setTransporterName(e.target.value)} placeholder={t('Direct')} /></Field>
              <Field label={t('L.R. number')}><input className="form-input" value={lrNumber} onChange={e => setLrNumber(e.target.value)} /></Field>
              <Field label={t('L.R. date')}><input className="form-input" value={lrDate} onChange={e => setLrDate(e.target.value)} /></Field>
              <Field label={t('Note on bill')}><input className="form-input" value={notes} onChange={e => setNotes(e.target.value)} placeholder={t('e.g. Doctor name')} /></Field>
            </div>
          )}
        </div>

        {draftOffer && !isEdit && (
          <div className="notice draft-notice">
            <span style={{ flex: 1 }}>{t('Unsaved bill from {time} ({n} items){who}', {
              time: new Date(draftOffer.savedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }),
              n: draftOffer.rows.length, who: draftOffer.buyer?.name ? ` — ${draftOffer.buyer.name}` : ''
            })}</span>
            <button type="button" className="btn-action btn-blue btn-sm" onClick={restoreDraft}>{t('Restore')}</button>
            <button type="button" className="btn-action btn-light btn-sm" onClick={discardDraft}>{t('Discard')}</button>
          </div>
        )}
        <div className="pos-panel pos-items">
          <div className="pos-search">
            <Search size={18} className="muted" />
            <ComboBox
              style={{ flex: 1 }}
              inputRef={searchRef}
              value={search}
              onChange={setSearch}
              items={itemMatches}
              onSelect={addProduct}
              onEnterEmpty={addFreeText}
              listWidth="100%"
              placeholder={t('Scan barcode or type {item} name… (F2)', { item: t(profile.itemSingular).toLowerCase() })}
              emptyText={search.trim() ? t('Not in item list — press Enter to bill "{name}" as a free-text item', { name: search.trim() }) : ''}
              renderItem={(p) => (
                <>
                  <div>
                    <strong>{p.name}</strong>
                    <div className="small muted">
                      {[p.manufacturer, p.packSize, f.composition && p.composition, f.batch && p.batchNo ? `${t('Batch')} ${p.batchNo}` : '', f.expiry && p.expiryDate ? `${t('Exp')} ${p.expiryDate}` : ''].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <span className={`small strong ${Number(p.currentStock) > 0 ? 'text-green' : 'text-red'}`}>
                    {p.currentStock} {p.unit} · {inr(p.price)}
                  </span>
                </>
              )}
            />
          </div>

          {!search && recentItems.length > 0 && (
            <div className="recent-chips">
              <span className="small muted">{t('Recent')}:</span>
              {recentItems.map(p => <button type="button" key={p._id} className="chip" onClick={() => addProduct(p)} title={`${t('Stock')} ${p.currentStock}`}>{p.name}</button>)}
            </div>
          )}
          <div className="pos-items-scroll">
            {rows.length === 0 ? (
              <div className="pos-empty">
                {t('Scan a barcode or type an item name above and press Enter.')}
                <div className="small" style={{ marginTop: 6 }}>{t('Enter after the quantity takes you back to search for the next item.')}</div>
              </div>
            ) : (
              <table className="bill-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>{t(profile.itemSingular)}</th>
                    {f.variants && <th>{t('Size / Colour')}</th>}
                    {f.batch && <th>{t('Batch')}</th>}
                    {f.serial && <th>{t('Serial / IMEI')}</th>}
                    {f.warranty && <th>{t('Warranty')}</th>}
                    <th>{t('Qty')}</th>
                    {showFree && <th>{t('Free')}</th>}
                    {f.drugCategory && <th title={t('Scheme discount %')}>{t('Sch %')}</th>}
                    <th>{t('Rate')}</th>
                    <th>{t('Disc %')}</th>
                    <th>{t('GST')}</th>
                    <th className="right">{t('Amount')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, idx) => {
                    const p = r.productId ? productById.get(r.productId) : null;
                    const c = calc[idx];
                    const batches = f.batch ? batchOptions(p) : [];
                    const variants = f.variants ? (p?.variants || []) : [];
                    const avail = r.variantLabel ? (variants.find(v => variantLabelOf(v) === r.variantLabel)?.qty || 0) : (p?.currentStock || 0);
                    const short = p && !isEdit && Number(r.qty || 0) + Number(r.free || 0) > Number(avail);
                    return (
                      <tr key={r.key} className={short ? 'row-warn' : ''}>
                        <td className="row-no">{idx + 1}</td>
                        <td style={{ minWidth: 150 }}>
                          {p ? (
                            <>
                              <div className="pos-item-name">{r.name}</div>
                              <div className="pos-item-sub">
                                {t('Stock')} {p.currentStock}{r.unit ? ` ${r.unit}` : ''}{r.mrp ? ` · MRP ${inr(r.mrp)}` : ''}{r.hsn ? ` · HSN ${r.hsn}` : ''}
                              </div>
                            </>
                          ) : (
                            <>
                              <input className="form-input" value={r.name} onChange={e => updateRow(r.key, { name: e.target.value })} />
                              <input className="form-input" style={{ marginTop: 2, fontSize: '0.72rem', padding: '0.15rem 0.35rem' }} value={r.hsn} onChange={e => updateRow(r.key, { hsn: e.target.value })} placeholder="HSN / SAC" />
                            </>
                          )}
                        </td>

                        {f.variants && (
                          <td>
                            {variants.length > 0 ? (
                              <select className="form-input" style={{ width: 120 }} value={r.variantLabel} onChange={e => {
                                const v = variants.find(x => variantLabelOf(x) === e.target.value);
                                updateRow(r.key, { variantLabel: e.target.value, ...(v?.saleRate ? { rate: String(v.saleRate) } : {}) });
                              }}>
                                <option value="">{t('Choose…')}</option>
                                {variants.map(v => <option key={variantLabelOf(v)} value={variantLabelOf(v)}>{variantLabelOf(v)} ({v.qty})</option>)}
                              </select>
                            ) : <span className="muted small">—</span>}
                          </td>
                        )}

                        {f.batch && (
                          <td>
                            {p && batches.length > 0 ? (
                              <select className="form-input" style={{ width: 118 }} value={r.batchNo} onChange={e => {
                                const b = batches.find(x => x.batchNo === e.target.value);
                                updateRow(r.key, {
                                  batchNo: e.target.value,
                                  expiryDate: b?.expiryDate || '',
                                  ...(b?.mrp ? { mrp: String(b.mrp) } : {}),
                                  ...(b && Number(b.saleRate) > 0 ? { rate: String(b.saleRate) } : {})
                                });
                              }}>
                                <option value="">{t('Auto (FEFO)')}</option>
                                {batches.map(b => (
                                  <option key={b.batchNo} value={b.batchNo} disabled={b.days !== null && b.days < 0}>
                                    {b.batchNo} · {b.expiryDate || '—'} · {b.qty}{b.days !== null && b.days < 0 ? ` · ${t('EXPIRED')}` : ''}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <div style={{ display: 'flex', gap: 3 }}>
                                <input className="form-input mono" style={{ width: 72 }} value={r.batchNo} onChange={e => updateRow(r.key, { batchNo: e.target.value.toUpperCase() })} placeholder={t('Batch')} />
                                <input className="form-input" style={{ width: 70 }} value={r.expiryDate} onChange={e => updateRow(r.key, { expiryDate: e.target.value })} placeholder="YYYY-MM" />
                              </div>
                            )}
                          </td>
                        )}

                        {f.serial && <td><input className="form-input mono" style={{ width: 130 }} value={r.serialNo} onChange={e => updateRow(r.key, { serialNo: e.target.value })} onKeyDown={backToSearch} placeholder={t('Serial / IMEI')} /></td>}
                        {f.warranty && <td><input type="number" min="0" className="form-input" style={{ width: 56 }} value={r.warrantyMonths} onChange={e => updateRow(r.key, { warrantyMonths: e.target.value })} title={t('Months')} /></td>}

                        <td>
                          <input
                            ref={el => { qtyRefs.current[r.key] = el; }}
                            type="number" min="0" step="any" className="form-input strong" style={{ width: 54 }}
                            value={r.qty} onChange={e => updateRow(r.key, { qty: e.target.value })} onKeyDown={backToSearch}
                          />
                        </td>
                        {showFree && <td><input type="number" min="0" step="any" className="form-input" style={{ width: 44 }} value={r.free} onChange={e => updateRow(r.key, { free: e.target.value })} onKeyDown={backToSearch} /></td>}
                        {f.drugCategory && <td><input type="number" min="0" max="100" step="0.01" className="form-input" style={{ width: 44 }} value={r.schemePercent} onChange={e => updateRow(r.key, { schemePercent: e.target.value })} onKeyDown={backToSearch} /></td>}
                        <td><input type="number" min="0" step="0.01" className="form-input" style={{ width: 66 }} value={r.rate} onChange={e => updateRow(r.key, { rate: e.target.value })} onKeyDown={backToSearch} title={r.taxInclusive ? t('Rate includes GST') : ''} /></td>
                        <td><input type="number" min="0" max="100" step="0.01" className="form-input" style={{ width: 46 }} value={r.discountPercent} onChange={e => updateRow(r.key, { discountPercent: e.target.value })} onKeyDown={backToSearch} /></td>
                        <td>
                          <select className="form-input" style={{ width: 58 }} value={r.gstRate} onChange={e => updateRow(r.key, { gstRate: e.target.value })}>
                            {GST_RATES.map(g => <option key={g} value={String(g)}>{g}%</option>)}
                          </select>
                        </td>
                        <td className="right nowrap">
                          <div className="strong">{inr(c.total)}</div>
                          {short && <div className="small text-amber">{t('only {n} in stock', { n: avail })}</div>}
                          {!short && batchShort(p, r) && <div className="small muted">{t('continues from next batch')}</div>}
                        </td>
                        <td className="center">
                          <button type="button" className="icon-btn" title={t('Remove')} onClick={() => removeRow(r.key)}><Trash2 size={15} color="var(--danger)" /></button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {(serverError || warnings.length > 0) && (
            <div className={`notice ${serverError ? 'notice-error' : 'notice-warn'}`} style={{ margin: '0 0.8rem 0.5rem' }}>
              <AlertTriangle size={16} />
              <div>
                {serverError && <div>{serverError}</div>}
                {warnings.map((w, i) => <div key={i}>{w}</div>)}
                {warnings.length > 0 && !store.allowNegativeStock && <div className="small">{t('Saving will be refused until stock is available.')}</div>}
              </div>
            </div>
          )}

          <div className="pos-foot">
            <span>{t('{n} items · total qty {q}', { n: rows.length, q: totals.qty })}</span>
            <span><kbd>F2</kbd> {t('search')} · <kbd>F4</kbd> {t('customer')} · <kbd>F8</kbd> {t('save')} · <kbd>F9</kbd> {t('save & print')} · <kbd>?</kbd> {t('all shortcuts')}</span>
          </div>
        </div>
      </div>

      {/* ============================ RIGHT: customer, totals, payment */}
      <div className="pos-right">
        <div className="pos-panel grow">
          <div className="pos-section">
            <div className="pos-section-title">
              <span><User size={12} style={{ verticalAlign: 'middle' }} /> {t(profile.customerLabel)}</span>
              {!isEdit && (
                <span style={{ display: 'flex', gap: 8 }}>
                  {(customerId || buyer.name) && <button type="button" className="link-btn" onClick={setWalkIn}>{t('Walk-in')}</button>}
                  <button type="button" className="link-btn" onClick={() => setNewCustomer({ ...blankBuyer(store.state), name: custQuery || buyer.name })}><UserPlus size={12} /> {t('New')}</button>
                </span>
              )}
            </div>

            {customerId || isEdit ? (
              <div className="cust-card">
                <div className="strong">{buyer.name}</div>
                {buyer.phone && <div>{buyer.phone}</div>}
                <div className="muted">{buyer.gstin ? `GSTIN ${buyer.gstin}` : t('Unregistered')} · {buyer.state}</div>
                {f.customerDl && buyer.dlNumber && <div className="muted">DL {buyer.dlNumber}</div>}
                {custBal && (Math.abs(custBal.balance) > 0.005 || custBal.creditLimit > 0) && (
                  <div className="small" style={{ marginTop: 4 }}>
                    {custBal.balance < -0.005
                      ? <span className="text-green">{t('Advance')} {inr(-custBal.balance)}</span>
                      : <>{t('Owes')} <strong className={custBal.overdueAmount > 0 ? 'text-red' : ''}>{inr(custBal.balance)}</strong></>}
                    {custBal.overdueAmount > 0 && <span className="text-red"> · {t('{d}d overdue', { d: custBal.oldestDueDays })}</span>}
                    {custBal.creditLimit > 0 && <span className="muted"> · {t('limit')} {inr(custBal.creditLimit, 0)}</span>}
                    {overLimit && <div className="text-red strong">{t('Over limit after this bill: {amt}', { amt: inr(afterBill) })}</div>}
                  </div>
                )}
                {!isEdit && <button type="button" className="link-btn" style={{ marginTop: 4 }} onClick={() => { setCustomerId(''); setTimeout(() => custRef.current?.focus(), 30); }}>{t('Change customer')}</button>}
              </div>
            ) : (
              <>
                <ComboBox
                  inputRef={custRef}
                  value={custQuery}
                  onChange={(v) => { setCustQuery(v); setBuyer(b => ({ ...b, name: v })); }}
                  items={custMatches}
                  onSelect={selectCustomer}
                  placeholder={t('Search saved customer or type name (F4)')}
                  renderItem={(c) => (
                    <div>
                      <strong>{c.name}</strong>
                      <div className="small muted">{[c.area, c.phone, c.gstin].filter(Boolean).join(' · ')}</div>
                    </div>
                  )}
                />
                {!custQuery && recentCustomers.length > 0 && (
                  <div className="recent-chips" style={{ marginTop: 6 }}>
                    <span className="small muted">{t('Recent')}:</span>
                    {recentCustomers.map(c => <button type="button" key={c._id} className="chip" onClick={() => selectCustomer(c)}>{c.name}</button>)}
                  </div>
                )}
                <div className="form-grid g2" style={{ marginTop: 6, marginBottom: 0, gap: 6 }}>
                  <input className="form-input" value={buyer.phone} onChange={e => setBuyer(b => ({ ...b, phone: e.target.value }))} placeholder={t('Phone')} />
                  <input className="form-input mono" maxLength={15} value={buyer.gstin} onChange={e => setBuyer(b => ({ ...b, gstin: e.target.value.toUpperCase() }))} placeholder={t('GSTIN (B2B)')} />
                </div>
                <button type="button" className="details-toggle" style={{ marginTop: 4 }} onClick={() => setShowBuyerMore(s => !s)}>
                  {t('State, address{dl}', { dl: f.customerDl ? `, ${t('DL no')}` : '' })} {showBuyerMore ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                </button>
                {showBuyerMore && (
                  <div className="form-grid" style={{ marginTop: 4, marginBottom: 0, gap: 6 }}>
                    <select className="form-input" value={stateByName(buyer.state)?.name || buyer.state} disabled={Boolean(buyer.gstin)} onChange={e => setBuyer(b => ({ ...b, state: e.target.value }))}>
                      {STATES.map(s => <option key={s.code} value={s.name}>{s.name}</option>)}
                    </select>
                    <input className="form-input" value={buyer.address} onChange={e => setBuyer(b => ({ ...b, address: e.target.value }))} placeholder={t('Address')} />
                    {f.customerDl && <input className="form-input" value={buyer.dlNumber} onChange={e => setBuyer(b => ({ ...b, dlNumber: e.target.value }))} placeholder={t('Drug licence no')} />}
                  </div>
                )}
              </>
            )}
            <div className="small muted" style={{ marginTop: 6 }}>
              {isInterState ? t('IGST (inter-state)') : t('CGST + SGST (same state)')}{walkIn ? ` · ${t('walk-in / B2C')}` : ''}
            </div>
          </div>

          <div className="pos-section">
            <div className="summary-row"><span>{t('Gross')}</span><span>{inr(totals.gross)}</span></div>
            {totals.discount > 0 && <div className="summary-row"><span>{t('Discount')}</span><span>- {inr(totals.discount)}</span></div>}
            <div className="summary-row"><span>{t('Taxable')}</span><span>{inr(totals.taxable)}</span></div>
            {isInterState
              ? <div className="summary-row"><span>IGST</span><span>{inr(totals.igst)}</span></div>
              : <div className="summary-row"><span>CGST + SGST</span><span>{inr(totals.cgst)} + {inr(totals.sgst)}</span></div>}
            <div className="summary-row"><span>{t('Round off')}</span><span>{totals.roundOff >= 0 ? '+' : '-'} {inr(Math.abs(totals.roundOff))}</span></div>
            <div className="net-box">
              <span className="net-label">{t('Net payable')}</span>
              <span className="net-value">{inr(totals.grand)}</span>
            </div>
            <div className="small muted right" style={{ textTransform: 'uppercase' }}>{numberToWordsINR(totals.grand)}</div>
          </div>

          {!isEdit && (
            <div className="pos-section">
              <div className="pos-section-title"><span>{t('Payment')}</span></div>
              <div className="pay-modes">
                {MODES.map(([id, label]) => (
                  <button key={id} type="button" className={invoiceMode === id ? 'on' : ''} onClick={() => { setInvoiceMode(id); setPaidNow(''); }}>{t(label)}</button>
                ))}
              </div>
              <div className="summary-row" style={{ alignItems: 'center', marginTop: 8 }}>
                <span className="strong">{t('Received ₹')}</span>
                <input type="number" min="0" step="0.01" className="form-input right" style={{ width: 120 }}
                  placeholder={invoiceMode === 'Credit' ? '0.00' : totals.grand.toFixed(2)} value={paidNow} onChange={e => setPaidNow(e.target.value)} />
              </div>
              {balance > 0.5 && <div className="summary-row"><span>{t('Balance (udhaar)')}</span><span className="strong text-amber">{inr(balance)}</span></div>}
              {balance < -0.5 && <div className="summary-row"><span>{t('Return change')}</span><span className="strong text-green">{inr(-balance)}</span></div>}
            </div>
          )}
        </div>

        <div className="pos-panel">
          <div className="pos-actions">
            <button className="btn-action btn-blue" disabled={saving || !rows.length} onClick={() => save(false)}>
              <Save size={15} /> {saving ? t('Saving…') : isEdit ? t('Save changes') : `${t('Save')} (F8)`}
            </button>
            <button className="btn-action btn-blue" disabled={saving || !rows.length} onClick={() => save(true)}>
              <Printer size={15} /> {t('Print')} (F9)
            </button>
            <button className="btn-action btn-clear wide" disabled={saving} onClick={() => (isEdit ? (setDirty('bill', false), onCancelEdit()) : ((!rows.length || window.confirm(t('Clear this bill?'))) && resetForm()))}>
              <RotateCcw size={14} /> {isEdit ? t('Cancel') : t('Clear bill')}
            </button>
          </div>
          {lastSaved && !isEdit && (
            <div className="pos-section small" style={{ display: 'flex', alignItems: 'center', gap: 6, borderTop: '1px solid var(--border-light)' }}>
              <Check size={14} className="text-green" />
              <span style={{ flex: 1 }}><strong>{lastSaved.invoiceNo}</strong> · {inr(lastSaved.totals.grandTotal)}</span>
              <button className="btn-action btn-light btn-sm" title={t('Print')} onClick={() => onDone?.(lastSaved, { print: true })}><Printer size={13} /></button>
              <button className="btn-action btn-green btn-sm" title="WhatsApp" onClick={() => shareWhatsApp(lastSaved)}><Share2 size={13} /></button>
            </div>
          )}
        </div>
      </div>

      {newCustomer && (
        <Modal title={t('Add new customer')} onClose={() => setNewCustomer(null)} width={600}
          footer={<>
            <button className="btn-action btn-light" onClick={() => setNewCustomer(null)}>{t('Cancel')}</button>
            <button className="btn-action btn-blue" onClick={async () => {
              try {
                const c = await api.createCustomer({ storeId: store._id, ...newCustomer });
                await onCustomerAdded?.();
                selectCustomer(c);
                setNewCustomer(null);
                toast.success(t('{name} added', { name: c.name }));
              } catch (err) {
                toast.error(err.message);
              }
            }}>{t('Save & select')}</button>
          </>}
        >
          <div className="form-grid g2">
            <Field label={`${t('Name')} *`}><input className="form-input" autoFocus value={newCustomer.name} onChange={e => setNewCustomer({ ...newCustomer, name: e.target.value })} /></Field>
            <Field label={t('Phone')}><input className="form-input" value={newCustomer.phone} onChange={e => setNewCustomer({ ...newCustomer, phone: e.target.value })} /></Field>
            <Field label="GSTIN"><input className="form-input mono" maxLength={15} value={newCustomer.gstin} onChange={e => setNewCustomer({ ...newCustomer, gstin: e.target.value.toUpperCase() })} /></Field>
            <Field label={t('State')}>
              <select className="form-input" value={newCustomer.state} onChange={e => setNewCustomer({ ...newCustomer, state: e.target.value })}>
                {STATES.map(s => <option key={s.code} value={s.name}>{s.name}</option>)}
              </select>
            </Field>
            {f.customerDl && <Field label={t('Drug licence no')}><input className="form-input" value={newCustomer.dlNumber} onChange={e => setNewCustomer({ ...newCustomer, dlNumber: e.target.value })} /></Field>}
            <Field label={t('Area')}><input className="form-input" value={newCustomer.area} onChange={e => setNewCustomer({ ...newCustomer, area: e.target.value })} /></Field>
            <Field label={t('Address')} style={{ gridColumn: '1 / -1' }}><input className="form-input" value={newCustomer.address} onChange={e => setNewCustomer({ ...newCustomer, address: e.target.value })} /></Field>
          </div>
        </Modal>
      )}
    </div>
  );
}
