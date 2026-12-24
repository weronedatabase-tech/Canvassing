import {
  State,
  saveState,
  escapeHTML,
  sanitizeHtml,
  isStoreOpen,
  getCartTotal,
  updateCartCount,
  compressImage,
  getPendingOrders,
  savePendingOrders,
  driveImageUrl,
  drivePdfViewUrl
} from './state.js';
import { apiCall, loadMasterConfig } from './api.js';
import { loadPanzoom, loadDOMPurify } from './lib-loader.js';
import { customAlert, customConfirm, showLoading, showToast } from './ui.js';
import { renderQR } from './paynow.js';

export function getCheckoutOrderId(storeName) {
  let currentOrderRef = sessionStorage.getItem('currentOrderRef');
  if (!currentOrderRef) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    currentOrderRef = '';
    for (let i = 0; i < 6; i++) currentOrderRef += chars.charAt(Math.floor(Math.random() * chars.length));
    sessionStorage.setItem('currentOrderRef', currentOrderRef);
  }
  return `${currentOrderRef}_${storeName}`;
}

function buildPocWhatsAppUrl(supportPhone, orderId, customerName, storeName) {
  const digits = String(supportPhone || '83282989').replace(/\D/g, '');
  const sgDigits = digits.length === 8 ? `65${digits}` : digits;
  const text = `Hi, I would like to request cancellation for my order.\nOrder ID: ${orderId}\nStore: ${storeName || ''}\nName: ${customerName || ''}`;
  return `https://wa.me/${sgDigits}?text=${encodeURIComponent(text)}`;
}

export function openOrderLookupModal(storeId) {
  const targetStoreId = storeId || State.activeStoreId;
  if (!targetStoreId) {
    window.Router.navigate('landing');
    return;
  }
  window.Router.navigate('my_orders', { id: targetStoreId });
}

function getStorePendingOrders(storeId) {
  return getPendingOrders()
    .filter((p) => p.storeId === storeId)
    .sort((a, b) => (b.date || 0) - (a.date || 0));
}

function renderStorePendingBannerHtml(storePendingOrders) {
  if (!storePendingOrders || storePendingOrders.length === 0) return '';
  const count = storePendingOrders.length;
  const totalDue = storePendingOrders.reduce((sum, p) => sum + (parseFloat(p.amount) || 0), 0);
  const heading = count === 1 ? 'Pending Payment' : 'Pending Payments';

  return `
    <div class="mb-5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700/60 shadow-sm overflow-hidden" data-pending-banner>
      <div class="px-4 py-3 flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/80 dark:border-amber-800/60">
        <div class="flex items-center gap-2 min-w-0">
          <i class="fas fa-clock text-amber-600 dark:text-amber-400 shrink-0"></i>
          <h3 class="font-bold text-sm text-amber-900 dark:text-amber-200">${heading}</h3>
          <span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-200/80 text-amber-900 dark:bg-amber-900/70 dark:text-amber-200">${count} ${count === 1 ? 'Order' : 'Orders'}</span>
        </div>
        ${count > 1 ? `<span class="text-xs font-bold text-amber-900 dark:text-amber-300">Total: $${totalDue.toFixed(2)}</span>` : ''}
      </div>
      <div class="divide-y divide-amber-200/70 dark:divide-amber-800/50 ${count > 3 ? 'max-h-60 overflow-y-auto' : ''}">
        ${storePendingOrders.map((p, idx) => {
          const itemSummary = Array.isArray(p.cart) && p.cart.length > 0
            ? p.cart.map((i) => `${i.qty}x ${i.name}`).join(', ')
            : 'Pending payment screenshot upload';
          const amt = parseFloat(p.amount);
          const amtText = Number.isFinite(amt) ? `$${amt.toFixed(2)}` : '';
          return `
            <button type="button" data-store-pending-idx="${idx}" class="store-pending-card w-full text-left px-4 py-3 hover:bg-amber-100/80 dark:hover:bg-amber-900/40 transition-colors flex items-center justify-between gap-3">
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="text-xs font-mono font-bold text-amber-950 dark:text-amber-200 break-all">${escapeHTML(p.orderId)}</span>
                  ${amtText ? `<span class="text-xs font-bold text-amber-800 dark:text-amber-300">${amtText}</span>` : ''}
                </div>
                <p class="text-xs text-amber-800/90 dark:text-amber-400 truncate mt-0.5">${escapeHTML(itemSummary)}</p>
              </div>
              <span class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shrink-0">
                <span>PayNow</span>
                <i class="fas fa-chevron-right text-[10px]"></i>
              </span>
            </button>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

function bindStorePendingBanner(container, storePendingOrders) {
  container.querySelectorAll('.store-pending-card').forEach((card) => {
    card.onclick = () => {
      const p = storePendingOrders[Number(card.dataset.storePendingIdx)];
      if (p) {
        window.Router.navigate('payment', {
          orderId: p.orderId,
          email: p.email || '',
          amount: p.amount,
          name: p.name || ''
        });
      }
    };
  });
}

function openCustomerEditOrderModal(order, creds, onSaved) {
  document.getElementById('custEditOrderModal')?.remove();

  const itemsMap = new Map();
  (order.catalog || []).forEach((p) => {
    itemsMap.set(p.name.toLowerCase(), {
      id: p.id,
      name: p.name,
      price: Number(p.price),
      isAvailable: p.isAvailable !== false,
      prevQty: 0,
      qty: 0
    });
  });
  (order.items || []).forEach((i) => {
    const key = String(i.name || '').toLowerCase();
    const existing = itemsMap.get(key);
    if (existing) {
      existing.prevQty = Number(i.qty || 0);
      existing.qty = Number(i.qty || 0);
    } else {
      itemsMap.set(key, {
        id: '',
        name: i.name,
        price: Number(i.price || 0),
        isAvailable: false,
        prevQty: Number(i.qty || 0),
        qty: Number(i.qty || 0)
      });
    }
  });
  const editableItems = Array.from(itemsMap.values());

  const div = document.createElement('div');
  div.id = 'custEditOrderModal';
  div.className = 'fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4';

  const closeModal = () => {
    document.removeEventListener('keydown', onKey);
    div.remove();
  };
  const onKey = (e) => { if (e.key === 'Escape') closeModal(); };
  document.addEventListener('keydown', onKey);
  div.addEventListener('click', (e) => { if (e.target === div) closeModal(); });

  const calcTotal = () => editableItems.reduce((sum, it) => sum + it.price * it.qty, 0);

  const needsRelation = (t) => t === 'Friend of Volunteer' || t === 'Caregiver';

  div.innerHTML = `
    <div class="bg-white dark:bg-gray-900 text-gray-900 dark:text-white p-4 sm:p-5 rounded-2xl shadow-2xl max-w-lg w-full border border-gray-200 dark:border-gray-800 max-h-[88vh] overflow-y-auto">
      <div class="flex items-start justify-between gap-3 pb-3 border-b border-gray-200 dark:border-gray-800">
        <div class="min-w-0">
          <h3 class="text-base font-bold">Edit Order</h3>
          <p class="text-xs text-gray-500 dark:text-gray-400 truncate">${escapeHTML(order.storeName)} &middot; <span class="font-mono">${escapeHTML(order.orderId)}</span></p>
        </div>
        <button type="button" id="ce-close" class="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 text-xl leading-none px-1">&times;</button>
      </div>

      <form id="custEditOrderForm" class="space-y-3 mt-3">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label class="block text-[11px] font-bold uppercase text-gray-600 dark:text-gray-400 mb-1">Full Name *</label>
            <input type="text" id="ce-customer" required value="${escapeHTML(order.customer)}" class="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black">
          </div>
          <div>
            <label class="block text-[11px] font-bold uppercase text-gray-600 dark:text-gray-400 mb-1">I am a...</label>
            <select id="ce-custType" class="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black">
              <option value="">Select...</option>
              <option value="Volunteer" ${order.custType === 'Volunteer' ? 'selected' : ''}>Volunteer</option>
              <option value="Friend of Volunteer" ${order.custType === 'Friend of Volunteer' ? 'selected' : ''}>Friend of Volunteer</option>
              <option value="Caregiver" ${order.custType === 'Caregiver' ? 'selected' : ''}>Caregiver</option>
              <option value="Public" ${order.custType === 'Public' ? 'selected' : ''}>Public</option>
            </select>
          </div>
        </div>
        <div id="ce-relWrap" class="${needsRelation(order.custType) ? '' : 'hidden'}">
          <label id="ce-relLabel" class="block text-[11px] font-bold uppercase text-gray-600 dark:text-gray-400 mb-1">${order.custType === 'Caregiver' ? "Trainee's Name" : "Volunteer's Name"}</label>
          <input type="text" id="ce-relation" value="${escapeHTML(order.custRelationName || '')}" class="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black">
        </div>

        <div class="pt-1">
          <p class="text-xs font-bold uppercase text-gray-600 dark:text-gray-400 mb-1.5">Items</p>
          <div id="ce-itemsList" class="divide-y divide-gray-200 dark:divide-gray-800 max-h-56 overflow-y-auto border-y border-gray-200 dark:border-gray-800">
            ${editableItems.map((it, idx) => `
              <div class="py-2 flex items-center justify-between gap-2">
                <div class="min-w-0 flex-1">
                  <p class="text-sm font-semibold truncate">${escapeHTML(it.name)} ${!it.isAvailable ? '<span class="text-[10px] font-bold text-red-500">(Sold Out)</span>' : ''}</p>
                  <p class="text-xs text-gray-500 dark:text-gray-400">$${it.price.toFixed(2)}</p>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button type="button" data-idx="${idx}" class="ce-dec w-7 h-7 rounded-md bg-gray-200 dark:bg-gray-800 font-bold text-sm">-</button>
                  <span id="ce-qty-${idx}" class="w-7 text-center text-sm font-bold">${it.qty}</span>
                  <button type="button" data-idx="${idx}" class="ce-inc w-7 h-7 rounded-md bg-gray-200 dark:bg-gray-800 font-bold text-sm ${!it.isAvailable ? 'opacity-40 cursor-not-allowed' : ''}">+</button>
                </div>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="flex items-center justify-between pt-2">
          <span class="text-sm font-bold">Updated Total: <span id="ce-total" class="text-blue-600 dark:text-blue-400">$${calcTotal().toFixed(2)}</span></span>
          <div class="flex items-center gap-2">
            <button type="button" id="ce-cancel" class="px-3.5 py-2 rounded-lg text-xs font-bold bg-gray-100 hover:bg-gray-200 text-gray-800 dark:bg-gray-800 dark:text-gray-300">Cancel</button>
            <button type="submit" id="ce-save" class="px-4 py-2 rounded-lg text-xs font-bold bg-gray-900 hover:bg-black text-white dark:bg-white dark:hover:bg-gray-200 dark:text-black">Save Changes</button>
          </div>
        </div>
      </form>
    </div>
  `;

  document.body.appendChild(div);
  div.querySelector('#ce-close').onclick = closeModal;
  div.querySelector('#ce-cancel').onclick = closeModal;

  const typeSel = div.querySelector('#ce-custType');
  const relWrap = div.querySelector('#ce-relWrap');
  const relLabel = div.querySelector('#ce-relLabel');
  const relInp = div.querySelector('#ce-relation');
  typeSel.onchange = () => {
    if (typeSel.value === 'Friend of Volunteer') {
      relWrap.classList.remove('hidden');
      relLabel.textContent = "Volunteer's Name";
    } else if (typeSel.value === 'Caregiver') {
      relWrap.classList.remove('hidden');
      relLabel.textContent = "Trainee's Name";
    } else {
      relWrap.classList.add('hidden');
      relInp.value = '';
    }
  };

  const refreshTotal = () => {
    div.querySelector('#ce-total').textContent = `$${calcTotal().toFixed(2)}`;
  };

  div.querySelectorAll('.ce-dec').forEach((btn) => {
    btn.onclick = () => {
      const idx = Number(btn.dataset.idx);
      editableItems[idx].qty = Math.max(0, editableItems[idx].qty - 1);
      div.querySelector(`#ce-qty-${idx}`).textContent = String(editableItems[idx].qty);
      refreshTotal();
    };
  });

  div.querySelectorAll('.ce-inc').forEach((btn) => {
    btn.onclick = () => {
      const idx = Number(btn.dataset.idx);
      const item = editableItems[idx];
      if (!item.isAvailable && item.qty >= item.prevQty) {
        showToast(`"${item.name}" is sold out`, 'warning');
        return;
      }
      item.qty += 1;
      div.querySelector(`#ce-qty-${idx}`).textContent = String(item.qty);
      refreshTotal();
    };
  });

  div.querySelector('#custEditOrderForm').onsubmit = async (ev) => {
    ev.preventDefault();
    const selectedItems = editableItems.filter((i) => i.qty > 0).map((i) => ({ id: i.id, name: i.name, qty: i.qty }));
    if (selectedItems.length === 0) {
      customAlert('Your order must have at least one item. To cancel an order, please contact our POC via WhatsApp.');
      return;
    }

    const updatedData = {
      customer: div.querySelector('#ce-customer').value.trim(),
      custType: typeSel.value,
      custRelationName: relInp.value.trim(),
      items: selectedItems
    };

    try {
      const res = await apiCall('CUSTOMER_EDIT_ORDER', {
        eventId: order.eventId,
        orderId: order.orderId,
        email: creds.email,
        contact: creds.contact,
        orderToken: order.orderToken,
        updatedData
      });

      // Keep local pendingOrders in sync if this order is there
      const pending = getPendingOrders();
      const pIdx = pending.findIndex((p) => p.orderId === order.orderId);
      if (pIdx > -1) {
        pending[pIdx].name = res.customer;
        pending[pIdx].amount = Number(res.total).toFixed(2);
        pending[pIdx].cart = res.items;
        savePendingOrders(pending);
      }

      closeModal();
      showToast(res.emailStatus === 'Sent' ? 'Order updated & confirmation emailed' : 'Order updated', 'success');
      if (typeof onSaved === 'function') await onSaved();
    } catch {}
  };
}

