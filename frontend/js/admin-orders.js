import { State, escapeHTML, getPendingOrders, savePendingOrders, compressImage } from './state.js';
import { apiCall } from './api.js';
import {
  customAlert,
  customConfirm,
  showLoading,
  showToast,
  paymentConfirmPrompt,
  editConfirmPrompt,
  exportConfirmPrompt
} from './ui.js';

let searchDebounceTimer = null;

function findOrderCard(orderId) {
  return Array.from(document.querySelectorAll('.order-card')).find((el) => el.dataset.id === orderId) || null;
}

function updateBadgeStyles(el, active) {
  if (!el) return;
  el.className = active
    ? 'inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-all shadow-sm bg-emerald-100 text-emerald-900 border-emerald-400 dark:bg-emerald-950/80 dark:text-emerald-200 dark:border-emerald-600 ring-1 ring-emerald-400/30'
    : 'inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-all shadow-sm bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-700/60 dark:hover:bg-amber-950/60';
}

export function refreshSummaryPanel(storeId) {
  const panelSummary = document.getElementById('panel-summary');
  if (panelSummary) {
    panelSummary.innerHTML = renderAdminSummary(State.ordersCache, State.productsCache, storeId);
  }
}

export function renderOrdersPanelHtml(orders, storeId) {
  const safeStoreId = escapeHTML(storeId);
  return `
    <div id="ordersLiveStatsBar" class="mb-3 p-2.5 rounded-xl bg-gray-100 dark:bg-[#1a1a1a] border border-gray-300 dark:border-gray-800 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
      <div id="ordersCounterText" class="text-gray-700 dark:text-gray-300"></div>
      <div class="flex items-center gap-2">
        <button type="button" data-sid="${safeStoreId}" onclick="exportCollectionCsv(this.dataset.sid)" class="px-2.5 py-1.5 rounded-lg bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 font-bold flex items-center gap-1.5">
          <i class="fas fa-file-csv text-emerald-600"></i> Collection CSV
        </button>
        <button type="button" data-sid="${safeStoreId}" onclick="printCollectionChecklist(this.dataset.sid)" class="px-2.5 py-1.5 rounded-lg bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 font-bold flex items-center gap-1.5">
          <i class="fas fa-print text-blue-600"></i> Print Checklist
        </button>
      </div>
    </div>

    <div class="mb-4 flex flex-wrap gap-2">
      <div class="relative flex-1 min-w-[210px]">
        <i class="fas fa-search absolute left-3 top-3.5 text-gray-400 text-sm"></i>
        <input type="text" id="orderSearch" oninput="debouncedFilterAdminOrders()" placeholder="Search Name, Phone, ID, Remark..." class="w-full px-9 py-2.5 border border-gray-400 dark:border-gray-800 rounded-lg text-sm dark:bg-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-gray-900 transition-all">
        <button type="button" onclick="document.getElementById('orderSearch').value=''; filterAdminOrders();" class="absolute right-3 top-3 text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors" title="Clear Search"><i class="fas fa-times"></i></button>
      </div>
      <select id="orderFilter" onchange="filterAdminOrders()" class="p-2.5 border border-gray-400 dark:border-gray-800 rounded-lg text-sm dark:bg-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-gray-900 transition-all">
        <option value="all">All Orders</option>
        <option value="not_collected">Not Collected</option>
        <option value="collected">Collected</option>
        <option value="paid">Paid</option>
        <option value="unpaid">Unpaid</option>
        <option value="has_receipt">Has Receipt</option>
        <option value="no_receipt">Missing Receipt</option>
      </select>
      <select id="orderTypeFilter" onchange="filterAdminOrders()" class="p-2.5 border border-gray-400 dark:border-gray-800 rounded-lg text-sm dark:bg-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-gray-900 transition-all">
        <option value="all">All Types</option>
        <option value="Volunteer">Volunteer</option>
        <option value="Friend of Volunteer">Friend of Volunteer</option>
        <option value="Caregiver">Caregiver</option>
        <option value="Public">Public</option>
      </select>
      <select id="orderSort" onchange="sortAndRenderAdminOrders('${safeStoreId}')" class="p-2.5 border border-gray-400 dark:border-gray-800 rounded-lg text-sm dark:bg-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-gray-900 transition-all">
        <option value="newest">Newest First</option>
        <option value="oldest">Oldest First</option>
        <option value="name">Customer A–Z</option>
        <option value="amount">Highest Total</option>
      </select>
    </div>

    <div id="ordersList" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 h-[calc(100vh-330px)] overflow-y-auto pr-1">
      ${renderOrderList(orders, storeId)}
    </div>
  `;
}

export function renderOrderRemarkContent(storeId, orderId, remarks) {
  const safeStoreId = escapeHTML(storeId);
  const safeOrderId = escapeHTML(orderId);
  if (remarks && remarks.trim().length > 0) {
    return `
      <div class="bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50 rounded-lg p-2.5 text-xs">
        <div class="flex items-center justify-between gap-2 mb-1.5 border-b border-amber-200/70 dark:border-amber-900/40 pb-1">
          <span class="font-bold text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-1.5 uppercase tracking-wide">
            <i class="fas fa-sticky-note text-amber-600 dark:text-amber-400"></i> Remarks
          </span>
          <div class="flex items-center gap-2">
            <button type="button" data-sid="${safeStoreId}" data-oid="${safeOrderId}" onclick="startEditRemark(this.dataset.sid, this.dataset.oid)" class="btn-edit-remark text-blue-600 hover:text-blue-700 dark:text-blue-400 font-semibold text-[11px] flex items-center gap-1 hover:underline transition-colors" title="Edit Remarks">
              <i class="fas fa-edit text-[10px]"></i> Edit
            </button>
            <button type="button" data-sid="${safeStoreId}" data-oid="${safeOrderId}" onclick="deleteRemark(this.dataset.sid, this.dataset.oid)" class="btn-delete-remark text-red-600 hover:text-red-700 dark:text-red-400 font-semibold text-[11px] flex items-center gap-1 hover:underline transition-colors" title="Delete Remarks">
              <i class="fas fa-trash-alt text-[10px]"></i> Delete
            </button>
          </div>
        </div>
        <div class="text-xs text-gray-800 dark:text-gray-200 break-words whitespace-pre-wrap leading-relaxed select-text">${escapeHTML(remarks)}</div>
      </div>
    `;
  }
  return `
    <button type="button" data-sid="${safeStoreId}" data-oid="${safeOrderId}" onclick="startEditRemark(this.dataset.sid, this.dataset.oid)" class="w-full text-xs font-semibold py-1.5 px-3 rounded-lg border border-dashed border-gray-300 dark:border-gray-700 text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200 hover:bg-gray-100/60 dark:hover:bg-gray-800/40 transition-colors flex items-center justify-center gap-1.5">
      <i class="fas fa-plus text-[10px]"></i> Add Remark
    </button>
  `;
}

