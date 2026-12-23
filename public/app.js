/* ==========================================================================
   Aurelia Ledger — Enterprise ERP Client Controller
   Live-synced with Google Spreadsheets & Google Forms intake
   ========================================================================== */

const state = {
  data: null,
  activeView: 'overview',
  appsScriptCode: '',
  filters: {
    ordersSearch: '',
    ordersStatus: 'All',
    ordersSource: 'All',
    invSearch: '',
    invCategory: 'All',
    invStatus: 'All',
    custSearch: '',
    invoiceStatus: 'All',
    invoiceSearch: '',
  },
};

const VIEW_META = {
  overview: { title: 'Overview', subtitle: 'Real-time operational snapshot synced with Google Sheets' },
  orders: { title: 'Orders', subtitle: 'Track fulfillment, sources, and create GST-ready orders' },
  inventory: { title: 'Inventory', subtitle: 'Live SKU stock levels, reorder alerts, and unit margins' },
  customers: { title: 'Customers', subtitle: 'B2B directory with live formula-computed order value' },
  invoices: { title: 'Invoices', subtitle: 'GST tax invoices, payment recording, and printable PDFs' },
  forms: { title: 'Google Forms', subtitle: 'Capture customer orders via Google Forms and sync to Sheets' },
  settings: { title: 'Settings', subtitle: 'Company billing identity, tax defaults, and live links' },
};

const INR = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
});
const INR_INT = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

function fmtINR(n, compact = false) {
  const v = Number(n) || 0;
  return compact ? INR_INT.format(v) : INR.format(v);
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function badgeClass(status) {
  const s = String(status || '').toLowerCase();
  if (['paid', 'in stock', 'delivered'].includes(s) || s.startsWith('synced')) return 'badge-success';
  if (['sent', 'confirmed', 'processing', 'shipped'].includes(s)) return 'badge-info';
  if (['low stock', 'partial', 'pending'].includes(s)) return 'badge-warn';
  if (['overdue', 'out of stock', 'cancelled'].includes(s)) return 'badge-danger';
  return 'badge-neutral';
}

function toast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, 3600);
}

function amountInWordsINR(num) {
  const val = Math.round(Number(num) || 0);
  if (val === 0) return 'Zero Rupees Only';
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
    'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function twoDigits(n) {
    if (n < 20) return a[n];
    return `${b[Math.floor(n / 10)]}${n % 10 ? ' ' + a[n % 10] : ''}`;
  }
  function threeDigits(n) {
    if (n >= 100) {
      return `${a[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' + twoDigits(n % 100) : ''}`;
    }
    return twoDigits(n);
  }
  const crore = Math.floor(val / 10000000);
  const lakh = Math.floor((val % 10000000) / 100000);
  const thousand = Math.floor((val % 100000) / 1000);
  const rest = val % 1000;
  const parts = [];
  if (crore) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest) parts.push(threeDigits(rest));
  return `${parts.join(' ')} Rupees Only`;
}

const LOCAL_STORAGE_KEY = 'aurelia_ledger_erp_v1';
let isStaticMode = false;

function recomputeLocalKpis(data) {
  const totalSkus = data.inventory.length;
  const totalUnits = data.inventory.reduce((s, i) => s + Number(i.stockQty || 0), 0);
  const lowStockCount = data.inventory.filter((i) => i.status === 'Low Stock' || i.status === 'Out of Stock').length;
  const outOfStockCount = data.inventory.filter((i) => i.status === 'Out of Stock').length;
  const inventoryValuation = data.inventory.reduce((s, i) => s + Number(i.unitPrice || 0) * Number(i.stockQty || 0), 0);
  const grossRevenue = data.orders.reduce((s, o) => s + Number(o.grandTotal || 0), 0);
  const collectedPayments = data.invoices.reduce((s, i) => s + Number(i.amountPaid || 0), 0);
  const outstandingReceivables = data.invoices.reduce((s, i) => s + Number(i.balanceDue || 0), 0);
  const paidInvoices = data.invoices.filter((i) => i.status === 'Paid').length;
  const overdueInvoices = data.invoices.filter((i) => i.status === 'Overdue').length;
  const pendingFormResponses = data.formResponses.filter((f) => String(f.syncStatus || '').toLowerCase() === 'pending').length;

  const catMap = new Map();
  for (const item of data.inventory) {
    const key = item.category || 'Uncategorized';
    catMap.set(key, (catMap.get(key) || 0) + Number(item.unitPrice || 0) * Number(item.stockQty || 0));
  }
  const categoryBreakdown = Array.from(catMap.entries())
    .map(([category, value]) => ({ category, value }))
    .sort((a, b) => b.value - a.value);

  const orderStatusCounts = {};
  for (const o of data.orders) {
    orderStatusCounts[o.orderStatus] = (orderStatusCounts[o.orderStatus] || 0) + 1;
  }

  for (const c of data.customers) {
    const co = data.orders.filter((o) => o.customerId === c.customerId);
    c.totalOrders = co.length;
    c.lifetimeValue = Math.round(co.reduce((s, o) => s + Number(o.grandTotal || 0), 0) * 100) / 100;
  }

  data.kpis = {
    totalSkus, totalUnits, lowStockCount, outOfStockCount, inventoryValuation,
    totalCustomers: data.customers.length, totalOrders: data.orders.length,
    grossRevenue, collectedPayments, outstandingReceivables, paidInvoices,
    overdueInvoices, pendingFormResponses,
    formOrderCount: data.orders.filter((o) => o.source === 'Google Form').length,
    categoryBreakdown, orderStatusCounts,
  };
  data.lastSyncedAt = new Date().toISOString();
  return data;
}

function getLocalStore() {
  try {
    const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (saved) return recomputeLocalKpis(JSON.parse(saved));
  } catch { /* ignore storage parse error */ }
  const seed = JSON.parse(JSON.stringify(window.__SEED_DATA__ || {
    config: {}, inventory: [], customers: [], orders: [], invoices: [], formResponses: [], kpis: {},
  }));
  return saveLocalStore(seed);
}

function saveLocalStore(store) {
  recomputeLocalKpis(store);
  try { localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(store)); } catch { /* quota */ }
  return store;
}

function localNextId(items, field, prefix, startNum, padLen = 0) {
  let max = startNum;
  for (const item of items) {
    const m = String(item[field] || '').match(/(\d+)$/);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  const n = max + 1;
  return `${prefix}${padLen ? String(n).padStart(padLen, '0') : n}`;
}

function localCreateOrder(store, body) {
  const today = new Date().toISOString().slice(0, 10);
  const due = new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10);
  let cust = store.customers.find(
    (c) => (body.customerId && c.customerId === body.customerId) ||
           (body.customerEmail && c.email.toLowerCase() === String(body.customerEmail).toLowerCase())
  );
  if (!cust) {
    cust = {
      customerId: localNextId(store.customers, 'customerId', 'CUS-', 200),
      fullName: String(body.customerName || 'New Customer').trim(),
      company: String(body.company || '').trim(),
      email: String(body.customerEmail || '').trim(),
      phone: String(body.phone || '').trim(),
      gstin: String(body.gstin || '').trim(),
      billingAddress: String(body.billingAddress || '').trim(),
      city: String(body.city || '').trim(),
      totalOrders: 0, lifetimeValue: 0, createdAt: today,
    };
    store.customers.push(cust);
  }
  const lineItems = [];
  let rawSub = 0;
  for (const li of body.items || []) {
    const skuKey = String(li.sku || '').split(' - ')[0].trim().toUpperCase();
    const qty = Math.max(1, parseInt(li.quantity || li.qty || 1, 10));
    const item = store.inventory.find((i) => i.sku.toUpperCase() === skuKey);
    if (!item) throw new Error(`SKU "${skuKey}" not found.`);
    lineItems.push({ sku: item.sku, name: item.name, qty, unitPrice: item.unitPrice });
    rawSub += item.unitPrice * qty;
    item.stockQty = Math.max(0, Number(item.stockQty) - qty);
    item.status = item.stockQty <= 0 ? 'Out of Stock' : item.stockQty <= item.reorderLevel ? 'Low Stock' : 'In Stock';
    item.updatedAt = today;
  }
  const taxRate = body.taxRate !== undefined ? Number(body.taxRate) : Number(store.config.defaultTaxRate || 18);
  const discount = Math.max(0, Number(body.discount || 0));
  const taxable = Math.max(0, rawSub - discount);
  const taxAmount = Math.round(taxable * (taxRate / 100) * 100) / 100;
  const grandTotal = Math.round((taxable + taxAmount) * 100) / 100;
  const paid = Math.min(grandTotal, Math.max(0, Number(body.initialPayment || 0)));
  const payStatus = paid >= grandTotal ? 'Paid' : paid > 0 ? 'Partial' : 'Pending';
  const orderId = localNextId(store.orders, 'orderId', 'ORD-', 5000);
  const invoiceId = localNextId(store.invoices, 'invoiceId', 'TAX-2026-', 0, 3);

  store.orders.push({
    orderId, orderDate: today, customerId: cust.customerId, customerName: cust.fullName,
    itemsSummary: lineItems.map((l) => `${l.sku} x${l.qty}`).join(', '),
    subtotal: Math.round(rawSub * 100) / 100, taxRate, discount, grandTotal,
    orderStatus: body.orderStatus || (payStatus === 'Paid' ? 'Confirmed' : 'Pending'),
    paymentStatus: payStatus, source: body.source || 'Direct',
    formResponseId: body.formResponseId || '', notes: String(body.notes || '').trim(),
  });
  store.invoices.push({
    invoiceId, invoiceDate: today, dueDate: due, orderId,
    customerId: cust.customerId, customerName: cust.fullName, customerEmail: cust.email,
    billingAddress: [cust.billingAddress, cust.city].filter(Boolean).join(', '),
    gstin: cust.gstin, lineItems, subtotal: Math.round(taxable * 100) / 100, taxAmount,
    totalAmount: grandTotal, amountPaid: paid, balanceDue: Math.max(0, Math.round((grandTotal - paid) * 100) / 100),
    status: paid >= grandTotal ? 'Paid' : paid > 0 ? 'Partial' : 'Sent',
  });
  return { orderId, invoiceId, grandTotal };
}

