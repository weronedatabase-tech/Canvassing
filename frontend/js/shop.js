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

export function openOrderLookupModal() {
  const existing = document.getElementById('orderLookupModal');
  if (existing) existing.remove();

  const div = document.createElement('div');
  div.id = 'orderLookupModal';
  div.className = 'fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4';
  div.innerHTML = `
    <div class="bg-white dark:bg-gray-900 text-gray-900 dark:text-white p-6 rounded-2xl shadow-2xl max-w-md w-full border border-gray-200 dark:border-gray-800 max-h-[90vh] overflow-y-auto">
      <div class="flex items-center justify-between mb-3">
        <h3 class="text-lg font-bold flex items-center gap-2"><i class="fas fa-search text-blue-600"></i> Track / Resume Order</h3>
        <button type="button" id="ol-close" class="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 text-lg leading-none">&times;</button>
      </div>
      <p class="text-xs text-gray-600 dark:text-gray-400 mb-4">Check your payment/collection status or resume uploading your PayNow receipt from any device.</p>
      <form id="orderLookupForm" class="space-y-3">
        <div>
          <label class="block text-xs font-bold uppercase text-gray-600 dark:text-gray-400 mb-1">Order ID</label>
          <input type="text" id="lookupOrderId" required placeholder="e.g. CNY002_CNY 2026 Goodies" class="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black focus:outline-none focus:ring-2 focus:ring-blue-500">
        </div>
        <div>
          <label class="block text-xs font-bold uppercase text-gray-600 dark:text-gray-400 mb-1">Email or Phone Number</label>
          <input type="text" id="lookupContactOrEmail" required placeholder="Email or 8-digit WhatsApp (or last 4 digits)" class="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black focus:outline-none focus:ring-2 focus:ring-blue-500">
        </div>
        <button type="submit" id="lookupSubmitBtn" class="w-full bg-gray-900 hover:bg-black text-white dark:bg-white dark:text-black dark:hover:bg-gray-200 py-2.5 rounded-lg font-bold text-sm transition-colors">Check Order Status</button>
      </form>
      <div id="orderLookupResult" class="mt-4"></div>
    </div>
  `;
  document.body.appendChild(div);
  div.querySelector('#ol-close').onclick = () => div.remove();

  div.querySelector('#orderLookupForm').onsubmit = async (e) => {
    e.preventDefault();
    const orderId = div.querySelector('#lookupOrderId').value.trim();
    const contactOrEmail = div.querySelector('#lookupContactOrEmail').value.trim();
    const resultBox = div.querySelector('#orderLookupResult');
    const btn = div.querySelector('#lookupSubmitBtn');
    btn.disabled = true;
    btn.textContent = 'Searching...';
    resultBox.innerHTML = '';

    try {
      const info = await apiCall('LOOKUP_ORDER', { orderId, contactOrEmail, _silent: true }, true);
      resultBox.innerHTML = `
        <div class="p-4 rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/70 space-y-2.5 text-sm">
          <div class="flex items-start justify-between gap-2">
            <div>
              <p class="font-bold text-gray-900 dark:text-white">${escapeHTML(info.storeName)}</p>
              <p class="text-xs font-mono text-gray-600 dark:text-gray-400 break-all">${escapeHTML(info.orderId)}</p>
            </div>
            <span class="font-bold text-blue-600 dark:text-blue-400">$${Number(info.total).toFixed(2)}</span>
          </div>
          <div class="flex flex-wrap gap-2 text-xs">
            <span class="px-2.5 py-1 rounded-full font-bold ${info.paymentConfirmed ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'}">
              ${info.paymentConfirmed ? 'Payment Confirmed' : (info.hasReceipt ? 'Receipt Uploaded (Verifying)' : 'Awaiting Payment Proof')}
            </span>
            <span class="px-2.5 py-1 rounded-full font-bold ${info.status === 'Collected' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-gray-200 text-gray-800 dark:bg-gray-700 dark:text-gray-200'}">
              ${escapeHTML(info.status || 'Pending')}
            </span>
          </div>
          <ul class="text-xs list-disc pl-4 space-y-0.5 text-gray-700 dark:text-gray-300">
            ${(info.items || []).map((i) => `<li>${i.qty}x ${escapeHTML(i.name)} ($${Number(i.total).toFixed(2)})</li>`).join('')}
          </ul>
          ${info.canUploadProof ? `
            <button type="button" id="ol-resume-pay" class="w-full mt-2 bg-green-600 hover:bg-green-700 text-white py-2 rounded-lg font-bold text-xs transition-colors">
              ${info.hasReceipt ? 'View PayNow QR / Replace Receipt' : 'Proceed to PayNow & Upload Receipt'}
            </button>
          ` : ''}
        </div>
      `;

      const resumeBtn = resultBox.querySelector('#ol-resume-pay');
      if (resumeBtn) {
        resumeBtn.onclick = () => {
          const pending = getPendingOrders().filter((p) => p.orderId !== info.orderId);
          pending.push({
            storeId: info.eventId,
            orderId: info.orderId,
            orderToken: info.orderToken,
            email: info.email || '',
            name: info.customer || '',
            amount: Number(info.total).toFixed(2),
            cart: info.items || [],
            date: Date.now()
          });
          savePendingOrders(pending);
          State.activeStoreId = info.eventId;
          saveState();
          div.remove();
          window.Router.navigate('payment', {
            orderId: info.orderId,
            email: info.email || '',
            amount: Number(info.total).toFixed(2),
            name: info.customer || ''
          });
        };
      }
    } catch (err) {
      resultBox.innerHTML = `<div class="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs font-semibold text-red-700 dark:text-red-300">${escapeHTML(err.message)}</div>`;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Check Order Status';
    }
  };
}