export function renderOrderList(orders, storeId) {
  if (!orders || orders.length === 0) return '<p class="text-sm text-gray-700 dark:text-gray-400">No orders.</p>';
  const safeStoreId = escapeHTML(storeId);
  return orders.map((o) => {
    const safeOrderId = escapeHTML(o.orderId);
    const hasReceipt = Boolean(o.imageUrl && o.imageUrl !== 'No Image');
    const docs = Array.isArray(o.documents) ? o.documents : [];
    const cleanPhone = String(o.contact || '').replace(/\D/g, '');
    const docsChipsHtml = docs.length > 0 ? `
      <div class="flex flex-wrap gap-1.5 mt-2">
        ${docs.map((d) => {
          const isPdf = (d.mimeType || '').includes('pdf');
          const isImg = (d.mimeType || '').startsWith('image/');
          const icon = isPdf ? 'fa-file-pdf text-red-500' : (isImg ? 'fa-image text-indigo-500' : 'fa-file-alt text-gray-500');
          return `<a href="${escapeHTML(d.url)}" target="_blank" rel="noopener" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-blue-400 hover:text-blue-600 dark:hover:text-blue-400 max-w-full truncate" title="${escapeHTML(d.name || d.fileName || 'Document')}">
            <i class="fas ${icon} text-[10px] shrink-0"></i>
            <span class="truncate max-w-[140px]">${escapeHTML(d.name || d.fileName || 'Document')}</span>
          </a>`;
        }).join('')}
      </div>
    ` : '';
    return `
      <div class="border p-3.5 sm:p-4 rounded-xl dark:border-gray-700 bg-gray-50 dark:bg-gray-900 order-card mb-3"
        data-id="${safeOrderId}"
        data-search="${escapeHTML(`${o.customer || ''} ${o.contact || ''} ${o.orderId || ''} ${o.remarks || ''} ${o.custRelationName || ''} ${docs.map((d) => d.name || '').join(' ')}`).toLowerCase()}"
        data-status="${escapeHTML(o.status || 'Not Collected')}"
        data-payment="${o.paymentConfirmed ? 'paid' : 'unpaid'}"
        data-receipt="${hasReceipt ? 'yes' : 'no'}"
        data-type="${escapeHTML(o.custType || '')}"
        data-total="${Number(o.total || 0)}">
        <div class="flex flex-col sm:flex-row sm:justify-between sm:items-start mb-2.5 gap-2">
          <div class="flex-1 min-w-0">
            <p class="font-bold text-base text-gray-900 dark:text-gray-100 break-words">${escapeHTML(o.customer)}</p>
            <p class="text-xs text-gray-600 dark:text-gray-400 break-all font-mono">${safeOrderId}</p>
            ${o.custType ? `<p class="text-xs text-indigo-600 dark:text-indigo-400 mt-1 font-bold break-words">${escapeHTML(o.custType)} ${o.custRelationName ? `(${escapeHTML(o.custRelationName)})` : ''}</p>` : ''}
            ${cleanPhone ? `
            <div class="flex gap-2 mt-2.5 flex-wrap">
              <a href="https://wa.me/65${cleanPhone}" target="_blank" rel="noopener" class="bg-green-600 hover:bg-green-700 text-white w-9 h-9 rounded-lg flex items-center justify-center transition-colors shadow-sm" title="WhatsApp"><i class="fab fa-whatsapp text-base"></i></a>
              <a href="tel:+65${cleanPhone}" class="bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-200 w-9 h-9 rounded-lg flex items-center justify-center transition-colors shadow-sm" title="Call"><i class="fas fa-phone-alt text-base"></i></a>
            </div>` : ''}
          </div>
          <div class="flex sm:flex-col justify-between sm:justify-start items-center sm:items-end gap-2 pt-1 sm:pt-0 border-t sm:border-t-0 border-gray-200 dark:border-gray-800 sm:shrink-0">
            <p class="font-bold text-blue-600 text-lg sm:text-xl">$${Number(o.total || 0).toFixed(2)}</p>
            <label class="payment-badge inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-all shadow-sm ${o.paymentConfirmed ? 'bg-emerald-100 text-emerald-900 border-emerald-400 dark:bg-emerald-950/80 dark:text-emerald-200 dark:border-emerald-600 ring-1 ring-emerald-400/30' : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-700/60 dark:hover:bg-amber-950/60'}">
              <input type="checkbox" class="payment-cb w-4 h-4 shrink-0 rounded text-emerald-600 accent-emerald-600 focus:ring-emerald-500 cursor-pointer" data-sid="${safeStoreId}" data-oid="${safeOrderId}" ${o.paymentConfirmed ? 'checked' : ''} onchange="updateOrdPaymentStatus(this.dataset.sid, this.dataset.oid, this.checked, this)">
              <span class="select-none font-bold">PAYMENT</span>
            </label>
          </div>
        </div>
        <ul class="text-xs text-gray-700 dark:text-gray-300 my-2.5 list-disc pl-4 space-y-1 bg-white/60 dark:bg-black/20 p-2 rounded-lg border border-gray-200 dark:border-gray-800 break-words">
          ${(o.items || []).map((i) => `<li class="break-words">${i.qty}x ${escapeHTML(i.name)}</li>`).join('')}
        </ul>
        <div class="remark-section my-2.5">${renderOrderRemarkContent(storeId, o.orderId, o.remarks || '')}</div>
        <div class="flex flex-col gap-2.5 mt-3 pt-2 border-t border-gray-200 dark:border-gray-800">
          <div class="flex items-center">
            <label class="collected-badge inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-all shadow-sm ${o.status === 'Collected' ? 'bg-emerald-100 text-emerald-900 border-emerald-400 dark:bg-emerald-950/80 dark:text-emerald-200 dark:border-emerald-600 ring-1 ring-emerald-400/30' : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-700/60 dark:hover:bg-amber-950/60'}">
              <input type="checkbox" class="collected-cb w-4 h-4 shrink-0 rounded text-emerald-600 accent-emerald-600 focus:ring-emerald-500 cursor-pointer" data-sid="${safeStoreId}" data-oid="${safeOrderId}" ${o.status === 'Collected' ? 'checked' : ''} onchange="updateOrdCollectedStatus(this.dataset.sid, this.dataset.oid, this.checked, this)">
              <span class="select-none font-bold">Collected</span>
            </label>
          </div>
          <div>
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="flex items-center gap-2 flex-wrap receipt-controls">
                ${hasReceipt ? `
                  <a href="${escapeHTML(o.imageUrl)}" target="_blank" rel="noopener" class="text-xs text-blue-600 dark:text-blue-400 hover:underline font-bold flex items-center gap-1" title="View Payment Receipt"><i class="fas fa-file-invoice"></i> Receipt</a>
                ` : `
                  <span class="text-xs text-gray-500 italic"><i class="fas fa-times-circle mr-1"></i>No Receipt</span>
                `}
                <button type="button" data-sid="${safeStoreId}" data-oid="${safeOrderId}" onclick="adminOrderDocsModal(this.dataset.sid, this.dataset.oid)" class="manage-docs-btn inline-flex items-center gap-1 text-xs font-bold px-2 py-1 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-700 dark:bg-blue-950/50 dark:hover:bg-blue-900/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800 transition-colors" title="Replace Receipt or Add Documents">
                  <i class="fas fa-paperclip text-[10px]"></i>
                  <span>${hasReceipt ? 'Receipt / Docs' : 'Upload / Docs'}</span>
                  ${docs.length > 0 ? `<span class="px-1.5 py-0.2 rounded-full bg-blue-600 text-white text-[10px]">+${docs.length}</span>` : ''}
                </button>
              </div>
              <div class="flex items-center gap-3">
                <button type="button" data-sid="${safeStoreId}" data-oid="${safeOrderId}" onclick="adminResendEmail(this.dataset.sid, this.dataset.oid)" class="text-gray-400 hover:text-blue-500 transition-colors" title="Resend Email"><i class="fas fa-envelope text-sm"></i></button>
                <button type="button" data-sid="${safeStoreId}" data-oid="${safeOrderId}" onclick="adminEditOrderModal(this.dataset.sid, this.dataset.oid)" class="text-gray-400 hover:text-blue-500 transition-colors" title="Edit Order"><i class="fas fa-edit text-sm"></i></button>
                <button type="button" data-sid="${safeStoreId}" data-oid="${safeOrderId}" onclick="adminDeleteOrder(this.dataset.sid, this.dataset.oid)" class="text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 transition-colors" title="Delete Order"><i class="fas fa-trash text-sm"></i></button>
              </div>
            </div>
            ${docsChipsHtml}
          </div>
        </div>
      </div>
    `;
  }).join('');
}