function handleLocalApi(url, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const body = opts.body ? JSON.parse(opts.body) : {};
  const store = getLocalStore();
  const cleanUrl = url.split('?')[0];

  if (cleanUrl === '/api/data' || cleanUrl === '/api/sync') return store;
  if (cleanUrl === '/api/config' && method === 'PUT') {
    store.config = { ...store.config, ...body };
    saveLocalStore(store);
    return store.config;
  }
  if (cleanUrl === '/api/inventory' && method === 'POST') {
    const sku = (body.sku || localNextId(store.inventory, 'sku', 'INV-', 1000)).trim().toUpperCase();
    const stockQty = Math.max(0, Math.floor(Number(body.stockQty || 0)));
    const reorderLevel = Math.max(0, Math.floor(Number(body.reorderLevel || 5)));
    store.inventory.push({
      sku, name: body.name, category: body.category || 'General',
      unitPrice: Number(body.unitPrice || 0), costPrice: Number(body.costPrice || 0),
      stockQty, reorderLevel,
      status: stockQty <= 0 ? 'Out of Stock' : stockQty <= reorderLevel ? 'Low Stock' : 'In Stock',
      supplier: body.supplier || '', updatedAt: new Date().toISOString().slice(0, 10),
    });
    return { sku, data: saveLocalStore(store) };
  }
  if (cleanUrl.startsWith('/api/inventory/') && method === 'PUT') {
    const sku = decodeURIComponent(cleanUrl.split('/').pop()).toUpperCase();
    const item = store.inventory.find((i) => i.sku.toUpperCase() === sku);
    if (!item) throw new Error(`SKU ${sku} not found.`);
    Object.assign(item, body, { sku: item.sku, updatedAt: new Date().toISOString().slice(0, 10) });
    item.status = item.stockQty <= 0 ? 'Out of Stock' : item.stockQty <= item.reorderLevel ? 'Low Stock' : 'In Stock';
    return { sku: item.sku, data: saveLocalStore(store) };
  }
  if (cleanUrl === '/api/customers' && method === 'POST') {
    const customerId = localNextId(store.customers, 'customerId', 'CUS-', 200);
    store.customers.push({ customerId, ...body, totalOrders: 0, lifetimeValue: 0, createdAt: new Date().toISOString().slice(0, 10) });
    return { customerId, data: saveLocalStore(store) };
  }
  if (cleanUrl.startsWith('/api/customers/') && method === 'PUT') {
    const id = decodeURIComponent(cleanUrl.split('/').pop()).toUpperCase();
    const cust = store.customers.find((c) => c.customerId.toUpperCase() === id);
    if (!cust) throw new Error(`Customer ${id} not found.`);
    Object.assign(cust, body, { customerId: cust.customerId });
    return { customerId: cust.customerId, data: saveLocalStore(store) };
  }
  if (cleanUrl === '/api/orders' && method === 'POST') {
    const created = localCreateOrder(store, body);
    return { ...created, data: saveLocalStore(store) };
  }
  if (cleanUrl.startsWith('/api/orders/') && method === 'PATCH') {
    const id = decodeURIComponent(cleanUrl.split('/').pop()).toUpperCase();
    const ord = store.orders.find((o) => o.orderId.toUpperCase() === id);
    if (!ord) throw new Error(`Order ${id} not found.`);
    if (body.orderStatus) ord.orderStatus = body.orderStatus;
    if (body.paymentStatus) ord.paymentStatus = body.paymentStatus;
    return { orderId: ord.orderId, data: saveLocalStore(store) };
  }
  if (/^\/api\/invoices\/[^/]+\/payment$/.test(cleanUrl) && method === 'POST') {
    const id = decodeURIComponent(cleanUrl.split('/')[3]).toUpperCase();
    const inv = store.invoices.find((i) => i.invoiceId.toUpperCase() === id);
    if (!inv) throw new Error(`Invoice ${id} not found.`);
    inv.amountPaid = Math.min(inv.totalAmount, Math.round((inv.amountPaid + Number(body.amount || 0)) * 100) / 100);
    inv.balanceDue = Math.max(0, Math.round((inv.totalAmount - inv.amountPaid) * 100) / 100);
    inv.status = inv.amountPaid >= inv.totalAmount ? 'Paid' : 'Partial';
    const ord = store.orders.find((o) => o.orderId === inv.orderId);
    if (ord) ord.paymentStatus = inv.status;
    return { invoiceId: inv.invoiceId, amountPaid: inv.amountPaid, status: inv.status, data: saveLocalStore(store) };
  }
  if (cleanUrl === '/api/forms/submit' && method === 'POST') {
    const responseId = localNextId(store.formResponses, 'responseId', 'FRM-', 9000);
    const fr = {
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
      responseId, customerName: body.customerName, company: body.company || '',
      email: body.email, phone: body.phone || '', billingAddress: body.billingAddress || '',
      city: body.city || '', gstin: body.gstin || '', productSkuRaw: body.productSku,
      quantity: Math.max(1, parseInt(body.quantity || 1, 10)),
      paymentMethod: body.paymentMethod || 'Net-15 Invoice', notes: body.notes || '', syncStatus: 'Pending',
    };
    store.formResponses.push(fr);
    let syncedOrder = null;
    if (body.autoSync !== false) {
      const created = localCreateOrder(store, {
        customerName: fr.customerName, customerEmail: fr.email, company: fr.company,
        phone: fr.phone, gstin: fr.gstin, billingAddress: fr.billingAddress, city: fr.city,
        items: [{ sku: fr.productSkuRaw, quantity: fr.quantity }],
        source: 'Google Form', formResponseId: responseId, notes: fr.notes || fr.paymentMethod,
      });
      fr.syncStatus = `Synced (${created.orderId})`;
      syncedOrder = { orderId: created.orderId, invoiceId: created.invoiceId };
    }
    return { responseId, syncedOrder, data: saveLocalStore(store) };
  }
  if (cleanUrl === '/api/forms/sync' && method === 'POST') {
    const pending = store.formResponses.filter((f) => String(f.syncStatus || '').toLowerCase() === 'pending');
    const results = [];
    for (const row of pending) {
      const created = localCreateOrder(store, {
        customerName: row.customerName, customerEmail: row.email, company: row.company,
        phone: row.phone, gstin: row.gstin, billingAddress: row.billingAddress, city: row.city,
        items: [{ sku: row.productSkuRaw, quantity: row.quantity }],
        source: 'Google Form', formResponseId: row.responseId, notes: row.notes || row.paymentMethod,
      });
      row.syncStatus = `Synced (${created.orderId})`;
      results.push({ responseId: row.responseId, orderId: created.orderId, invoiceId: created.invoiceId });
    }
    return { syncedCount: results.length, results, data: saveLocalStore(store) };
  }
  if (cleanUrl === '/api/forms/import-csv' && method === 'POST') {
    const lines = String(body.csv || '').trim().split(/\r?\n/).filter((l) => l.trim());
    let importedCount = 0;
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',').map((s) => s.replace(/^"|"$/g, '').trim());
      if (cols.length < 4) continue;
      store.formResponses.push({
        timestamp: cols[0] || new Date().toISOString().replace('T', ' ').slice(0, 19),
        responseId: localNextId(store.formResponses, 'responseId', 'FRM-', 9000),
        customerName: cols[1] || 'CSV Customer', company: cols[2] || '', email: cols[3] || '',
        phone: cols[4] || '', billingAddress: cols[5] || '', city: cols[6] || '',
        gstin: cols[7] || '', productSkuRaw: cols[8] || store.inventory[0]?.sku || '',
        quantity: Math.max(1, parseInt(cols[9] || '1', 10)),
        paymentMethod: cols[10] || 'Net-15 Invoice', notes: cols[11] || '', syncStatus: 'Pending',
      });
      importedCount++;
    }
    return { importedCount, data: saveLocalStore(store) };
  }
  return store;
}

async function api(url, opts = {}) {
  if (isStaticMode) {
    return handleLocalApi(url, opts);
  }
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

/* Modal Management */
function openModal({ title, bodyHtml, footerHtml = '', wide = false, onMount }) {
  const backdrop = document.getElementById('modal-backdrop');
  const dialog = document.getElementById('modal-dialog');
  dialog.classList.toggle('wide', Boolean(wide));
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = bodyHtml;
  document.getElementById('modal-footer').innerHTML = footerHtml;
  backdrop.hidden = false;
  if (typeof onMount === 'function') onMount(dialog);
}

function closeModal() {
  document.getElementById('modal-backdrop').hidden = true;
}

/* Data Loading */
async function loadData(forceRefresh = false) {
  const statusEl = document.getElementById('sync-status');
  const refreshBtn = document.getElementById('btn-refresh');
  statusEl.textContent = forceRefresh ? 'Syncing Sheet…' : 'Loading…';
  refreshBtn.disabled = true;
  try {
    let data;
    if (!isStaticMode) {
      try {
        const res = await fetch(forceRefresh ? '/api/sync' : '/api/data', {
          method: forceRefresh ? 'POST' : 'GET',
        });
        const ct = res.headers.get('content-type') || '';
        if (!res.ok || !ct.includes('application/json')) throw new Error('Static host');
        data = await res.json();
      } catch {
        // Fallback seamlessly to browser-persisted live spreadsheet snapshot (e.g. Vercel static hosting)
        isStaticMode = true;
        data = getLocalStore();
      }
    } else {
      data = getLocalStore();
    }
    state.data = data;
    updateShellMeta();
    document.getElementById('loading-state').hidden = true;
    renderCurrentView();
    const t = new Date(data.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    statusEl.textContent = isStaticMode ? `Local Snapshot · ${t}` : `Synced ${t}`;
    if (forceRefresh) {
      toast(isStaticMode ? 'Reloaded interactive browser snapshot (run locally for live Sheets API)' : 'Refreshed live rows from Google Sheets', 'success');
    }
  } catch (err) {
    statusEl.textContent = 'Sync error';
    toast(err.message, 'error');
  } finally {
    refreshBtn.disabled = false;
  }
}

async function ensureAppsScriptLoaded() {
  if (state.appsScriptCode) return state.appsScriptCode;
  try {
    const res = await fetch('/SetupFormsAndSync.gs');
    if (res.ok) {
      state.appsScriptCode = await res.text();
      return state.appsScriptCode;
    }
  } catch { /* fallback below */ }
  try {
    const res = await api('/api/form-automation');
    state.appsScriptCode = res.code || '';
  } catch (err) {
    state.appsScriptCode = `// Could not load automation script: ${err.message}`;
  }
  return state.appsScriptCode;
}

function updateShellMeta() {
  const { config, kpis } = state.data;
  const link = document.getElementById('sidebar-sheet-link');
  link.href = config.spreadsheetUrl || '#';
  document.getElementById('sidebar-sheet-name').textContent = config.spreadsheetTitle || 'Google Spreadsheet';

  document.getElementById('badge-orders').textContent = kpis.totalOrders;

  const lowBadge = document.getElementById('badge-lowstock');
  lowBadge.textContent = kpis.lowStockCount;
  lowBadge.style.display = kpis.lowStockCount > 0 ? '' : 'none';

  const overdueBadge = document.getElementById('badge-overdue');
  overdueBadge.textContent = kpis.overdueInvoices;
  overdueBadge.style.display = kpis.overdueInvoices > 0 ? '' : 'none';

  const formsBadge = document.getElementById('badge-pending-forms');
  formsBadge.textContent = kpis.pendingFormResponses;
  formsBadge.style.display = kpis.pendingFormResponses > 0 ? '' : 'none';
}

function switchView(view) {
  state.activeView = view;
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === view);
  });
  const meta = VIEW_META[view] || VIEW_META.overview;
  document.getElementById('page-title').textContent = meta.title;
  document.getElementById('page-subtitle').textContent = meta.subtitle;
  document.getElementById('sidebar').classList.remove('open');
  renderCurrentView();
}