export async function renderLanding(container) {
  const config = await loadMasterConfig();
  const titleEl = document.getElementById('appTitleDisplay');
  if (titleEl) titleEl.innerText = 'Fundraising Hub';

  const openStores = (config.stores || []).filter((s) => isStoreOpen(s));
  const pendingOrders = getPendingOrders();

  let pendingOrdersHtml = '';
  if (pendingOrders.length > 0) {
    pendingOrdersHtml = `
      <div class="mb-6 space-y-3" id="pendingOrdersList">
        ${pendingOrders.map((p, idx) => {
          const store = config.stores.find((s) => s.id === p.storeId);
          const storeName = store ? store.name : 'Unknown Store';
          return `
            <div data-pending-idx="${idx}" class="pending-order-card bg-amber-50 dark:bg-amber-900/30 border border-amber-300 dark:border-amber-700/60 p-4 rounded-xl shadow-sm cursor-pointer hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors">
              <div class="flex items-start justify-between gap-2">
                <div>
                  <h3 class="font-bold text-amber-900 dark:text-amber-300">Pending Payment: ${escapeHTML(storeName)}</h3>
                  <p class="text-sm text-amber-800 dark:text-amber-400 mt-1">You have an order (${escapeHTML(p.orderId)}) pending payment screenshot upload. Click here to upload.</p>
                </div>
                <i class="fas fa-chevron-right text-amber-600 dark:text-amber-500 mt-1"></i>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  let html = `<div class="p-3 fade-in">
    ${pendingOrdersHtml}
    <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <h2 class="text-2xl font-display font-semibold tracking-tight">Active Fundraisers</h2>
      <button type="button" id="trackOrderBtn" class="inline-flex items-center gap-1.5 text-xs font-bold px-3.5 py-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-[#151515] hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-800 dark:text-gray-200 transition-colors shadow-xs">
        <i class="fas fa-search text-blue-600 dark:text-blue-400"></i>
        <span>Track / Resume Order</span>
      </button>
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

  const trackBtn = document.getElementById('trackOrderBtn');
  if (trackBtn) trackBtn.onclick = openOrderLookupModal;

  container.querySelectorAll('.pending-order-card').forEach((card) => {
    card.onclick = () => {
      const p = pendingOrders[Number(card.dataset.pendingIdx)];
      if (p) {
        window.Router.navigate('payment', { orderId: p.orderId, email: p.email || '', amount: p.amount, name: p.name || '' });
      }
    };
  });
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
  const storePendingOrders = getPendingOrders().filter((p) => p.storeId === storeId);

  let pendingOrdersHtml = '';
  if (storePendingOrders.length > 0) {
    pendingOrdersHtml = `
      <div class="mb-6 space-y-3">
        ${storePendingOrders.map((p, idx) => `
          <div data-store-pending-idx="${idx}" class="store-pending-card bg-amber-50 dark:bg-amber-900/30 border border-amber-300 dark:border-amber-700/60 p-4 rounded-xl shadow-sm cursor-pointer hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors">
            <div class="flex items-start justify-between gap-2">
              <div>
                <h3 class="font-bold text-amber-900 dark:text-amber-300">Pending Payment for this Store</h3>
                <p class="text-sm text-amber-800 dark:text-amber-400 mt-1">You have an order (${escapeHTML(p.orderId)}) pending payment screenshot upload. Click here to upload.</p>
              </div>
              <i class="fas fa-chevron-right text-amber-600 dark:text-amber-500 mt-1"></i>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  container.innerHTML = `
    <div class="fade-in pb-8">
      ${store.bannerImageId ? `<img src="${driveImageUrl(store.bannerImageId)}" decoding="async" class="w-full h-48 md:h-64 lg:h-80 object-cover shadow-sm">` : ''}
      <div class="p-4 max-w-2xl mx-auto -mt-8 relative z-10">
        ${pendingOrdersHtml}
        <div class="bg-white dark:bg-[#111] p-5 rounded-2xl shadow-sm border border-gray-400 dark:border-gray-800">
          ${actuallyOpen
            ? `<button data-shop-id="${escapeHTML(storeId)}" onclick="Router.navigate('store_shop', {id: this.dataset.shopId})" class="w-full bg-gray-900 text-white dark:bg-white dark:text-gray-900 py-3 rounded-xl font-bold hover:shadow-lg transition-transform active:scale-95 text-lg mb-6 tracking-tight">Start Shopping</button>`
            : `<button disabled class="w-full bg-gray-200 text-gray-700 dark:bg-gray-800 dark:text-gray-300 py-3 rounded-xl font-bold text-lg mb-6 tracking-tight cursor-not-allowed">Fund Raising has Ended. Thanks For Supporting!</button>`
          }
          <div class="prose dark:prose-invert prose-p:text-gray-600 dark:prose-p:text-gray-400 max-w-none text-sm leading-relaxed mb-6">${sanitizeHtml(store.infoHtml)}</div>
          ${actuallyOpen
            ? `<button data-shop-id="${escapeHTML(storeId)}" onclick="Router.navigate('store_shop', {id: this.dataset.shopId})" class="w-full bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-white py-3 rounded-xl font-bold hover:shadow-md transition-transform active:scale-95 text-lg">Start Shopping</button>`
            : `<button disabled class="w-full bg-gray-200 text-gray-700 dark:bg-gray-800 dark:text-gray-300 py-3 rounded-xl font-bold text-lg cursor-not-allowed">Fund Raising has Ended. Thanks For Supporting!</button>`
          }
        </div>
      </div>
    </div>
  `;

  container.querySelectorAll('.store-pending-card').forEach((card) => {
    card.onclick = () => {
      const p = storePendingOrders[Number(card.dataset.storePendingIdx)];
      if (p) {
        window.Router.navigate('payment', { orderId: p.orderId, email: p.email || '', amount: p.amount, name: p.name || '' });
      }
    };
  });
}

function renderQtyControlHtml(product, inCart) {
  if (product.isAvailable === false) {
    return `<span class="inline-flex items-center px-3 py-1.5 rounded-md text-xs font-bold bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300 border border-red-200 dark:border-red-800">Sold Out</span>`;
  }
  const safeId = escapeHTML(product.id);
  if (inCart) {
    return `<div class="flex items-center bg-blue-50 dark:bg-gray-700 rounded-md border border-blue-100 dark:border-gray-600 h-8 w-fit shrink-0">
      <button data-pid="${safeId}" onclick="updateQty(this.dataset.pid, -1)" class="w-8 h-8 flex items-center justify-center font-bold text-lg text-blue-600 dark:text-blue-400">-</button>
      <span class="w-6 text-center font-semibold text-sm" id="qty-${safeId}">${inCart.qty}</span>
      <button data-pid="${safeId}" onclick="updateQty(this.dataset.pid, 1)" class="w-8 h-8 flex items-center justify-center font-bold text-lg text-blue-600 dark:text-blue-400">+</button>
    </div>`;
  }
  return `<button data-pid="${safeId}" onclick="updateQty(this.dataset.pid, 1)" class="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-md text-sm font-semibold transition-transform hover:scale-[1.02] active:scale-95 whitespace-nowrap shrink-0">Add to Cart</button>`;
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

  const pendingOrders = getPendingOrders();
  if (pendingOrders.some((p) => p.storeId === storeId)) {
    State.cart = [];
    sessionStorage.removeItem('currentOrderRef');
  }

  State.activeStoreId = storeId;
  saveState();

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

  container.innerHTML = `
    <div class="p-4 fade-in pb-24">
      <h2 class="text-xl font-bold flex items-center gap-2 mb-4"><i class="fas fa-store"></i> ${escapeHTML(store.name)} Items</h2>

      ${store.summaryImageId ? `
      <div class="relative w-full rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 mb-6 overflow-hidden bg-white dark:bg-[#1a1a1a] z-10" style="height: 60vh;">
        <img src="${driveImageUrl(store.summaryImageId)}" id="summaryZoomImage" loading="lazy" decoding="async" class="w-full h-full object-contain">
        <div class="absolute bottom-3 right-3 bg-black/60 text-white text-[10px] font-bold px-2 py-1.5 rounded-lg pointer-events-none flex items-center gap-1.5 shadow-sm z-20">
          <i class="fas fa-search-plus"></i> Pinch to zoom
        </div>
      </div>` : ''}
      ${store.summaryPdfId ? `<a href="${drivePdfViewUrl(store.summaryPdfId)}" target="_blank" rel="noopener" class="block w-full bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 py-3 px-4 rounded-xl font-bold mb-6 text-center border border-blue-200 dark:border-blue-800 transition-colors hover:bg-blue-100 dark:hover:bg-blue-900/50"><i class="fas fa-file-pdf mr-2"></i> View ${escapeHTML(store.summaryPdfName || 'Products Summary PDF')}</a>` : ''}

      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4" id="productList">
        ${State.products.length === 0 ? '<p>No items.</p>' : State.products.map((p) => {
          const inCart = State.cart.find((c) => c.id === p.id);
          const soldOut = p.isAvailable === false;
          return `
          <div class="bg-white dark:bg-gray-800 rounded-lg shadow p-3 flex gap-3 border dark:border-gray-700 h-full ${soldOut ? 'opacity-65' : ''}">
            ${p.imageId ? `<img src="${driveImageUrl(p.imageId)}" loading="lazy" decoding="async" class="w-24 h-24 shrink-0 self-start object-cover rounded-md">` : '<div class="w-24 h-24 shrink-0 self-start bg-gray-200 dark:bg-gray-700 rounded-md flex items-center justify-center text-gray-400 text-xs">No Image</div>'}
            <div class="flex-1 min-w-0 flex flex-col justify-between h-full">
              <div>
                <h3 class="font-bold text-lg leading-tight dark:text-white break-words">${escapeHTML(p.name)}</h3>
                <p class="text-xs text-gray-700 dark:text-gray-400 mt-1 break-words whitespace-pre-wrap">${escapeHTML(p.description || '')}</p>
                ${p.stockLimit ? `<p class="text-[11px] text-amber-700 dark:text-amber-400 font-semibold mt-1">Limited batch (${p.stockLimit} max)</p>` : ''}
              </div>
              <div class="flex justify-between items-end mt-3 gap-2 flex-wrap">
                <span class="font-bold text-blue-600 dark:text-blue-400 text-lg">$${Number(p.price).toFixed(2)}</span>
                <div id="btn-container-${escapeHTML(p.id)}" class="shrink-0 flex items-center">${renderQtyControlHtml(p, inCart)}</div>
              </div>
            </div>
          </div>`;
        }).join('')}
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
    btnContainer.innerHTML = renderQtyControlHtml(product, inCart);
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

      let pendingOrders = getPendingOrders().filter((p) => p.storeId !== State.activeStoreId);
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

  const pendingOrders = getPendingOrders().filter((p) => p.storeId !== State.activeStoreId);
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

  container.innerHTML = `
    <div class="p-4 fade-in pb-10 max-w-4xl mx-auto">
      <h2 class="text-xl font-bold mb-4">Complete Payment</h2>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
        <div>
          ${!isRetail ? `
          <div class="bg-blue-50 dark:bg-blue-900/30 p-3 mb-4 rounded border border-blue-200 dark:border-blue-800 text-sm text-blue-800 dark:text-blue-300">
            <i class="fas fa-info-circle mr-1"></i> Please make your payment using the QR code below and upload the screenshot here. You will receive an email confirmation once the screenshot is uploaded. If you lose this page, use <strong>Track / Resume Order</strong> on the home page. Alternatively, you can WhatsApp the payment screenshot to <strong>${escapeHTML(supportPhone)}</strong>.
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
          <button type="button" id="cancelPendingOrderBtn" class="w-full mt-2 bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50 py-2 rounded-lg font-bold transition-colors">Cancel Order</button>
        </form>
      </div>
    </div>
  `;

  document.getElementById('downloadQrBtn').onclick = () => window.downloadQRCode(params.orderId, params.amount, store.paynowNumber || '');
  document.getElementById('cancelPendingOrderBtn').onclick = () => cancelPendingOrder(State.activeStoreId, params.orderId);
  document.getElementById('paymentForm').onsubmit = (e) => handlePaymentSubmit(e, params.orderId, params.name || '', params.email || '');

  await renderQR(store.paynowNumber, params.amount, params.orderId);
}

export async function cancelPendingOrder(eventId, orderId) {
  if (!await customConfirm('Are you sure you want to cancel this order? This cannot be undone.')) return;
  const po = getPendingOrders().find((p) => p.orderId === orderId);

  showLoading(true, 'Canceling order...');
  try {
    await apiCall('CUSTOMER_CANCEL_ORDER', {
      eventId,
      orderId,
      orderToken: po?.orderToken || '',
      email: po?.email || '',
      contact: po?.contact || ''
    }, false);

    savePendingOrders(getPendingOrders().filter((p) => p.orderId !== orderId));
    if (State.activeStoreId === eventId) window.Router.navigate('store_shop', { id: eventId });
    else window.Router.navigate('landing');
  } finally {
    showLoading(false);
  }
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
        if (window.location.pathname === '/' || window.location.pathname === '/index.html') {
          renderLanding(document.getElementById('app-container'));
        }
      }
    }
  } catch (e) {
    console.warn('verifyPendingOrders background sync failed:', e.message);
  }
}