export function debouncedFilterAdminOrders() {
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(filterAdminOrders, 150);
}

export function sortAndRenderAdminOrders(storeId) {
  const sortMode = document.getElementById('orderSort')?.value || 'newest';
  const sorted = State.ordersCache.slice();
  if (sortMode === 'oldest') sorted.sort((a, b) => new Date(a.date) - new Date(b.date));
  else if (sortMode === 'name') sorted.sort((a, b) => String(a.customer || '').localeCompare(String(b.customer || '')));
  else if (sortMode === 'amount') sorted.sort((a, b) => (b.total || 0) - (a.total || 0));
  else sorted.sort((a, b) => new Date(b.date) - new Date(a.date));

  const listEl = document.getElementById('ordersList');
  if (listEl) {
    const prevScroll = listEl.scrollTop;
    listEl.innerHTML = renderOrderList(sorted, storeId);
    listEl.scrollTop = prevScroll;
  }
  filterAdminOrders();
}

export function filterAdminOrders() {
  const term = (document.getElementById('orderSearch')?.value || '').toLowerCase();
  const filter = document.getElementById('orderFilter')?.value || 'all';
  const typeFilter = document.getElementById('orderTypeFilter')?.value || 'all';

  let visibleCount = 0;
  let visiblePaidAmt = 0;
  let visibleTotalAmt = 0;
  let visibleCollected = 0;
  const totalOrders = State.ordersCache.length;

  document.querySelectorAll('.order-card').forEach((card) => {
    const matchesSearch = (card.getAttribute('data-search') || '').includes(term);
    const status = card.getAttribute('data-status');
    const payment = card.getAttribute('data-payment');
    const receipt = card.getAttribute('data-receipt');
    const cType = card.getAttribute('data-type');
    const amount = parseFloat(card.getAttribute('data-total')) || 0;

    let matchesFilter = true;
    if (filter === 'collected' && status !== 'Collected') matchesFilter = false;
    if (filter === 'not_collected' && status === 'Collected') matchesFilter = false;
    if (filter === 'paid' && payment !== 'paid') matchesFilter = false;
    if (filter === 'unpaid' && payment !== 'unpaid') matchesFilter = false;
    if (filter === 'has_receipt' && receipt !== 'yes') matchesFilter = false;
    if (filter === 'no_receipt' && receipt !== 'no') matchesFilter = false;
    if (typeFilter !== 'all' && cType !== typeFilter) matchesFilter = false;

    const show = matchesSearch && matchesFilter;
    card.style.display = show ? 'block' : 'none';
    if (show) {
      visibleCount += 1;
      visibleTotalAmt += amount;
      if (payment === 'paid') visiblePaidAmt += amount;
      if (status === 'Collected') visibleCollected += 1;
    }
  });

  const counterEl = document.getElementById('ordersCounterText');
  if (counterEl) {
    counterEl.innerHTML = `Showing <strong>${visibleCount}</strong> of <strong>${totalOrders}</strong> orders &middot; Paid: <strong class="text-emerald-600 dark:text-emerald-400">$${visiblePaidAmt.toFixed(2)}</strong> / $${visibleTotalAmt.toFixed(2)} &middot; Collected: <strong>${visibleCollected}/${visibleCount}</strong>`;
  }
}

export function startEditRemark(storeId, orderId) {
  const card = findOrderCard(orderId);
  const container = card?.querySelector('.remark-section');
  if (!container) return;
  const order = State.ordersCache.find((o) => o.orderId === orderId);
  const currentRemark = (order && order.remarks) ? order.remarks : '';
  const safeStoreId = escapeHTML(storeId);
  const safeOrderId = escapeHTML(orderId);

  container.innerHTML = `
    <div class="bg-gray-100 dark:bg-gray-800/80 border border-gray-300 dark:border-gray-600 rounded-lg p-2.5 text-xs">
      <div class="flex items-center justify-between gap-2 mb-1.5">
        <span class="font-bold text-[11px] text-gray-700 dark:text-gray-300 flex items-center gap-1.5 uppercase tracking-wide">
          <i class="fas fa-sticky-note text-amber-500"></i> ${currentRemark ? 'Edit' : 'Add'} Remarks
        </span>
        <span class="text-[10px] text-gray-500 dark:text-gray-400 italic">Admin only</span>
      </div>
      <textarea class="remark-input w-full p-2 text-xs rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-black text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-300 break-words resize-y" rows="3" placeholder="Enter order remarks (visible only to admins)...">${escapeHTML(currentRemark)}</textarea>
      <div class="flex justify-end gap-2 mt-2">
        <button type="button" data-sid="${safeStoreId}" data-oid="${safeOrderId}" onclick="cancelEditRemark(this.dataset.sid, this.dataset.oid)" class="btn-cancel-remark px-3 py-1 rounded-lg text-xs font-semibold bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-300 transition-colors">Cancel</button>
        <button type="button" data-sid="${safeStoreId}" data-oid="${safeOrderId}" onclick="saveRemark(this.dataset.sid, this.dataset.oid)" class="btn-save-remark px-3 py-1 rounded-lg text-xs font-bold bg-gray-900 hover:bg-black text-white dark:bg-white dark:hover:bg-gray-200 dark:text-black transition-colors flex items-center gap-1.5"><i class="fas fa-check text-[10px]"></i> Save</button>
      </div>
    </div>
  `;
  const textarea = container.querySelector('.remark-input');
  if (textarea) {
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  }
}

export function cancelEditRemark(storeId, orderId) {
  const card = findOrderCard(orderId);
  const container = card?.querySelector('.remark-section');
  if (!container) return;
  const order = State.ordersCache.find((o) => o.orderId === orderId);
  container.innerHTML = renderOrderRemarkContent(storeId, orderId, order ? order.remarks : '');
}

export async function saveRemark(storeId, orderId) {
  const card = findOrderCard(orderId);
  const container = card?.querySelector('.remark-section');
  const input = container?.querySelector('.remark-input');
  if (!input) return;

  const newRemarks = input.value.trim();
  const order = State.ordersCache.find((o) => o.orderId === orderId);
  const oldRemarks = (order && order.remarks) ? order.remarks.trim() : '';

  if (newRemarks === oldRemarks) {
    cancelEditRemark(storeId, orderId);
    return;
  }

  const saveBtn = container.querySelector('.btn-save-remark');
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.innerHTML = '<i class="fas fa-spinner fa-spin text-[10px]"></i> Saving...';
  }
  input.disabled = true;

  try {
    await apiCall('ADMIN_UPDATE_ORDER_REMARKS', { eventId: storeId, orderId, remarks: newRemarks }, true);
    if (order) order.remarks = newRemarks;
    container.innerHTML = renderOrderRemarkContent(storeId, orderId, newRemarks);
    if (card && order) {
      card.setAttribute('data-search', `${order.customer || ''} ${order.contact || ''} ${order.orderId || ''} ${newRemarks} ${order.custRelationName || ''}`.toLowerCase());
    }
  } catch (err) {
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.innerHTML = '<i class="fas fa-check text-[10px]"></i> Save';
    }
    input.disabled = false;
  }
}

export async function deleteRemark(storeId, orderId) {
  if (!await customConfirm('Are you sure you want to delete the remarks for this order?')) return;
  const card = findOrderCard(orderId);
  const container = card?.querySelector('.remark-section');
  await apiCall('ADMIN_UPDATE_ORDER_REMARKS', { eventId: storeId, orderId, remarks: '' }, true);
  const order = State.ordersCache.find((o) => o.orderId === orderId);
  if (order) order.remarks = '';
  if (container) container.innerHTML = renderOrderRemarkContent(storeId, orderId, '');
  if (card && order) {
    card.setAttribute('data-search', `${order.customer || ''} ${order.contact || ''} ${order.orderId || ''} ${order.custRelationName || ''}`.toLowerCase());
  }
}