function renderCurrentView() {
  if (!state.data) return;
  document.querySelectorAll('.view').forEach((el) => { el.hidden = true; });
  const target = document.getElementById(`view-${state.activeView}`);
  target.hidden = false;

  switch (state.activeView) {
    case 'overview': renderOverview(target); break;
    case 'orders': renderOrders(target); break;
    case 'inventory': renderInventory(target); break;
    case 'customers': renderCustomers(target); break;
    case 'invoices': renderInvoices(target); break;
    case 'forms': renderForms(target); break;
    case 'settings': renderSettings(target); break;
  }
}

/* ==========================================================================
   VIEW 1: OVERVIEW DASHBOARD
   ========================================================================== */
function buildCategoryBarSvg(categories) {
  if (!categories.length) return '<div class="empty-state">No inventory data yet</div>';
  const top = categories.slice(0, 6);
  const maxVal = Math.max(...top.map((c) => c.value), 1);
  const rowH = 36;
  const height = top.length * rowH + 12;
  const palette = ['#0f4c81', '#1a659e', '#0d7a5f', '#2b8a78', '#3c6e71', '#64748b'];

  const bars = top.map((c, idx) => {
    const y = idx * rowH + 8;
    const pct = Math.max(2, (c.value / maxVal) * 100);
    return `
      <g transform="translate(0, ${y})">
        <text x="0" y="13" fill="#334155" font-size="12" font-weight="600" font-family="Plus Jakarta Sans, sans-serif">${esc(c.category)}</text>
        <text x="480" y="13" text-anchor="end" fill="#0f172a" font-size="11.5" font-weight="600" font-family="JetBrains Mono, monospace">${esc(fmtINR(c.value, true))}</text>
        <rect x="0" y="19" width="480" height="8" rx="4" fill="#edf1f6"/>
        <rect x="0" y="19" width="${(480 * pct / 100).toFixed(1)}" height="8" rx="4" fill="${palette[idx % palette.length]}"/>
      </g>
    `;
  }).join('');

  return `<svg viewBox="0 0 480 ${height}" style="width:100%;height:auto;display:block;" role="img" aria-label="Inventory valuation by category">${bars}</svg>`;
}

function buildOrderStatusDonut(counts) {
  const entries = [
    { key: 'Delivered', color: '#0d7a5f' },
    { key: 'Shipped', color: '#0f4c81' },
    { key: 'Confirmed', color: '#2b8a78' },
    { key: 'Processing', color: '#3b82f6' },
    { key: 'Pending', color: '#d97706' },
    { key: 'Cancelled', color: '#b91c1c' },
  ].map((e) => ({ ...e, count: counts[e.key] || 0 })).filter((e) => e.count > 0);

  const total = entries.reduce((s, e) => s + e.count, 0);
  if (!total) return '<div class="empty-state">No orders yet</div>';

  const r = 56;
  const cx = 74;
  const cy = 74;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  const slices = entries.map((e) => {
    const len = (e.count / total) * circ;
    const el = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${e.color}" stroke-width="18" stroke-dasharray="${len.toFixed(2)} ${circ.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"/>`;
    offset += len;
    return el;
  }).join('');

  const legend = entries.map((e) => `
    <div class="legend-row">
      <div class="legend-left">
        <span class="legend-swatch" style="background:${e.color}"></span>
        <span>${esc(e.key)}</span>
      </div>
      <span class="mono" style="font-weight:600">${e.count} <span style="color:var(--text-muted);font-weight:400">(${Math.round(e.count / total * 100)}%)</span></span>
    </div>
  `).join('');

  return `
    <div style="display:flex;align-items:center;gap:22px;flex-wrap:wrap;">
      <svg viewBox="0 0 148 148" style="width:148px;height:148px;flex-shrink:0;" role="img" aria-label="Order status distribution">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#edf1f6" stroke-width="18"/>
        ${slices}
        <text x="${cx}" y="${cy - 3}" text-anchor="middle" fill="#0f172a" font-size="22" font-weight="800" font-family="Plus Jakarta Sans, sans-serif">${total}</text>
        <text x="${cx}" y="${cy + 15}" text-anchor="middle" fill="#64748b" font-size="10.5" font-weight="600" font-family="Plus Jakarta Sans, sans-serif">ORDERS</text>
      </svg>
      <div class="chart-legend" style="flex:1;min-width:150px;margin-top:0;">${legend}</div>
    </div>
  `;
}

function renderOverview(el) {
  const { kpis, orders, inventory, config } = state.data;
  const recentOrders = [...orders].reverse().slice(0, 6);
  const lowStockItems = inventory.filter((i) => i.status === 'Low Stock' || i.status === 'Out of Stock');

  el.innerHTML = `
    ${kpis.pendingFormResponses > 0 ? `
      <div class="alert-strip info">
        <div><strong>${kpis.pendingFormResponses} pending Google Form ${kpis.pendingFormResponses === 1 ? 'response' : 'responses'}</strong> awaiting sync into Customers, Orders, Inventory, and Invoices.</div>
        <button class="btn btn-primary btn-sm" id="ov-sync-forms-btn">Sync Now</button>
      </div>
    ` : ''}

    ${lowStockItems.length > 0 ? `
      <div class="alert-strip">
        <div><strong>Stock Alert:</strong> ${lowStockItems.length} ${lowStockItems.length === 1 ? 'SKU is' : 'SKUs are'} low or out of stock (${esc(lowStockItems.map((i) => i.sku).join(', '))}).</div>
        <button class="btn btn-secondary btn-sm" id="ov-view-lowstock">Review Inventory</button>
      </div>
    ` : ''}

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Gross Order Revenue</div>
        <div class="kpi-value">${fmtINR(kpis.grossRevenue, true)}</div>
        <div class="kpi-meta good"><strong>${fmtINR(kpis.collectedPayments, true)}</strong> collected across ${kpis.paidInvoices} paid invoices</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Outstanding Receivables</div>
        <div class="kpi-value">${fmtINR(kpis.outstandingReceivables, true)}</div>
        <div class="kpi-meta ${kpis.overdueInvoices > 0 ? 'bad' : 'good'}"><strong>${kpis.overdueInvoices} overdue</strong> invoice${kpis.overdueInvoices === 1 ? '' : 's'} needing follow-up</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Inventory Valuation</div>
        <div class="kpi-value">${fmtINR(kpis.inventoryValuation, true)}</div>
        <div class="kpi-meta">${kpis.totalUnits} units across <strong>${kpis.totalSkus} SKUs</strong></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Orders &amp; Form Intake</div>
        <div class="kpi-value">${kpis.totalOrders} <span style="font-size:14px;font-weight:600;color:var(--text-muted)">orders</span></div>
        <div class="kpi-meta">${kpis.totalCustomers} customers · <strong>${kpis.formOrderCount}</strong> from Google Forms</div>
      </div>
    </div>

    <div class="grid-2-wide">
      <div class="panel" style="margin-bottom:0">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Inventory Valuation by Category</h3>
            <div class="panel-subtitle">Computed live from your Inventory sheet</div>
          </div>
          <a href="${esc(config.spreadsheetUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">View Sheet ↗</a>
        </div>
        <div class="panel-body">${buildCategoryBarSvg(kpis.categoryBreakdown)}</div>
      </div>

      <div class="panel" style="margin-bottom:0">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Order Fulfillment Status</h3>
            <div class="panel-subtitle">Across all ${kpis.totalOrders} recorded orders</div>
          </div>
        </div>
        <div class="panel-body">${buildOrderStatusDonut(kpis.orderStatusCounts)}</div>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header">
        <div>
          <h3 class="panel-title">Recent Orders</h3>
          <div class="panel-subtitle">Latest activity across Direct &amp; Google Form channels</div>
        </div>
        <div class="toolbar">
          <button class="btn btn-secondary btn-sm" id="ov-open-forms">Google Form Intake</button>
          <button class="btn btn-ghost btn-sm" id="ov-all-orders">All Orders →</button>
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Order ID</th>
              <th>Customer</th>
              <th>Items</th>
              <th>Source</th>
              <th class="num">Total (GST Incl.)</th>
              <th>Order Status</th>
              <th>Payment</th>
              <th class="num">Invoice</th>
            </tr>
          </thead>
          <tbody>
            ${recentOrders.map((o) => {
              const inv = state.data.invoices.find((i) => i.orderId === o.orderId);
              return `
                <tr>
                  <td class="mono nowrap" style="font-weight:600">${esc(o.orderId)}<div class="cell-secondary">${esc(o.orderDate)}</div></td>
                  <td><div class="cell-primary">${esc(o.customerName)}</div><div class="cell-secondary mono">${esc(o.customerId)}</div></td>
                  <td class="mono" style="font-size:11.8px;color:var(--text-secondary)">${esc(o.itemsSummary)}</td>
                  <td><span class="badge ${o.source === 'Google Form' ? 'badge-info' : 'badge-neutral'}">${esc(o.source)}</span></td>
                  <td class="num mono" style="font-weight:600">${fmtINR(o.grandTotal)}</td>
                  <td><span class="badge ${badgeClass(o.orderStatus)}">${esc(o.orderStatus)}</span></td>
                  <td><span class="badge ${badgeClass(o.paymentStatus)}">${esc(o.paymentStatus)}</span></td>
                  <td class="num">${inv ? `<button class="btn btn-ghost btn-sm" data-view-inv="${esc(inv.invoiceId)}">View PDF</button>` : '—'}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#ov-sync-forms-btn')?.addEventListener('click', handleSyncPendingForms);
  el.querySelector('#ov-view-lowstock')?.addEventListener('click', () => {
    state.filters.invStatus = 'Low Stock';
    switchView('inventory');
  });
  el.querySelector('#ov-open-forms')?.addEventListener('click', () => switchView('forms'));
  el.querySelector('#ov-all-orders')?.addEventListener('click', () => switchView('orders'));
  el.querySelectorAll('[data-view-inv]').forEach((b) =>
    b.addEventListener('click', () => openInvoiceModal(b.dataset.viewInv))
  );
}

/* ==========================================================================
   VIEW 2: ORDERS
   ========================================================================== */
function renderOrders(el) {
  const { orders } = state.data;
  const f = state.filters;
  const filtered = [...orders].reverse().filter((o) => {
    const q = f.ordersSearch.toLowerCase();
    const matchQ = !q || [o.orderId, o.customerName, o.customerId, o.itemsSummary, o.formResponseId]
      .some((v) => String(v || '').toLowerCase().includes(q));
    const matchStatus = f.ordersStatus === 'All' || o.orderStatus === f.ordersStatus;
    const matchSource = f.ordersSource === 'All' || o.source === f.ordersSource;
    return matchQ && matchStatus && matchSource;
  });

  const statuses = ['Pending', 'Confirmed', 'Processing', 'Shipped', 'Delivered', 'Cancelled'];

  el.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div class="toolbar">
          <input type="search" class="search-input" id="orders-search" placeholder="Search order ID, customer, SKU…" value="${esc(f.ordersSearch)}" />
          <select class="select-input" id="orders-status-filter">
            <option value="All">All Statuses</option>
            ${statuses.map((s) => `<option value="${s}" ${f.ordersStatus === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
          <select class="select-input" id="orders-source-filter">
            <option value="All">All Channels</option>
            <option value="Direct" ${f.ordersSource === 'Direct' ? 'selected' : ''}>Direct</option>
            <option value="Google Form" ${f.ordersSource === 'Google Form' ? 'selected' : ''}>Google Form</option>
          </select>
        </div>
        <button class="btn btn-primary btn-sm" id="orders-create-btn">+ Create Order</button>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Order ID</th>
              <th>Customer</th>
              <th>Items Summary</th>
              <th>Channel</th>
              <th class="num">Subtotal</th>
              <th class="num">Total (GST)</th>
              <th>Status</th>
              <th>Payment</th>
              <th class="num">Bill</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.length === 0 ? `<tr><td colspan="9"><div class="empty-state">No orders match the current filters.</div></td></tr>` :
              filtered.map((o) => {
                const inv = state.data.invoices.find((i) => i.orderId === o.orderId);
                return `
                  <tr>
                    <td class="nowrap"><div class="mono" style="font-weight:600">${esc(o.orderId)}</div><div class="cell-secondary">${esc(o.orderDate)}</div></td>
                    <td><div class="cell-primary">${esc(o.customerName)}</div><div class="cell-secondary mono nowrap">${esc(o.customerId)}</div></td>
                    <td style="max-width:170px;"><div class="mono" style="font-size:11.3px;">${esc(o.itemsSummary)}</div>${o.notes ? `<div class="cell-secondary">${esc(o.notes)}</div>` : ''}</td>
                    <td class="nowrap">
                      <span class="badge ${o.source === 'Google Form' ? 'badge-info' : 'badge-neutral'}">${esc(o.source)}</span>
                      ${o.formResponseId ? `<div class="cell-secondary mono">${esc(o.formResponseId)}</div>` : ''}
                    </td>
                    <td class="num"><div class="mono">${fmtINR(o.subtotal, true)}</div><div class="cell-secondary">+${o.taxRate}% GST${o.discount ? ` · -${fmtINR(o.discount, true)}` : ''}</div></td>
                    <td class="num mono" style="font-weight:700">${fmtINR(o.grandTotal, true)}</td>
                    <td class="nowrap">
                      <select class="inline-select" data-order-status="${esc(o.orderId)}" aria-label="Status for ${esc(o.orderId)}">
                        ${statuses.map((s) => `<option value="${s}" ${o.orderStatus === s ? 'selected' : ''}>${s}</option>`).join('')}
                      </select>
                    </td>
                    <td class="nowrap"><span class="badge ${badgeClass(o.paymentStatus)}">${esc(o.paymentStatus)}</span></td>
                    <td class="num nowrap">
                      ${inv ? `<button class="btn btn-secondary btn-sm" data-view-inv="${esc(inv.invoiceId)}">PDF</button>` : '—'}
                    </td>
                  </tr>
                `;
              }).join('')
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#orders-search').addEventListener('input', (e) => {
    state.filters.ordersSearch = e.target.value;
    renderOrders(el);
    el.querySelector('#orders-search').focus();
    el.querySelector('#orders-search').setSelectionRange(e.target.value.length, e.target.value.length);
  });
  el.querySelector('#orders-status-filter').addEventListener('change', (e) => {
    state.filters.ordersStatus = e.target.value;
    renderOrders(el);
  });
  el.querySelector('#orders-source-filter').addEventListener('change', (e) => {
    state.filters.ordersSource = e.target.value;
    renderOrders(el);
  });
  el.querySelector('#orders-create-btn').addEventListener('click', openCreateOrderModal);
  el.querySelectorAll('[data-view-inv]').forEach((b) =>
    b.addEventListener('click', () => openInvoiceModal(b.dataset.viewInv))
  );
  el.querySelectorAll('[data-order-status]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const orderId = sel.dataset.orderStatus;
      sel.disabled = true;
      try {
        const res = await api(`/api/orders/${encodeURIComponent(orderId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ orderStatus: sel.value }),
        });
        state.data = res.data;
        updateShellMeta();
        toast(`${orderId} marked ${sel.value} in Google Sheets`, 'success');
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        sel.disabled = false;
      }
    });
  });
}