export async function renderMyOrdersPage(container, storeId) {
  const config = await loadMasterConfig();
  const resolvedStoreId = storeId || State.activeStoreId;
  const store = (config.stores || []).find((s) => s.id === resolvedStoreId);
  if (!store) return window.Router.navigate('landing');

  State.activeStoreId = store.id;
  saveState();

  const titleEl = document.getElementById('appTitleDisplay');
  if (titleEl) titleEl.innerText = store.name;

  let savedCreds = { email: '', contact: '' };
  try {
    const parsed = JSON.parse(sessionStorage.getItem('myOrdersCreds') || '{}');
    if (parsed.email) savedCreds.email = parsed.email;
    if (parsed.contact) savedCreds.contact = parsed.contact;
  } catch {}

  container.innerHTML = `
    <div class="p-3 sm:p-4 fade-in pb-12 max-w-2xl mx-auto">
      <div class="mb-4">
        <p class="text-xs font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">${escapeHTML(store.name)}</p>
        <h2 class="text-2xl font-display font-semibold tracking-tight">My Orders</h2>
        <p class="text-xs text-gray-600 dark:text-gray-400 mt-0.5">Enter your email and WhatsApp number to view or edit your orders for <strong>${escapeHTML(store.name)}</strong>.</p>
      </div>

      <form id="myOrdersLookupForm" class="bg-white dark:bg-[#111] p-4 rounded-xl border border-gray-300 dark:border-gray-800 shadow-xs mb-5 space-y-3">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label for="myOrdersEmail" class="block text-[11px] font-bold uppercase text-gray-600 dark:text-gray-400 mb-1">Email Address</label>
            <input type="email" id="myOrdersEmail" required value="${escapeHTML(savedCreds.email)}" placeholder="you@example.com" class="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black focus:outline-none focus:ring-2 focus:ring-blue-500">
          </div>
          <div>
            <label for="myOrdersPhone" class="block text-[11px] font-bold uppercase text-gray-600 dark:text-gray-400 mb-1">WhatsApp Number</label>
            <input type="tel" id="myOrdersPhone" required value="${escapeHTML(savedCreds.contact)}" placeholder="8-digit phone number" class="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black focus:outline-none focus:ring-2 focus:ring-blue-500">
          </div>
        </div>
        <button type="submit" id="myOrdersSearchBtn" class="w-full bg-gray-900 hover:bg-black text-white dark:bg-white dark:hover:bg-gray-200 dark:text-black py-2.5 rounded-lg font-bold text-sm transition-colors">Find My Orders</button>
      </form>

      <div id="myOrdersResults"></div>
    </div>
  `;

  const resultsBox = document.getElementById('myOrdersResults');
  const form = document.getElementById('myOrdersLookupForm');

  let activeFilter = 'all';
  let activeSearch = '';

  const getOrderStage = (o) => {
    if (o.status === 'Collected') return 'collected';
    if (o.paymentConfirmed) return 'confirmed';
    if (o.hasReceipt) return 'receipt';
    return 'awaiting';
  };

  const renderOrderCards = (orders, email, contact) => {
    const counts = { all: orders.length, awaiting: 0, receipt: 0, confirmed: 0, collected: 0 };
    orders.forEach((o) => {
      counts[getOrderStage(o)] += 1;
    });

    if (activeFilter !== 'all' && counts[activeFilter] === 0) activeFilter = 'all';

    const q = activeSearch.trim().toLowerCase();
    const filtered = orders.filter((o) => {
      if (activeFilter !== 'all' && getOrderStage(o) !== activeFilter) return false;
      if (q) {
        const itemsText = (o.items || []).map((i) => i.name).join(' ').toLowerCase();
        const hay = `${o.orderId || ''} ${o.customer || ''} ${itemsText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const filterChips = [
      { key: 'all', label: 'All', count: counts.all },
      { key: 'awaiting', label: 'Awaiting Payment', count: counts.awaiting },
      ...(counts.receipt > 0 ? [{ key: 'receipt', label: 'Receipt Uploaded', count: counts.receipt }] : []),
      { key: 'confirmed', label: 'Confirmed', count: counts.confirmed },
      { key: 'collected', label: 'Collected', count: counts.collected }
    ];

    const controlsHtml = orders.length > 1 ? `
      <div class="mb-3 space-y-2">
        <div class="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter orders by status">
          ${filterChips.map((c) => {
            const isActive = activeFilter === c.key;
            return `<button type="button" data-filter="${c.key}" class="my-ord-filter-chip px-2.5 py-1 rounded-full text-xs font-bold border transition-colors ${isActive ? 'bg-gray-900 text-white border-gray-900 dark:bg-white dark:text-black dark:border-white' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100 dark:bg-[#111] dark:text-gray-300 dark:border-gray-700 dark:hover:bg-gray-800'}">${escapeHTML(c.label)} <span class="opacity-70">(${c.count})</span></button>`;
          }).join('')}
        </div>
        <div class="relative">
          <i class="fas fa-search absolute left-3 top-1/2 -translate-y-1/2 text-xs text-gray-400"></i>
          <input type="search" id="myOrdersFilterInput" value="${escapeHTML(activeSearch)}" placeholder="Search Order ID or item..." class="w-full pl-8 pr-3 py-1.5 border border-gray-300 dark:border-gray-700 rounded-lg text-xs bg-white dark:bg-[#111] focus:outline-none focus:ring-2 focus:ring-blue-500">
        </div>
      </div>
    ` : '';

    const countSummary = orders.length === 1
      ? '1 Order Found'
      : (filtered.length === orders.length
        ? `${orders.length} Orders Found`
        : `Showing ${filtered.length} of ${orders.length} Orders`);

    resultsBox.innerHTML = `
      ${controlsHtml}
      <p class="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-2.5">${countSummary}</p>
      <div class="space-y-3">
        ${filtered.length === 0 ? `
          <div class="p-6 text-center rounded-xl border border-gray-300 dark:border-gray-800 bg-white dark:bg-[#111] text-sm text-gray-600 dark:text-gray-400">
            No orders match the current filter.
          </div>
        ` : filtered.map((o) => {
          const origIdx = orders.indexOf(o);
          const pocPhone = (o.supportWhatsApp || '').trim() || '83282989';
          const waUrl = buildPocWhatsAppUrl(pocPhone, o.orderId, o.customer, o.storeName);
          const dateStr = o.date ? new Date(o.date).toLocaleDateString() : '';

          const paymentLabel = o.paymentConfirmed
            ? 'Payment Confirmed'
            : (o.hasReceipt ? 'Receipt Uploaded' : 'Awaiting Payment');
          const paymentClass = o.paymentConfirmed
            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
            : (o.hasReceipt
              ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-300'
              : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300');

          const isCollected = o.status === 'Collected';
          const collectionLabel = isCollected
            ? 'Collected'
            : (o.paymentConfirmed ? 'Pending Collection' : 'Not Collected');
          const collectionClass = isCollected
            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
            : (o.paymentConfirmed
              ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-300'
              : 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300');

          return `
            <div class="bg-white dark:bg-[#111] p-4 rounded-xl border border-gray-300 dark:border-gray-800 shadow-xs space-y-2.5">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <h3 class="font-bold text-base text-gray-900 dark:text-white break-words">${escapeHTML(o.storeName)}</h3>
                  <p class="text-xs font-mono text-gray-500 dark:text-gray-400 break-all">${escapeHTML(o.orderId)}${dateStr ? ` &middot; ${escapeHTML(dateStr)}` : ''}</p>
                </div>
                <span class="font-bold text-lg text-blue-600 dark:text-blue-400 shrink-0">$${Number(o.total).toFixed(2)}</span>
              </div>

              <div class="flex flex-wrap gap-1.5 text-[11px] font-bold">
                <span class="px-2.5 py-0.5 rounded-full ${paymentClass}">${paymentLabel}</span>
                <span class="px-2.5 py-0.5 rounded-full ${collectionClass}">${collectionLabel}</span>
              </div>

              <ul class="text-xs text-gray-700 dark:text-gray-300 list-disc pl-4 space-y-0.5 bg-gray-50 dark:bg-black/40 p-2.5 rounded-lg border border-gray-200 dark:border-gray-800">
                ${(o.items || []).map((i) => `<li>${i.qty}x ${escapeHTML(i.name)} — $${Number(i.total).toFixed(2)}</li>`).join('')}
              </ul>

              <div class="flex flex-wrap items-center gap-2 pt-1">
                ${o.canEdit ? `<button type="button" data-ord-idx="${origIdx}" class="cust-edit-order-btn px-3.5 py-1.5 rounded-lg text-xs font-bold bg-gray-900 hover:bg-black text-white dark:bg-white dark:hover:bg-gray-200 dark:text-black transition-colors"><i class="fas fa-edit mr-1"></i>Edit Order</button>` : ''}
                ${o.canUploadProof ? `<button type="button" data-ord-idx="${origIdx}" class="cust-pay-order-btn px-3.5 py-1.5 rounded-lg text-xs font-bold bg-green-600 hover:bg-green-700 text-white transition-colors"><i class="fas fa-qrcode mr-1"></i>${o.hasReceipt ? 'PayNow / Update Receipt' : 'PayNow / Upload Receipt'}</button>` : ''}
                ${!o.canEdit ? `<span class="text-[11px] text-gray-500 dark:text-gray-400 italic">${o.paymentConfirmed || isCollected ? 'Order confirmed/collected — contact POC for changes.' : 'Fundraiser closed.'}</span>` : ''}
              </div>

              <div class="pt-2.5 border-t border-gray-200 dark:border-gray-800 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600 dark:text-gray-400">
                <span>Need to cancel this order? Contact POC:</span>
                <a href="${waUrl}" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-green-600 hover:bg-green-700 text-white font-bold text-xs transition-colors">
                  <i class="fab fa-whatsapp"></i> WhatsApp ${escapeHTML(pocPhone)}
                </a>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;

    resultsBox.querySelectorAll('.my-ord-filter-chip').forEach((chip) => {
      chip.onclick = () => {
        activeFilter = chip.dataset.filter || 'all';
        renderOrderCards(orders, email, contact);
      };
    });

    const filterInput = resultsBox.querySelector('#myOrdersFilterInput');
    if (filterInput) {
      filterInput.oninput = (ev) => {
        const caret = ev.target.selectionStart;
        activeSearch = ev.target.value;
        renderOrderCards(orders, email, contact);
        const nextInput = resultsBox.querySelector('#myOrdersFilterInput');
        if (nextInput) {
          nextInput.focus();
          if (typeof caret === 'number') nextInput.setSelectionRange(caret, caret);
        }
      };
    }

    resultsBox.querySelectorAll('.cust-edit-order-btn').forEach((b) => {
      b.onclick = () => {
        const ord = orders[Number(b.dataset.ordIdx)];
        if (ord) openCustomerEditOrderModal(ord, { email, contact }, () => runLookup(email, contact));
      };
    });

    resultsBox.querySelectorAll('.cust-pay-order-btn').forEach((b) => {
      b.onclick = () => {
        const ord = orders[Number(b.dataset.ordIdx)];
        if (!ord) return;
        const pending = getPendingOrders().filter((p) => p.orderId !== ord.orderId);
        pending.push({
          storeId: ord.eventId,
          orderId: ord.orderId,
          orderToken: ord.orderToken,
          email: ord.email || email,
          contact: ord.contact || contact,
          name: ord.customer || '',
          amount: Number(ord.total).toFixed(2),
          cart: ord.items || [],
          date: Date.now()
        });
        savePendingOrders(pending);
        State.activeStoreId = ord.eventId;
        saveState();
        window.Router.navigate('payment', {
          orderId: ord.orderId,
          email: ord.email || email,
          amount: Number(ord.total).toFixed(2),
          name: ord.customer || ''
        });
      };
    });
  };

  const runLookup = async (email, contact) => {
    const btn = document.getElementById('myOrdersSearchBtn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Searching...';
    }
    try {
      const data = await apiCall('LOOKUP_MY_ORDERS', { email, contact, eventId: store.id, _silent: true }, true);
      sessionStorage.setItem('myOrdersCreds', JSON.stringify({ email, contact }));
      const orders = (data.orders || []).filter((o) => o.eventId === store.id);

      if (orders.length === 0) {
        resultsBox.innerHTML = `
          <div class="p-6 text-center rounded-xl border border-gray-300 dark:border-gray-800 bg-white dark:bg-[#111] text-sm text-gray-600 dark:text-gray-400">
            No orders found for <strong>${escapeHTML(store.name)}</strong> matching <strong>${escapeHTML(email)}</strong> and <strong>${escapeHTML(contact)}</strong>.
          </div>`;
        return;
      }

      renderOrderCards(orders, email, contact);
    } catch (err) {
      resultsBox.innerHTML = `<div class="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs font-semibold text-red-700 dark:text-red-300">${escapeHTML(err.message)}</div>`;
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Find My Orders';
      }
    }
  };

  form.onsubmit = (e) => {
    e.preventDefault();
    const email = document.getElementById('myOrdersEmail').value.trim();
    const contact = document.getElementById('myOrdersPhone').value.trim();
    runLookup(email, contact);
  };

  if (savedCreds.email && savedCreds.contact) {
    runLookup(savedCreds.email, savedCreds.contact);
  }
}

export async function renderLanding(container) {
  const config = await loadMasterConfig();
  const titleEl = document.getElementById('appTitleDisplay');
  if (titleEl) titleEl.innerText = 'Fundraising Hub';

  const openStores = (config.stores || []).filter((s) => isStoreOpen(s));

  let html = `<div class="p-3 fade-in">
    <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <h2 class="text-2xl font-display font-semibold tracking-tight">Active Fundraisers</h2>
    </div>
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">`;

  if (openStores.length === 0) {
    html += `<p class="text-gray-700 dark:text-gray-300 font-medium">No active fundraisers at the moment.</p>`;
  } else {
    html += openStores.map((s) => `
      <div data-store-id="${escapeHTML(s.id)}" onclick="Router.navigate('store_info', {id: this.dataset.storeId})" class="bg-white dark:bg-[#111] p-4 rounded-xl shadow-sm border border-gray-400 dark:border-gray-800 cursor-pointer hover:shadow-md transition-all active:scale-95 group">
        ${s.bannerImageId ? `<img src="${driveImageUrl(s.bannerImageId)}" loading="lazy" decoding="async" class="w-full h-36 object-cover rounded-lg mb-3 group-hover:opacity-95 transition-opacity">` : ''}
        <h3 class="text-lg font-bold text-gray-900 dark:text-gray-100 group-hover:text-blue-600 transition-colors">${escapeHTML(s.name)}</h3>
        <p class="text-sm font-semibold text-gray-700 dark:text-gray-400 mt-1"><i class="far fa-calendar-alt mr-1"></i> Closes: ${escapeHTML(s.closingDate || 'No date set')}</p>
      </div>
    `).join('');
  }
  html += `</div></div>`;
  container.innerHTML = html;
}

export async function renderStoreInfo(container, storeId) {
  const config = await loadMasterConfig();
  const store = config.stores.find((s) => s.id === storeId);
  if (!store) return window.Router.navigate('landing');

  await loadDOMPurify();

  if (State.activeStoreId !== storeId) {
    State.cart = [];
    updateCartCount();
  }
  State.activeStoreId = storeId;
  saveState();
  const titleEl = document.getElementById('appTitleDisplay');
  if (titleEl) titleEl.innerText = store.name;

  const actuallyOpen = isStoreOpen(store);
  const storePendingOrders = getStorePendingOrders(storeId);
  const pendingOrdersHtml = renderStorePendingBannerHtml(storePendingOrders);

  container.innerHTML = `
    <div class="fade-in pb-8">
      ${store.bannerImageId ? `<img src="${driveImageUrl(store.bannerImageId)}" decoding="async" class="w-full h-48 md:h-64 lg:h-80 object-cover shadow-sm">` : ''}
      <div class="p-4 max-w-2xl mx-auto -mt-8 relative z-10">
        ${pendingOrdersHtml}
        <div class="bg-white dark:bg-[#111] p-5 rounded-2xl shadow-sm border border-gray-400 dark:border-gray-800">
          <div class="flex flex-col sm:flex-row gap-2.5 mb-6">
            ${actuallyOpen
              ? `<button data-shop-id="${escapeHTML(storeId)}" onclick="Router.navigate('store_shop', {id: this.dataset.shopId})" class="flex-1 bg-gray-900 text-white dark:bg-white dark:text-gray-900 py-3 px-4 rounded-xl font-bold hover:shadow-lg transition-transform active:scale-95 text-lg tracking-tight">Start Shopping</button>`
              : `<button disabled class="flex-1 bg-gray-200 text-gray-700 dark:bg-gray-800 dark:text-gray-300 py-3 px-4 rounded-xl font-bold text-base tracking-tight cursor-not-allowed">Fund Raising has Ended. Thanks For Supporting!</button>`
            }
            <button type="button" id="storeInfoMyOrdersBtn" class="inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl font-bold text-sm border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#181818] hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-800 dark:text-gray-200 transition-colors shrink-0">
              <i class="fas fa-receipt text-blue-600 dark:text-blue-400"></i>
              <span>My Orders</span>
            </button>
          </div>
          <div class="prose dark:prose-invert prose-p:text-gray-600 dark:prose-p:text-gray-400 max-w-none text-sm leading-relaxed mb-6">${sanitizeHtml(store.infoHtml)}</div>
          ${actuallyOpen
            ? `<button data-shop-id="${escapeHTML(storeId)}" onclick="Router.navigate('store_shop', {id: this.dataset.shopId})" class="w-full bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-white py-3 rounded-xl font-bold hover:shadow-md transition-transform active:scale-95 text-lg">Start Shopping</button>`
            : `<button disabled class="w-full bg-gray-200 text-gray-700 dark:bg-gray-800 dark:text-gray-300 py-3 rounded-xl font-bold text-lg cursor-not-allowed">Fund Raising has Ended. Thanks For Supporting!</button>`
          }
        </div>
      </div>
    </div>
  `;

  const myOrdersBtn = document.getElementById('storeInfoMyOrdersBtn');
  if (myOrdersBtn) myOrdersBtn.onclick = () => openOrderLookupModal(storeId);
  bindStorePendingBanner(container, storePendingOrders);
}

function getShopViewMode() {
  try {
    const saved = localStorage.getItem('shopViewMode');
    if (saved === 'tile' || saved === 'list') return saved;
  } catch {}
  return 'list';
}

function setShopViewMode(mode) {
  const clean = mode === 'tile' ? 'tile' : 'list';
  try { localStorage.setItem('shopViewMode', clean); } catch {}
  return clean;
}

function renderQtyControlHtml(product, inCart, isTile = false) {
  if (product.isAvailable === false) {
    return `<span class="inline-flex items-center justify-center ${isTile ? 'w-full ' : ''}px-3 py-1.5 rounded-md text-xs font-bold bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300 border border-red-200 dark:border-red-800">Sold Out</span>`;
  }
  const safeId = escapeHTML(product.id);
  if (inCart) {
    return `<div class="flex items-center ${isTile ? 'justify-between w-full' : 'w-fit'} bg-blue-50 dark:bg-gray-700 rounded-md border border-blue-100 dark:border-gray-600 h-8 shrink-0">
      <button data-pid="${safeId}" onclick="updateQty(this.dataset.pid, -1)" class="w-8 h-8 flex items-center justify-center font-bold text-lg text-blue-600 dark:text-blue-400">-</button>
      <span class="w-6 text-center font-semibold text-sm" id="qty-${safeId}">${inCart.qty}</span>
      <button data-pid="${safeId}" onclick="updateQty(this.dataset.pid, 1)" class="w-8 h-8 flex items-center justify-center font-bold text-lg text-blue-600 dark:text-blue-400">+</button>
    </div>`;
  }
  return `<button data-pid="${safeId}" onclick="updateQty(this.dataset.pid, 1)" class="${isTile ? 'w-full ' : ''}bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-md text-xs sm:text-sm font-semibold transition-transform hover:scale-[1.02] active:scale-95 whitespace-nowrap shrink-0">Add to Cart</button>`;
}

function renderShopProductsHtml(products, viewMode) {
  if (!products || products.length === 0) {
    return '<p class="text-sm text-gray-600 dark:text-gray-400 col-span-full">No items.</p>';
  }
  const isTile = viewMode === 'tile';
  return products.map((p) => {
    const inCart = State.cart.find((c) => c.id === p.id);
    const soldOut = p.isAvailable === false;
    const safeId = escapeHTML(p.id);

    if (isTile) {
      return `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden flex flex-col h-full ${soldOut ? 'opacity-65' : ''}">
          ${p.imageId
            ? `<img src="${driveImageUrl(p.imageId)}" loading="lazy" decoding="async" class="w-full aspect-square object-cover bg-gray-100 dark:bg-gray-900">`
            : '<div class="w-full aspect-square bg-gray-200 dark:bg-gray-700 flex items-center justify-center text-gray-400 text-xs">No Image</div>'
          }
          <div class="p-2.5 sm:p-3 flex-1 flex flex-col justify-between gap-2">
            <div>
              <h3 class="font-bold text-sm sm:text-base leading-snug dark:text-white break-words">${escapeHTML(p.name)}</h3>
              ${p.description ? `<p class="text-[11px] sm:text-xs text-gray-600 dark:text-gray-400 mt-1 break-words line-clamp-2">${escapeHTML(p.description)}</p>` : ''}
              ${p.stockLimit ? `<p class="text-[10px] sm:text-[11px] text-amber-700 dark:text-amber-400 font-semibold mt-1">Limited batch (${p.stockLimit} max)</p>` : ''}
            </div>
            <div class="space-y-2 pt-1">
              <div class="font-bold text-blue-600 dark:text-blue-400 text-base sm:text-lg">$${Number(p.price).toFixed(2)}</div>
              <div id="btn-container-${safeId}" class="w-full flex items-center">${renderQtyControlHtml(p, inCart, true)}</div>
            </div>
          </div>
        </div>
      `;
    }

    return `
      <div class="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-3 flex gap-3 border border-gray-200 dark:border-gray-700 h-full ${soldOut ? 'opacity-65' : ''}">
        ${p.imageId ? `<img src="${driveImageUrl(p.imageId)}" loading="lazy" decoding="async" class="w-24 h-24 shrink-0 self-start object-cover rounded-lg">` : '<div class="w-24 h-24 shrink-0 self-start bg-gray-200 dark:bg-gray-700 rounded-lg flex items-center justify-center text-gray-400 text-xs">No Image</div>'}
        <div class="flex-1 min-w-0 flex flex-col justify-between h-full">
          <div>
            <h3 class="font-bold text-base sm:text-lg leading-tight dark:text-white break-words">${escapeHTML(p.name)}</h3>
            <p class="text-xs text-gray-700 dark:text-gray-400 mt-1 break-words whitespace-pre-wrap">${escapeHTML(p.description || '')}</p>
            ${p.stockLimit ? `<p class="text-[11px] text-amber-700 dark:text-amber-400 font-semibold mt-1">Limited batch (${p.stockLimit} max)</p>` : ''}
          </div>
          <div class="flex justify-between items-end mt-3 gap-2 flex-wrap">
            <span class="font-bold text-blue-600 dark:text-blue-400 text-lg">$${Number(p.price).toFixed(2)}</span>
            <div id="btn-container-${safeId}" class="shrink-0 flex items-center">${renderQtyControlHtml(p, inCart, false)}</div>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

export async function renderStoreShop(container, storeId) {
  sessionStorage.removeItem('currentOrderRef');
  const config = await loadMasterConfig();
  const store = config.stores.find((s) => s.id === storeId);
  if (!store) return;

  if (!isStoreOpen(store)) {
    customAlert('This fundraising event has ended.');
    return window.Router.navigate('store_info', { id: storeId });
  }

  if (State.activeStoreId !== storeId) {
    State.cart = [];
  }

  State.activeStoreId = storeId;
  saveState();
  const titleEl = document.getElementById('appTitleDisplay');
  if (titleEl) titleEl.innerText = store.name;

  const cachedProducts = sessionStorage.getItem(`products_${storeId}`);
  if (cachedProducts) {
    State.products = JSON.parse(cachedProducts);
  } else {
    State.products = await apiCall('GET_STORE', { eventId: storeId });
    sessionStorage.setItem(`products_${storeId}`, JSON.stringify(State.products));
  }

  // Remove any sold-out products that might linger in cart
  State.cart = State.cart.filter((c) => {
    const match = State.products.find((p) => p.id === c.id);
    return match && match.isAvailable !== false;
  });
  saveState();
  updateCartCount();

  const storePendingOrders = getStorePendingOrders(storeId);
  const pendingOrdersHtml = renderStorePendingBannerHtml(storePendingOrders);
  let viewMode = getShopViewMode();
  const gridClassesFor = (m) => m === 'tile'
    ? 'grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4'
    : 'grid grid-cols-1 md:grid-cols-2 gap-3';

  container.innerHTML = `
    <div class="p-4 fade-in pb-24">
      ${pendingOrdersHtml}
      <div class="flex flex-wrap items-center justify-between gap-2 mb-4">
        <h2 class="text-xl font-bold flex items-center gap-2"><i class="fas fa-store"></i> ${escapeHTML(store.name)} Items</h2>
        <div class="flex items-center gap-2">
          <div class="inline-flex items-center rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#151515] p-0.5 shadow-xs" role="group" aria-label="Product view layout">
            <button type="button" id="shopViewListBtn" aria-pressed="${viewMode === 'list'}" class="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1.5 rounded-lg transition-colors ${viewMode === 'list' ? 'bg-gray-900 text-white dark:bg-white dark:text-black' : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'}">
              <i class="fas fa-list text-[11px]"></i>
              <span>List</span>
            </button>
            <button type="button" id="shopViewTileBtn" aria-pressed="${viewMode === 'tile'}" class="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1.5 rounded-lg transition-colors ${viewMode === 'tile' ? 'bg-gray-900 text-white dark:bg-white dark:text-black' : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'}">
              <i class="fas fa-th-large text-[11px]"></i>
              <span>Tile</span>
            </button>
          </div>
          <button type="button" id="shopMyOrdersBtn" class="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#151515] hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-800 dark:text-gray-200 transition-colors shadow-xs">
            <i class="fas fa-receipt text-blue-600 dark:text-blue-400"></i>
            <span>My Orders</span>
          </button>
        </div>
      </div>

      ${store.summaryImageId ? `
      <div class="relative w-full rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 mb-6 overflow-hidden bg-white dark:bg-[#1a1a1a] z-10" style="height: 60vh;">
        <img src="${driveImageUrl(store.summaryImageId)}" id="summaryZoomImage" loading="lazy" decoding="async" class="w-full h-full object-contain">
        <div class="absolute bottom-3 right-3 bg-black/60 text-white text-[10px] font-bold px-2 py-1.5 rounded-lg pointer-events-none flex items-center gap-1.5 shadow-sm z-20">
          <i class="fas fa-search-plus"></i> Pinch to zoom
        </div>
      </div>` : ''}
      ${store.summaryPdfId ? `<a href="${drivePdfViewUrl(store.summaryPdfId)}" target="_blank" rel="noopener" class="block w-full bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 py-3 px-4 rounded-xl font-bold mb-6 text-center border border-blue-200 dark:border-blue-800 transition-colors hover:bg-blue-100 dark:hover:bg-blue-900/50"><i class="fas fa-file-pdf mr-2"></i> View ${escapeHTML(store.summaryPdfName || 'Products Summary PDF')}</a>` : ''}

      <div class="${gridClassesFor(viewMode)}" id="productList" data-view-mode="${viewMode}">
        ${renderShopProductsHtml(State.products, viewMode)}
      </div>

      <div class="fixed bottom-0 left-0 right-0 p-4 bg-white dark:bg-gray-800 border-t dark:border-gray-700 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.1)] z-30">
        <div class="max-w-7xl mx-auto">
          <button onclick="Router.navigate('cart')" class="w-full bg-green-600 hover:bg-green-700 text-white py-3 rounded-lg font-bold shadow-lg flex justify-between px-6 items-center">
            <span>View Cart</span>
            <span id="bottomTotal" class="bg-green-700 px-2 py-1 rounded text-sm">$${getCartTotal()}</span>
          </button>
        </div>
      </div>
    </div>
  `;

  const applyViewMode = (nextMode) => {
    viewMode = setShopViewMode(nextMode);
    const listEl = document.getElementById('productList');
    const listBtn = document.getElementById('shopViewListBtn');
    const tileBtn = document.getElementById('shopViewTileBtn');
    if (listEl) {
      listEl.className = gridClassesFor(viewMode);
      listEl.dataset.viewMode = viewMode;
      listEl.innerHTML = renderShopProductsHtml(State.products, viewMode);
    }
    const activeCls = 'inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1.5 rounded-lg transition-colors bg-gray-900 text-white dark:bg-white dark:text-black';
    const inactiveCls = 'inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1.5 rounded-lg transition-colors text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white';
    if (listBtn) {
      listBtn.className = viewMode === 'list' ? activeCls : inactiveCls;
      listBtn.setAttribute('aria-pressed', String(viewMode === 'list'));
    }
    if (tileBtn) {
      tileBtn.className = viewMode === 'tile' ? activeCls : inactiveCls;
      tileBtn.setAttribute('aria-pressed', String(viewMode === 'tile'));
    }
  };

  const listViewBtn = document.getElementById('shopViewListBtn');
  const tileViewBtn = document.getElementById('shopViewTileBtn');
  if (listViewBtn) listViewBtn.onclick = () => applyViewMode('list');
  if (tileViewBtn) tileViewBtn.onclick = () => applyViewMode('tile');

  const shopMyOrdersBtn = document.getElementById('shopMyOrdersBtn');
  if (shopMyOrdersBtn) shopMyOrdersBtn.onclick = () => openOrderLookupModal(storeId);
  bindStorePendingBanner(container, storePendingOrders);

  if (store.summaryImageId) {
    loadPanzoom().then((pz) => {
      const img = document.getElementById('summaryZoomImage');
      if (img && typeof pz === 'function') {
        pz(img, { maxZoom: 5, minZoom: 1, bounds: true, boundsPadding: 0.1 });
      }
    }).catch(() => {});
  }
}

export function updateQty(id, delta) {
  const product = State.products.find((p) => p.id === id);
  if (product && product.isAvailable === false && delta > 0) {
    showToast('This item is sold out.', 'warning');
    return;
  }

  let item = State.cart.find((c) => c.id === id);
  if (!item) {
    if (delta > 0 && product) {
      item = { ...product, qty: 1 };
      State.cart.push(item);
    }
  } else {
    item.qty += delta;
    if (item.qty <= 0) {
      State.cart = State.cart.filter((c) => c.id !== id);
    }
  }
  updateCartCount();
  saveState();

  const btnContainer = document.getElementById(`btn-container-${id}`);
  if (btnContainer && product) {
    const inCart = State.cart.find((c) => c.id === id);
    const isTile = document.getElementById('productList')?.dataset.viewMode === 'tile';
    btnContainer.innerHTML = renderQtyControlHtml(product, inCart, isTile);
  }

  if (window.location.pathname === '/cart') {
    renderCartPage(document.getElementById('app-container'));
  }

  const totalEl = document.getElementById('bottomTotal');
  if (totalEl) totalEl.innerText = `$${getCartTotal()}`;
}

export async function renderCartPage(container) {
  sessionStorage.removeItem('currentOrderRef');
  if (State.cart.length === 0) {
    container.innerHTML = `<div class="p-6 text-center"><p class="mb-4">Your cart is empty.</p><button data-sid="${escapeHTML(State.activeStoreId || '')}" onclick="Router.navigate('store_shop', {id: this.dataset.sid})" class="text-blue-600 underline">Back to Shop</button></div>`;
    return;
  }

  container.innerHTML = `
    <div class="p-4 fade-in pb-24">
      <h2 class="text-xl font-bold mb-4 flex items-center gap-2"><i class="fas fa-shopping-bag"></i> Your Cart</h2>
      <div class="space-y-3">
        ${State.cart.map((c) => `
          <div class="flex justify-between items-center bg-white dark:bg-gray-800 p-3 rounded shadow gap-3">
            <div class="flex-1 min-w-0">
              <p class="font-bold break-words">${escapeHTML(c.name)}</p>
              <p class="text-sm text-gray-700 dark:text-gray-400">$${Number(c.price).toFixed(2)} x ${c.qty} = <span class="font-bold text-gray-900 dark:text-white">$${(Number(c.price) * c.qty).toFixed(2)}</span></p>
            </div>
            <div class="flex items-center bg-blue-50 dark:bg-gray-700 rounded border border-blue-100 dark:border-gray-600 shrink-0">
              <button data-pid="${escapeHTML(c.id)}" onclick="updateQty(this.dataset.pid, -1)" class="w-8 h-8 font-bold text-blue-600">-</button>
              <span class="w-6 text-center text-sm font-bold">${c.qty}</span>
              <button data-pid="${escapeHTML(c.id)}" onclick="updateQty(this.dataset.pid, 1)" class="w-8 h-8 font-bold text-blue-600">+</button>
            </div>
          </div>
        `).join('')}
      </div>
      <div class="mt-6 bg-white dark:bg-gray-800 p-4 rounded shadow">
        <div class="flex justify-between font-bold text-lg"><span>Total:</span><span>$${getCartTotal()}</span></div>
      </div>

      <div class="fixed bottom-0 left-0 right-0 p-4 bg-white dark:bg-gray-800 border-t dark:border-gray-700 z-30 flex justify-center">
        <div class="w-full max-w-7xl flex gap-2">
          <button data-sid="${escapeHTML(State.activeStoreId || '')}" onclick="Router.navigate('store_shop', {id: this.dataset.sid})" class="flex-1 bg-gray-200 dark:bg-gray-700 py-3 rounded-lg font-bold">Back</button>
          <button onclick="handleCartCheckout()" class="flex-[2] bg-green-600 hover:bg-green-700 text-white py-3 rounded-lg font-bold">Checkout</button>
        </div>
      </div>
    </div>
  `;
}

export async function handleCartCheckout() {
  const config = await loadMasterConfig();
  const store = config.stores.find((s) => s.id === State.activeStoreId);
  if (store && store.eventType === 'retail') {
    showLoading(true, 'Creating order...');
    try {
      const finalOrderId = getCheckoutOrderId(store.name);
      const payload = {
        orderId: finalOrderId,
        customerName: 'Retail Customer',
        contact: '',
        email: '',
        custType: 'Public',
        custRelationName: '',
        cart: State.cart,
        totalAmount: parseFloat(getCartTotal()),
        paymentProofBase64: null,
        mimeType: null
      };
      const res = await apiCall('SUBMIT_ORDER', { eventId: State.activeStoreId, order: payload });
      const finalAmount = res.totalAmount !== undefined ? Number(res.totalAmount).toFixed(2) : getCartTotal();

      let pendingOrders = getPendingOrders().filter((p) => p.orderId !== res.orderId);
      pendingOrders.push({
        storeId: State.activeStoreId,
        orderId: res.orderId,
        orderToken: res.orderToken || '',
        email: '',
        contact: '',
        name: 'Retail Customer',
        amount: finalAmount,
        cart: res.items || State.cart,
        date: Date.now()
      });
      savePendingOrders(pendingOrders);

      State.cart = [];
      updateCartCount();
      saveState();

      showLoading(false);
      window.Router.navigate('payment', { orderId: res.orderId, email: '', amount: finalAmount, name: 'Retail Customer' });
    } catch (e) {
      showLoading(false);
    }
  } else {
    window.Router.navigate('checkout');
  }
}

export async function renderCheckout(container) {
  const config = await loadMasterConfig();
  const store = config.stores.find((s) => s.id === State.activeStoreId);
  if (!store) return window.Router.navigate('landing');
  getCheckoutOrderId(store.name);

  container.innerHTML = `
    <div class="p-4 fade-in pb-10">
      <h2 class="text-xl font-bold mb-4">Checkout</h2>
      <form id="checkoutForm" onsubmit="handleOrderSubmit(event)" class="space-y-4 max-w-2xl mx-auto">
        <div class="bg-white dark:bg-gray-800 p-4 rounded shadow border border-gray-400 dark:border-gray-700">
          <h3 class="font-bold mb-3 border-b pb-2 dark:border-gray-700">1. Your Details</h3>
          <div>
            <label class="block text-xs font-bold text-gray-700 dark:text-gray-300 uppercase">Full Name</label>
            <input type="text" id="custName" required class="w-full p-2 border border-gray-400 rounded mt-1 dark:bg-gray-700 dark:border-gray-600">
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
            <div>
              <label class="block text-xs font-bold text-gray-700 dark:text-gray-300 uppercase">WhatsApp No.</label>
              <input type="tel" id="custPhone" required pattern="^[89][0-9]{7}$" placeholder="8 digits" class="w-full p-2 border border-gray-400 rounded mt-1 dark:bg-gray-700 dark:border-gray-600">
            </div>
            <div>
              <label class="block text-xs font-bold text-gray-700 dark:text-gray-300 uppercase">Email</label>
              <input type="email" id="custEmail" required class="w-full p-2 border border-gray-400 rounded mt-1 dark:bg-gray-700 dark:border-gray-600">
            </div>
          </div>
          <div class="mt-3">
            <label class="block text-xs font-bold text-gray-700 dark:text-gray-300 uppercase">I AM A...</label>
            <select id="custType" required onchange="handleCustTypeChange()" class="w-full p-2 border border-gray-400 rounded mt-1 dark:bg-gray-700 dark:border-gray-600">
              <option value="">Select...</option>
              <option value="Volunteer">Volunteer</option>
              <option value="Friend of Volunteer">Friend of Volunteer</option>
              <option value="Caregiver">Caregiver</option>
              <option value="Public">Public</option>
            </select>
          </div>
          <div id="custRelationContainer" class="hidden mt-3">
            <label id="custRelationLabel" class="block text-xs font-bold text-gray-700 dark:text-gray-300 uppercase">Name</label>
            <input type="text" id="custRelationName" class="w-full p-2 border border-gray-400 rounded mt-1 dark:bg-gray-700 dark:border-gray-600">
          </div>
        </div>
        <button type="submit" id="submitOrderBtn" class="w-full bg-green-600 hover:bg-green-700 text-white py-3 rounded-lg font-bold shadow-lg">Place Order &amp; Proceed to Payment</button>
      </form>
    </div>
  `;
}

export function handleCustTypeChange() {
  const type = document.getElementById('custType')?.value;
  const container = document.getElementById('custRelationContainer');
  const label = document.getElementById('custRelationLabel');
  const input = document.getElementById('custRelationName');
  if (!container || !label || !input) return;

  if (type === 'Friend of Volunteer') {
    container.classList.remove('hidden');
    label.innerText = "Volunteer's Name";
    input.required = true;
  } else if (type === 'Caregiver') {
    container.classList.remove('hidden');
    label.innerText = "Trainee's Name";
    input.required = true;
  } else {
    container.classList.add('hidden');
    input.required = false;
    input.value = '';
  }
}

export async function handleOrderSubmit(e) {
  e.preventDefault();
  const phone = document.getElementById('custPhone').value.trim();
  const name = document.getElementById('custName').value.trim();
  const email = document.getElementById('custEmail').value.trim();
  const custType = document.getElementById('custType').value;
  const custRelationName = document.getElementById('custRelationName').value.trim();

  const store = State.masterConfig.stores.find((s) => s.id === State.activeStoreId);
  const finalOrderId = getCheckoutOrderId(store.name);

  const payload = {
    orderId: finalOrderId,
    customerName: name,
    contact: phone,
    email,
    custType,
    custRelationName,
    cart: State.cart,
    totalAmount: parseFloat(getCartTotal()),
    paymentProofBase64: null,
    mimeType: null
  };

  const res = await apiCall('SUBMIT_ORDER', { eventId: State.activeStoreId, order: payload });
  const finalAmount = res.totalAmount !== undefined ? Number(res.totalAmount).toFixed(2) : getCartTotal();

  const pendingOrders = getPendingOrders().filter((p) => p.orderId !== res.orderId);
  pendingOrders.push({
    storeId: State.activeStoreId,
    orderId: res.orderId,
    orderToken: res.orderToken || '',
    email,
    contact: phone,
    name,
    amount: finalAmount,
    cart: res.items || State.cart,
    date: Date.now()
  });
  savePendingOrders(pendingOrders);

  State.cart = [];
  updateCartCount();
  saveState();

  window.Router.navigate('payment', { orderId: res.orderId, email, amount: finalAmount, name });
}

export async function renderPaymentPage(container, params) {
  const config = await loadMasterConfig();
  const pendingOrders = getPendingOrders();
  const po = pendingOrders.find((p) => p.orderId === params.orderId);

  if (po && po.storeId) {
    State.activeStoreId = po.storeId;
    saveState();
  }

  const store = config.stores.find((s) => s.id === State.activeStoreId);
  if (!store) {
    container.innerHTML = `<div class="p-6 text-center text-red-500">Error: Store not found.</div>`;
    return;
  }

  let summaryHtml = '';
  if (po && po.cart && po.cart.length > 0) {
    summaryHtml = `
      <div class="bg-gray-100 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 p-4 rounded mb-4">
        <h3 class="font-bold mb-2 text-sm uppercase text-gray-700 dark:text-gray-300">Order Summary</h3>
        <ul class="text-sm space-y-1 mb-2 text-gray-800 dark:text-gray-200">
          ${po.cart.map((i) => `<li>${i.qty}x ${escapeHTML(i.name)}</li>`).join('')}
        </ul>
        <p class="font-bold text-gray-900 dark:text-white border-t border-gray-300 dark:border-gray-700 pt-2">Total: $${parseFloat(po.amount).toFixed(2)}</p>
      </div>
    `;
  }

  const isRetail = store.eventType === 'retail';
  const supportPhone = (store.supportWhatsApp || '').trim() || '83282989';
  const cancelWaUrl = buildPocWhatsAppUrl(supportPhone, params.orderId, params.name || '', store.name);

  container.innerHTML = `
    <div class="p-4 fade-in pb-10 max-w-4xl mx-auto">
      <h2 class="text-xl font-bold mb-4">Complete Payment</h2>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
        <div>
          ${!isRetail ? `
          <div class="bg-blue-50 dark:bg-blue-900/30 p-3 mb-4 rounded border border-blue-200 dark:border-blue-800 text-sm text-blue-800 dark:text-blue-300">
            <i class="fas fa-info-circle mr-1"></i> Please make your payment using the QR code below and upload the screenshot here. You will receive an email confirmation once the screenshot is uploaded. You can view or edit your order anytime under <strong>My Orders</strong> in this fundraiser. Alternatively, WhatsApp the payment screenshot to <strong>${escapeHTML(supportPhone)}</strong>.
          </div>` : ''}
          ${summaryHtml}
        </div>

        <form id="paymentForm" class="space-y-4">
          <div class="bg-white dark:bg-gray-800 border-2 border-purple-800 p-4 rounded shadow relative">
            <h3 class="font-bold mb-2">Payment Details</h3>
            <p class="text-sm text-gray-600 dark:text-gray-400 mb-4"><span class="font-bold text-purple-700 dark:text-purple-400 text-base">PayNow</span> using the QR code below.</p>

            <div class="flex items-center gap-4">
              <div class="flex flex-col items-center gap-2 shrink-0">
                <canvas id="qrCanvas" class="w-36 h-36 bg-white p-1.5 rounded-lg border border-gray-200 dark:border-gray-700 shadow-xs"></canvas>
                <button type="button" id="downloadQrBtn" class="w-full inline-flex items-center justify-center gap-1.5 text-xs font-bold text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-900/40 hover:bg-purple-100 dark:hover:bg-purple-900/70 border border-purple-300 dark:border-purple-700 px-2.5 py-1.5 rounded-lg transition-all active:scale-95 whitespace-nowrap shadow-xs">
                  <i class="fas fa-download text-[11px]"></i>
                  <span>Download QR Code</span>
                </button>
              </div>
              <div>
                <p class="text-sm">Pay: <span class="text-xl font-bold text-purple-700 dark:text-purple-400">$${escapeHTML(params.amount)}</span></p>
                <p class="text-sm break-all">To: <span class="font-mono font-bold">${escapeHTML(store.paynowNumber || 'Not Set')}</span></p>
                <p class="text-xs bg-purple-100 dark:bg-purple-900 px-2 py-1 rounded mt-1 break-all">Ref: <span id="qrRefDisplay" class="font-mono font-bold">${escapeHTML(params.orderId)}</span></p>
              </div>
            </div>

            <div class="mt-4">
              <label class="block text-sm font-extrabold text-blue-700 dark:text-blue-400 uppercase mb-1">${isRetail ? 'Upload Successful Payment Screenshot (Optional)' : 'Upload Successful Payment Screenshot'}</label>
              <input type="file" id="paymentProof" accept="image/*" ${isRetail ? '' : 'required'} class="w-full text-sm">
            </div>

            ${isRetail ? `
            <div class="mt-4 pt-4 border-t border-gray-300 dark:border-gray-700">
              <label class="block text-sm font-extrabold text-blue-700 dark:text-blue-400 uppercase mb-1">Send Receipt To Email (Optional)</label>
              <input type="email" id="retailEmail" placeholder="Enter email to receive order summary" class="w-full p-2.5 border border-gray-400 dark:border-gray-800 rounded-lg dark:bg-[#1a1a1a] text-sm focus:outline-none focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-100 transition-all">
            </div>` : ''}
          </div>

          <button type="submit" id="submitPaymentBtn" class="w-full bg-green-600 hover:bg-green-700 text-white py-3 rounded-lg font-bold shadow-lg transition-transform active:scale-95">${isRetail ? 'Confirm Order' : 'Submit Payment Proof'}</button>

          <div class="p-3 rounded-xl bg-gray-100 dark:bg-gray-900 border border-gray-300 dark:border-gray-800 text-xs text-gray-700 dark:text-gray-300 flex flex-wrap items-center justify-between gap-2">
            <span>Need to cancel this order? Please contact our POC via WhatsApp:</span>
            <a href="${cancelWaUrl}" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-green-600 hover:bg-green-700 text-white font-bold text-xs transition-colors">
              <i class="fab fa-whatsapp"></i> WhatsApp ${escapeHTML(supportPhone)}
            </a>
          </div>
        </form>
      </div>
    </div>
  `;

  document.getElementById('downloadQrBtn').onclick = () => window.downloadQRCode(params.orderId, params.amount, store.paynowNumber || '');
  document.getElementById('paymentForm').onsubmit = (e) => handlePaymentSubmit(e, params.orderId, params.name || '', params.email || '');

  await renderQR(store.paynowNumber, params.amount, params.orderId);
}

export async function handlePaymentSubmit(e, orderId, name, emailParam) {
  e.preventDefault();
  const fileInput = document.getElementById('paymentProof');
  const retailEmailInput = document.getElementById('retailEmail');
  const po = getPendingOrders().find((p) => p.orderId === orderId);
  let email = emailParam;

  if (retailEmailInput && retailEmailInput.value.trim() !== '') {
    email = retailEmailInput.value.trim();
  }

  let paymentProofBase64 = null;
  let mimeType = null;
  if (fileInput && fileInput.files.length > 0) {
    try {
      const compressed = await compressImage(fileInput.files[0], 1000);
      paymentProofBase64 = compressed.base64;
      mimeType = compressed.mimeType;
    } catch (err) {
      customAlert(err.message);
      return;
    }
  }

  const res = await apiCall('UPDATE_ORDER_PROOF', {
    eventId: State.activeStoreId,
    orderId,
    customerName: name || po?.name || '',
    email: email || po?.email || '',
    contact: po?.contact || '',
    orderToken: po?.orderToken || '',
    paymentProofBase64,
    mimeType
  });

  sessionStorage.removeItem('currentOrderRef');
  savePendingOrders(getPendingOrders().filter((p) => p.orderId !== orderId));

  const finalRecipient = res.recipient || email || po?.email || '';
  if (res.emailStatus && res.emailStatus.startsWith('Failed')) {
    customAlert('Payment proof submitted, but failed to send confirmation email: ' + res.emailStatus);
  } else if (finalRecipient && res.emailStatus && res.emailStatus !== 'Sent') {
    customAlert('Payment proof submitted, but confirmation email was not sent (' + res.emailStatus + ').');
  }

  window.Router.navigate('success', { orderId, email: finalRecipient, emailStatus: res.emailStatus || 'Not Sent' });
}

export async function renderSuccess(container, params) {
  const emailSent = params.emailStatus === 'Sent';
  const emailFailed = params.emailStatus && params.emailStatus !== 'Sent' && params.emailStatus !== 'Not Sent';
  let emailNoteHtml = '';
  if (params.email) {
    if (emailSent) {
      emailNoteHtml = `<p class="text-sm text-emerald-700 dark:text-emerald-400 font-semibold mb-6"><i class="fas fa-envelope-circle-check mr-1"></i> Confirmation email sent to ${escapeHTML(params.email)}</p>`;
    } else if (emailFailed) {
      emailNoteHtml = `<p class="text-sm text-amber-700 dark:text-amber-400 font-semibold mb-6 max-w-md"><i class="fas fa-exclamation-triangle mr-1"></i> Your order was saved, but the confirmation email could not be sent (${escapeHTML(params.emailStatus)}).</p>`;
    } else {
      emailNoteHtml = `<p class="text-sm text-gray-600 dark:text-gray-400 mb-6">Order recorded for ${escapeHTML(params.email)}</p>`;
    }
  }
  container.innerHTML = `
    <div class="p-6 fade-in flex flex-col items-center justify-center min-h-[60vh] text-center">
      <div class="bg-green-100 dark:bg-green-900 p-4 rounded-full mb-4"><i class="fas fa-check text-4xl text-green-600 dark:text-green-400"></i></div>
      <h2 class="text-2xl font-bold mb-2">Order Submitted!</h2>
      <p class="mb-4">Order ID: <span class="font-mono font-bold">${escapeHTML(params.orderId)}</span></p>
      ${emailNoteHtml}
      <button onclick="Router.navigate('landing')" class="text-blue-600 font-bold hover:underline">Back to Home</button>
    </div>
  `;
}

export async function verifyPendingOrders() {
  let pendingOrders = getPendingOrders();
  if (pendingOrders.length === 0) return;

  const reqOrders = pendingOrders.map((p) => ({ eventId: p.storeId, orderId: p.orderId }));
  try {
    const res = await fetch('/api/gas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'CHECK_PENDING_ORDERS', orders: reqOrders })
    });
    const text = await res.text();
    const json = JSON.parse(text);
    if (json.success && json.data) {
      const paidMap = json.data;
      let changed = false;
      pendingOrders = pendingOrders.filter((p) => {
        if (paidMap[p.orderId]) {
          changed = true;
          return false;
        }
        return true;
      });
      if (changed) {
        savePendingOrders(pendingOrders);
        const container = document.getElementById('app-container');
        const path = window.location.pathname;
        if (path.startsWith('/store/') && State.activeStoreId) {
          if (path.endsWith('/shop')) renderStoreShop(container, State.activeStoreId);
          else if (path.endsWith('/info')) renderStoreInfo(container, State.activeStoreId);
        }
      }
    }
  } catch (e) {
    console.warn('verifyPendingOrders background sync failed:', e.message);
  }
}