export async function updateOrdPaymentStatus(eventId, orderId, isConfirmed, checkboxElem) {
  let sendEmail = false;
  if (isConfirmed) {
    const result = await paymentConfirmPrompt();
    if (!result.confirm) {
      if (checkboxElem) checkboxElem.checked = false;
      return;
    }
    sendEmail = result.sendEmail;
  }

  const card = findOrderCard(orderId);
  const badge = card?.querySelector('.payment-badge');
  updateBadgeStyles(badge, isConfirmed);

  try {
    const res = await apiCall('ADMIN_UPDATE_ORDER_PAYMENT', { eventId, orderId, isConfirmed, sendEmail }, !sendEmail);
    if (isConfirmed) {
      const next = getPendingOrders().filter((p) => p.orderId !== orderId);
      savePendingOrders(next);
    }
    const order = State.ordersCache.find((o) => o.orderId === orderId);
    if (order) order.paymentConfirmed = isConfirmed;
    if (card) card.setAttribute('data-payment', isConfirmed ? 'paid' : 'unpaid');
    filterAdminOrders();
    refreshSummaryPanel(eventId);

    if (sendEmail) {
      if (res && res.emailStatus === 'Sent') {
        showToast(`Payment confirmed & email sent${res.recipient ? ` to ${res.recipient}` : ''}`, 'success');
      } else {
        customAlert(`Payment was marked confirmed, but the email could not be sent:\n${res?.emailStatus || 'Unknown error'}`);
      }
    }
  } catch {
    if (checkboxElem) checkboxElem.checked = !isConfirmed;
    updateBadgeStyles(badge, !isConfirmed);
  }
}

export async function updateOrdCollectedStatus(eventId, orderId, isChecked, checkboxElem) {
  const status = isChecked ? 'Collected' : 'Not Collected';
  const card = findOrderCard(orderId);
  const badge = card?.querySelector('.collected-badge');
  updateBadgeStyles(badge, isChecked);

  try {
    await apiCall('ADMIN_UPDATE_ORDER', { eventId, orderId, status }, true);
    const order = State.ordersCache.find((o) => o.orderId === orderId);
    if (order) order.status = status;
    if (card) card.setAttribute('data-status', status);
    filterAdminOrders();
  } catch {
    if (checkboxElem) checkboxElem.checked = !isChecked;
    updateBadgeStyles(badge, !isChecked);
  }
}

export async function handleAdminReceiptUpload(event, eventId, orderId, customerName) {
  const file = event.target.files[0];
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    customAlert('Image too large. Max 5MB.');
    return;
  }

  showLoading(true, 'Uploading receipt...');
  try {
    const compressed = await compressImage(file, 1000);
    const res = await apiCall('ADMIN_UPDATE_RECEIPT', {
      eventId,
      orderId,
      customerName,
      paymentProofBase64: compressed.base64,
      mimeType: compressed.mimeType,
      remove: false
    }, true);

    const order = State.ordersCache.find((o) => o.orderId === orderId);
    if (order) order.imageUrl = res.imageUrl;

    sortAndRenderAdminOrders(eventId);
    showToast('Receipt uploaded', 'success');
  } catch (e) {
    customAlert(e.message);
  } finally {
    showLoading(false);
  }
}