/* ==========================================================================
   VIEW 3: INVENTORY
   ========================================================================== */
function renderInventory(el) {
  const { inventory } = state.data;
  const f = state.filters;
  const categories = ['All', ...new Set(inventory.map((i) => i.category).filter(Boolean))];
  const filtered = inventory.filter((i) => {
    const q = f.invSearch.toLowerCase();
    const matchQ = !q || [i.sku, i.name, i.category, i.supplier].some((v) => String(v || '').toLowerCase().includes(q));
    const matchCat = f.invCategory === 'All' || i.category === f.invCategory;
    const matchStatus = f.invStatus === 'All' ||
      (f.invStatus === 'Low Stock' ? (i.status === 'Low Stock' || i.status === 'Out of Stock') : i.status === f.invStatus);
    return matchQ && matchCat && matchStatus;
  });

  el.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div class="toolbar">
          <input type="search" class="search-input" id="inv-search" placeholder="Search SKU, product, supplier…" value="${esc(f.invSearch)}" />
          <select class="select-input" id="inv-cat-filter">
            ${categories.map((c) => `<option value="${esc(c)}" ${f.invCategory === c ? 'selected' : ''}>${esc(c === 'All' ? 'All Categories' : c)}</option>`).join('')}
          </select>
          <div class="filter-tabs" role="tablist">
            ${['All', 'In Stock', 'Low Stock', 'Out of Stock'].map((s) =>
              `<button class="filter-tab ${f.invStatus === s ? 'active' : ''}" data-inv-status="${s}">${s === 'Low Stock' ? 'Needs Restock' : s}</button>`
            ).join('')}
          </div>
        </div>
        <button class="btn btn-primary btn-sm" id="inv-add-btn">+ Add SKU</button>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Product</th>
              <th class="num">Unit Price</th>
              <th class="num">Cost / Margin</th>
              <th>Stock</th>
              <th>Status</th>
              <th>Supplier</th>
              <th class="num">Action</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.length === 0 ? `<tr><td colspan="8"><div class="empty-state">No SKUs match the current filters.</div></td></tr>` :
              filtered.map((item) => {
                const margin = item.unitPrice > 0 ? Math.round(((item.unitPrice - item.costPrice) / item.unitPrice) * 100) : 0;
                const meterPct = Math.min(100, Math.round((item.stockQty / Math.max(item.reorderLevel * 3, 10)) * 100));
                const meterColor = item.status === 'Out of Stock' ? '#dc2626' : item.status === 'Low Stock' ? '#d97706' : '#0d7a5f';
                return `
                  <tr>
                    <td class="mono nowrap" style="font-weight:600">${esc(item.sku)}</td>
                    <td><div class="cell-primary">${esc(item.name)}</div><div class="cell-secondary">${esc(item.category)} · Updated <span class="nowrap">${esc(item.updatedAt || '—')}</span></div></td>
                    <td class="num mono nowrap" style="font-weight:600">${fmtINR(item.unitPrice, true)}</td>
                    <td class="num nowrap"><div class="mono">${fmtINR(item.costPrice, true)}</div><div class="cell-secondary">${margin}% margin</div></td>
                    <td class="nowrap">
                      <div class="mono" style="font-weight:600">${item.stockQty} <span style="color:var(--text-muted);font-weight:400">/ min ${item.reorderLevel}</span></div>
                      <div class="stock-meter"><div class="stock-meter-fill" style="width:${meterPct}%;background:${meterColor}"></div></div>
                    </td>
                    <td class="nowrap"><span class="badge ${badgeClass(item.status)}">${esc(item.status)}</span></td>
                    <td style="color:var(--text-secondary)">${esc(item.supplier || '—')}</td>
                    <td class="num nowrap"><button class="btn btn-secondary btn-sm" data-edit-sku="${esc(item.sku)}">Edit</button></td>
                  </tr>
                `;
              }).join('')
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#inv-search').addEventListener('input', (e) => {
    state.filters.invSearch = e.target.value;
    renderInventory(el);
    el.querySelector('#inv-search').focus();
    el.querySelector('#inv-search').setSelectionRange(e.target.value.length, e.target.value.length);
  });
  el.querySelector('#inv-cat-filter').addEventListener('change', (e) => {
    state.filters.invCategory = e.target.value;
    renderInventory(el);
  });
  el.querySelectorAll('[data-inv-status]').forEach((b) =>
    b.addEventListener('click', () => {
      state.filters.invStatus = b.dataset.invStatus;
      renderInventory(el);
    })
  );
  el.querySelector('#inv-add-btn').addEventListener('click', () => openInventoryModal(null));
  el.querySelectorAll('[data-edit-sku]').forEach((b) => {
    const item = state.data.inventory.find((i) => i.sku === b.dataset.editSku);
    b.addEventListener('click', () => openInventoryModal(item));
  });
}

/* ==========================================================================
   VIEW 4: CUSTOMERS
   ========================================================================== */
function renderCustomers(el) {
  const { customers } = state.data;
  const q = state.filters.custSearch.toLowerCase();
  const filtered = customers.filter((c) =>
    !q || [c.customerId, c.fullName, c.company, c.email, c.gstin, c.city].some((v) => String(v || '').toLowerCase().includes(q))
  );

  el.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div class="toolbar">
          <input type="search" class="search-input" id="cust-search" placeholder="Search name, company, GSTIN, city…" value="${esc(state.filters.custSearch)}" />
          <span style="font-size:12px;color:var(--text-muted)">${filtered.length} account${filtered.length === 1 ? '' : 's'}</span>
        </div>
        <button class="btn btn-primary btn-sm" id="cust-add-btn">+ Add Customer</button>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Name &amp; Company</th>
              <th>Contact</th>
              <th>GSTIN / City</th>
              <th class="num">Orders</th>
              <th class="num">LTV</th>
              <th class="num">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.length === 0 ? `<tr><td colspan="7"><div class="empty-state">No customers match your search.</div></td></tr>` :
              filtered.map((c) => `
                <tr>
                  <td class="mono nowrap" style="font-weight:600">${esc(c.customerId)}</td>
                  <td><div class="cell-primary">${esc(c.fullName)}</div><div class="cell-secondary">${esc(c.company || 'Individual')}</div></td>
                  <td><div style="font-size:12px;">${esc(c.email || '—')}</div><div class="cell-secondary mono nowrap">${esc(c.phone || '—')}</div></td>
                  <td><div class="mono nowrap" style="font-size:11.5px;color:var(--text-secondary)">${esc(c.gstin || '—')}</div><div class="cell-secondary">${esc(c.city || '—')}</div></td>
                  <td class="num mono nowrap" style="font-weight:600">${c.totalOrders}</td>
                  <td class="num mono nowrap" style="font-weight:700">${fmtINR(c.lifetimeValue, true)}</td>
                  <td class="num nowrap">
                    <button class="btn btn-ghost btn-sm" data-cust-orders="${esc(c.customerId)}">Orders</button>
                    <button class="btn btn-secondary btn-sm" data-edit-cust="${esc(c.customerId)}">Edit</button>
                  </td>
                </tr>
              `).join('')
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#cust-search').addEventListener('input', (e) => {
    state.filters.custSearch = e.target.value;
    renderCustomers(el);
    el.querySelector('#cust-search').focus();
    el.querySelector('#cust-search').setSelectionRange(e.target.value.length, e.target.value.length);
  });
  el.querySelector('#cust-add-btn').addEventListener('click', () => openCustomerModal(null));
  el.querySelectorAll('[data-edit-cust]').forEach((b) => {
    const cust = state.data.customers.find((c) => c.customerId === b.dataset.editCust);
    b.addEventListener('click', () => openCustomerModal(cust));
  });
  el.querySelectorAll('[data-cust-orders]').forEach((b) => {
    b.addEventListener('click', () => openCustomerOrdersModal(b.dataset.custOrders));
  });
}

/* ==========================================================================
   VIEW 5: INVOICES
   ========================================================================== */
function renderInvoices(el) {
  const { invoices } = state.data;
  const f = state.filters;
  const filtered = [...invoices].reverse().filter((inv) => {
    const q = f.invoiceSearch.toLowerCase();
    const matchQ = !q || [inv.invoiceId, inv.orderId, inv.customerName, inv.gstin].some((v) => String(v || '').toLowerCase().includes(q));
    const matchStatus = f.invoiceStatus === 'All' || inv.status === f.invoiceStatus;
    return matchQ && matchStatus;
  });

  el.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div class="toolbar">
          <input type="search" class="search-input" id="invoice-search" placeholder="Search invoice #, order #, customer…" value="${esc(f.invoiceSearch)}" />
          <div class="filter-tabs" role="tablist">
            ${['All', 'Paid', 'Partial', 'Sent', 'Overdue'].map((s) =>
              `<button class="filter-tab ${f.invoiceStatus === s ? 'active' : ''}" data-inv-tab="${s}">${s}</button>`
            ).join('')}
          </div>
        </div>
        <button class="btn btn-primary btn-sm" id="invoice-new-order-btn">+ Order &amp; Invoice</button>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Customer</th>
              <th>Due Date</th>
              <th class="num">Total</th>
              <th class="num">Paid</th>
              <th class="num">Balance</th>
              <th>Status</th>
              <th class="num">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.length === 0 ? `<tr><td colspan="8"><div class="empty-state">No invoices match the current filter.</div></td></tr>` :
              filtered.map((inv) => `
                <tr>
                  <td class="nowrap"><div class="mono" style="font-weight:700">${esc(inv.invoiceId)}</div><div class="cell-secondary mono">${esc(inv.orderId)} · ${esc(inv.invoiceDate)}</div></td>
                  <td><div class="cell-primary">${esc(inv.customerName)}</div><div class="cell-secondary mono nowrap">${esc(inv.gstin || 'Unregistered')}</div></td>
                  <td class="mono nowrap">${esc(inv.dueDate)}</td>
                  <td class="num mono nowrap" style="font-weight:600">${fmtINR(inv.totalAmount, true)}</td>
                  <td class="num mono nowrap" style="color:var(--success-ink)">${fmtINR(inv.amountPaid, true)}</td>
                  <td class="num mono nowrap" style="font-weight:700;color:${inv.balanceDue > 0 ? 'var(--text-primary)' : 'var(--text-muted)'}">${fmtINR(inv.balanceDue, true)}</td>
                  <td class="nowrap"><span class="badge ${badgeClass(inv.status)}">${esc(inv.status)}</span></td>
                  <td class="num nowrap">
                    ${inv.balanceDue > 0 ? `<button class="btn btn-success btn-sm" data-pay-inv="${esc(inv.invoiceId)}">Pay</button>` : ''}
                    <button class="btn btn-secondary btn-sm" data-view-inv="${esc(inv.invoiceId)}">PDF</button>
                  </td>
                </tr>
              `).join('')
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#invoice-search').addEventListener('input', (e) => {
    state.filters.invoiceSearch = e.target.value;
    renderInvoices(el);
    el.querySelector('#invoice-search').focus();
    el.querySelector('#invoice-search').setSelectionRange(e.target.value.length, e.target.value.length);
  });
  el.querySelectorAll('[data-inv-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      state.filters.invoiceStatus = b.dataset.invTab;
      renderInvoices(el);
    })
  );
  el.querySelector('#invoice-new-order-btn').addEventListener('click', openCreateOrderModal);
  el.querySelectorAll('[data-view-inv]').forEach((b) =>
    b.addEventListener('click', () => openInvoiceModal(b.dataset.viewInv))
  );
  el.querySelectorAll('[data-pay-inv]').forEach((b) =>
    b.addEventListener('click', () => openRecordPaymentModal(b.dataset.payInv))
  );
}

/* ==========================================================================
   VIEW 6: GOOGLE FORMS INTAKE & APPS SCRIPT AUTOMATION
   ========================================================================== */