export async function adminDeleteReceipt(eventId, orderId) {
  if (!await customConfirm('Are you sure you want to remove the payment receipt for this order?')) return false;
  showLoading(true, 'Removing receipt...');
  try {
    await apiCall('ADMIN_UPDATE_RECEIPT', { eventId, orderId, remove: true }, true);
    const order = State.ordersCache.find((o) => o.orderId === orderId);
    if (order) order.imageUrl = 'No Image';
    sortAndRenderAdminOrders(eventId);
    showToast('Receipt removed', 'info');
    return true;
  } finally {
    showLoading(false);
  }
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Failed to read file: ${file.name}`));
    reader.onload = (e) => resolve(e.target.result);
    reader.readAsDataURL(file);
  });
}

export function adminOrderDocsModal(eventId, orderId) {
  const order = State.ordersCache.find((o) => o.orderId === orderId);
  if (!order) return;

  document.getElementById('orderDocsModal')?.remove();

  const div = document.createElement('div');
  div.id = 'orderDocsModal';
  div.className = 'fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4';

  const renderModalBody = () => {
    const liveOrder = State.ordersCache.find((o) => o.orderId === orderId) || order;
    const hasReceipt = Boolean(liveOrder.imageUrl && liveOrder.imageUrl !== 'No Image');
    const docs = Array.isArray(liveOrder.documents) ? liveOrder.documents : [];

    div.innerHTML = `
      <div class="bg-white dark:bg-gray-900 text-gray-900 dark:text-white p-6 rounded-2xl shadow-2xl max-w-lg w-full border border-gray-200 dark:border-gray-800 max-h-[90vh] overflow-y-auto">
        <div class="flex items-start justify-between gap-3 mb-4">
          <div class="min-w-0">
            <h3 class="text-lg font-bold flex items-center gap-2"><i class="fas fa-paperclip text-blue-600"></i> Receipt &amp; Order Documents</h3>
            <p class="text-xs text-gray-500 dark:text-gray-400 break-all mt-0.5">${escapeHTML(liveOrder.customer)} &middot; <span class="font-mono">${escapeHTML(liveOrder.orderId)}</span></p>
          </div>
          <button type="button" id="odm-close" class="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 text-xl leading-none px-1">&times;</button>
        </div>

        <!-- Section 1: Primary Payment Receipt -->
        <div class="p-4 rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 mb-4">
          <div class="flex items-center justify-between gap-2 mb-2.5">
            <h4 class="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
              <i class="fas fa-file-invoice text-blue-600 dark:text-blue-400"></i> Payment Receipt
            </h4>
            <span class="text-[11px] font-bold px-2 py-0.5 rounded-full ${hasReceipt ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300' : 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-300'}">${hasReceipt ? 'Uploaded' : 'None'}</span>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            ${hasReceipt ? `
              <a href="${escapeHTML(liveOrder.imageUrl)}" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white transition-colors"><i class="fas fa-external-link-alt text-[10px]"></i> View Receipt</a>
              <button type="button" id="odm-replace-receipt-btn" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-100 hover:bg-amber-200 text-amber-900 dark:bg-amber-950/60 dark:hover:bg-amber-900/70 dark:text-amber-200 border border-amber-300 dark:border-amber-700 transition-colors"><i class="fas fa-sync-alt text-[10px]"></i> Replace Receipt</button>
              <button type="button" id="odm-remove-receipt-btn" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-red-100 hover:bg-red-200 text-red-700 dark:bg-red-950/50 dark:hover:bg-red-900/60 dark:text-red-300 transition-colors"><i class="fas fa-trash-alt text-[10px]"></i> Remove</button>
            ` : `
              <button type="button" id="odm-replace-receipt-btn" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white transition-colors"><i class="fas fa-upload text-[10px]"></i> Upload Payment Receipt</button>
            `}
            <input type="file" id="odm-receipt-input" accept="image/*" class="hidden">
          </div>
        </div>

        <!-- Section 2: Additional Documents & Communications -->
        <div class="p-4 rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60">
          <div class="flex items-center justify-between gap-2 mb-3">
            <h4 class="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
              <i class="fas fa-folder-open text-indigo-600 dark:text-indigo-400"></i> Additional Documents &amp; Images (${docs.length})
            </h4>
          </div>

          <div class="space-y-2 mb-4" id="odm-docs-list">
            ${docs.length === 0
              ? '<p class="text-xs text-gray-500 dark:text-gray-400 italic">No additional documents attached yet. Add WhatsApp screenshots, transfer slips, or PDFs below.</p>'
              : docs.map((d) => {
                  const isPdf = (d.mimeType || '').includes('pdf');
                  const isImg = (d.mimeType || '').startsWith('image/');
                  const icon = isPdf ? 'fa-file-pdf text-red-500' : (isImg ? 'fa-image text-indigo-500' : 'fa-file-alt text-gray-500');
                  const dateStr = d.uploadedAt ? new Date(d.uploadedAt).toLocaleString() : '';
                  return `
                    <div class="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700">
                      <div class="flex items-center gap-2.5 min-w-0 flex-1">
                        <i class="fas ${icon} text-base shrink-0"></i>
                        <div class="min-w-0">
                          <p class="text-xs font-bold text-gray-900 dark:text-gray-100 truncate">${escapeHTML(d.name || d.fileName || 'Document')}</p>
                          ${dateStr ? `<p class="text-[10px] text-gray-500 dark:text-gray-400">${escapeHTML(dateStr)}</p>` : ''}
                        </div>
                      </div>
                      <div class="flex items-center gap-2 shrink-0">
                        <a href="${escapeHTML(d.url)}" target="_blank" rel="noopener" class="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline px-2 py-1">View</a>
                        <button type="button" data-doc-id="${escapeHTML(d.id)}" data-doc-name="${escapeHTML(d.name || d.fileName || 'Document')}" class="odm-del-doc text-xs font-bold text-red-500 hover:text-red-700 p-1" title="Remove Document"><i class="fas fa-trash-alt"></i></button>
                      </div>
                    </div>
                  `;
                }).join('')
            }
          </div>

          <form id="odm-add-doc-form" class="space-y-2.5 pt-3 border-t border-gray-300 dark:border-gray-700">
            <p class="text-xs font-bold text-gray-800 dark:text-gray-200">Add Document / Communication Screenshot</p>
            <input type="text" id="odm-doc-label" placeholder="Optional label (e.g. WhatsApp chat, 2nd transfer slip)" class="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-xs bg-white dark:bg-black text-gray-900 dark:text-white">
            <div class="relative">
              <label id="odm-doc-file-label" for="odm-doc-files" class="block w-full text-center p-2.5 border border-dashed border-gray-400 dark:border-gray-600 rounded-lg cursor-pointer text-xs bg-white dark:bg-gray-900 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors">Choose Image(s) or Document(s) (JPG, PNG, PDF, DOC...)</label>
              <input type="file" id="odm-doc-files" multiple accept="image/*,.pdf,.doc,.docx,.txt,.csv,.xls,.xlsx" class="absolute inset-0 w-full h-full opacity-0 cursor-pointer">
            </div>
            <button type="submit" id="odm-add-doc-btn" class="w-full bg-indigo-600 hover:bg-indigo-700 text-white py-2 rounded-lg text-xs font-bold transition-colors flex items-center justify-center gap-1.5">
              <i class="fas fa-plus"></i> Add Document(s) to Order
            </button>
          </form>
        </div>

        <div class="flex justify-end mt-4">
          <button type="button" id="odm-done" class="px-5 py-2 rounded-lg text-xs font-bold bg-gray-900 hover:bg-black text-white dark:bg-white dark:hover:bg-gray-200 dark:text-black">Done</button>
        </div>
      </div>
    `;

    div.querySelector('#odm-close').onclick = () => div.remove();
    div.querySelector('#odm-done').onclick = () => div.remove();

    const receiptInput = div.querySelector('#odm-receipt-input');
    const replaceBtn = div.querySelector('#odm-replace-receipt-btn');
    if (replaceBtn && receiptInput) {
      replaceBtn.onclick = async () => {
        if (hasReceipt) {
          const ok = await customConfirm('Replace the existing payment receipt with a new image?', {
            title: 'Replace Payment Receipt',
            confirmText: 'Choose New Image',
            confirmTone: 'primary'
          });
          if (!ok) return;
        }
        receiptInput.click();
      };
      receiptInput.onchange = async (ev) => {
        await handleAdminReceiptUpload(ev, eventId, orderId, liveOrder.customer || '');
        renderModalBody();
      };
    }

    const removeReceiptBtn = div.querySelector('#odm-remove-receipt-btn');
    if (removeReceiptBtn) {
      removeReceiptBtn.onclick = async () => {
        const removed = await adminDeleteReceipt(eventId, orderId);
        if (removed) renderModalBody();
      };
    }

    div.querySelectorAll('.odm-del-doc').forEach((btn) => {
      btn.onclick = async () => {
        const docId = btn.dataset.docId;
        const docName = btn.dataset.docName;
        if (!await customConfirm(`Remove document "${docName}" from this order?`)) return;
        showLoading(true, 'Removing document...');
        try {
          const res = await apiCall('ADMIN_DELETE_ORDER_DOCUMENT', { eventId, orderId, docId }, true);
          const o = State.ordersCache.find((x) => x.orderId === orderId);
          if (o) o.documents = res.documents || [];
          sortAndRenderAdminOrders(eventId);
          showToast('Document removed', 'info');
          renderModalBody();
        } finally {
          showLoading(false);
        }
      };
    });

    const filesInput = div.querySelector('#odm-doc-files');
    const filesLabel = div.querySelector('#odm-doc-file-label');
    if (filesInput && filesLabel) {
      filesInput.onchange = () => {
        if (!filesInput.files || filesInput.files.length === 0) {
          filesLabel.textContent = 'Choose Image(s) or Document(s) (JPG, PNG, PDF, DOC...)';
        } else if (filesInput.files.length === 1) {
          filesLabel.textContent = filesInput.files[0].name;
        } else {
          filesLabel.textContent = `${filesInput.files.length} files selected`;
        }
      };
    }

    const addForm = div.querySelector('#odm-add-doc-form');
    if (addForm) {
      addForm.onsubmit = async (ev) => {
        ev.preventDefault();
        const files = Array.from(filesInput?.files || []);
        if (files.length === 0) {
          customAlert('Please choose at least one image or document to add.');
          return;
        }
        const customLabel = (div.querySelector('#odm-doc-label')?.value || '').trim();
        for (const f of files) {
          if (f.size > 10 * 1024 * 1024) {
            customAlert(`"${f.name}" is larger than 10MB. Please choose a smaller file.`);
            return;
          }
        }

        showLoading(true, `Uploading ${files.length} document${files.length > 1 ? 's' : ''}...`);
        try {
          for (let idx = 0; idx < files.length; idx++) {
            const file = files[idx];
            let fileBase64;
            let mimeType = file.type || 'application/octet-stream';
            if (mimeType.startsWith('image/')) {
              const compressed = await compressImage(file, 1400, true);
              fileBase64 = compressed.base64;
              mimeType = compressed.mimeType;
            } else {
              fileBase64 = await readFileAsDataUrl(file);
            }
            const label = customLabel
              ? (files.length > 1 ? `${customLabel} (${idx + 1})` : customLabel)
              : file.name;

            const res = await apiCall('ADMIN_ADD_ORDER_DOCUMENT', {
              eventId,
              orderId,
              customerName: liveOrder.customer || '',
              fileName: file.name,
              label,
              fileBase64,
              mimeType
            }, true);

            const o = State.ordersCache.find((x) => x.orderId === orderId);
            if (o) o.documents = res.documents || [];
          }
          sortAndRenderAdminOrders(eventId);
          showToast(`Added ${files.length} document${files.length > 1 ? 's' : ''}`, 'success');
          renderModalBody();
        } catch (err) {
          customAlert(err.message || 'Failed to upload document.');
        } finally {
          showLoading(false);
        }
      };
    }
  };

  renderModalBody();
  document.body.appendChild(div);
}

export async function adminDeleteOrder(eventId, orderId) {
  if (!await customConfirm('Are you sure you want to permanently delete this order? It will be moved to the "Deleted Orders" tab in your Google Sheet.')) return;
  await apiCall('ADMIN_DELETE_ORDER', { eventId, orderId });
  State.ordersCache = State.ordersCache.filter((x) => x.orderId !== orderId);
  const card = findOrderCard(orderId);
  if (card) {
    card.remove();
    if (State.ordersCache.length === 0) {
      document.getElementById('ordersList').innerHTML = '<p class="text-sm text-gray-700 dark:text-gray-400">No orders.</p>';
    }
  } else {
    sortAndRenderAdminOrders(eventId);
  }
  filterAdminOrders();
  refreshSummaryPanel(eventId);
  showToast('Order moved to Deleted Orders', 'info');
}

export async function adminResendEmail(eventId, orderId) {
  if (!await customConfirm('Resend confirmation email to this customer?')) return;
  const res = await apiCall('ADMIN_RESEND_EMAIL', { eventId, orderId });
  if (res && res.emailStatus === 'Sent') {
    customAlert('Email sent successfully!');
  } else {
    customAlert('Failed to send email: ' + (res?.emailStatus || 'Unknown error'));
  }
}

export function adminEditOrderModal(eventId, orderId) {
  const order = State.ordersCache.find((o) => o.orderId === orderId);
  if (!order) return;

  const allProductsMap = new Map();
  State.productsCache.forEach((p) => allProductsMap.set(p.name, { price: Number(p.price), name: p.name }));
  order.items.forEach((i) => {
    if (!allProductsMap.has(i.name)) allProductsMap.set(i.name, { price: Number(i.price), name: i.name });
  });
  const allProducts = Array.from(allProductsMap.values());

  const div = document.createElement('div');
  div.id = 'editOrderModal';
  div.className = 'fixed inset-0 z-[100] flex items-center justify-center bg-black/60';

  const productsHtml = allProducts.map((p) => {
    const existingItem = order.items.find((i) => i.name === p.name);
    const qty = existingItem ? existingItem.qty : 0;
    return `
      <div class="flex justify-between items-center py-2 border-b border-gray-200 dark:border-gray-800">
        <div class="flex flex-col">
          <span class="text-sm font-bold">${escapeHTML(p.name)}</span>
          <span class="text-xs text-gray-500 dark:text-gray-400">$${p.price.toFixed(2)}</span>
        </div>
        <div class="flex items-center gap-2">
          <button type="button" class="bg-gray-200 dark:bg-gray-800 rounded px-2 text-sm" onclick="this.nextElementSibling.value = Math.max(0, parseInt(this.nextElementSibling.value) - 1)">-</button>
          <input type="number" class="edit-qty-input w-12 text-center bg-gray-50 dark:bg-black border border-gray-300 dark:border-gray-700 rounded text-sm" data-name="${escapeHTML(p.name)}" data-price="${p.price}" value="${qty}" min="0">
          <button type="button" class="bg-gray-200 dark:bg-gray-800 rounded px-2 text-sm" onclick="this.previousElementSibling.value = parseInt(this.previousElementSibling.value) + 1">+</button>
        </div>
      </div>
    `;
  }).join('');

  div.innerHTML = `
    <div class="bg-white dark:bg-gray-900 text-gray-900 dark:text-white p-6 rounded-xl shadow-2xl max-w-2xl w-full mx-4 border border-gray-200 dark:border-gray-800 max-h-[90vh] overflow-y-auto relative">
      <h3 class="text-lg font-bold mb-4">Edit Order: ${escapeHTML(order.orderId)}</h3>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">Customer Name</label>
          <input type="text" id="edit-customer" value="${escapeHTML(order.customer)}" class="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black">
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">Contact (Phone)</label>
          <input type="text" id="edit-contact" value="${escapeHTML(order.contact)}" class="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black">
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">Email</label>
          <input type="email" id="edit-email" value="${escapeHTML(order.email || '')}" class="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black">
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">Customer Type</label>
          <select id="edit-custType" onchange="handleAdminEditCustType()" class="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black">
            <option value="">Select...</option>
            <option value="Volunteer" ${order.custType === 'Volunteer' ? 'selected' : ''}>Volunteer</option>
            <option value="Friend of Volunteer" ${order.custType === 'Friend of Volunteer' ? 'selected' : ''}>Friend of Volunteer</option>
            <option value="Caregiver" ${order.custType === 'Caregiver' ? 'selected' : ''}>Caregiver</option>
            <option value="Public" ${order.custType === 'Public' ? 'selected' : ''}>Public</option>
          </select>
        </div>
        <div id="edit-relationContainer" class="${(order.custType === 'Friend of Volunteer' || order.custType === 'Caregiver') ? '' : 'hidden'} md:col-span-2">
          <label id="edit-relationLabel" class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">${order.custType === 'Caregiver' ? "Trainee's Name" : "Volunteer's Name"}</label>
          <input type="text" id="edit-relation" value="${escapeHTML(order.custRelationName || '')}" class="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black">
        </div>
        <div class="mt-4 md:col-span-2">
          <label class="block text-sm font-bold mb-2 border-b pb-1 dark:border-gray-800">Order Items</label>
          <div class="max-h-60 overflow-y-auto">${productsHtml}</div>
        </div>
      </div>
      <div class="flex justify-end gap-3 mt-6">
        <button type="button" id="edit-order-cancel" class="flex-1 bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300 px-4 py-2 rounded-lg text-sm font-bold">Cancel</button>
        <button type="button" id="edit-order-save" class="flex-1 bg-gray-900 text-white dark:bg-white dark:text-black px-4 py-2 rounded-lg text-sm font-bold">Save Changes</button>
      </div>
    </div>
  `;
  document.body.appendChild(div);
  div.querySelector('#edit-order-cancel').onclick = () => div.remove();
  div.querySelector('#edit-order-save').onclick = () => submitAdminEditOrder(eventId, orderId);
}

export function handleAdminEditCustType() {
  const val = document.getElementById('edit-custType')?.value;
  const container = document.getElementById('edit-relationContainer');
  const label = document.getElementById('edit-relationLabel');
  if (!container || !label) return;
  if (val === 'Friend of Volunteer') {
    container.classList.remove('hidden');
    label.innerText = "Volunteer's Name";
  } else if (val === 'Caregiver') {
    container.classList.remove('hidden');
    label.innerText = "Trainee's Name";
  } else {
    container.classList.add('hidden');
    document.getElementById('edit-relation').value = '';
  }
}

export async function submitAdminEditOrder(eventId, orderId) {
  const customer = document.getElementById('edit-customer').value.trim();
  const contact = document.getElementById('edit-contact').value.trim();
  const email = document.getElementById('edit-email').value.trim();
  const custType = document.getElementById('edit-custType').value;
  const custRelationName = document.getElementById('edit-relation').value.trim();

  if (!customer || !contact) {
    customAlert('Name and Contact are required.');
    return;
  }

  const items = [];
  let total = 0;
  document.querySelectorAll('.edit-qty-input').forEach((input) => {
    const qty = parseInt(input.value, 10) || 0;
    if (qty > 0) {
      const name = input.getAttribute('data-name');
      const price = parseFloat(input.getAttribute('data-price'));
      const itemTotal = Math.round(price * qty * 100) / 100;
      items.push({ name, price, qty, total: itemTotal });
      total += itemTotal;
    }
  });

  if (items.length === 0) {
    customAlert('Order must have at least one item.');
    return;
  }

  const order = State.ordersCache.find((o) => o.orderId === orderId);
  const isPaid = Boolean(order && order.paymentConfirmed);

  let sendEmailType = 'UPDATE';
  if (email && email.includes('@')) {
    const result = await editConfirmPrompt(isPaid);
    if (!result.proceed) return;
    sendEmailType = result.type;
  }

  const updatedData = { customer, contact, email, custType, custRelationName, items, total, sendEmailType };
  document.getElementById('editOrderModal')?.remove();

  showLoading(true, 'Updating order...');
  try {
    const res = await apiCall('ADMIN_EDIT_ORDER', { eventId, orderId, updatedData }, true);
    if (order) {
      order.customer = customer;
      order.contact = contact;
      order.email = email;
      order.custType = custType;
      order.custRelationName = custRelationName;
      order.items = items;
      order.total = total;
    }
    sortAndRenderAdminOrders(eventId);
    refreshSummaryPanel(eventId);
    if (sendEmailType !== 'NONE' && res && res.emailStatus && res.emailStatus !== 'Sent') {
      customAlert(`Order updated, but email was not sent:\n${res.emailStatus}`);
    } else {
      customAlert('Order updated successfully!');
    }
  } finally {
    showLoading(false);
  }
}

export function renderAdminSummary(orders, products, storeId) {
  if (!orders || orders.length === 0) return '<p class="text-sm text-gray-700 dark:text-gray-400">No orders yet.</p>';

  let totalRevenue = 0;
  let totalPaymentMade = 0;
  const itemStats = {};

  orders.forEach((o) => {
    totalRevenue += Number(o.total || 0);
    if (o.paymentConfirmed) totalPaymentMade += Number(o.total || 0);
    (o.items || []).forEach((item) => {
      if (!itemStats[item.name]) itemStats[item.name] = { qty: 0, revenue: 0 };
      itemStats[item.name].qty += Number(item.qty || 0);
      itemStats[item.name].revenue += Number(item.total || 0);
    });
  });

  let topSelling = { name: '-', qty: 0 };
  Object.keys(itemStats).forEach((name) => {
    if (itemStats[name].qty > topSelling.qty) {
      topSelling = { name, qty: itemStats[name].qty };
    }
  });

  const safeStoreId = escapeHTML(storeId);
  const breakdownHtml = `
    <table class="w-full text-left border-collapse">
      <thead>
        <tr class="border-b border-gray-300 dark:border-gray-700">
          <th class="p-3 text-xs uppercase text-gray-700 dark:text-gray-300 font-bold">Item</th>
          <th class="p-3 text-xs uppercase text-gray-700 dark:text-gray-300 font-bold text-right">Price</th>
          <th class="p-3 text-xs uppercase text-gray-700 dark:text-gray-300 font-bold text-right">Sold</th>
          <th class="p-3 text-xs uppercase text-gray-700 dark:text-gray-300 font-bold text-right">Revenue</th>
        </tr>
      </thead>
      <tbody>
        ${Object.keys(itemStats).map((name) => {
          const price = itemStats[name].qty ? (itemStats[name].revenue / itemStats[name].qty).toFixed(2) : '0.00';
          return `
            <tr class="border-b border-gray-200 dark:border-gray-800 last:border-0 hover:bg-gray-50 dark:hover:bg-gray-800/50">
              <td class="p-3 text-sm font-semibold text-gray-900 dark:text-gray-100 break-words whitespace-normal">${escapeHTML(name)}</td>
              <td class="p-3 text-sm text-gray-700 dark:text-gray-400 text-right">$${price}</td>
              <td class="p-3 text-sm font-bold text-gray-900 dark:text-gray-100 text-right">${itemStats[name].qty}</td>
              <td class="p-3 text-sm font-bold text-green-700 dark:text-green-400 text-right">$${itemStats[name].revenue.toFixed(2)}</td>
            </tr>
          `;
        }).join('')}
      </tbody>
    </table>
  `;

  return `
    <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
      <div class="bg-gray-50 dark:bg-[#1a1a1a] p-4 rounded-xl border border-gray-400 dark:border-gray-800">
        <p class="text-xs text-gray-500 dark:text-gray-400 uppercase font-bold mb-1 flex items-center justify-between">Expected Revenue <i class="fas fa-money-bill-wave"></i></p>
        <p class="text-2xl font-bold text-gray-900 dark:text-gray-100">$${totalRevenue.toFixed(2)}</p>
      </div>
      <div class="bg-gray-50 dark:bg-[#1a1a1a] p-4 rounded-xl border border-gray-400 dark:border-gray-800">
        <p class="text-xs text-gray-500 dark:text-gray-400 uppercase font-bold mb-1 flex items-center justify-between">Payment Made <i class="fas fa-check-circle"></i></p>
        <p class="text-2xl font-bold text-emerald-600 dark:text-emerald-500">$${totalPaymentMade.toFixed(2)}</p>
      </div>
      <div class="bg-gray-50 dark:bg-[#1a1a1a] p-4 rounded-xl border border-gray-400 dark:border-gray-800">
        <p class="text-xs text-gray-500 dark:text-gray-400 uppercase font-bold mb-1 flex items-center justify-between">Total Orders <i class="fas fa-shopping-bag"></i></p>
        <p class="text-2xl font-bold text-blue-600 dark:text-blue-500">${orders.length}</p>
      </div>
      <div class="bg-gray-50 dark:bg-[#1a1a1a] p-4 rounded-xl border border-gray-400 dark:border-gray-800">
        <p class="text-xs text-gray-500 dark:text-gray-400 uppercase font-bold mb-1 flex items-center justify-between">Top Selling Item <i class="fas fa-star text-amber-500"></i></p>
        <p class="text-lg font-bold text-gray-900 dark:text-gray-100 break-words">${escapeHTML(topSelling.name)}</p>
        <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">${topSelling.qty} units</p>
      </div>
    </div>

    <div class="flex flex-col sm:flex-row sm:items-center justify-between mb-3 gap-3">
      <div class="flex flex-wrap items-center gap-3 w-full sm:w-auto justify-between sm:justify-start">
        <h4 class="font-bold text-sm text-gray-900 dark:text-gray-100">Item Breakdown</h4>
        <div class="flex items-center gap-2">
          <button id="exportVendorBtn" data-sid="${safeStoreId}" onclick="adminExportVendorOrder(this.dataset.sid)" class="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold py-1.5 px-3 rounded-lg shadow-sm transition-colors flex items-center gap-1.5"><i class="fas fa-file-export"></i> Export</button>
          <a id="viewExportLink" href="#" target="_blank" rel="noopener" class="hidden text-xs text-blue-600 dark:text-blue-400 font-bold hover:underline flex items-center gap-1"><i class="fas fa-external-link-alt"></i> View Sheet</a>
        </div>
      </div>
      <button data-sid="${safeStoreId}" onclick="adminOpenVendorFolder(this.dataset.sid)" class="w-full sm:w-auto bg-gray-200 hover:bg-gray-300 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 text-xs font-bold py-1.5 px-3 rounded-lg shadow-sm transition-colors flex justify-center items-center gap-1.5"><i class="fas fa-folder-open"></i> Open Vendor Folder</button>
    </div>
    <div class="bg-white dark:bg-[#111] rounded-xl border border-gray-400 dark:border-gray-800 overflow-x-auto">
      ${breakdownHtml}
    </div>
  `;
}

export async function adminExportVendorOrder(eventId) {
  const btn = document.getElementById('exportVendorBtn');
  const link = document.getElementById('viewExportLink');
  if (btn) {
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Exporting...';
    btn.disabled = true;
  }

  try {
    const unpaidOrders = State.ordersCache.filter((o) => !o.paymentConfirmed);
    let excludeOrders = [];
    if (unpaidOrders.length > 0) {
      const includedUnpaid = await exportConfirmPrompt(unpaidOrders);
      if (includedUnpaid === null) return;
      excludeOrders = unpaidOrders.filter((o) => !includedUnpaid.includes(o.orderId)).map((o) => o.orderId);
    }

    const itemStats = {};
    State.ordersCache.forEach((o) => {
      if (excludeOrders.includes(o.orderId)) return;
      o.items.forEach((item) => {
        if (!itemStats[item.name]) itemStats[item.name] = { qty: 0, revenue: 0 };
        itemStats[item.name].qty += item.qty;
        itemStats[item.name].revenue += item.total;
      });
    });

    const statsArray = Object.keys(itemStats).map((name) => ({
      name,
      price: itemStats[name].revenue / itemStats[name].qty,
      qty: itemStats[name].qty,
      revenue: itemStats[name].revenue
    }));

    const store = State.masterConfig.stores.find((s) => s.id === eventId);
    const res = await apiCall('ADMIN_EXPORT_VENDOR_ORDER', { eventId, eventName: store.name, itemStats: statsArray }, true);

    if (link) {
      link.href = res.sheetUrl;
      link.classList.remove('hidden');
    }
    customAlert('Export successful!');
  } catch (e) {
    console.error(e);
    customAlert('Export failed.');
  } finally {
    if (btn) {
      btn.innerHTML = '<i class="fas fa-file-export"></i> Export';
      btn.disabled = false;
    }
  }
}

export async function adminOpenVendorFolder(eventId) {
  try {
    const res = await apiCall('ADMIN_GET_VENDOR_FOLDER', { eventId }, true);
    window.open(res.folderUrl, '_blank');
  } catch (e) {
    customAlert('Failed to open folder.');
  }
}

export function exportCollectionCsv(storeId) {
  const store = State.masterConfig?.stores?.find((s) => s.id === storeId);
  const escCsv = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const headers = ['Order ID', 'Customer', 'Contact', 'Type', 'Relation', 'Items', 'Total', 'Paid', 'Status', 'Remarks'];
  const rows = [headers];
  State.ordersCache.forEach((o) => {
    rows.push([
      o.orderId,
      o.customer,
      o.contact,
      o.custType || '',
      o.custRelationName || '',
      (o.items || []).map((i) => `${i.qty}x ${i.name}`).join('; '),
      Number(o.total || 0).toFixed(2),
      o.paymentConfirmed ? 'YES' : 'NO',
      o.status || 'Pending',
      o.remarks || ''
    ]);
  });
  const csv = rows.map((r) => r.map(escCsv).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(store?.name || 'Orders').replace(/[^a-z0-9_-]/gi, '_')}_Collection_Checklist.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('Collection CSV downloaded', 'success');
}

export function printCollectionChecklist(storeId) {
  const store = State.masterConfig?.stores?.find((s) => s.id === storeId);
  const win = window.open('', '_blank', 'width=960,height=720');
  if (!win) {
    customAlert('Pop-up blocked. Please allow pop-ups to print the checklist.');
    return;
  }
  const rowsHtml = State.ordersCache.map((o) => `
    <tr>
      <td style="text-align:center;">&#9744;</td>
      <td><strong>${escapeHTML(o.customer)}</strong><br><small>${escapeHTML(o.orderId)}</small></td>
      <td>${escapeHTML(o.contact || '')}</td>
      <td>${escapeHTML(o.custType || '')}${o.custRelationName ? ` (${escapeHTML(o.custRelationName)})` : ''}</td>
      <td>${(o.items || []).map((i) => `${i.qty}x ${escapeHTML(i.name)}`).join('<br>')}</td>
      <td style="text-align:right;">$${Number(o.total || 0).toFixed(2)}</td>
      <td style="text-align:center;font-weight:bold;color:${o.paymentConfirmed ? '#15803d' : '#b45309'};">${o.paymentConfirmed ? 'PAID' : 'UNPAID'}</td>
      <td>${escapeHTML(o.remarks || '')}</td>
    </tr>
  `).join('');

  win.document.write(`<!DOCTYPE html><html><head><title>${escapeHTML(store?.name || 'Orders')} — Collection Checklist</title>
    <style>body{font-family:system-ui,sans-serif;padding:20px;color:#111}table{width:100%;border-collapse:collapse;font-size:12px}th,td{border:1px solid #cbd5e1;padding:6px 8px;vertical-align:top}th{background:#f1f5f9;text-align:left}</style>
    </head><body>
    <h2>${escapeHTML(store?.name || 'Fundraising Hub')} — Collection Checklist (${State.ordersCache.length} orders)</h2>
    <table><thead><tr><th>Done</th><th>Customer / Ref</th><th>Phone</th><th>Type</th><th>Items</th><th>Total</th><th>Payment</th><th>Remarks</th></tr></thead>
    <tbody>${rowsHtml}</tbody></table>
    <script>window.onload=function(){window.print();}</script>
    </body></html>`);
  win.document.close();
}

// Live WebSocket delta applier for Admin Orders tab (preserves scrollTop & active inputs)
export async function applyRemoteOrdersDelta(delta) {
  if (State.currentView !== 'admin_manage_store' || State.currentStoreId !== delta.eventId) return false;

  if (delta.kind === 'patch' && delta.orderId && delta.patch) {
    const order = State.ordersCache.find((o) => o.orderId === delta.orderId);
    if (order) Object.assign(order, delta.patch);

    const card = findOrderCard(delta.orderId);
    if (card) {
      if (delta.patch.paymentConfirmed !== undefined) {
        const cb = card.querySelector('.payment-cb');
        if (cb) cb.checked = Boolean(delta.patch.paymentConfirmed);
        updateBadgeStyles(card.querySelector('.payment-badge'), Boolean(delta.patch.paymentConfirmed));
        card.setAttribute('data-payment', delta.patch.paymentConfirmed ? 'paid' : 'unpaid');
      }
      if (delta.patch.status !== undefined) {
        const isCol = delta.patch.status === 'Collected';
        const cb = card.querySelector('.collected-cb');
        if (cb) cb.checked = isCol;
        updateBadgeStyles(card.querySelector('.collected-badge'), isCol);
        card.setAttribute('data-status', delta.patch.status);
      }
      if (delta.patch.remarks !== undefined) {
        const activeInput = card.querySelector('.remark-input');
        if (!activeInput) {
          const sec = card.querySelector('.remark-section');
          if (sec) sec.innerHTML = renderOrderRemarkContent(delta.eventId, delta.orderId, delta.patch.remarks);
        }
      }
      if (delta.patch.imageUrl !== undefined || delta.patch.documents !== undefined) {
        sortAndRenderAdminOrders(delta.eventId);
      }
    }
    filterAdminOrders();
    refreshSummaryPanel(delta.eventId);
    showToast('Orders synced live', 'info');
    return true;
  }

  if (delta.kind === 'delete' && delta.orderId) {
    State.ordersCache = State.ordersCache.filter((o) => o.orderId !== delta.orderId);
    const card = findOrderCard(delta.orderId);
    if (card) card.remove();
    filterAdminOrders();
    refreshSummaryPanel(delta.eventId);
    showToast('An order was deleted by another session', 'info');
    return true;
  }

  if (delta.kind === 'reload') {
    // Defer destructive re-render if admin is currently typing inside an input/modal
    if (document.getElementById('editOrderModal') || document.querySelector('.remark-input')) {
      showToast('Orders updated remotely — click Refresh when done editing', 'info');
      return true;
    }
    try {
      const freshOrders = await apiCall('ADMIN_GET_ORDERS', { eventId: delta.eventId, forceRefresh: true, _silent: true }, true);
      State.ordersCache = freshOrders;
      sortAndRenderAdminOrders(delta.eventId);
      refreshSummaryPanel(delta.eventId);
      showToast('Orders synced live', 'info');
    } catch {}
    return true;
  }

  return false;
}