async function renderForms(el) {
  const { formResponses, inventory, kpis, config } = state.data;
  const code = await ensureAppsScriptLoaded();
  const embedUrl = config.googleFormUrl
    ? (config.googleFormUrl.includes('embedded=true') ? config.googleFormUrl : `${config.googleFormUrl}${config.googleFormUrl.includes('?') ? '&' : '?'}embedded=true`)
    : '';

  el.innerHTML = `
    <div class="alert-strip ${kpis.pendingFormResponses > 0 ? 'info' : 'success'}">
      <div>
        ${kpis.pendingFormResponses > 0
          ? `<strong>${kpis.pendingFormResponses} pending Google Form submission${kpis.pendingFormResponses === 1 ? '' : 's'}</strong> in the <code>Form_Responses</code> sheet ready to convert into Customer records, Orders, Inventory deductions, and GST Invoices.`
          : `<strong>All Google Form responses are synced!</strong> Submit a new entry below, import a Form CSV, or link your live Google Form via Apps Script.`
        }
      </div>
      <button class="btn ${kpis.pendingFormResponses > 0 ? 'btn-primary' : 'btn-secondary'} btn-sm" id="forms-sync-all-btn" ${kpis.pendingFormResponses === 0 ? 'disabled' : ''}>
        Sync Pending (${kpis.pendingFormResponses})
      </button>
    </div>

    <div class="grid-2">
      <!-- Live In-App Intake Form -->
      <div class="panel" style="margin-bottom:0">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Submit Customer Order (Form Intake)</h3>
            <div class="panel-subtitle">Appends directly to <code>Form_Responses</code> in your Google Sheet</div>
          </div>
        </div>
        <div class="panel-body">
          <form id="intake-form" class="form-grid">
            <div class="form-field">
              <label class="form-label" for="if-name">Customer Full Name *</label>
              <input class="text-input" id="if-name" required placeholder="e.g., Kavya Sharma" />
            </div>
            <div class="form-field">
              <label class="form-label" for="if-company">Company / Organization</label>
              <input class="text-input" id="if-company" placeholder="e.g., Zenith Labs Pvt Ltd" />
            </div>
            <div class="form-field">
              <label class="form-label" for="if-email">Email Address *</label>
              <input class="text-input" type="email" id="if-email" required placeholder="name@company.in" />
            </div>
            <div class="form-field">
              <label class="form-label" for="if-phone">Phone Number</label>
              <input class="text-input" id="if-phone" placeholder="+91 98XXX XXXXX" />
            </div>
            <div class="form-field full">
              <label class="form-label" for="if-address">Billing Address</label>
              <input class="text-input" id="if-address" placeholder="Street, building, area" />
            </div>
            <div class="form-field">
              <label class="form-label" for="if-city">City</label>
              <input class="text-input" id="if-city" placeholder="Mumbai / Bengaluru / Pune" />
            </div>
            <div class="form-field">
              <label class="form-label" for="if-gstin">GSTIN (Optional)</label>
              <input class="text-input mono" id="if-gstin" placeholder="27AABCM1234F1Z5" />
            </div>
            <div class="form-field full">
              <label class="form-label" for="if-product">Product / SKU *</label>
              <select class="select-input full" id="if-product" required>
                ${inventory.map((i) => `<option value="${esc(i.sku)} - ${esc(i.name)}">${esc(i.sku)} — ${esc(i.name)} (${fmtINR(i.unitPrice, true)} · ${i.stockQty} in stock)</option>`).join('')}
              </select>
            </div>
            <div class="form-field">
              <label class="form-label" for="if-qty">Quantity *</label>
              <input class="text-input" type="number" id="if-qty" min="1" value="1" required />
            </div>
            <div class="form-field">
              <label class="form-label" for="if-pay">Payment Method</label>
              <select class="select-input full" id="if-pay">
                <option>Net-15 Invoice</option>
                <option>NEFT / Bank Transfer</option>
                <option>UPI / Corporate Card</option>
                <option>Net-30 Invoice</option>
              </select>
            </div>
            <div class="form-field full">
              <label class="form-label" for="if-notes">Notes / Delivery Instructions</label>
              <input class="text-input" id="if-notes" placeholder="Optional PO number or dispatch note" />
            </div>
            <div class="form-field full" style="flex-direction:row;align-items:center;justify-content:space-between;margin-top:4px;">
              <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--text-secondary);cursor:pointer;">
                <input type="checkbox" id="if-autosync" checked />
                Auto-create Customer, Order &amp; GST Invoice immediately
              </label>
              <button type="submit" class="btn btn-primary" id="if-submit-btn">Submit Form Entry</button>
            </div>
          </form>
        </div>
      </div>

      <!-- One-Click Google Form Builder (Apps Script) & CSV Import -->
      <div style="display:flex;flex-direction:column;gap:16px;">
        <div class="panel" style="margin-bottom:0">
          <div class="panel-header">
            <div>
              <h3 class="panel-title">Connect a Real Google Form (1-Click Setup)</h3>
              <div class="panel-subtitle">Pre-wired to Spreadsheet ID <code class="mono">${esc(config.spreadsheetId)}</code></div>
            </div>
            <div class="toolbar">
              <button class="btn btn-secondary btn-sm" id="copy-gas-btn">Copy Script</button>
              <button class="btn btn-primary btn-sm" id="dl-gas-btn">Download .gs</button>
            </div>
          </div>
          <div class="panel-body">
            <ol class="step-list" style="margin-top:0;">
              <li>Open <a href="${esc(config.spreadsheetUrl)}" target="_blank" rel="noopener noreferrer">your Google Spreadsheet ↗</a> and click <strong>Extensions → Apps Script</strong>.</li>
              <li>Paste the script below, save, select <code>setupEnterpriseOrderForm</code>, and click <strong>Run</strong>.</li>
              <li>Open <strong>Execution Log</strong> to get your live shareable Google Form URL. Every submission auto-updates <code>Form_Responses</code>, <code>Customers</code>, <code>Inventory</code>, <code>Orders</code>, and <code>Invoices</code>!</li>
              <li>Optionally paste your Form URL in <a href="#" id="forms-go-settings">Settings</a> to embed it right here.</li>
            </ol>
            <pre class="code-box" id="gas-code-preview">${esc(code.slice(0, 1400))}\n// … click "Copy Script" or "Download .gs" for the full automation script (${code.split('\n').length} lines)</pre>
          </div>
        </div>

        <div class="panel" style="margin-bottom:0">
          <div class="panel-header">
            <div>
              <h3 class="panel-title">Import Google Form Responses CSV</h3>
              <div class="panel-subtitle">Bulk-append exported form responses to <code>Form_Responses</code></div>
            </div>
          </div>
          <div class="panel-body">
            <textarea class="textarea-input mono" id="csv-import-input" style="font-size:11.5px;" placeholder="Timestamp,Customer Name,Company,Email,Phone,Billing Address,City,GSTIN,Product / SKU,Quantity,Payment Method,Notes"></textarea>
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;gap:10px;flex-wrap:wrap;">
              <input type="file" id="csv-file-input" accept=".csv,text/csv" style="font-size:12px;" />
              <button class="btn btn-secondary btn-sm" id="csv-import-btn">Append to Sheet</button>
            </div>
          </div>
        </div>
      </div>
    </div>

    ${embedUrl ? `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Embedded Live Google Form</h3>
            <div class="panel-subtitle">Customers submit directly into Google Forms</div>
          </div>
          <a href="${esc(config.googleFormUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm">Open Form in New Tab ↗</a>
        </div>
        <div class="panel-body">
          <iframe src="${esc(embedUrl)}" class="iframe-preview" title="Live Google Form">Loading Google Form…</iframe>
        </div>
      </div>
    ` : ''}

    <div class="panel">
      <div class="panel-header">
        <div>
          <h3 class="panel-title">Form Responses Ledger (<code>Form_Responses</code>)</h3>
          <div class="panel-subtitle">${formResponses.length} total submissions captured in Google Sheets</div>
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Response ID</th>
              <th>Customer</th>
              <th>Product / SKU</th>
              <th class="num">Qty</th>
              <th>Payment</th>
              <th>Notes</th>
              <th>Sync Status</th>
            </tr>
          </thead>
          <tbody>
            ${[...formResponses].reverse().map((r) => `
              <tr>
                <td><div class="mono" style="font-weight:600">${esc(r.responseId)}</div><div class="cell-secondary">${esc(r.timestamp)}</div></td>
                <td><div class="cell-primary">${esc(r.customerName)}</div><div class="cell-secondary">${esc(r.company || r.email)}</div></td>
                <td class="mono" style="font-size:11.8px;">${esc(r.productSkuRaw)}</td>
                <td class="num mono" style="font-weight:600">${r.quantity}</td>
                <td>${esc(r.paymentMethod || '—')}</td>
                <td style="color:var(--text-secondary);max-width:190px;">${esc(r.notes || '—')}</td>
                <td><span class="badge ${badgeClass(r.syncStatus)}">${esc(r.syncStatus)}</span></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.querySelector('#forms-sync-all-btn')?.addEventListener('click', handleSyncPendingForms);
  el.querySelector('#forms-go-settings')?.addEventListener('click', (e) => {
    e.preventDefault();
    switchView('settings');
  });

  el.querySelector('#copy-gas-btn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code);
      toast('Apps Script copied to clipboard!', 'success');
    } catch {
      toast('Could not copy automatically — use Download .gs instead.', 'error');
    }
  });
  el.querySelector('#dl-gas-btn').addEventListener('click', () => {
    const blob = new Blob([code], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'SetupFormsAndSync.gs';
    a.click();
    URL.revokeObjectURL(a.href);
    toast('Downloaded SetupFormsAndSync.gs', 'success');
  });

  el.querySelector('#csv-file-input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { el.querySelector('#csv-import-input').value = String(reader.result || ''); };
    reader.readAsText(file);
  });

  el.querySelector('#csv-import-btn').addEventListener('click', async () => {
    const csv = el.querySelector('#csv-import-input').value.trim();
    if (!csv) return toast('Paste or choose a CSV file first.', 'error');
    const btn = el.querySelector('#csv-import-btn');
    btn.disabled = true;
    try {
      const res = await api('/api/forms/import-csv', {
        method: 'POST',
        body: JSON.stringify({ csv }),
      });
      state.data = res.data;
      updateShellMeta();
      toast(`Imported ${res.importedCount} response row(s) into Google Sheets!`, 'success');
      renderForms(el);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  el.querySelector('#intake-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = el.querySelector('#if-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Submitting…';
    try {
      const res = await api('/api/forms/submit', {
        method: 'POST',
        body: JSON.stringify({
          customerName: el.querySelector('#if-name').value.trim(),
          company: el.querySelector('#if-company').value.trim(),
          email: el.querySelector('#if-email').value.trim(),
          phone: el.querySelector('#if-phone').value.trim(),
          billingAddress: el.querySelector('#if-address').value.trim(),
          city: el.querySelector('#if-city').value.trim(),
          gstin: el.querySelector('#if-gstin').value.trim(),
          productSku: el.querySelector('#if-product').value,
          quantity: Number(el.querySelector('#if-qty').value),
          paymentMethod: el.querySelector('#if-pay').value,
          notes: el.querySelector('#if-notes').value.trim(),
          autoSync: el.querySelector('#if-autosync').checked,
        }),
      });
      state.data = res.data;
      updateShellMeta();
      toast(
        res.syncedOrder
          ? `Saved ${res.responseId} → Order ${res.syncedOrder.orderId} & Invoice ${res.syncedOrder.invoiceId}`
          : `Saved ${res.responseId} to Form_Responses (Pending sync)`,
        'success'
      );
      renderForms(el);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Submit Form Entry';
    }
  });
}

async function handleSyncPendingForms() {
  try {
    toast('Syncing pending Google Form responses into ERP tabs…');
    const res = await api('/api/forms/sync', { method: 'POST' });
    state.data = res.data;
    updateShellMeta();
    if (res.syncedCount > 0) {
      toast(`Synced ${res.syncedCount} form response(s) into Orders, Customers, Inventory & Invoices!`, 'success');
    } else if (res.errors?.length) {
      toast(`Sync issue: ${res.errors[0].error}`, 'error');
    } else {
      toast('No pending form responses found.');
    }
    renderCurrentView();
  } catch (err) {
    toast(err.message, 'error');
  }
}

/* ==========================================================================
   VIEW 7: SETTINGS
   ========================================================================== */
function renderSettings(el) {
  const { config } = state.data;
  el.innerHTML = `
    <div class="grid-2">
      <div class="panel" style="margin-bottom:0">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Billing Entity &amp; GST Configuration</h3>
            <div class="panel-subtitle">Displayed on generated &amp; printable Tax Invoices</div>
          </div>
        </div>
        <div class="panel-body">
          <form id="settings-form" class="form-grid">
            <div class="form-field full">
              <label class="form-label" for="cfg-name">Company Name</label>
              <input class="text-input" id="cfg-name" value="${esc(config.companyName)}" />
            </div>
            <div class="form-field">
              <label class="form-label" for="cfg-gstin">Company GSTIN</label>
              <input class="text-input mono" id="cfg-gstin" value="${esc(config.companyGstin)}" />
            </div>
            <div class="form-field">
              <label class="form-label" for="cfg-tax">Default GST Rate (%)</label>
              <input class="text-input mono" type="number" step="0.5" min="0" max="28" id="cfg-tax" value="${esc(config.defaultTaxRate)}" />
            </div>
            <div class="form-field full">
              <label class="form-label" for="cfg-addr">Registered Office Address</label>
              <textarea class="textarea-input" id="cfg-addr">${esc(config.companyAddress)}</textarea>
            </div>
            <div class="form-field">
              <label class="form-label" for="cfg-email">Billing Email</label>
              <input class="text-input" id="cfg-email" value="${esc(config.companyEmail)}" />
            </div>
            <div class="form-field">
              <label class="form-label" for="cfg-phone">Phone</label>
              <input class="text-input" id="cfg-phone" value="${esc(config.companyPhone)}" />
            </div>
            <div class="form-field full">
              <label class="form-label" for="cfg-form-url">Published Google Form URL (for live embed)</label>
              <input class="text-input" id="cfg-form-url" placeholder="https://docs.google.com/forms/d/e/.../viewform" value="${esc(config.googleFormUrl)}" />
            </div>
            <div class="form-field full" style="align-items:flex-end;">
              <button type="submit" class="btn btn-primary">Save Settings</button>
            </div>
          </form>
        </div>
      </div>

      <div class="panel" style="margin-bottom:0">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">Connected Live Google Spreadsheet</h3>
            <div class="panel-subtitle">All records read &amp; write directly to this workbook</div>
          </div>
          <span class="badge badge-success">Connected</span>
        </div>
        <div class="panel-body" style="display:flex;flex-direction:column;gap:14px;">
          <div>
            <div class="form-label">Spreadsheet Title</div>
            <div style="font-weight:700;font-size:15px;margin-top:2px;">${esc(config.spreadsheetTitle)}</div>
          </div>
          <div>
            <div class="form-label">Spreadsheet ID</div>
            <div class="mono" style="margin-top:2px;word-break:break-all;color:var(--text-secondary);">${esc(config.spreadsheetId)}</div>
          </div>
          <div>
            <div class="form-label">Managed Tabs</div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
              ${['Inventory', 'Customers', 'Orders', 'Invoices', 'Form_Responses', 'Dashboard_Summary'].map((t) => `<span class="badge badge-neutral mono">${t}</span>`).join('')}
            </div>
          </div>
          <div style="display:flex;gap:10px;padding-top:8px;">
            <a href="${esc(config.spreadsheetUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary">Open Google Sheet ↗</a>
            <button class="btn btn-secondary" id="cfg-force-sync">Force Refresh</button>
          </div>
        </div>
      </div>
    </div>
  `;

  el.querySelector('#cfg-force-sync').addEventListener('click', () => loadData(true));
  el.querySelector('#settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const updated = await api('/api/config', {
        method: 'PUT',
        body: JSON.stringify({
          companyName: el.querySelector('#cfg-name').value,
          companyGstin: el.querySelector('#cfg-gstin').value,
          defaultTaxRate: Number(el.querySelector('#cfg-tax').value),
          companyAddress: el.querySelector('#cfg-addr').value,
          companyEmail: el.querySelector('#cfg-email').value,
          companyPhone: el.querySelector('#cfg-phone').value,
          googleFormUrl: el.querySelector('#cfg-form-url').value,
        }),
      });
      state.data.config = updated;
      toast('Settings saved!', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

/* ==========================================================================
   MODALS: CREATE ORDER, INVENTORY CRUD, CUSTOMER CRUD, INVOICE PDF, PAYMENT
   ========================================================================== */
function openCreateOrderModal() {
  const { customers, inventory, config } = state.data;
  const lineState = [{ sku: inventory[0]?.sku || '', qty: 1 }];

  function renderLineRows(modal) {
    const wrap = modal.querySelector('#ord-lines-wrap');
    wrap.innerHTML = lineState.map((row, idx) => {
      const prod = inventory.find((i) => i.sku === row.sku);
      const lineTotal = (prod?.unitPrice || 0) * (row.qty || 1);
      return `
        <div class="line-item-row">
          <select class="select-input full" data-line-sku="${idx}">
            ${inventory.map((i) => `<option value="${esc(i.sku)}" ${i.sku === row.sku ? 'selected' : ''}>${esc(i.sku)} — ${esc(i.name)} (${fmtINR(i.unitPrice, true)} · ${i.stockQty} left)</option>`).join('')}
          </select>
          <input class="text-input mono" type="number" min="1" value="${row.qty}" data-line-qty="${idx}" />
          <div class="num mono" style="font-weight:600">${fmtINR(lineTotal, true)}</div>
          <button type="button" class="icon-btn" data-line-del="${idx}" title="Remove item" ${lineState.length === 1 ? 'disabled' : ''}>✕</button>
        </div>
      `;
    }).join('');

    wrap.querySelectorAll('[data-line-sku]').forEach((s) => s.addEventListener('change', () => {
      lineState[s.dataset.lineSku].sku = s.value;
      renderLineRows(modal);
    }));
    wrap.querySelectorAll('[data-line-qty]').forEach((inp) => inp.addEventListener('input', () => {
      lineState[inp.dataset.lineQty].qty = Math.max(1, parseInt(inp.value || '1', 10));
      updateTotals(modal);
      renderLineRows(modal);
    }));
    wrap.querySelectorAll('[data-line-del]').forEach((btn) => btn.addEventListener('click', () => {
      lineState.splice(Number(btn.dataset.lineDel), 1);
      renderLineRows(modal);
    }));
    updateTotals(modal);
  }

  function updateTotals(modal) {
    const subtotal = lineState.reduce((sum, r) => {
      const p = inventory.find((i) => i.sku === r.sku);
      return sum + (p?.unitPrice || 0) * (r.qty || 1);
    }, 0);
    const discount = Math.max(0, Number(modal.querySelector('#ord-discount')?.value || 0));
    const taxRate = Number(modal.querySelector('#ord-tax')?.value ?? config.defaultTaxRate);
    const taxable = Math.max(0, subtotal - discount);
    const tax = taxable * (taxRate / 100);
    const total = taxable + tax;
    modal.querySelector('#sum-subtotal').textContent = fmtINR(subtotal);
    modal.querySelector('#sum-discount').textContent = `− ${fmtINR(discount)}`;
    modal.querySelector('#sum-tax').textContent = `${fmtINR(tax)} (${taxRate}% GST)`;
    modal.querySelector('#sum-total').textContent = fmtINR(total);
  }

  openModal({
    title: 'Create New Order & GST Invoice',
    wide: true,
    bodyHtml: `
      <form id="create-order-form" class="form-grid">
        <div class="form-field full">
          <label class="form-label" for="ord-cust">Customer *</label>
          <select class="select-input full" id="ord-cust" required>
            ${customers.map((c) => `<option value="${esc(c.customerId)}">${esc(c.fullName)} — ${esc(c.company || c.city)} (${esc(c.customerId)})</option>`).join('')}
          </select>
        </div>
        <div class="form-field full">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span class="form-label">Line Items (auto-decrements Inventory stock)</span>
            <button type="button" class="btn btn-ghost btn-sm" id="ord-add-line">+ Add Item</button>
          </div>
          <div class="line-items-box" id="ord-lines-wrap"></div>
        </div>
        <div class="form-field">
          <label class="form-label" for="ord-discount">Discount (INR)</label>
          <input class="text-input mono" type="number" min="0" id="ord-discount" value="0" />
        </div>
        <div class="form-field">
          <label class="form-label" for="ord-tax">GST Rate (%)</label>
          <input class="text-input mono" type="number" min="0" max="28" step="0.5" id="ord-tax" value="${esc(config.defaultTaxRate)}" />
        </div>
        <div class="form-field">
          <label class="form-label" for="ord-initial-pay">Initial Payment Received (INR)</label>
          <input class="text-input mono" type="number" min="0" id="ord-initial-pay" value="0" />
        </div>
        <div class="form-field">
          <label class="form-label" for="ord-notes">Order Notes</label>
          <input class="text-input" id="ord-notes" placeholder="PO reference or delivery notes" />
        </div>
        <div class="form-field full">
          <div class="summary-box">
            <div class="summary-row"><span>Subtotal</span><span class="mono" id="sum-subtotal">₹0.00</span></div>
            <div class="summary-row"><span>Discount</span><span class="mono" id="sum-discount">− ₹0.00</span></div>
            <div class="summary-row"><span>GST Tax</span><span class="mono" id="sum-tax">₹0.00</span></div>
            <div class="summary-row total"><span>Grand Total</span><span class="mono" id="sum-total">₹0.00</span></div>
          </div>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="ord-cancel">Cancel</button>
      <button class="btn btn-primary" id="ord-save">Create Order &amp; Generate Invoice</button>
    `,
    onMount(modal) {
      renderLineRows(modal);
      modal.querySelector('#ord-add-line').addEventListener('click', () => {
        lineState.push({ sku: inventory[0]?.sku || '', qty: 1 });
        renderLineRows(modal);
      });
      modal.querySelector('#ord-discount').addEventListener('input', () => updateTotals(modal));
      modal.querySelector('#ord-tax').addEventListener('input', () => updateTotals(modal));
      modal.querySelector('#ord-cancel').addEventListener('click', closeModal);
      modal.querySelector('#ord-save').addEventListener('click', async () => {
        const btn = modal.querySelector('#ord-save');
        btn.disabled = true;
        btn.textContent = 'Writing to Google Sheets…';
        try {
          const res = await api('/api/orders', {
            method: 'POST',
            body: JSON.stringify({
              customerId: modal.querySelector('#ord-cust').value,
              items: lineState.map((l) => ({ sku: l.sku, quantity: l.qty })),
              discount: Number(modal.querySelector('#ord-discount').value || 0),
              taxRate: Number(modal.querySelector('#ord-tax').value),
              initialPayment: Number(modal.querySelector('#ord-initial-pay').value || 0),
              notes: modal.querySelector('#ord-notes').value.trim(),
            }),
          });
          state.data = res.data;
          updateShellMeta();
          closeModal();
          renderCurrentView();
          toast(`Created ${res.orderId} & Invoice ${res.invoiceId} in Google Sheets!`, 'success');
          openInvoiceModal(res.invoiceId);
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = 'Create Order & Generate Invoice';
        }
      });
    },
  });
}

function openInventoryModal(existing) {
  const isEdit = Boolean(existing);
  openModal({
    title: isEdit ? `Edit / Restock ${existing.sku}` : 'Add New Inventory SKU',
    bodyHtml: `
      <form class="form-grid" id="inv-modal-form">
        <div class="form-field">
          <label class="form-label" for="m-sku">SKU (auto if blank)</label>
          <input class="text-input mono" id="m-sku" value="${esc(existing?.sku || '')}" ${isEdit ? 'disabled' : ''} placeholder="INV-1013" />
        </div>
        <div class="form-field">
          <label class="form-label" for="m-cat">Category</label>
          <input class="text-input" id="m-cat" value="${esc(existing?.category || 'Accessories')}" />
        </div>
        <div class="form-field full">
          <label class="form-label" for="m-name">Product Name *</label>
          <input class="text-input" id="m-name" required value="${esc(existing?.name || '')}" placeholder="e.g., Enterprise Dock Pro" />
        </div>
        <div class="form-field">
          <label class="form-label" for="m-price">Unit Selling Price (INR)</label>
          <input class="text-input mono" type="number" min="0" step="0.01" id="m-price" value="${esc(existing?.unitPrice ?? '')}" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="m-cost">Cost Price (INR)</label>
          <input class="text-input mono" type="number" min="0" step="0.01" id="m-cost" value="${esc(existing?.costPrice ?? '')}" />
        </div>
        <div class="form-field">
          <label class="form-label" for="m-qty">Stock Quantity</label>
          <input class="text-input mono" type="number" min="0" id="m-qty" value="${esc(existing?.stockQty ?? 10)}" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="m-reorder">Reorder Threshold</label>
          <input class="text-input mono" type="number" min="0" id="m-reorder" value="${esc(existing?.reorderLevel ?? 5)}" />
        </div>
        <div class="form-field full">
          <label class="form-label" for="m-supplier">Supplier</label>
          <input class="text-input" id="m-supplier" value="${esc(existing?.supplier || '')}" placeholder="Distributor name" />
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="m-cancel">Cancel</button>
      <button class="btn btn-primary" id="m-save">${isEdit ? 'Update SKU in Sheet' : 'Add SKU to Sheet'}</button>
    `,
    onMount(modal) {
      modal.querySelector('#m-cancel').addEventListener('click', closeModal);
      modal.querySelector('#m-save').addEventListener('click', async () => {
        const btn = modal.querySelector('#m-save');
        btn.disabled = true;
        try {
          const payload = {
            sku: modal.querySelector('#m-sku').value.trim(),
            name: modal.querySelector('#m-name').value.trim(),
            category: modal.querySelector('#m-cat').value.trim(),
            unitPrice: Number(modal.querySelector('#m-price').value),
            costPrice: Number(modal.querySelector('#m-cost').value || 0),
            stockQty: Number(modal.querySelector('#m-qty').value),
            reorderLevel: Number(modal.querySelector('#m-reorder').value || 5),
            supplier: modal.querySelector('#m-supplier').value.trim(),
          };
          const res = await api(isEdit ? `/api/inventory/${encodeURIComponent(existing.sku)}` : '/api/inventory', {
            method: isEdit ? 'PUT' : 'POST',
            body: JSON.stringify(payload),
          });
          state.data = res.data;
          updateShellMeta();
          closeModal();
          renderCurrentView();
          toast(`${isEdit ? 'Updated' : 'Added'} ${res.sku} in Google Sheets!`, 'success');
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      });
    },
  });
}

function openCustomerModal(existing) {
  const isEdit = Boolean(existing);
  openModal({
    title: isEdit ? `Edit Customer ${existing.customerId}` : 'Add Customer Account',
    bodyHtml: `
      <form class="form-grid">
        <div class="form-field">
          <label class="form-label" for="c-name">Full Name *</label>
          <input class="text-input" id="c-name" value="${esc(existing?.fullName || '')}" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="c-company">Company</label>
          <input class="text-input" id="c-company" value="${esc(existing?.company || '')}" />
        </div>
        <div class="form-field">
          <label class="form-label" for="c-email">Email</label>
          <input class="text-input" type="email" id="c-email" value="${esc(existing?.email || '')}" />
        </div>
        <div class="form-field">
          <label class="form-label" for="c-phone">Phone</label>
          <input class="text-input" id="c-phone" value="${esc(existing?.phone || '')}" />
        </div>
        <div class="form-field">
          <label class="form-label" for="c-gstin">GSTIN</label>
          <input class="text-input mono" id="c-gstin" value="${esc(existing?.gstin || '')}" />
        </div>
        <div class="form-field">
          <label class="form-label" for="c-city">City</label>
          <input class="text-input" id="c-city" value="${esc(existing?.city || '')}" />
        </div>
        <div class="form-field full">
          <label class="form-label" for="c-addr">Billing Address</label>
          <textarea class="textarea-input" id="c-addr">${esc(existing?.billingAddress || '')}</textarea>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="c-cancel">Cancel</button>
      <button class="btn btn-primary" id="c-save">${isEdit ? 'Save Changes' : 'Add Customer'}</button>
    `,
    onMount(modal) {
      modal.querySelector('#c-cancel').addEventListener('click', closeModal);
      modal.querySelector('#c-save').addEventListener('click', async () => {
        const btn = modal.querySelector('#c-save');
        btn.disabled = true;
        try {
          const payload = {
            fullName: modal.querySelector('#c-name').value.trim(),
            company: modal.querySelector('#c-company').value.trim(),
            email: modal.querySelector('#c-email').value.trim(),
            phone: modal.querySelector('#c-phone').value.trim(),
            gstin: modal.querySelector('#c-gstin').value.trim(),
            city: modal.querySelector('#c-city').value.trim(),
            billingAddress: modal.querySelector('#c-addr').value.trim(),
          };
          const res = await api(isEdit ? `/api/customers/${encodeURIComponent(existing.customerId)}` : '/api/customers', {
            method: isEdit ? 'PUT' : 'POST',
            body: JSON.stringify(payload),
          });
          state.data = res.data;
          updateShellMeta();
          closeModal();
          renderCurrentView();
          toast(`${isEdit ? 'Updated' : 'Created'} ${res.customerId} in Google Sheets!`, 'success');
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      });
    },
  });
}

function openCustomerOrdersModal(customerId) {
  const cust = state.data.customers.find((c) => c.customerId === customerId);
  const custOrders = state.data.orders.filter((o) => o.customerId === customerId);
  openModal({
    title: `Order History — ${cust?.fullName || customerId}`,
    wide: true,
    bodyHtml: custOrders.length === 0
      ? '<div class="empty-state">No orders recorded for this customer yet.</div>'
      : `
        <table class="data-table">
          <thead><tr><th>Order</th><th>Date</th><th>Items</th><th class="num">Total</th><th>Status</th><th>Payment</th></tr></thead>
          <tbody>
            ${custOrders.map((o) => `
              <tr>
                <td class="mono" style="font-weight:600">${esc(o.orderId)}</td>
                <td>${esc(o.orderDate)}</td>
                <td class="mono" style="font-size:11.8px;">${esc(o.itemsSummary)}</td>
                <td class="num mono">${fmtINR(o.grandTotal)}</td>
                <td><span class="badge ${badgeClass(o.orderStatus)}">${esc(o.orderStatus)}</span></td>
                <td><span class="badge ${badgeClass(o.paymentStatus)}">${esc(o.paymentStatus)}</span></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `,
    footerHtml: '<button class="btn btn-secondary" onclick="closeModal()">Close</button>',
  });
}

function openInvoiceModal(invoiceId) {
  const inv = state.data.invoices.find((i) => i.invoiceId === invoiceId);
  if (!inv) return;
  const { config } = state.data;
  const halfTax = Math.round((inv.taxAmount / 2) * 100) / 100;
  const taxPct = inv.subtotal > 0 ? Math.round((inv.taxAmount / inv.subtotal) * 1000) / 10 : config.defaultTaxRate;

  openModal({
    title: `Tax Invoice — ${inv.invoiceId}`,
    wide: true,
    bodyHtml: `
      <div class="invoice-paper">
        <div class="inv-top">
          <div>
            <div class="inv-company">${esc(config.companyName)}</div>
            <div style="font-size:12px;color:var(--text-secondary);max-width:340px;margin-top:4px;">${esc(config.companyAddress)}</div>
            <div style="font-size:12px;margin-top:4px;">GSTIN: <strong class="mono">${esc(config.companyGstin)}</strong></div>
            <div style="font-size:12px;color:var(--text-muted);">${esc(config.companyEmail)} · ${esc(config.companyPhone)}</div>
          </div>
          <div>
            <div class="inv-meta-title">TAX INVOICE</div>
            <div style="text-align:right;font-size:12.5px;margin-top:6px;">
              <div>Invoice #: <strong class="mono">${esc(inv.invoiceId)}</strong></div>
              <div>Order Ref: <strong class="mono">${esc(inv.orderId)}</strong></div>
              <div>Issued: <span class="mono">${esc(inv.invoiceDate)}</span></div>
              <div>Due Date: <span class="mono">${esc(inv.dueDate)}</span></div>
              <div style="margin-top:6px;"><span class="badge ${badgeClass(inv.status)}">${esc(inv.status)}</span></div>
            </div>
          </div>
        </div>

        <div class="inv-parties">
          <div>
            <div class="inv-label">Billed To</div>
            <div style="font-weight:700;font-size:14px;">${esc(inv.customerName)}</div>
            <div style="color:var(--text-secondary);margin-top:2px;">${esc(inv.billingAddress || '—')}</div>
            <div style="color:var(--text-secondary);">${esc(inv.customerEmail || '')}</div>
            <div style="margin-top:4px;">GSTIN: <strong class="mono">${esc(inv.gstin || 'Unregistered')}</strong></div>
          </div>
          <div style="text-align:right;">
            <div class="inv-label">Payment Summary</div>
            <div>Invoice Total: <strong class="mono">${fmtINR(inv.totalAmount)}</strong></div>
            <div style="color:var(--success-ink);">Amount Paid: <strong class="mono">${fmtINR(inv.amountPaid)}</strong></div>
            <div style="font-size:14px;margin-top:4px;">Balance Due: <strong class="mono">${fmtINR(inv.balanceDue)}</strong></div>
          </div>
        </div>

        <table class="inv-table">
          <thead>
            <tr>
              <th>#</th>
              <th>SKU</th>
              <th>Item Description</th>
              <th class="num">Qty</th>
              <th class="num">Unit Rate</th>
              <th class="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            ${inv.lineItems.length ? inv.lineItems.map((li, i) => `
              <tr>
                <td>${i + 1}</td>
                <td class="mono">${esc(li.sku)}</td>
                <td>${esc(li.name)}</td>
                <td class="num mono">${li.qty}</td>
                <td class="num mono">${fmtINR(li.unitPrice)}</td>
                <td class="num mono" style="font-weight:600">${fmtINR(li.qty * li.unitPrice)}</td>
              </tr>
            `).join('') : `
              <tr><td colspan="5">Order ${esc(inv.orderId)} consolidated line item</td><td class="num mono">${fmtINR(inv.subtotal)}</td></tr>
            `}
          </tbody>
        </table>

        <div class="inv-totals-wrap">
          <div class="inv-words">
            <div class="inv-label">Amount in Words</div>
            <strong>${esc(amountInWordsINR(inv.totalAmount))}</strong>
            <div style="margin-top:10px;font-size:11.5px;color:var(--text-muted);">
              Remittance via NEFT/RTGS/UPI to <strong>${esc(config.companyName)}</strong>. Please quote <span class="mono">${esc(inv.invoiceId)}</span> on payment reference.
            </div>
          </div>
          <div class="inv-totals">
            ${(() => {
              const itemsGross = inv.lineItems.reduce((s, li) => s + Number(li.qty || 0) * Number(li.unitPrice || 0), 0);
              const discountAmt = Math.max(0, Math.round((itemsGross - inv.subtotal) * 100) / 100);
              return discountAmt > 0.01 ? `
                <div class="inv-totals-row"><span>Items Subtotal</span><span class="mono">${fmtINR(itemsGross)}</span></div>
                <div class="inv-totals-row" style="color:var(--success-ink);"><span>Discount</span><span class="mono">− ${fmtINR(discountAmt)}</span></div>
              ` : '';
            })()}
            <div class="inv-totals-row"><span>Taxable Subtotal</span><span class="mono">${fmtINR(inv.subtotal)}</span></div>
            <div class="inv-totals-row"><span>CGST (${(taxPct / 2).toFixed(1)}%)</span><span class="mono">${fmtINR(halfTax)}</span></div>
            <div class="inv-totals-row"><span>SGST (${(taxPct / 2).toFixed(1)}%)</span><span class="mono">${fmtINR(inv.taxAmount - halfTax)}</span></div>
            <div class="inv-totals-row grand"><span>Total Amount</span><span class="mono">${fmtINR(inv.totalAmount)}</span></div>
            <div class="inv-totals-row" style="color:var(--success-ink);"><span>Paid to Date</span><span class="mono">${fmtINR(inv.amountPaid)}</span></div>
            <div class="inv-totals-row" style="font-weight:700;"><span>Balance Due</span><span class="mono">${fmtINR(inv.balanceDue)}</span></div>
          </div>
        </div>
      </div>
    `,
    footerHtml: `
      ${inv.balanceDue > 0 ? `<button class="btn btn-success no-print" id="inv-modal-pay">Record Payment</button>` : ''}
      <button class="btn btn-secondary no-print" onclick="closeModal()">Close</button>
      <button class="btn btn-primary no-print" onclick="window.print()">Print / Save PDF</button>
    `,
    onMount(modal) {
      modal.querySelector('#inv-modal-pay')?.addEventListener('click', () => openRecordPaymentModal(inv.invoiceId));
    },
  });
}

function openRecordPaymentModal(invoiceId) {
  const inv = state.data.invoices.find((i) => i.invoiceId === invoiceId);
  if (!inv) return;
  openModal({
    title: `Record Payment — ${inv.invoiceId}`,
    bodyHtml: `
      <div style="margin-bottom:14px;font-size:13px;color:var(--text-secondary);">
        Customer: <strong>${esc(inv.customerName)}</strong> · Total: <span class="mono">${fmtINR(inv.totalAmount)}</span> · Current Balance: <strong class="mono">${fmtINR(inv.balanceDue)}</strong>
      </div>
      <div class="form-field">
        <label class="form-label" for="pay-amount">Payment Amount Received (INR)</label>
        <input class="text-input mono" type="number" min="1" max="${inv.balanceDue}" step="0.01" id="pay-amount" value="${inv.balanceDue}" />
      </div>
    `,
    footerHtml: `
      <button class="btn btn-secondary" id="pay-cancel">Cancel</button>
      <button class="btn btn-success" id="pay-confirm">Save Payment to Google Sheet</button>
    `,
    onMount(modal) {
      modal.querySelector('#pay-cancel').addEventListener('click', closeModal);
      modal.querySelector('#pay-confirm').addEventListener('click', async () => {
        const amt = Number(modal.querySelector('#pay-amount').value);
        const btn = modal.querySelector('#pay-confirm');
        btn.disabled = true;
        try {
          const res = await api(`/api/invoices/${encodeURIComponent(inv.invoiceId)}/payment`, {
            method: 'POST',
            body: JSON.stringify({ amount: amt }),
          });
          state.data = res.data;
          updateShellMeta();
          closeModal();
          renderCurrentView();
          toast(`Recorded ${fmtINR(amt)} on ${inv.invoiceId} (${res.status})!`, 'success');
        } catch (err) {
          toast(err.message, 'error');
        } finally {
          btn.disabled = false;
        }
      });
    },
  });
}

/* Boot */
function init() {
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  document.getElementById('btn-refresh').addEventListener('click', () => loadData(true));
  document.getElementById('btn-new-order-global').addEventListener('click', openCreateOrderModal);
  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModal();
  });
  document.getElementById('mobile-menu-btn').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('open');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });

  loadData(false);
}

init();
