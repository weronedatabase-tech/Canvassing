const State = {
    masterConfig: JSON.parse(sessionStorage.getItem('masterConfig')) || null,
    activeStoreId: localStorage.getItem('activeStoreId') || null,
    products: [],
    cart: JSON.parse(localStorage.getItem('cart')) || [],
    adminToken: localStorage.getItem('adminToken') || null,
    ordersCache: []
};

function saveState() {
    if (State.masterConfig) sessionStorage.setItem('masterConfig', JSON.stringify(State.masterConfig));
    if (State.activeStoreId) localStorage.setItem('activeStoreId', State.activeStoreId);
    localStorage.setItem('cart', JSON.stringify(State.cart));
}

function toggleDarkMode() {
    const html = document.documentElement;
    html.classList.toggle('dark');
    localStorage.theme = html.classList.contains('dark') ? 'dark' : 'light';
}

function initTheme() {
    if (localStorage.theme === 'dark') {
        document.documentElement.classList.add('dark');
    }
}
initTheme();

function escapeHTML(str) {
    if (typeof str !== 'string') return str;
    return str.replace(/[&<>'"]/g, 
        tag => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            "'": '&#39;',
            '"': '&quot;'
        }[tag] || tag)
    );
}


function customAlert(msg) {
    return new Promise(resolve => {
        const div = document.createElement('div');
        div.className = 'fixed inset-0 z-[100] flex items-center justify-center bg-black/60';
        div.innerHTML = `
            <div class="bg-white dark:bg-gray-900 text-gray-900 dark:text-white p-6 rounded-xl shadow-2xl max-w-sm w-full mx-4 border border-gray-200 dark:border-gray-800">
                <h3 class="text-lg font-bold mb-3">Notice</h3>
                <p class="text-sm text-gray-700 dark:text-gray-300 mb-6">${msg}</p>
                <div class="flex justify-end">
                    <button class="bg-gray-900 text-white dark:bg-white dark:text-black px-4 py-2 rounded-lg text-sm font-bold w-full" id="ca-ok">OK</button>
                </div>
            </div>
        `;
        document.body.appendChild(div);
        document.getElementById('ca-ok').onclick = () => { div.remove(); resolve(); };
    });
}

function customConfirm(msg) {
    return new Promise(resolve => {
        const div = document.createElement('div');
        div.className = 'fixed inset-0 z-[100] flex items-center justify-center bg-black/60';
        div.innerHTML = `
            <div class="bg-white dark:bg-gray-900 text-gray-900 dark:text-white p-6 rounded-xl shadow-2xl max-w-sm w-full mx-4 border border-gray-200 dark:border-gray-800">
                <h3 class="text-lg font-bold mb-3">Confirm Action</h3>
                <p class="text-sm text-gray-700 dark:text-gray-300 mb-6">${msg}</p>
                <div class="flex justify-end gap-3">
                    <button class="flex-1 bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300 px-4 py-2 rounded-lg text-sm font-bold" id="cc-cancel">Cancel</button>
                    <button class="flex-1 bg-red-600 text-white px-4 py-2 rounded-lg text-sm font-bold" id="cc-ok">Confirm</button>
                </div>
            </div>
        `;
        document.body.appendChild(div);
        document.getElementById('cc-cancel').onclick = () => { div.remove(); resolve(false); };
        document.getElementById('cc-ok').onclick = () => { div.remove(); resolve(true); };
    });
}

function showLoading(show, text="Processing...") {
    const el = document.getElementById('loadingOverlay');
    document.getElementById('loadingText').innerText = text;
    show ? el.classList.remove('hidden') : el.classList.add('hidden');
}

async function apiCall(action, payload = {}, skipLoading = false) {
    if(!skipLoading) showLoading(true);
    try {
        const body = { action, ...payload };
        if (State.adminToken) body.password = State.adminToken;
        const res = await fetch('/api/gas', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) });
        const text = await res.text();
        let json;
        try {
            json = JSON.parse(text);
        } catch (err) {
            if (text.trim().startsWith('<')) {
                throw new Error("Received an HTML error page from the server. This could be a temporary connection issue, a server timeout, or a misconfigured Apps Script. Please try again.");
            }
            throw new Error("Failed to parse server response: " + err.message);
        }
        
        if (!json.success) {
            // Detect if the user is hitting the old GAS deployment
            if (json.message && (json.message.includes('Invalid Action') || json.message.includes('Unknown action'))) {
                throw new Error("Backend Outdated! Please copy the latest contents of /backend/Code.js and paste it into your Google Apps Script editor. Then create a New Deployment.");
            }
            throw new Error(json.message);
        }
        return json.data;
    } catch(e) {
        customAlert(e.message);
        throw e;
    } finally {
        if(!skipLoading) showLoading(false);
    }
}

// Router
window.adminLogout = function() {
    localStorage.removeItem('adminToken'); 
    State.adminToken = null; 
    Router.navigate('landing');
};

window.refreshAdminDashboard = async function() {
    const btn = document.getElementById('adminRefreshBtn');
    const icon = btn?.querySelector('i');
    if (icon) icon.classList.add('fa-spin');
    if (btn) {
        btn.disabled = true;
        btn.classList.add('opacity-50', 'pointer-events-none');
    }

    try {
        const container = document.getElementById('app-container');
        const path = window.location.pathname;

        if (path.startsWith('/admin/store/')) {
            const storeId = path.split('/').pop();
            const activeTab = ['info', 'products', 'orders', 'summary'].find(t => {
                const el = document.getElementById('panel-' + t);
                return el && !el.classList.contains('hidden');
            }) || 'orders';

            const currentSearch = document.getElementById('orderSearch')?.value || '';
            const currentFilter = document.getElementById('orderFilter')?.value || 'all';

            await loadMasterConfig(true);
            await manageStore(storeId, activeTab);

            if (activeTab === 'orders') {
                const searchInput = document.getElementById('orderSearch');
                const filterSelect = document.getElementById('orderFilter');
                if (searchInput && currentSearch) {
                    searchInput.value = currentSearch;
                }
                if (filterSelect && currentFilter !== 'all') {
                    filterSelect.value = currentFilter;
                }
                if (typeof filterAdminOrders === 'function') {
                    filterAdminOrders();
                }
            }
        } else {
            await loadMasterConfig(true);
            await renderAdminDashboard(container, true);
        }
    } catch (e) {
        console.error("Dashboard refresh error:", e);
        customAlert("Failed to refresh: " + (e.message || e));
    } finally {
        if (icon) icon.classList.remove('fa-spin');
        if (btn) {
            btn.disabled = false;
            btn.classList.remove('opacity-50', 'pointer-events-none');
        }
    }
};

window.refreshOrdersFromSheet = window.refreshAdminDashboard;

const Router = {
    navigate: async (view, params = {}) => {
        let path = '/';
        if (view === 'store_info') path = `/store/${params.id}/info`;
        else if (view === 'store_shop') path = `/store/${params.id}/shop`;
        else if (view === 'cart') path = '/cart';
        else if (view === 'checkout') path = '/checkout';
        else if (view === 'payment') {
            const qs = new URLSearchParams(params).toString();
            path = `/payment?${qs}`;
        }
        else if (view === 'admin_login') {
            if (State.adminToken) return await Router.navigate('admin_dashboard');
            path = '/admin/login';
        }
        else if (view === 'admin_dashboard') path = '/admin/dashboard';
        else if (view === 'admin_manage_store') path = `/admin/store/${params.id}`;
        else if (view === 'success') {
            const qs = new URLSearchParams(params).toString();
            path = `/success?${qs}`;
        }
        
        if (window.location.pathname + window.location.search !== path) {
            window.history.pushState({}, '', path);
        }
        return await Router.init();
    },
    init: async () => {
        const path = window.location.pathname;
        let view = 'landing';
        let params = {};
        
        if (path.startsWith('/store/')) {
            const parts = path.split('/');
            params.id = parts[2];
            view = parts[3] === 'shop' ? 'store_shop' : 'store_info';
        } else if (path === '/cart') {
            view = 'cart';
        } else if (path === '/checkout') {
            view = 'checkout';
        } else if (path === '/admin/login') {
            if (State.adminToken) return await Router.navigate('admin_dashboard');
            view = 'admin_login';
        } else if (path === '/admin/dashboard') {
            view = 'admin_dashboard';
        } else if (path.startsWith('/admin/store/')) {
            const parts = path.split('/');
            params.id = parts[3];
            view = 'admin_manage_store';
        } else if (path === '/payment') {
            view = 'payment';
            const qs = new URLSearchParams(window.location.search);
            params = Object.fromEntries(qs.entries());
        } else if (path === '/success') {
            view = 'success';
            const qs = new URLSearchParams(window.location.search);
            params = Object.fromEntries(qs.entries());
        }
        
        return await renderView(view, params);
    }
};

async function renderView(view, params = {}) {
    const container = document.getElementById('app-container');
    const headerContainer = document.getElementById('header-container');
    document.getElementById('backBtn').classList.toggle('hidden', view === 'landing');
    document.getElementById('headerCartIcon').classList.toggle('hidden', view !== 'store_shop');
    
    const isAdminView = view.startsWith('admin_') && view !== 'admin_login';
    document.getElementById('adminRefreshBtn').classList.toggle('hidden', !isAdminView);
    document.getElementById('adminLogoutBtn').classList.toggle('hidden', !isAdminView);
    document.getElementById('settingsGearIcon').classList.toggle('hidden', isAdminView);

    if (view.startsWith('admin_') || view === 'payment' || view === 'checkout' || view === 'landing' || view === 'store_info' || view === 'store_shop' || view === 'cart' || view === 'success') {
        container.classList.remove('max-w-lg');
        container.classList.add('w-full', 'max-w-7xl');
        headerContainer.classList.remove('max-w-lg');
        headerContainer.classList.add('w-full', 'max-w-7xl');
        if (view.startsWith('admin_')) {
             container.classList.remove('max-w-7xl');
             container.classList.add('max-w-[1600px]');
             headerContainer.classList.remove('max-w-7xl');
             headerContainer.classList.add('max-w-[1600px]');
        }
    } else {
        container.classList.add('max-w-lg');
        container.classList.remove('w-full', 'max-w-[1600px]', 'max-w-7xl');
        headerContainer.classList.add('max-w-lg');
        headerContainer.classList.remove('w-full', 'max-w-[1600px]', 'max-w-7xl');
    }

    container.innerHTML = '';
    
    if (view === 'landing') await renderLanding(container);
    else if (view === 'store_info') await renderStoreInfo(container, params.id);
    else if (view === 'store_shop') await renderStoreShop(container, params.id);
    else if (view === 'cart') await renderCartPage(container);
    else if (view === 'checkout') await renderCheckout(container);
    else if (view === 'payment') await renderPaymentPage(container, params);
    else if (view === 'success') await renderSuccess(container, params);
    else if (view === 'admin_login') renderAdminLogin(container);
    else if (view === 'admin_dashboard') await renderAdminDashboard(container);
    else if (view === 'admin_manage_store') await manageStore(params.id);
}

// ---- VIEWS ----


function isStoreOpen(store) {
    if (!store.isOpen) return false;
    if (store.closingDate) {
        const today = new Date();
        today.setHours(0,0,0,0);
        const todayStr = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
        const closeStr = store.closingDate.substring(0, 10);
        if (todayStr > closeStr) return false;
    }
    return true;
}

let appEnvPromise = null;
async function getAppEnv() {
    if (!appEnvPromise) {
        appEnvPromise = fetch('/api/env')
            .then(res => res.json())
            .then(data => {
                const env = data.env || 'Prod';
                const cachedEnv = sessionStorage.getItem('active_env');
                if (cachedEnv && cachedEnv !== env) {
                    console.log(`Environment switched from ${cachedEnv} to ${env}. Clearing cached config.`);
                    sessionStorage.removeItem('masterConfig');
                    sessionStorage.removeItem('activeStoreId');
                    State.masterConfig = null;
                    State.activeStoreId = null;
                }
                sessionStorage.setItem('active_env', env);
                const banner = document.getElementById('experimentationBanner');
                if (banner) {
                    if (env === 'Exp') banner.classList.remove('hidden');
                    else banner.classList.add('hidden');
                }
                return env;
            })
            .catch(() => 'Prod');
    }
    return appEnvPromise;
}

async function loadMasterConfig(force = false) {
    await getAppEnv();
    if (!State.masterConfig || force) {
        State.masterConfig = await apiCall('INIT');
        saveState();
    }
    return State.masterConfig;
}

async function renderLanding(container) {
    const config = await loadMasterConfig();
    document.getElementById('appTitleDisplay').innerText = "Fundraising Hub";
    
    const today = new Date();
    today.setHours(0,0,0,0);
    
    const openStores = config.stores.filter(s => isStoreOpen(s));

    let pendingOrdersHtml = '';
    const pendingOrders = JSON.parse(localStorage.getItem('pendingOrders') || '[]');
    if (pendingOrders.length > 0) {
        pendingOrdersHtml = `
            <div class="mb-6 space-y-3">
                ${pendingOrders.map(p => {
                    const store = config.stores.find(s => s.id === p.storeId);
                    const storeName = store ? store.name : 'Unknown Store';
                    return `
                        <div class="bg-amber-50 dark:bg-amber-900/30 border border-amber-300 dark:border-amber-700/60 p-4 rounded-xl shadow-sm cursor-pointer hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors" onclick="Router.navigate('payment', { orderId: '${escapeHTML(p.orderId)}', email: '${escapeHTML(p.email)}', amount: ${p.amount}, name: '${escapeHTML(p.name)}' })">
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
        <h2 class="text-2xl font-display font-semibold mb-4 tracking-tight">Active Fundraisers</h2>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">`;
        
    if (openStores.length === 0) {
        html += `<p class="text-gray-700 dark:text-gray-300 font-medium">No active fundraisers at the moment.</p>`;
    } else {
        html += openStores.map(s => `
            <div onclick="Router.navigate('store_info', {id: '${s.id}'})" class="bg-white dark:bg-[#111] p-4 rounded-xl shadow-sm border border-gray-400 dark:border-gray-800 cursor-pointer hover:shadow-md transition-all active:scale-95 group">
                ${s.bannerImageId ? `<img src="https://lh3.googleusercontent.com/d/${s.bannerImageId}" class="w-full h-36 object-cover rounded-lg mb-3 group-hover:opacity-95 transition-opacity">` : ''}
                <h3 class="text-lg font-bold text-gray-900 dark:text-gray-100 group-hover:text-blue-600 transition-colors">${escapeHTML(s.name)}</h3>
                <p class="text-sm font-semibold text-gray-700 dark:text-gray-400 mt-1"><i class="far fa-calendar-alt mr-1"></i> Closes: ${s.closingDate || 'No date set'}</p>
            </div>
        `).join('');
    }
    html += `</div></div>`;
    container.innerHTML = html;
}

async function renderStoreInfo(container, storeId) {
    const config = await loadMasterConfig();
    const store = config.stores.find(s => s.id === storeId);
    if (!store) return Router.navigate('landing');
    
    if (State.activeStoreId !== storeId) {
        State.cart = [];
        updateCartCount();
    }
    State.activeStoreId = storeId;
    saveState();
    document.getElementById('appTitleDisplay').innerText = store.name;
    
    const actuallyOpen = isStoreOpen(store);
    
    let pendingOrdersHtml = '';
    const pendingOrders = JSON.parse(localStorage.getItem('pendingOrders') || '[]');
    const storePendingOrders = pendingOrders.filter(p => p.storeId === storeId);
    
    if (storePendingOrders.length > 0) {
        pendingOrdersHtml = `
            <div class="mb-6 space-y-3">
                ${storePendingOrders.map(p => `
                    <div class="bg-amber-50 dark:bg-amber-900/30 border border-amber-300 dark:border-amber-700/60 p-4 rounded-xl shadow-sm cursor-pointer hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors" onclick="Router.navigate('payment', { orderId: '${escapeHTML(p.orderId)}', email: '${escapeHTML(p.email)}', amount: ${p.amount}, name: '${escapeHTML(p.name)}' })">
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
            ${store.bannerImageId ? `<img src="https://lh3.googleusercontent.com/d/${store.bannerImageId}" class="w-full h-48 md:h-64 lg:h-80 object-cover shadow-sm">` : ''}
            <div class="p-4 max-w-2xl mx-auto -mt-8 relative z-10">
                ${pendingOrdersHtml}
                <div class="bg-white dark:bg-[#111] p-5 rounded-2xl shadow-sm border border-gray-400 dark:border-gray-800">
                    ${actuallyOpen 
                        ? `<button onclick="Router.navigate('store_shop', {id: '${storeId}'})" class="w-full bg-gray-900 text-white dark:bg-white dark:text-gray-900 py-3 rounded-xl font-bold hover:shadow-lg transition-transform active:scale-95 text-lg mb-6 tracking-tight">Start Shopping</button>`
                        : `<button disabled class="w-full bg-gray-200 text-gray-700 dark:bg-gray-800 dark:text-gray-300 py-3 rounded-xl font-bold text-lg mb-6 tracking-tight cursor-not-allowed">Fund Raising has Ended. Thanks For Supporting!</button>`
                    }
                    <div class="prose dark:prose-invert prose-p:text-gray-600 dark:prose-p:text-gray-400 max-w-none text-sm leading-relaxed mb-6">${store.infoHtml}</div>
                    ${actuallyOpen 
                        ? `<button onclick="Router.navigate('store_shop', {id: '${storeId}'})" class="w-full bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-white py-3 rounded-xl font-bold hover:shadow-md transition-transform active:scale-95 text-lg">Start Shopping</button>`
                        : `<button disabled class="w-full bg-gray-200 text-gray-700 dark:bg-gray-800 dark:text-gray-300 py-3 rounded-xl font-bold text-lg cursor-not-allowed">Fund Raising has Ended. Thanks For Supporting!</button>`
                    }
                </div>
            </div>
        </div>
    `;
}

async function renderStoreShop(container, storeId) {
    sessionStorage.removeItem('currentOrderRef');
    const config = await loadMasterConfig();
    const store = config.stores.find(s => s.id === storeId);
    if (!store) return;
    
    if (!isStoreOpen(store)) {
        customAlert("This fundraising event has ended.");
        return Router.navigate('store_info', {id: storeId});
    }
    
    if (State.activeStoreId !== storeId) {
        State.cart = [];
    }
    
    // Check if there is an existing pending order for this store
    let pendingOrders = JSON.parse(localStorage.getItem('pendingOrders') || '[]');
    if (pendingOrders.some(p => p.storeId === storeId)) {
        // The user is starting a new order, clear cart and remove session ref to get a new order number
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
    
    updateCartCount();

    container.innerHTML = `
        <div class="p-4 fade-in pb-24">
            <h2 class="text-xl font-bold flex items-center gap-2 mb-4"><i class="fas fa-store"></i> ${store.name} Items</h2>
            
            ${store.summaryImageId ? `
            <div class="relative w-full rounded-xl shadow-sm border border-gray-200 dark:border-gray-800 mb-6 overflow-hidden bg-white dark:bg-[#1a1a1a] z-10" style="height: 60vh;">
                <img src="https://lh3.googleusercontent.com/d/${store.summaryImageId}" id="summaryZoomImage" class="w-full h-full object-contain">
                <div class="absolute bottom-3 right-3 bg-black/60 text-white text-[10px] font-bold px-2 py-1.5 rounded-lg pointer-events-none flex items-center gap-1.5 shadow-sm z-20">
                    <i class="fas fa-search-plus"></i> Pinch to zoom
                </div>
            </div>` : ''}
            ${store.summaryPdfId ? `<a href="https://drive.google.com/file/d/${store.summaryPdfId}/view" target="_blank" class="block w-full bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 py-3 px-4 rounded-xl font-bold mb-6 text-center border border-blue-200 dark:border-blue-800 transition-colors hover:bg-blue-100 dark:hover:bg-blue-900/50"><i class="fas fa-file-pdf mr-2"></i> View ${store.summaryPdfName || 'Products Summary PDF'}</a>` : ''}
            
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4" id="productList">
                ${State.products.length === 0 ? '<p>No items.</p>' : State.products.map(p => {
                    const inCart = State.cart.find(c => c.id === p.id);
                    const qtyHtml = inCart 
                        ? `<div class="flex items-center bg-blue-50 dark:bg-gray-700 rounded-md border border-blue-100 dark:border-gray-600 h-8 w-fit shrink-0">
                            <button onclick="updateQty('${p.id}', -1)" class="w-8 h-8 flex items-center justify-center font-bold text-lg text-blue-600 dark:text-blue-400">-</button>
                            <span class="w-6 text-center font-semibold text-sm" id="qty-${p.id}">${inCart.qty}</span>
                            <button onclick="updateQty('${p.id}', 1)" class="w-8 h-8 flex items-center justify-center font-bold text-lg text-blue-600 dark:text-blue-400">+</button>
                           </div>`
                        : `<button onclick="updateQty('${p.id}', 1)" class="bg-blue-600 text-white px-3 py-1.5 rounded-md text-sm font-semibold transition-transform hover:scale-[1.02] active:scale-95 whitespace-nowrap shrink-0">Add to Cart</button>`;

                    return `
                    <div class="bg-white dark:bg-gray-800 rounded-lg shadow p-3 flex gap-3 border dark:border-gray-700 h-full">
                        ${p.imageId ? `<img src="https://lh3.googleusercontent.com/d/${p.imageId}" class="w-24 h-24 shrink-0 self-start object-cover rounded-md">` : '<div class="w-24 h-24 shrink-0 self-start bg-gray-200 dark:bg-gray-700 rounded-md flex items-center justify-center text-gray-400">No Image</div>'}
                        <div class="flex-1 min-w-0 flex flex-col justify-between h-full">
                            <div>
                                <h3 class="font-bold text-lg leading-tight dark:text-white break-words">${escapeHTML(p.name)}</h3>
                                <p class="text-xs text-gray-700 dark:text-gray-400 mt-1 break-words whitespace-pre-wrap">${escapeHTML(p.description || '')}</p>
                            </div>
                            <div class="flex justify-between items-end mt-3 gap-2 flex-wrap">
                                <span class="font-bold text-blue-600 dark:text-blue-400 text-lg">$${p.price.toFixed(2)}</span>
                                <div id="btn-container-${p.id}" class="shrink-0 flex items-center">${qtyHtml}</div>
                            </div>
                        </div>
                    </div>`
                }).join('')}
            </div>
            
            <div class="fixed bottom-0 left-0 right-0 p-4 bg-white dark:bg-gray-800 border-t dark:border-gray-700 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.1)] z-30">
                <div class="max-w-7xl mx-auto">
                    <button onclick="Router.navigate('cart')" class="w-full bg-green-600 text-white py-3 rounded-lg font-bold shadow-lg flex justify-between px-6 items-center">
                        <span>View Cart</span>
                        <span id="bottomTotal" class="bg-green-700 px-2 py-1 rounded text-sm">$${getCartTotal()}</span>
                    </button>
                </div>
            </div>
        </div>
    `;

    setTimeout(() => {
        const img = document.getElementById('summaryZoomImage');
        if (img && typeof panzoom !== 'undefined') {
            panzoom(img, {
                maxZoom: 5,
                minZoom: 1,
                bounds: true,
                boundsPadding: 0.1
            });
        }
    }, 100);
}

function updateQty(id, delta) {
    let item = State.cart.find(c => c.id === id);
    if (!item) {
        if (delta > 0) {
            const product = State.products.find(p => p.id === id);
            if (!product) return;
            item = { ...product, qty: 1 };
            State.cart.push(item);
        }
    } else {
        item.qty += delta;
        if (item.qty <= 0) {
            State.cart = State.cart.filter(c => c.id !== id);
        }
    }
    updateCartCount();
    saveState();
    
    // Re-render button container for this product if we are on shop page
    const btnContainer = document.getElementById(`btn-container-${id}`);
    if (btnContainer) {
        const inCart = State.cart.find(c => c.id === id);
        btnContainer.innerHTML = inCart 
            ? `<div class="flex items-center bg-blue-50 dark:bg-gray-700 rounded-md border border-blue-100 dark:border-gray-600 h-8 w-fit shrink-0">
                <button onclick="updateQty('${id}', -1)" class="w-8 h-8 flex items-center justify-center font-bold text-lg text-blue-600 dark:text-blue-400">-</button>
                <span class="w-6 text-center font-semibold text-sm">${inCart.qty}</span>
                <button onclick="updateQty('${id}', 1)" class="w-8 h-8 flex items-center justify-center font-bold text-lg text-blue-600 dark:text-blue-400">+</button>
               </div>`
            : `<button onclick="updateQty('${id}', 1)" class="bg-blue-600 text-white px-3 py-1.5 rounded-md text-sm font-semibold transition-transform hover:scale-[1.02] active:scale-95 whitespace-nowrap shrink-0">Add to Cart</button>`;
    }
    
    // Re-render cart page completely if we are currently on it
    if (window.location.pathname === '/cart') {
        renderCartPage(document.getElementById('app-container'));
    }
    
    const totalEl = document.getElementById('bottomTotal');
    if(totalEl) totalEl.innerText = `$${getCartTotal()}`;
    
    if (window.location.search.includes('view=cart')) renderCartPage(document.getElementById('app-container'));
}

function getCartTotal() {
    return State.cart.reduce((s, c) => s + (c.price * c.qty), 0).toFixed(2);
}

function updateCartCount() {
    const count = State.cart.reduce((s, c) => s + c.qty, 0);
    const badge = document.getElementById('headerCartCount');
    badge.innerText = count;
    badge.classList.toggle('hidden', count === 0);
}

async function renderCartPage(container) {
    sessionStorage.removeItem('currentOrderRef');
    if (State.cart.length === 0) {
        container.innerHTML = `<div class="p-6 text-center"><p class="mb-4">Your cart is empty.</p><button onclick="Router.navigate('store_shop', {id: '${State.activeStoreId}'})" class="text-blue-600 underline">Back to Shop</button></div>`;
        return;
    }
    
    container.innerHTML = `
        <div class="p-4 fade-in pb-24">
            <h2 class="text-xl font-bold mb-4 flex items-center gap-2"><i class="fas fa-shopping-bag"></i> Your Cart</h2>
            <div class="space-y-3">
                ${State.cart.map(c => `
                    <div class="flex justify-between items-center bg-white dark:bg-gray-800 p-3 rounded shadow gap-3">
                        <div class="flex-1 min-w-0">
                            <p class="font-bold break-words">${escapeHTML(c.name)}</p>
                            <p class="text-sm text-gray-700 dark:text-gray-400">$${c.price.toFixed(2)} x ${c.qty} = <span class="font-bold text-gray-900 dark:text-white">$${(c.price * c.qty).toFixed(2)}</span></p>
                        </div>
                        <div class="flex items-center bg-blue-50 dark:bg-gray-700 rounded border border-blue-100 dark:border-gray-600 shrink-0">
                            <button onclick="updateQty('${c.id}', -1)" class="w-8 h-8 font-bold text-blue-600">-</button>
                            <span class="w-6 text-center text-sm font-bold">${c.qty}</span>
                            <button onclick="updateQty('${c.id}', 1)" class="w-8 h-8 font-bold text-blue-600">+</button>
                        </div>
                    </div>
                `).join('')}
            </div>
            <div class="mt-6 bg-white dark:bg-gray-800 p-4 rounded shadow">
                <div class="flex justify-between font-bold text-lg"><span>Total:</span><span>$${getCartTotal()}</span></div>
            </div>
            
            <div class="fixed bottom-0 left-0 right-0 p-4 bg-white dark:bg-gray-800 border-t dark:border-gray-700 z-30 flex justify-center">
                <div class="w-full max-w-7xl flex gap-2">
                    <button onclick="Router.navigate('store_shop', {id: '${State.activeStoreId}'})" class="flex-1 bg-gray-200 dark:bg-gray-700 py-3 rounded-lg font-bold">Back</button>
                    <button onclick="handleCartCheckout()" class="flex-[2] bg-green-600 text-white py-3 rounded-lg font-bold">Checkout</button>
                </div>
            </div>
        </div>
    `;
}

async function handleCartCheckout() {
    const store = State.masterConfig.stores.find(s => s.id === State.activeStoreId);
    if (store && store.eventType === 'retail') {
        showLoading(true, "Creating order...");
        try {
            const finalOrderId = getCheckoutOrderId(store.name);
            const payload = {
                orderId: finalOrderId,
                customerName: 'Retail Customer', contact: '', email: '',
                custType: 'Public', custRelationName: '',
                cart: State.cart, totalAmount: parseFloat(getCartTotal()),
                paymentProofBase64: null, mimeType: null
            };
            const res = await apiCall('SUBMIT_ORDER', { eventId: State.activeStoreId, order: payload });
            const cartTotal = getCartTotal();
            
            let pendingOrders = JSON.parse(localStorage.getItem('pendingOrders') || '[]');
            pendingOrders = pendingOrders.filter(p => p.storeId !== State.activeStoreId);
            pendingOrders.push({
                storeId: State.activeStoreId,
                orderId: res.orderId,
                email: '',
                name: 'Retail Customer',
                amount: cartTotal,
                cart: State.cart,
                date: Date.now()
            });
            localStorage.setItem('pendingOrders', JSON.stringify(pendingOrders));
            
            State.cart = [];
            updateCartCount();
            saveState();
            
            showLoading(false);
            Router.navigate('payment', { orderId: res.orderId, email: '', amount: cartTotal, name: 'Retail Customer' });
        } catch (e) {
            showLoading(false);
            alert(e.message);
        }
    } else {
        Router.navigate('checkout');
    }
}

// Generate SGQR PayNow String
function generatePayNowString(proxyValue, amount, ref) {
    const tlv = (tag, val) => {
        const v = String(val);
        const l = v.length.toString().padStart(2, '0');
        return `${tag}${l}${v}`;
    };
    
    let proxyType = '0';
    let formattedProxy = (proxyValue || '').trim();
    if (formattedProxy.length === 8 && /^\d+$/.test(formattedProxy)) {
        formattedProxy = '+65' + formattedProxy;
    } else if (formattedProxy.length >= 9 && !formattedProxy.startsWith('+')) {
        proxyType = '2'; // UEN
    }
    
    let payload = tlv('00', '01') + tlv('01', '12'); 
    
    let accInfo = tlv('00', 'SG.PAYNOW') + tlv('01', proxyType) + tlv('02', formattedProxy) + tlv('03', '1'); // 1 means amount is not editable
    payload += tlv('26', accInfo) + tlv('52', '0000') + tlv('53', '702');
    
    if (amount && parseFloat(amount) > 0) {
        payload += tlv('54', parseFloat(amount).toFixed(2));
    }
    
    payload += tlv('58', 'SG') + tlv('59', 'NA') + tlv('60', 'Singapore');
    
    if (ref) payload += tlv('62', tlv('01', ref));
    payload += '6304'; 
    
    let crc = 0xFFFF;
    for (let i = 0; i < payload.length; i++) {
        crc ^= (payload.charCodeAt(i) << 8);
        for (let j = 0; j < 8; j++) {
            if ((crc & 0x8000) !== 0) {
                crc = ((crc << 1) ^ 0x1021) & 0xFFFF;
            } else {
                crc = (crc << 1) & 0xFFFF;
            }
        }
    }
    crc = (crc & 0xFFFF).toString(16).toUpperCase().padStart(4, '0');
    return payload + crc;
}

function getCheckoutOrderId(storeName) {
    let currentOrderRef = sessionStorage.getItem('currentOrderRef');
    if (!currentOrderRef) {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        currentOrderRef = '';
        for (let i = 0; i < 6; i++) currentOrderRef += chars.charAt(Math.floor(Math.random() * chars.length));
        sessionStorage.setItem('currentOrderRef', currentOrderRef);
    }
    return `${currentOrderRef}_${storeName}`;
}

async function renderCheckout(container) {
    const store = State.masterConfig.stores.find(s => s.id === State.activeStoreId);
    const finalOrderId = getCheckoutOrderId(store.name);

    container.innerHTML = `
        <div class="p-4 fade-in pb-10">
            <h2 class="text-xl font-bold mb-4">Checkout</h2>
            
            <form id="checkoutForm" onsubmit="handleOrderSubmit(event)" class="space-y-4 max-w-2xl mx-auto">
                
                <div class="bg-white dark:bg-gray-800 p-4 rounded shadow border border-gray-400 dark:border-gray-700">
                    <h3 class="font-bold mb-3 border-b pb-2 dark:border-gray-700">1. Your Details</h3>
                    <div><label class="block text-xs font-bold text-gray-700 dark:text-gray-300 uppercase">Full Name</label><input type="text" id="custName" required class="w-full p-2 border border-gray-400 rounded mt-1 dark:bg-gray-700 dark:border-gray-600"></div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                        <div><label class="block text-xs font-bold text-gray-700 dark:text-gray-300 uppercase">WhatsApp No.</label><input type="tel" id="custPhone" required pattern="^[89][0-9]{7}$" placeholder="8 digits" class="w-full p-2 border border-gray-400 rounded mt-1 dark:bg-gray-700 dark:border-gray-600"></div>
                        <div><label class="block text-xs font-bold text-gray-700 dark:text-gray-300 uppercase">Email</label><input type="email" id="custEmail" required class="w-full p-2 border border-gray-400 rounded mt-1 dark:bg-gray-700 dark:border-gray-600"></div>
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

                <button type="submit" id="submitOrderBtn" class="w-full bg-green-600 text-white py-3 rounded-lg font-bold shadow-lg">Place Order & Proceed to Payment</button>
            </form>
        </div>
    `;
}

function handleCustTypeChange() {
    const type = document.getElementById('custType').value;
    const container = document.getElementById('custRelationContainer');
    const label = document.getElementById('custRelationLabel');
    const input = document.getElementById('custRelationName');
    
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



function renderQR(phone, amount, ref) {
    if(!phone) return;
    const str = generatePayNowString(phone, amount, ref);
    new QRious({
        element: document.getElementById('qrCanvas'),
        value: str,
        size: 288,
        level: 'M'
    });
}

function downloadQRCode(orderId, amount, paynowNumber) {
    const sourceCanvas = document.getElementById('qrCanvas');
    if (!sourceCanvas || !paynowNumber) {
        customAlert('QR code is not available to download.');
        return;
    }

    const qrSize = 320;
    const padding = 40;
    const footerHeight = 84;
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = qrSize + padding * 2;
    exportCanvas.height = qrSize + padding * 2 + footerHeight;
    const ctx = exportCanvas.getContext('2d');

    // Solid white background with quiet zone for reliable bank QR scanning
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);

    const tempCanvas = document.createElement('canvas');
    const qrString = generatePayNowString(paynowNumber, amount, orderId);
    new QRious({
        element: tempCanvas,
        value: qrString,
        size: qrSize,
        level: 'M'
    });

    ctx.drawImage(tempCanvas, padding, padding, qrSize, qrSize);

    const maxWidth = exportCanvas.width - 32;
    const formattedAmount = amount && !isNaN(parseFloat(amount)) ? parseFloat(amount).toFixed(2) : amount;

    ctx.fillStyle = '#6B21A8';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`PayNow: $${formattedAmount}`, exportCanvas.width / 2, qrSize + padding * 2 + 4, maxWidth);

    ctx.fillStyle = '#374151';
    ctx.font = 'bold 14px monospace';
    ctx.fillText(`To: ${paynowNumber}`, exportCanvas.width / 2, qrSize + padding * 2 + 30, maxWidth);
    ctx.fillText(`Ref: ${orderId}`, exportCanvas.width / 2, qrSize + padding * 2 + 52, maxWidth);

    const safeOrderId = String(orderId || 'order').replace(/[^a-zA-Z0-9_-]/g, '_');
    const link = document.createElement('a');
    link.download = `PayNow_QR_${safeOrderId}.png`;
    link.href = exportCanvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

function fileToBase64(file) {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = reject;
        r.readAsDataURL(file);
    });
}

async function handleOrderSubmit(e) {
    e.preventDefault();
    const phone = document.getElementById('custPhone').value;
    const name = document.getElementById('custName').value;
    const email = document.getElementById('custEmail').value;
    const custType = document.getElementById('custType').value;
    const custRelationName = document.getElementById('custRelationName').value;
    
    const store = State.masterConfig.stores.find(s => s.id === State.activeStoreId);
    const finalOrderId = getCheckoutOrderId(store.name);

    const payload = {
        orderId: finalOrderId,
        customerName: name, contact: phone, email: email,
        custType: custType, custRelationName: custRelationName,
        cart: State.cart, totalAmount: parseFloat(getCartTotal()),
        paymentProofBase64: null, mimeType: null
    };

    const res = await apiCall('SUBMIT_ORDER', { eventId: State.activeStoreId, order: payload });
    
    const cartTotal = getCartTotal();
    
    let pendingOrders = JSON.parse(localStorage.getItem('pendingOrders') || '[]');
    pendingOrders = pendingOrders.filter(p => p.storeId !== State.activeStoreId); // Keep one pending order per store max
    pendingOrders.push({
        storeId: State.activeStoreId,
        orderId: res.orderId,
        email: email,
        name: name,
        amount: cartTotal,
        cart: State.cart,
        date: Date.now()
    });
    localStorage.setItem('pendingOrders', JSON.stringify(pendingOrders));
    
    State.cart = [];
    updateCartCount();
    saveState();
    
    Router.navigate('payment', { orderId: res.orderId, email: email, amount: cartTotal, name: name });
}

async function renderSuccess(container, params) {
    container.innerHTML = `
        <div class="p-6 fade-in flex flex-col items-center justify-center min-h-[60vh] text-center">
            <div class="bg-green-100 dark:bg-green-900 p-4 rounded-full mb-4"><i class="fas fa-check text-4xl text-green-600 dark:text-green-400"></i></div>
            <h2 class="text-2xl font-bold mb-2">Order Submitted!</h2>
            <p class="mb-4">Order ID: <span class="font-mono font-bold">${escapeHTML(params.orderId)}</span></p>
            ${params.email ? `<p class="text-sm text-gray-600 dark:text-gray-400 mb-6">Confirmation sent to ${escapeHTML(params.email)}</p>` : ''}
            <button onclick="Router.navigate('landing')" class="text-blue-600 font-bold hover:underline">Back to Home</button>
        </div>
    `;
}

// ---- ADMIN ----

function renderAdminLogin(container) {
    if (State.adminToken) {
        Router.navigate('admin_dashboard');
        return;
    }
    container.innerHTML = `
        <div class="p-6 flex justify-center mt-10 fade-in">
            <form onsubmit="handleAdminLogin(event)" class="bg-white dark:bg-gray-800 p-6 rounded-lg shadow-lg w-full max-w-sm border border-gray-200 dark:border-gray-700">
                <h2 class="text-xl font-bold mb-4 text-center">Admin Access</h2>
                <div class="relative mb-4">
                    <input type="password" id="adminPwd" placeholder="Password" required class="w-full p-3 border border-gray-400 rounded dark:bg-gray-700 dark:border-gray-600 pr-10 focus:outline-none focus:ring-2 focus:ring-blue-500 dark:focus:ring-blue-400">
                    <i class="fas fa-eye password-toggle" onclick="togglePassword(this, 'adminPwd')"></i>
                </div>
                <button type="submit" id="adminLoginBtn" class="w-full bg-blue-600 hover:bg-blue-700 active:scale-[0.99] text-white py-2.5 rounded font-bold transition-all flex items-center justify-center gap-2">
                    <span>Login</span>
                </button>
            </form>
        </div>
    `;
    setTimeout(() => {
        const inp = document.getElementById('adminPwd');
        if (inp) inp.focus();
    }, 100);
}

function togglePassword(icon, id) {
    const input = document.getElementById(id);
    if(input.type === 'password') { input.type = 'text'; icon.classList.replace('fa-eye', 'fa-eye-slash'); }
    else { input.type = 'password'; icon.classList.replace('fa-eye-slash', 'fa-eye'); }
}

async function handleAdminLogin(e) {
    e.preventDefault();
    const pwdInput = document.getElementById('adminPwd');
    const pwd = pwdInput ? pwdInput.value.trim() : '';
    if (!pwd) {
        customAlert("Please enter the admin password.");
        return;
    }

    const btn = document.getElementById('adminLoginBtn');
    if (btn) {
        btn.disabled = true;
        btn.classList.add('opacity-60', 'cursor-not-allowed');
    }

    showLoading(true, "Authenticating with Google Apps Script...");
    try {
        const res = await fetch('/api/admin/login', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({ password: pwd })
        });
        const text = await res.text();
        let json;
        try {
            json = JSON.parse(text);
        } catch (e) {
            if (text.trim().startsWith('<')) {
                throw new Error("Received an unexpected HTML response from Google services. The script may still be waking up. Please try again.");
            }
            throw new Error("Invalid response format from server.");
        }

        if (json.success) {
            localStorage.setItem('adminToken', pwd);
            State.adminToken = pwd;
            await Router.navigate('admin_dashboard');
        } else {
            // Show the exact message returned from the backend rather than assuming generic Invalid Password
            customAlert(json.message || "Invalid Password");
        }
    } catch(e) {
        customAlert(e.message || "Login error. Please check your connection and try again.");
    } finally {
        showLoading(false);
        if (btn) {
            btn.disabled = false;
            btn.classList.remove('opacity-60', 'cursor-not-allowed');
        }
    }
}

async function renderAdminDashboard(container, forceRefresh = false) {
    if(!State.adminToken) return Router.navigate('admin_login');
    const config = await loadMasterConfig(forceRefresh);
    
    container.innerHTML = `
        <div class="p-0 sm:p-4 fade-in pb-16">
            <div class="flex justify-between items-center mb-5 px-3 sm:px-0 pt-3 sm:pt-0">
                <h2 class="text-2xl font-display font-bold">Dashboard</h2>
            </div>
            
            <div class="mb-5 bg-white dark:bg-[#111] p-3 sm:p-5 sm:rounded-2xl shadow-sm border-y sm:border border-gray-400 dark:border-gray-800">
                <h3 class="font-bold mb-4 flex items-center justify-between text-lg">
                    Stores
                    <button onclick="createNewStorePrompt()" class="bg-gray-900 text-white dark:bg-white dark:text-gray-900 px-4 py-1.5 rounded-lg text-sm font-semibold transition-transform active:scale-95"><i class="fas fa-plus mr-1"></i> New</button>
                </h3>
                <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    ${config.stores.map(s => {
                        const today = new Date();
                        today.setHours(0,0,0,0);
                        const todayStr = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');
                        const closeStr = s.closingDate ? s.closingDate.substring(0, 10) : "";
                        const isPastDate = s.closingDate ? todayStr > closeStr : false;
                        const actuallyOpen = s.isOpen && !isPastDate;
                        const statusText = isPastDate ? 'CLOSED (Past Date)' : (s.isOpen ? 'OPEN' : 'CLOSED');
                        const isRetail = s.eventType === 'retail';
                        return `
                        <div class="border border-gray-300 dark:border-gray-800 p-4 rounded-xl flex flex-col justify-between h-full transition-all shadow-xs hover:shadow-md ${actuallyOpen ? 'bg-white dark:bg-[#151515]' : 'bg-red-50/40 dark:bg-red-950/10'}">
                            <div>
                                <div class="flex items-start justify-between gap-2 mb-2">
                                    <h4 class="font-bold text-base text-gray-900 dark:text-gray-100 leading-snug break-words flex-1" title="${escapeHTML(s.name)}">
                                        ${escapeHTML(s.name)}
                                    </h4>
                                    <span class="shrink-0 inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full ${isRetail ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-800' : 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800'}">
                                        <i class="fas ${isRetail ? 'fa-store' : 'fa-globe'} text-[9px]"></i>
                                        ${isRetail ? 'Retail' : 'Online'}
                                    </span>
                                </div>
                                <div class="flex flex-wrap items-center gap-2 mb-4 text-xs">
                                    <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-bold text-xs ${actuallyOpen ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800' : 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300 border border-red-200 dark:border-red-800'}">
                                        <span class="w-2 h-2 rounded-full ${actuallyOpen ? 'bg-emerald-500' : 'bg-red-500'}"></span>
                                        ${statusText}
                                    </span>
                                    ${closeStr ? `
                                        <span class="text-gray-500 dark:text-gray-400 flex items-center gap-1 font-medium">
                                            <i class="far fa-calendar-alt text-gray-400 text-xs"></i> Closes: ${closeStr}
                                        </span>
                                    ` : ''}
                                </div>
                            </div>
                            <div class="pt-3 border-t border-gray-200 dark:border-gray-800 flex items-center justify-between gap-2 mt-auto">
                                <button onclick="toggleStoreStatus('${s.id}', ${!s.isOpen})" class="text-xs px-3 py-1.5 rounded-lg font-semibold border border-gray-300 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-300 transition-colors">
                                    ${s.isOpen ? 'Set Closed' : 'Set Open'}
                                </button>
                                <div class="flex items-center gap-1.5">
                                    <button onclick="Router.navigate('admin_manage_store', {id: '${s.id}'})" class="bg-gray-900 hover:bg-black text-white dark:bg-white dark:text-gray-900 dark:hover:bg-gray-200 px-3.5 py-1.5 rounded-lg text-xs font-bold shadow-xs transition-transform active:scale-95 flex items-center gap-1.5">
                                        <span>Manage</span>
                                        <i class="fas fa-arrow-right text-[10px]"></i>
                                    </button>
                                    <button onclick="promptDeleteEvent('${s.id}', '${escapeHTML(s.name).replace(/'/g, "\\'")}')" class="text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 transition-colors p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30" title="Delete Event">
                                        <i class="fas fa-trash text-sm"></i>
                                    </button>
                                </div>
                            </div>
                        </div>
                    `}).join('')}
                </div>
            </div>
            
            <div id="adminWorkArea"></div>
        </div>
    `;
}

async function promptDeleteEvent(eventId, eventName) {
    const div = document.createElement('div');
    div.className = 'fixed inset-0 z-[100] flex items-center justify-center bg-black/60';
    div.innerHTML = `
        <div class="bg-white dark:bg-gray-900 text-gray-900 dark:text-white p-6 rounded-xl shadow-2xl max-w-sm w-full mx-4 border border-gray-200 dark:border-gray-800">
            <h3 class="text-lg font-bold mb-3 text-red-600">Delete Event</h3>
            <p class="text-sm text-gray-700 dark:text-gray-300 mb-2">You are about to delete <strong>${eventName}</strong>.</p>
            <p class="text-xs text-gray-500 dark:text-gray-400 mb-4">This action cannot be undone. To confirm, type <strong>delete</strong> below:</p>
            <input type="text" id="delete-confirm-input" class="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-red-500 mb-6" placeholder="Type delete here">
            <div class="flex justify-end gap-3">
                <button class="flex-1 bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300 px-4 py-2 rounded-lg text-sm font-bold" id="cd-cancel">Cancel</button>
                <button class="flex-1 bg-red-600 text-white px-4 py-2 rounded-lg text-sm font-bold opacity-50 cursor-not-allowed transition-colors" id="cd-ok" disabled>Delete Event</button>
            </div>
        </div>
    `;
    document.body.appendChild(div);

    const input = document.getElementById('delete-confirm-input');
    const okBtn = document.getElementById('cd-ok');

    input.addEventListener('input', (e) => {
        if (e.target.value === 'delete') {
            okBtn.disabled = false;
            okBtn.classList.remove('opacity-50', 'cursor-not-allowed');
            okBtn.classList.add('hover:bg-red-700');
        } else {
            okBtn.disabled = true;
            okBtn.classList.add('opacity-50', 'cursor-not-allowed');
            okBtn.classList.remove('hover:bg-red-700');
        }
    });

    document.getElementById('cd-cancel').onclick = () => { div.remove(); };
    okBtn.onclick = async () => { 
        div.remove(); 
        await apiCall('ADMIN_DELETE_EVENT', { eventId });
        renderAdminDashboard(document.getElementById('app-container'), true);
    };
}

async function createNewStorePrompt() {
    const name = prompt("Enter new store name:");
    if(name) {
        await apiCall('ADMIN_CREATE_STORE', { name });
        renderAdminDashboard(document.getElementById('app-container'), true);
    }
}

async function toggleStoreStatus(storeId, isOpen) {
    State.masterConfig = await apiCall('ADMIN_SAVE_STORE', { payload: { id: storeId, isOpen } });
    saveState();
    renderAdminDashboard(document.getElementById('app-container'), true);
}

// Store Management UI
function renderAdminProductsList(products, storeId) {
    return products.map((p, index) => `
        <div class="flex items-center gap-3 border border-gray-400 dark:border-gray-800 p-2.5 rounded-xl bg-white dark:bg-[#111] product-item" data-id="${p.id}">
            <div class="drag-handle cursor-grab active:cursor-grabbing text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 px-1 py-2">
                <i class="fas fa-grip-vertical"></i>
            </div>
            ${p.imageId ? `<img src="https://lh3.googleusercontent.com/d/${p.imageId}" class="w-12 h-12 object-cover rounded-lg">` : ''}
            <div class="flex-1 min-w-0">
                <p class="font-bold text-sm text-gray-900 dark:text-gray-100 break-words">${escapeHTML(p.name)}</p>
                ${p.description ? `<p class="text-xs text-gray-700 dark:text-gray-400 mt-0.5 break-words whitespace-pre-wrap">${escapeHTML(p.description)}</p>` : ''}
                <p class="text-xs font-semibold text-gray-600 dark:text-gray-400 mt-0.5">$${p.price.toFixed(2)}</p>
            </div>
            <button onclick="adminDeleteProduct('${storeId}', '${escapeHTML(p.id).replace(/'/g, "\\'")}')" class="text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 transition-colors p-2 ml-1" title="Delete Product"><i class="fas fa-trash"></i></button>
        </div>
    `).join('');
}

async function manageStore(storeId, initialTab = 'info') {
    const config = State.masterConfig.stores.find(s => s.id === storeId);
    const area = document.getElementById('app-container');
    window.scrollTo(0, 0);
    
    // Fetch products and orders
    const [products, orders] = await Promise.all([
        apiCall('GET_STORE', { eventId: storeId }),
        apiCall('ADMIN_GET_ORDERS', { eventId: storeId })
    ]);
    
    State.ordersCache = orders;
    State.productsCache = products;
    sessionStorage.setItem(`products_${storeId}`, JSON.stringify(products));

    area.innerHTML = `
        <div class="p-0 sm:p-4 fade-in pb-16">
            <div class="flex items-center justify-between mb-5 px-3 sm:px-0 pt-3 sm:pt-0">
                <div class="flex items-center gap-3">
                    <button onclick="Router.navigate('admin_dashboard')" class="text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white transition-colors">
                        <i class="fas fa-arrow-left text-lg"></i>
                    </button>
                    <h2 class="text-xl md:text-2xl font-display font-bold text-gray-900 dark:text-gray-100">Managing: ${config.name}</h2>
                </div>
            </div>
            <div class="bg-white dark:bg-[#111] p-3 sm:p-5 sm:rounded-2xl shadow-sm border-y sm:border border-gray-400 dark:border-gray-800 mb-6">
                <!-- TABS -->
                <div class="flex overflow-x-auto border-b border-gray-400 dark:border-gray-800 mb-4 text-sm font-semibold hide-scrollbar">
                    <button onclick="switchAdminTab('info')" id="tab-info" class="shrink-0 px-4 py-2 text-gray-900 dark:text-white border-b-2 border-gray-900 dark:border-white transition-colors">Info & Settings</button>
                    <button onclick="switchAdminTab('products')" id="tab-products" class="shrink-0 px-4 py-2 text-gray-700 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white transition-colors">Products</button>
                    <button onclick="switchAdminTab('orders')" id="tab-orders" class="shrink-0 px-4 py-2 text-gray-700 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white transition-colors">Orders</button>
                    <button onclick="switchAdminTab('summary')" id="tab-summary" class="shrink-0 px-4 py-2 text-gray-700 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white transition-colors">Summary</button>
                </div>

            <!-- SETTINGS TAB -->
            <div id="panel-info" class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                    <label class="block text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider mb-1">Fundraiser Name</label>
                    <input type="text" id="stName" value="${config.name || ''}" class="w-full p-2.5 border border-gray-400 dark:border-gray-800 rounded-lg dark:bg-[#1a1a1a] text-sm focus:outline-none focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-100 transition-all">
                </div>
                <div class="bg-indigo-50/70 dark:bg-indigo-950/40 border-2 border-indigo-500/70 dark:border-indigo-400/60 rounded-xl p-3 shadow-xs">
                    <div class="flex items-center justify-between mb-1.5">
                        <label for="stEventType" class="text-xs font-bold text-indigo-700 dark:text-indigo-300 uppercase tracking-wider flex items-center gap-1.5 cursor-pointer">
                            <i class="fas fa-store text-indigo-600 dark:text-indigo-400"></i>
                            <span>Store Type</span>
                        </label>
                        <span class="inline-flex items-center gap-1 bg-indigo-600 text-white text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full tracking-wide">
                            <i class="fas fa-star text-[8px]"></i> Important
                        </span>
                    </div>
                    <select id="stEventType" onchange="updateStoreTypeDescription(this.value)" class="w-full p-2.5 font-bold text-sm border-2 border-indigo-300 dark:border-indigo-600 rounded-lg dark:bg-[#1a1a1a] bg-white text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:focus:ring-indigo-400 transition-all cursor-pointer shadow-xs">
                        <option value="online" ${(!config.eventType || config.eventType === 'online') ? 'selected' : ''}>Online Store (Collect Later)</option>
                        <option value="retail" ${(config.eventType === 'retail') ? 'selected' : ''}>Retail Store (In Person)</option>
                    </select>
                    <p id="stEventTypeHelper" class="text-xs text-indigo-900/80 dark:text-indigo-200/80 mt-1.5 font-medium flex items-center gap-1.5">
                        <i class="fas fa-info-circle shrink-0"></i>
                        <span>${(!config.eventType || config.eventType === 'online') ? 'Online: Pre-orders with collection at a later date.' : 'Retail: Walk-in point-of-sale for instant in-person sales.'}</span>
                    </p>
                </div>
                <div>
                    <label class="block text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider mb-1">Closing Date</label>
                    <input type="date" id="stClose" value="${config.closingDate ? config.closingDate.split('T')[0] : ''}" class="w-full p-2.5 border border-gray-400 dark:border-gray-800 rounded-lg dark:bg-[#1a1a1a] text-sm focus:outline-none focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-100 transition-all">
                </div>
                <div>
                    <label class="block text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider mb-1">PayNow Number</label>
                    <input type="text" id="stPaynow" value="${config.paynowNumber || ''}" class="w-full p-2.5 border border-gray-400 dark:border-gray-800 rounded-lg dark:bg-[#1a1a1a] text-sm focus:outline-none focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-100 transition-all">
                </div>
                <div>
                    <label class="block text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider mb-1">Banner Image (Will overwrite existing)</label>
                    <input type="file" id="stBanner" accept="image/*" class="w-full text-sm file:mr-4 file:py-1.5 file:px-4 file:rounded-full file:border-0 file:text-xs file:font-semibold file:bg-gray-100 file:text-gray-700 hover:file:bg-gray-200 dark:file:bg-gray-800 dark:file:text-gray-300">
                </div>
                <div class="md:col-span-2">
                    <label class="block text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider mb-1">Info Rich Text</label>
                    <div class="border border-gray-400 dark:border-gray-800 rounded-lg overflow-hidden focus-within:ring-2 focus-within:ring-gray-900 dark:focus-within:ring-gray-100 transition-all">
                        <div id="stInfo" class="min-h-[120px] text-sm dark:bg-[#1a1a1a] bg-white">${config.infoHtml || ''}</div>
                    </div>
                </div>
                <div class="md:col-span-2">
                    <label class="block text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider mb-1">Order Processing Email Message</label>
                    <textarea id="stEmailProcessing" class="w-full p-2.5 border border-gray-400 dark:border-gray-800 rounded-lg text-sm dark:bg-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-100 transition-all overflow-hidden resize-none">${config.emailProcessing || ''}</textarea>
                </div>
                <div class="md:col-span-2">
                    <label class="block text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider mb-1">Payment Confirmed Email Message</label>
                    <textarea id="stEmailConfirmed" class="w-full p-2.5 border border-gray-400 dark:border-gray-800 rounded-lg text-sm dark:bg-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-100 transition-all overflow-hidden resize-none">${config.emailConfirmed || ''}</textarea>
                </div>
                <div class="md:col-span-2 mt-2">
                    <button onclick="saveStoreSettings('${storeId}')" class="w-full bg-gray-900 text-white dark:bg-white dark:text-gray-900 py-2.5 rounded-lg font-bold shadow-md hover:bg-gray-800 dark:hover:bg-gray-100 transition-colors active:scale-95">Save Settings</button>
                </div>
            </div>

            <!-- PRODUCTS TAB -->
            <div id="panel-products" class="hidden">
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div class="bg-gray-50 dark:bg-[#1a1a1a] p-3 md:p-4 rounded-xl border border-gray-400 dark:border-gray-800">
                        <h4 class="font-bold text-sm mb-3">Products' Summary List Image / File</h4>
                        ${config.summaryImageId ? `
                            <div class="mb-3 p-2 bg-white dark:bg-gray-800 rounded border border-gray-300 dark:border-gray-700 flex justify-between items-center gap-2">
                                <span class="text-xs text-green-600 dark:text-green-400 font-bold flex-1 min-w-0 break-all"><i class="fas fa-check-circle mr-1"></i> Image: ${escapeHTML(config.summaryImageName || 'Image uploaded')}</span>
                                <button onclick="adminRemoveSummaryFile('${storeId}', 'image')" class="text-red-500 hover:text-red-700 text-xs font-bold shrink-0"><i class="fas fa-trash"></i> Remove</button>
                            </div>
                        ` : ''}
                        <div class="mb-3 relative">
                            <label id="summaryImageLabel" for="summaryImage" class="block w-full text-center p-3 px-4 border border-dashed border-gray-400 dark:border-gray-600 rounded-lg cursor-pointer text-sm bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors break-all overflow-hidden">Choose Products Summary Image</label>
                            <input type="file" id="summaryImage" accept="image/*" class="absolute inset-0 w-full h-full opacity-0 cursor-pointer" onchange="document.getElementById('summaryImageLabel').textContent = this.files[0] ? this.files[0].name : 'Choose Products Summary Image'">
                        </div>
                        <button onclick="adminUploadSummaryFile('${storeId}', 'image')" class="w-full bg-blue-600 text-white py-2 rounded-lg font-bold text-sm transition-transform active:scale-95 hover:bg-blue-700 mb-4">Upload Image</button>

                        ${config.summaryPdfId ? `
                            <div class="mb-3 p-2 bg-white dark:bg-gray-800 rounded border border-gray-300 dark:border-gray-700 flex justify-between items-center gap-2">
                                <span class="text-xs text-green-600 dark:text-green-400 font-bold flex-1 min-w-0 break-all"><i class="fas fa-check-circle mr-1"></i> PDF: ${escapeHTML(config.summaryPdfName || 'PDF uploaded')}</span>
                                <button onclick="adminRemoveSummaryFile('${storeId}', 'pdf')" class="text-red-500 hover:text-red-700 text-xs font-bold shrink-0"><i class="fas fa-trash"></i> Remove</button>
                            </div>
                        ` : ''}
                        <div class="mb-3 relative">
                            <label id="summaryPdfLabel" for="summaryPdf" class="block w-full text-center p-3 px-4 border border-dashed border-gray-400 dark:border-gray-600 rounded-lg cursor-pointer text-sm bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors break-all overflow-hidden">Choose Products Summary PDF</label>
                            <input type="file" id="summaryPdf" accept="application/pdf" class="absolute inset-0 w-full h-full opacity-0 cursor-pointer" onchange="document.getElementById('summaryPdfLabel').textContent = this.files[0] ? this.files[0].name : 'Choose Products Summary PDF'">
                        </div>
                        <button onclick="adminUploadSummaryFile('${storeId}', 'pdf')" class="w-full bg-blue-600 text-white py-2 rounded-lg font-bold text-sm transition-transform active:scale-95 hover:bg-blue-700 mb-2">Upload PDF</button>
                    </div>
                    <div class="bg-gray-50 dark:bg-[#1a1a1a] p-3 md:p-4 rounded-xl border border-gray-400 dark:border-gray-800">
                        <h4 class="font-bold text-sm mb-3">Add Product</h4>
                        <div class="grid grid-cols-2 gap-2 mb-2">
                            <input type="text" id="pName" placeholder="Name" class="w-full p-2 border border-gray-400 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-[#222]">
                            <input type="number" id="pPrice" placeholder="Price" class="w-full p-2 border border-gray-400 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-[#222]">
                        </div>
                        <textarea id="pDesc" placeholder="Description" rows="1" class="w-full p-2 border border-gray-400 dark:border-gray-700 rounded-lg mb-2 text-sm bg-white dark:bg-[#222] resize-none overflow-hidden" oninput="this.style.height = 'auto'; this.style.height = this.scrollHeight + 'px'"></textarea>
                        <div class="mb-3 relative">
                            <label for="pImg" class="block w-full text-center p-2 border border-dashed border-gray-400 dark:border-gray-600 rounded-lg cursor-pointer text-sm bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">Choose Product Image</label>
                            <input type="file" id="pImg" accept="image/*" class="absolute inset-0 w-full h-full opacity-0 cursor-pointer" onchange="this.previousElementSibling.textContent = this.files[0] ? this.files[0].name : 'Choose Product Image'">
                        </div>
                        <button onclick="adminAddProduct('${storeId}')" class="w-full bg-gray-900 text-white dark:bg-white dark:text-gray-900 py-2 rounded-lg font-bold text-sm transition-transform active:scale-95">Add Item</button>
                    </div>
                </div>
                <div id="adminProductsList" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 mt-4">
                    ${renderAdminProductsList(products, storeId)}
                </div>
            </div>

            <!-- ORDERS TAB -->
            <div id="panel-orders" class="hidden">
                <div class="relative mb-4 flex gap-2">
                    <div class="relative flex-1">
                        <i class="fas fa-search absolute left-3 top-3.5 text-gray-400 text-sm"></i>
                        <input type="text" id="orderSearch" onkeyup="filterAdminOrders()" placeholder="Search Name, Phone, ID, Remark..." class="w-full px-9 py-3 border border-gray-400 dark:border-gray-800 rounded-lg text-sm dark:bg-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-gray-900 transition-all">
                        <button onclick="document.getElementById('orderSearch').value=''; filterAdminOrders();" class="absolute right-3 top-3.5 text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors" title="Clear Search"><i class="fas fa-times"></i></button>
                    </div>
                    <select id="orderFilter" onchange="filterAdminOrders()" class="p-3 border border-gray-400 dark:border-gray-800 rounded-lg text-sm dark:bg-[#1a1a1a] focus:outline-none focus:ring-2 focus:ring-gray-900 transition-all w-32 shrink-0">
                        <option value="all">All</option>
                        <option value="not_collected">Not Collected</option>
                        <option value="collected">Collected</option>
                        <option value="paid">Paid</option>
                        <option value="unpaid">Unpaid</option>
                    </select>
                </div>
                <div id="ordersList" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 h-[calc(100vh-280px)] overflow-y-auto pr-1">
                    ${renderOrderList(orders, storeId)}
                </div>
            </div>

            <!-- SUMMARY TAB -->
            <div id="panel-summary" class="hidden">
                ${renderAdminSummary(orders, products, storeId)}
            </div>
        </div>
        </div>
    `;

    setTimeout(() => {
        // Initialize Quill Rich Text
        window.quillEditor = new Quill('#stInfo', {
            theme: 'snow',
            modules: {
                toolbar: [
                    [{ 'font': [] }],
                    ['bold', 'italic', 'underline', 'strike'],
                    [{ 'color': [] }, { 'background': [] }],
                    ['emoji'],
                    ['clean']
                ],
                "emoji-toolbar": true,
                "emoji-shortname": true,
            }
        });

        // Setup Auto-expanding Textarea
        const stEmailProcessing = document.getElementById('stEmailProcessing');
        const stEmailConfirmed = document.getElementById('stEmailConfirmed');
        const autoExpand = function() {
            this.style.height = 'auto';
            this.style.height = (this.scrollHeight) + 'px';
        };
        if(stEmailProcessing) {
            stEmailProcessing.addEventListener('input', autoExpand);
            autoExpand.call(stEmailProcessing);
        }
        if(stEmailConfirmed) {
            stEmailConfirmed.addEventListener('input', autoExpand);
            autoExpand.call(stEmailConfirmed);
        }
        
        // Setup Sortable for products
        const productsListEl = document.getElementById('adminProductsList');
        if (productsListEl && window.Sortable) {
            new Sortable(productsListEl, {
                handle: '.drag-handle',
                animation: 150,
                onEnd: async function (evt) {
                    // Update cache array
                    const itemEl = evt.item;
                    const oldIndex = evt.oldIndex;
                    const newIndex = evt.newIndex;
                    if (oldIndex === newIndex) return;
                    
                    const movedItem = State.productsCache.splice(oldIndex, 1)[0];
                    State.productsCache.splice(newIndex, 0, movedItem);
                    sessionStorage.setItem(`products_${storeId}`, JSON.stringify(State.productsCache));
                    
                    // Save array of IDs in the new order
                    const productIds = State.productsCache.map(p => p.id);
                    await apiCall('ADMIN_REORDER_PRODUCTS', { eventId: storeId, productIds }, true);
                }
            });
        }
        
        switchAdminTab(initialTab);
    }, 50);
}

function switchAdminTab(tab) {
    ['info', 'products', 'orders', 'summary'].forEach(t => {
        document.getElementById(`tab-${t}`).className = `shrink-0 px-4 py-3 font-semibold transition-colors ${t===tab ? 'text-gray-900 dark:text-white border-b-2 border-gray-900 dark:border-white' : 'text-gray-700 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'}`;
        document.getElementById(`panel-${t}`).classList.toggle('hidden', t !== tab);

    });
}

// Image compressor helper
function compressImage(file, maxSize = 800) {
    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                const canvas = document.createElement('canvas');
                let w = img.width, h = img.height;
                if (w > maxSize || h > maxSize) {
                    if (w > h) { h = (h/w)*maxSize; w = maxSize; }
                    else { w = (w/h)*maxSize; h = maxSize; }
                }
                canvas.width = w; canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, w, h);
                resolve(canvas.toDataURL('image/jpeg', 0.8));
            };
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
    });
}

async function saveStoreSettings(id) {
    const bannerInput = document.getElementById('stBanner');
    let imageBase64 = null, mimeType = null;
    if (bannerInput.files.length > 0) {
        imageBase64 = await compressImage(bannerInput.files[0], 1200);
        mimeType = 'image/jpeg';
    }

    let infoHtml = '';
    const stInfo = document.getElementById('stInfo');
    if (window.quillEditor) {
        infoHtml = window.quillEditor.root.innerHTML;
    } else if (stInfo) {
        infoHtml = stInfo.innerHTML;
    }

    const payload = {
        id,
        name: document.getElementById('stName').value,
        eventType: document.getElementById('stEventType').value,
        closingDate: document.getElementById('stClose').value,
        paynowNumber: document.getElementById('stPaynow').value,
        infoHtml: infoHtml,
        emailProcessing: document.getElementById('stEmailProcessing').value,
        emailConfirmed: document.getElementById('stEmailConfirmed').value
    };
    if (imageBase64) {
        payload.imageBase64 = imageBase64;
        payload.mimeType = mimeType;
    }
    
    State.masterConfig = await apiCall('ADMIN_SAVE_STORE', { payload });
    saveState();
    renderAdminDashboard(document.getElementById('app-container'), true);
}

window.updateStoreTypeDescription = function(val) {
    const helper = document.getElementById('stEventTypeHelper');
    if (!helper) return;
    const textSpan = helper.querySelector('span');
    if (textSpan) {
        textSpan.textContent = val === 'retail' 
            ? 'Retail: Walk-in point-of-sale for instant in-person sales.' 
            : 'Online: Pre-orders with collection at a later date.';
    }
};

async function adminUploadSummaryFile(eventId, type) {
    const fileInput = document.getElementById(type === 'image' ? 'summaryImage' : 'summaryPdf');
    if (!fileInput.files || fileInput.files.length === 0) {
        customAlert('Please select a file first.');
        return;
    }
    const file = fileInput.files[0];
    let summaryFileBase64 = null;
    let summaryFileMimeType = file.type;
    
    if (type === 'pdf') {
        summaryFileBase64 = await new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = e => resolve(e.target.result);
            reader.readAsDataURL(file);
        });
    } else {
        summaryFileBase64 = await compressImage(file, 2400);
        summaryFileMimeType = 'image/jpeg';
    }
    
    const payload = { id: eventId };
    if (type === 'image') {
        payload.summaryImageBase64 = summaryFileBase64;
        payload.summaryImageMimeType = summaryFileMimeType;
        payload.summaryImageName = file.name;
    } else {
        payload.summaryPdfBase64 = summaryFileBase64;
        payload.summaryPdfMimeType = summaryFileMimeType;
        payload.summaryPdfName = file.name;
    }
    
    State.masterConfig = await apiCall('ADMIN_SAVE_STORE', { payload });
    saveState();
    manageStore(eventId, 'products');
}
async function adminRemoveSummaryFile(eventId, type) {
    if(await customConfirm("Remove summary file?")) {
        const payload = { id: eventId };
        if (type === 'image') {
            payload.removeSummaryImage = true;
        } else {
            payload.removeSummaryPdf = true;
        }
        State.masterConfig = await apiCall('ADMIN_SAVE_STORE', { payload });
        saveState();
        manageStore(eventId, 'products');
    }
}

async function adminAddProduct(eventId) {
    const fileInput = document.getElementById('pImg');
    let imageBase64 = null, mimeType = null;
    if (fileInput.files.length > 0) {
        imageBase64 = await compressImage(fileInput.files[0], 500); // Smaller for product thumbnail
        mimeType = 'image/jpeg';
    }
    const product = {
        name: document.getElementById('pName').value,
        price: parseFloat(document.getElementById('pPrice').value),
        description: document.getElementById('pDesc').value,
        imageBase64, mimeType
    };
    const updatedProducts = await apiCall('ADMIN_SAVE_PRODUCT', { eventId, product });
    State.productsCache = updatedProducts;
    sessionStorage.setItem(`products_${eventId}`, JSON.stringify(updatedProducts));
    // manageStore(eventId, 'products');
    document.getElementById('pName').value = '';
    document.getElementById('pPrice').value = '';
    document.getElementById('pDesc').value = '';
    const pImg = document.getElementById('pImg');
    if (pImg) {
        pImg.value = '';
        if (pImg.previousElementSibling) {
            pImg.previousElementSibling.textContent = 'Choose Product Image';
        }
    }
    document.getElementById('adminProductsList').innerHTML = renderAdminProductsList(State.productsCache, eventId);
    const productsListEl = document.getElementById('adminProductsList');
    if (productsListEl && window.Sortable) {
        new Sortable(productsListEl, {
            handle: '.drag-handle',
            animation: 150,
            onEnd: async function (evt) {
                const oldIndex = evt.oldIndex;
                const newIndex = evt.newIndex;
                if (oldIndex === newIndex) return;
                const movedItem = State.productsCache.splice(oldIndex, 1)[0];
                State.productsCache.splice(newIndex, 0, movedItem);
                sessionStorage.setItem(`products_${eventId}`, JSON.stringify(State.productsCache));
                const productIds = State.productsCache.map(p => p.id);
                await apiCall('ADMIN_REORDER_PRODUCTS', { eventId, productIds }, true);
            }
        });
    }
}

async function adminDeleteProduct(eventId, productId) {
    if(await customConfirm("Delete item?")) {
        await apiCall('ADMIN_DELETE_PRODUCT', { eventId, productId });
        State.productsCache = State.productsCache.filter(p => p.id !== productId);
        sessionStorage.setItem(`products_${eventId}`, JSON.stringify(State.productsCache));
        document.getElementById('adminProductsList').innerHTML = renderAdminProductsList(State.productsCache, eventId);
    }
}



function renderOrderRemarkContent(storeId, orderId, remarks) {
    const escapedOrderId = escapeHTML(orderId).replace(/'/g, "\\'");
    if (remarks && remarks.trim().length > 0) {
        return `
            <div class="bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50 rounded-lg p-2.5 text-xs">
                <div class="flex items-center justify-between gap-2 mb-1.5 border-b border-amber-200/70 dark:border-amber-900/40 pb-1">
                    <span class="font-bold text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-1.5 uppercase tracking-wide">
                        <i class="fas fa-sticky-note text-amber-600 dark:text-amber-400"></i> Remarks
                    </span>
                    <div class="flex items-center gap-2">
                        <button type="button" id="btn-edit-remark-${escapeHTML(orderId)}" onclick="startEditRemark('${storeId}', '${escapedOrderId}')" class="text-blue-600 hover:text-blue-700 dark:text-blue-400 font-semibold text-[11px] flex items-center gap-1 hover:underline transition-colors" title="Edit Remarks">
                            <i class="fas fa-edit text-[10px]"></i> Edit
                        </button>
                        <button type="button" id="btn-delete-remark-${escapeHTML(orderId)}" onclick="deleteRemark('${storeId}', '${escapedOrderId}')" class="text-red-600 hover:text-red-700 dark:text-red-400 font-semibold text-[11px] flex items-center gap-1 hover:underline transition-colors" title="Delete Remarks">
                            <i class="fas fa-trash-alt text-[10px]"></i> Delete
                        </button>
                    </div>
                </div>
                <div class="text-xs text-gray-800 dark:text-gray-200 break-words whitespace-pre-wrap leading-relaxed select-text">${escapeHTML(remarks)}</div>
            </div>
        `;
    }
    return `
        <button type="button" onclick="startEditRemark('${storeId}', '${escapedOrderId}')" class="w-full text-xs font-semibold py-1.5 px-3 rounded-lg border border-dashed border-gray-300 dark:border-gray-700 text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200 hover:bg-gray-100/60 dark:hover:bg-gray-800/40 transition-colors flex items-center justify-center gap-1.5">
            <i class="fas fa-plus text-[10px]"></i> Add Remark
        </button>
    `;
}

function startEditRemark(storeId, orderId) {
    const container = document.getElementById(`remark-section-${orderId}`);
    if (!container) return;
    const order = State.ordersCache.find(o => o.orderId === orderId);
    const currentRemark = (order && order.remarks) ? order.remarks : '';
    const escapedOrderId = escapeHTML(orderId).replace(/'/g, "\\'");
    
    container.innerHTML = `
        <div class="bg-gray-100 dark:bg-gray-800/80 border border-gray-300 dark:border-gray-600 rounded-lg p-2.5 text-xs">
            <div class="flex items-center justify-between gap-2 mb-1.5">
                <span class="font-bold text-[11px] text-gray-700 dark:text-gray-300 flex items-center gap-1.5 uppercase tracking-wide">
                    <i class="fas fa-sticky-note text-amber-500"></i> ${currentRemark ? 'Edit' : 'Add'} Remarks
                </span>
                <span class="text-[10px] text-gray-500 dark:text-gray-400 italic">Admin only</span>
            </div>
            <textarea id="remark-input-${escapeHTML(orderId)}" class="w-full p-2 text-xs rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-black text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-gray-900 dark:focus:ring-gray-300 break-words resize-y" rows="3" placeholder="Enter order remarks (visible only to admins)...">${escapeHTML(currentRemark)}</textarea>
            <div class="flex justify-end gap-2 mt-2">
                <button type="button" id="btn-cancel-remark-${escapeHTML(orderId)}" onclick="cancelEditRemark('${storeId}', '${escapedOrderId}')" class="px-3 py-1 rounded-lg text-xs font-semibold bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-300 transition-colors">
                    Cancel
                </button>
                <button type="button" id="btn-save-remark-${escapeHTML(orderId)}" onclick="saveRemark('${storeId}', '${escapedOrderId}')" class="px-3 py-1 rounded-lg text-xs font-bold bg-gray-900 hover:bg-black text-white dark:bg-white dark:hover:bg-gray-200 dark:text-black transition-colors flex items-center gap-1.5">
                    <i class="fas fa-check text-[10px]"></i> Save
                </button>
            </div>
        </div>
    `;
    const textarea = document.getElementById(`remark-input-${orderId}`);
    if (textarea) {
        textarea.focus();
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }
}

function cancelEditRemark(storeId, orderId) {
    const container = document.getElementById(`remark-section-${orderId}`);
    if (!container) return;
    const order = State.ordersCache.find(o => o.orderId === orderId);
    container.innerHTML = renderOrderRemarkContent(storeId, orderId, order ? order.remarks : '');
}

async function saveRemark(storeId, orderId) {
    const input = document.getElementById(`remark-input-${orderId}`);
    if (!input) return;
    const saveBtn = document.getElementById(`btn-save-remark-${orderId}`);
    const cancelBtn = document.getElementById(`btn-cancel-remark-${orderId}`);
    const newRemarks = input.value.trim();
    const order = State.ordersCache.find(o => o.orderId === orderId);
    const oldRemarks = (order && order.remarks) ? order.remarks.trim() : '';

    if (newRemarks === oldRemarks) {
        cancelEditRemark(storeId, orderId);
        return;
    }

    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.innerHTML = '<i class="fas fa-spinner fa-spin text-[10px]"></i> Saving...';
        saveBtn.classList.add('opacity-75', 'cursor-not-allowed');
    }
    if (cancelBtn) cancelBtn.disabled = true;
    input.disabled = true;

    try {
        await apiCall('ADMIN_UPDATE_ORDER_REMARKS', { eventId: storeId, orderId: orderId, remarks: newRemarks }, true);
        if (order) order.remarks = newRemarks;
        const container = document.getElementById(`remark-section-${orderId}`);
        if (container) {
            container.innerHTML = renderOrderRemarkContent(storeId, orderId, newRemarks);
        }
        const card = document.querySelector(`.order-card[data-id="${orderId}"]`);
        if (card && order) {
            card.setAttribute('data-search', `${(order.customer || '').toLowerCase()} ${order.contact || ''} ${(order.orderId || '').toLowerCase()} ${(newRemarks || '').toLowerCase()}`);
        }
    } catch(err) {
        if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.innerHTML = '<i class="fas fa-check text-[10px]"></i> Save';
            saveBtn.classList.remove('opacity-75', 'cursor-not-allowed');
        }
        if (cancelBtn) cancelBtn.disabled = false;
        input.disabled = false;
        customAlert("Failed to save remarks to sheet: " + err.message);
    }
}

async function deleteRemark(storeId, orderId) {
    if (!await customConfirm("Are you sure you want to delete the remarks for this order?")) {
        return;
    }
    const deleteBtn = document.getElementById(`btn-delete-remark-${orderId}`);
    const editBtn = document.getElementById(`btn-edit-remark-${orderId}`);

    if (deleteBtn) {
        deleteBtn.disabled = true;
        deleteBtn.innerHTML = '<i class="fas fa-spinner fa-spin text-[10px]"></i> Deleting...';
        deleteBtn.classList.add('opacity-75', 'cursor-not-allowed');
    }
    if (editBtn) {
        editBtn.disabled = true;
        editBtn.classList.add('opacity-50', 'pointer-events-none');
    }

    try {
        await apiCall('ADMIN_UPDATE_ORDER_REMARKS', { eventId: storeId, orderId: orderId, remarks: "" }, true);
        const order = State.ordersCache.find(o => o.orderId === orderId);
        if (order) order.remarks = "";
        const container = document.getElementById(`remark-section-${orderId}`);
        if (container) {
            container.innerHTML = renderOrderRemarkContent(storeId, orderId, "");
        }
        const card = document.querySelector(`.order-card[data-id="${orderId}"]`);
        if (card && order) {
            card.setAttribute('data-search', `${(order.customer || '').toLowerCase()} ${order.contact || ''} ${(order.orderId || '').toLowerCase()}`);
        }
    } catch(err) {
        if (deleteBtn) {
            deleteBtn.disabled = false;
            deleteBtn.innerHTML = '<i class="fas fa-trash-alt text-[10px]"></i> Delete';
            deleteBtn.classList.remove('opacity-75', 'cursor-not-allowed');
        }
        if (editBtn) {
            editBtn.disabled = false;
            editBtn.classList.remove('opacity-50', 'pointer-events-none');
        }
        customAlert("Failed to delete remarks from sheet: " + err.message);
    }
}

function renderOrderList(orders, storeId) {
    if(!orders || orders.length === 0) return '<p class="text-sm text-gray-700 dark:text-gray-400">No orders.</p>';
    return orders.map(o => `
        <div class="border p-3.5 sm:p-4 rounded-xl dark:border-gray-700 bg-gray-50 dark:bg-gray-900 order-card mb-3" data-id="${escapeHTML(o.orderId)}" data-search="${escapeHTML(o.customer).toLowerCase()} ${escapeHTML(o.contact)} ${escapeHTML(o.orderId).toLowerCase()} ${escapeHTML(o.remarks || '').toLowerCase()}" data-status="${escapeHTML(o.status || 'Not Collected')}" data-payment="${o.paymentConfirmed ? 'paid' : 'unpaid'}">
            <div class="flex flex-col sm:flex-row sm:justify-between sm:items-start mb-2.5 gap-2">
                <div class="flex-1 min-w-0">
                    <p class="font-bold text-base text-gray-900 dark:text-gray-100 break-words">${escapeHTML(o.customer)}</p>
                    <p class="text-xs text-gray-600 dark:text-gray-400 break-all font-mono">${escapeHTML(o.orderId)}</p>
                    ${o.custType ? `<p class="text-xs text-indigo-600 dark:text-indigo-400 mt-1 font-bold break-words">${escapeHTML(o.custType)} ${o.custRelationName ? `(${escapeHTML(o.custRelationName)})` : ''}</p>` : ''}
                    <div class="flex gap-2 mt-2.5 flex-wrap">
                        <a href="https://wa.me/65${escapeHTML(o.contact).replace(/\D/g, '')}" target="_blank" class="bg-green-600 hover:bg-green-700 text-white w-9 h-9 rounded-lg flex items-center justify-center transition-colors shadow-sm" title="WhatsApp"><i class="fab fa-whatsapp text-base"></i></a>
                        <a href="tel:+65${escapeHTML(o.contact).replace(/\D/g, '')}" class="bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-200 w-9 h-9 rounded-lg flex items-center justify-center transition-colors shadow-sm" title="Call"><i class="fas fa-phone-alt text-base"></i></a>
                    </div>
                </div>
                <div class="flex sm:flex-col justify-between sm:justify-start items-center sm:items-end gap-2 pt-1 sm:pt-0 border-t sm:border-t-0 border-gray-200 dark:border-gray-800 sm:shrink-0">
                    <p class="font-bold text-blue-600 text-lg sm:text-xl">$${o.total.toFixed(2)}</p>
                    <label id="payment-badge-${escapeHTML(o.orderId)}" class="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-all shadow-sm ${o.paymentConfirmed ? 'bg-emerald-100 text-emerald-900 border-emerald-400 dark:bg-emerald-950/80 dark:text-emerald-200 dark:border-emerald-600 ring-1 ring-emerald-400/30' : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-700/60 dark:hover:bg-amber-950/60'}">
                        <input type="checkbox" class="w-4 h-4 shrink-0 rounded text-emerald-600 accent-emerald-600 focus:ring-emerald-500 cursor-pointer" ${o.paymentConfirmed ? 'checked' : ''} onchange="updateOrdPaymentStatus('${storeId}', '${escapeHTML(o.orderId).replace(/'/g, "\\'")}', this.checked, this)">
                        <span class="select-none font-bold">PAYMENT</span>
                    </label>
                </div>
            </div>
            <ul class="text-xs text-gray-700 dark:text-gray-300 my-2.5 list-disc pl-4 space-y-1 bg-white/60 dark:bg-black/20 p-2 rounded-lg border border-gray-200 dark:border-gray-800 break-words">
                ${o.items.map(i => `<li class="break-words">${i.qty}x ${escapeHTML(i.name)}</li>`).join('')}
            </ul>
            <div id="remark-section-${escapeHTML(o.orderId)}" class="my-2.5">
                ${renderOrderRemarkContent(storeId, o.orderId, o.remarks || '')}
            </div>
            <div class="flex flex-col gap-3 mt-3 pt-2 border-t border-gray-200 dark:border-gray-800">
                <div class="flex items-center">
                    <label id="collected-badge-${escapeHTML(o.orderId)}" class="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-all shadow-sm ${o.status === 'Collected' ? 'bg-emerald-100 text-emerald-900 border-emerald-400 dark:bg-emerald-950/80 dark:text-emerald-200 dark:border-emerald-600 ring-1 ring-emerald-400/30' : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-700/60 dark:hover:bg-amber-950/60'}">
                        <input type="checkbox" class="w-4 h-4 shrink-0 rounded text-emerald-600 accent-emerald-600 focus:ring-emerald-500 cursor-pointer" ${o.status === 'Collected' ? 'checked' : ''} onchange="updateOrdCollectedStatus('${storeId}', '${escapeHTML(o.orderId).replace(/'/g, "\\'")}', this.checked, this)">
                        <span class="select-none font-bold">Collected</span>
                    </label>
                </div>
                <div class="flex items-center justify-between gap-4">
                    <div class="flex items-center gap-3">
                        ${o.imageUrl && o.imageUrl !== 'No Image' ? `
                            <a href="${escapeHTML(o.imageUrl)}" target="_blank" class="text-xs text-blue-500 hover:text-blue-600 font-bold" title="View Receipt"><i class="fas fa-file-invoice"></i> View</a>
                            <button onclick="adminDeleteReceipt('${storeId}', '${escapeHTML(o.orderId).replace(/'/g, "\\'")}')" class="text-xs text-red-500 hover:text-red-600 font-bold" title="Delete Receipt"><i class="fas fa-trash-alt"></i></button>
                            <button onclick="if(confirm('Any existing records will be replaced. Proceed?')) document.getElementById('admin-receipt-${escapeHTML(o.orderId)}').click()" class="text-xs text-blue-500 hover:text-blue-600 font-bold" title="Upload Receipt"><i class="fas fa-upload"></i> Upload Receipt</button>
                        ` : `
                            <span class="text-xs text-gray-500 italic"><i class="fas fa-times-circle mr-1"></i>No Receipt</span>
                            <button onclick="document.getElementById('admin-receipt-${escapeHTML(o.orderId)}').click()" class="text-xs text-blue-500 hover:text-blue-600 font-bold" title="Upload Receipt"><i class="fas fa-upload"></i> Upload Receipt</button>
                        `}
                        <input type="file" id="admin-receipt-${escapeHTML(o.orderId)}" class="hidden" accept="image/*" onchange="handleAdminReceiptUpload(event, '${storeId}', '${escapeHTML(o.orderId).replace(/'/g, "\\'")}', '${escapeHTML(o.customer).replace(/'/g, "\\'")}')">
                    </div>
                    <div class="flex items-center gap-3">
                        <button onclick="adminResendEmail('${storeId}', '${escapeHTML(o.orderId).replace(/'/g, "\\'")}')" class="text-gray-400 hover:text-blue-500 transition-colors" title="Resend Email"><i class="fas fa-envelope text-sm"></i></button>
                        <button onclick="adminEditOrderModal('${storeId}', '${escapeHTML(o.orderId).replace(/'/g, "\\'")}')" class="text-gray-400 hover:text-blue-500 transition-colors" title="Edit Order"><i class="fas fa-edit text-sm"></i></button>
                        <button onclick="adminDeleteOrder('${storeId}', '${escapeHTML(o.orderId).replace(/'/g, "\\'")}')" class="text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 transition-colors" title="Delete Order"><i class="fas fa-trash text-sm"></i></button>
                    </div>
                </div>
            </div>
        </div>
    `).join('');
}

function filterAdminOrders() {
    const term = document.getElementById('orderSearch').value.toLowerCase();
    const filter = document.getElementById('orderFilter').value;
    document.querySelectorAll('.order-card').forEach(card => {
        const matchesSearch = card.getAttribute('data-search').includes(term);
        const status = card.getAttribute('data-status');
        const payment = card.getAttribute('data-payment');
        
        let matchesFilter = true;
        if (filter === 'collected' && status !== 'Collected') matchesFilter = false;
        if (filter === 'not_collected' && status === 'Collected') matchesFilter = false;
        if (filter === 'paid' && payment !== 'paid') matchesFilter = false;
        if (filter === 'unpaid' && payment !== 'unpaid') matchesFilter = false;

        card.style.display = (matchesSearch && matchesFilter) ? 'block' : 'none';
    });
}

function renderAdminSummary(orders, products, storeId) {
    if(!orders || orders.length === 0) return '<p class="text-sm text-gray-700 dark:text-gray-400">No orders yet.</p>';
    
    let totalRevenue = 0;
    let totalPaymentMade = 0;
    const itemStats = {};
    
    orders.forEach(o => {
        totalRevenue += o.total;
        if (o.paymentConfirmed) {
            totalPaymentMade += o.total;
        }
        o.items.forEach(item => {
            if (!itemStats[item.name]) itemStats[item.name] = { qty: 0, revenue: 0 };
            itemStats[item.name].qty += item.qty;
            itemStats[item.name].revenue += item.total;
        });
    });
    
    let topSelling = { name: '-', qty: 0 };
    Object.keys(itemStats).forEach(name => {
        if (itemStats[name].qty > topSelling.qty) {
            topSelling = { name, qty: itemStats[name].qty };
        }
    });
    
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
                ${Object.keys(itemStats).map(name => {
                    const price = (itemStats[name].revenue / itemStats[name].qty).toFixed(2);
                    return `
                    <tr class="border-b border-gray-200 dark:border-gray-800 last:border-0 hover:bg-gray-50 dark:hover:bg-gray-800/50">
                        <td class="p-3 text-sm font-semibold text-gray-900 dark:text-gray-100 break-words break-all whitespace-normal">${name}</td>
                        <td class="p-3 text-sm text-gray-700 dark:text-gray-400 text-right">$${price}</td>
                        <td class="p-3 text-sm font-bold text-gray-900 dark:text-gray-100 text-right">${itemStats[name].qty}</td>
                        <td class="p-3 text-sm font-bold text-green-700 dark:text-green-400 text-right">$${itemStats[name].revenue.toFixed(2)}</td>
                    </tr>
                    `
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
                <p class="text-lg font-bold text-gray-900 dark:text-gray-100 break-words">${topSelling.name}</p>
                <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">${topSelling.qty} units</p>
            </div>
        </div>
        
        <div class="flex flex-col sm:flex-row sm:items-center justify-between mb-3 gap-3">
            <div class="flex flex-wrap items-center gap-3 w-full sm:w-auto justify-between sm:justify-start">
                <h4 class="font-bold text-sm text-gray-900 dark:text-gray-100">Item Breakdown</h4>
                <div class="flex items-center gap-2">
                    <button id="exportVendorBtn" onclick="adminExportVendorOrder('${storeId}')" class="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold py-1.5 px-3 rounded-lg shadow-sm transition-colors flex items-center gap-1.5"><i class="fas fa-file-export"></i> Export</button>
                    <a id="viewExportLink" href="#" target="_blank" class="hidden text-xs text-blue-600 dark:text-blue-400 font-bold hover:underline flex items-center gap-1"><i class="fas fa-external-link-alt"></i> View Sheet</a>
                </div>
            </div>
            <button onclick="adminOpenVendorFolder('${storeId}')" class="w-full sm:w-auto bg-gray-200 hover:bg-gray-300 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 text-xs font-bold py-1.5 px-3 rounded-lg shadow-sm transition-colors flex justify-center items-center gap-1.5"><i class="fas fa-folder-open"></i> Open Vendor Folder</button>
        </div>
        <div class="bg-white dark:bg-[#111] rounded-xl border border-gray-400 dark:border-gray-800 overflow-x-auto">
            ${breakdownHtml}
        </div>
    `;
}


function editConfirmPrompt(isPaid) {
    return new Promise(resolve => {
        const div = document.createElement('div');
        div.className = 'fixed inset-0 z-[100] flex items-center justify-center bg-black/60';
        div.innerHTML = `
            <div class="bg-white dark:bg-gray-900 text-gray-900 dark:text-white p-6 rounded-xl shadow-2xl max-w-sm w-full mx-4 border border-gray-200 dark:border-gray-800">
                <h3 class="text-lg font-bold mb-3">Save Changes</h3>
                <p class="text-sm text-gray-700 dark:text-gray-300 mb-6">How would you like to notify the customer about this update?</p>
                <div class="flex flex-col gap-2">
                    ${isPaid ? '<button class="w-full bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg text-sm font-bold transition-colors" id="ec-send-confirmed">Send "Payment Confirmed" Email</button>' : ''}
                    <button class="w-full bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-bold transition-colors" id="ec-send-update">Send "Order Updated" Email</button>
                    <button class="w-full bg-gray-600 hover:bg-gray-700 text-white px-4 py-2 rounded-lg text-sm font-bold transition-colors" id="ec-no-send">Do not send email</button>
                    <button class="w-full bg-gray-200 hover:bg-gray-300 text-gray-800 dark:bg-gray-800 dark:hover:bg-gray-700 dark:text-gray-300 px-4 py-2 rounded-lg text-sm font-bold mt-2 transition-colors" id="ec-cancel">Cancel</button>
                </div>
            </div>
        `;
        document.body.appendChild(div);
        if (isPaid) {
            document.getElementById('ec-send-confirmed').onclick = () => { div.remove(); resolve({ proceed: true, type: 'CONFIRMED' }); };
        }
        document.getElementById('ec-send-update').onclick = () => { div.remove(); resolve({ proceed: true, type: 'UPDATE' }); };
        document.getElementById('ec-no-send').onclick = () => { div.remove(); resolve({ proceed: true, type: 'NONE' }); };
        document.getElementById('ec-cancel').onclick = () => { div.remove(); resolve({ proceed: false }); };
    });
}

function paymentConfirmPrompt() {
    return new Promise(resolve => {
        const div = document.createElement('div');
        div.className = 'fixed inset-0 z-[100] flex items-center justify-center bg-black/60';
        div.innerHTML = `
            <div class="bg-white dark:bg-gray-900 text-gray-900 dark:text-white p-6 rounded-xl shadow-2xl max-w-sm w-full mx-4 border border-gray-200 dark:border-gray-800">
                <h3 class="text-lg font-bold mb-3">Confirm Payment</h3>
                <p class="text-sm text-gray-700 dark:text-gray-300 mb-6">Do you want to send a "Payment Confirmed" email to the customer?</p>
                <div class="flex flex-col gap-2">
                    <button class="w-full bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg text-sm font-bold transition-colors" id="pc-send">Yes, Confirm & Send Email</button>
                    <button class="w-full bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg text-sm font-bold transition-colors" id="pc-no-send">Yes, Confirm (No Email)</button>
                    <button class="w-full bg-gray-200 hover:bg-gray-300 text-gray-800 dark:bg-gray-800 dark:hover:bg-gray-700 dark:text-gray-300 px-4 py-2 rounded-lg text-sm font-bold mt-2 transition-colors" id="pc-cancel">Cancel</button>
                </div>
            </div>
        `;
        document.body.appendChild(div);
        document.getElementById('pc-send').onclick = () => { div.remove(); resolve({ confirm: true, sendEmail: true }); };
        document.getElementById('pc-no-send').onclick = () => { div.remove(); resolve({ confirm: true, sendEmail: false }); };
        document.getElementById('pc-cancel').onclick = () => { div.remove(); resolve({ confirm: false }); };
    });
}

async function handleAdminReceiptUpload(event, eventId, orderId, customerName) {
    const file = event.target.files[0];
    if (!file) return;
    
    if (file.size > 5 * 1024 * 1024) {
        alert("Image too large. Max 5MB.");
        return;
    }
    
    showLoading(true, "Uploading receipt...");
    try {
        const reader = new FileReader();
        reader.onloadend = async () => {
            try {
                const base64 = reader.result;
                const mimeType = file.type;
                const res = await apiCall('ADMIN_UPDATE_RECEIPT', { 
                    eventId, 
                    orderId, 
                    customerName, 
                    paymentProofBase64: base64, 
                    mimeType,
                    remove: false
                });
                
                const idx = State.ordersCache.findIndex(o => o.orderId === orderId);
                if(idx > -1) State.ordersCache[idx].imageUrl = res.imageUrl;
                
                document.getElementById('ordersList').innerHTML = renderOrderList(State.ordersCache, eventId);
                filterAdminOrders();
            } catch(e) {
                alert(e.message);
            } finally {
                showLoading(false);
            }
        };
        reader.readAsDataURL(file);
    } catch (e) {
        alert(e.message);
        showLoading(false);
    }
}

async function adminDeleteReceipt(eventId, orderId) {
    if (!await customConfirm("Are you sure you want to delete the receipt for this order?")) return;
    
    showLoading(true, "Deleting receipt...");
    try {
        await apiCall('ADMIN_UPDATE_RECEIPT', { 
            eventId, 
            orderId, 
            remove: true 
        });
        
        const idx = State.ordersCache.findIndex(o => o.orderId === orderId);
        if(idx > -1) State.ordersCache[idx].imageUrl = "No Image";
        
        document.getElementById('ordersList').innerHTML = renderOrderList(State.ordersCache, eventId);
        filterAdminOrders();
    } catch(e) {
        alert(e.message);
    } finally {
        showLoading(false);
    }
}

async function updateOrdPaymentStatus(eventId, orderId, isConfirmed, checkboxElem) {
    let sendEmail = false;
    
    if (isConfirmed) {
        const result = await paymentConfirmPrompt();
        if (!result.confirm) {
            // Revert checkbox
            if (checkboxElem) checkboxElem.checked = false;
            return;
        }
        sendEmail = result.sendEmail;
    }

    const badge = document.getElementById(`payment-badge-${orderId}`);
    if (badge) {
        const textSpan = badge.querySelector('span');
        if (isConfirmed) {
            badge.className = "inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-all shadow-sm bg-emerald-100 text-emerald-900 border-emerald-400 dark:bg-emerald-950/80 dark:text-emerald-200 dark:border-emerald-600 ring-1 ring-emerald-400/30";
            if (textSpan) textSpan.innerHTML = "PAYMENT";
        } else {
            badge.className = "inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-all shadow-sm bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-700/60 dark:hover:bg-amber-950/60";
            if (textSpan) textSpan.innerHTML = "PAYMENT";
        }
    }

    await apiCall('ADMIN_UPDATE_ORDER_PAYMENT', { eventId, orderId, isConfirmed, sendEmail }, true);
    if (isConfirmed) {
        let pendingOrders = JSON.parse(localStorage.getItem('pendingOrders') || '[]');
        const initialLen = pendingOrders.length;
        pendingOrders = pendingOrders.filter(p => p.orderId !== orderId);
        if (pendingOrders.length !== initialLen) {
            localStorage.setItem('pendingOrders', JSON.stringify(pendingOrders));
        }
    }

    const idx = State.ordersCache.findIndex(o => o.orderId === orderId);
    if(idx > -1) State.ordersCache[idx].paymentConfirmed = isConfirmed;

    const card = document.querySelector(`.order-card[data-id="${orderId}"]`);
    if (card) card.setAttribute('data-payment', isConfirmed ? 'paid' : 'unpaid');
    
    filterAdminOrders();
}

async function updateOrdCollectedStatus(eventId, orderId, isChecked, checkboxElem) {
    const status = isChecked ? 'Collected' : 'Not Collected';
    const badge = document.getElementById(`collected-badge-${orderId}`);
    if (badge) {
        if (isChecked) {
            badge.className = "inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-all shadow-sm bg-emerald-100 text-emerald-900 border-emerald-400 dark:bg-emerald-950/80 dark:text-emerald-200 dark:border-emerald-600 ring-1 ring-emerald-400/30";
        } else {
            badge.className = "inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-all shadow-sm bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-700/60 dark:hover:bg-amber-950/60";
        }
    }
    try {
        await apiCall('ADMIN_UPDATE_ORDER', { eventId, orderId, status }, true);
        const idx = State.ordersCache.findIndex(o => o.orderId === orderId);
        if (idx > -1) State.ordersCache[idx].status = status;
        
        const card = document.querySelector(`.order-card[data-id="${orderId}"]`);
        if (card) card.setAttribute('data-status', status);
        
        filterAdminOrders();
    } catch(err) {
        if (checkboxElem) checkboxElem.checked = !isChecked;
        if (badge) {
            if (!isChecked) {
                badge.className = "inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-all shadow-sm bg-emerald-100 text-emerald-900 border-emerald-400 dark:bg-emerald-950/80 dark:text-emerald-200 dark:border-emerald-600 ring-1 ring-emerald-400/30";
            } else {
                badge.className = "inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-bold cursor-pointer transition-all shadow-sm bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-700/60 dark:hover:bg-amber-950/60";
            }
        }
    }
}

async function updateOrdStatus(eventId, orderId, status) {
    return updateOrdCollectedStatus(eventId, orderId, status === 'Collected');
}

async function adminDeleteOrder(eventId, orderId) {
    if(!await customConfirm('Are you sure you want to permanently delete this order? It will be moved to the "Deleted Orders" tab in your Google Sheet.')) return;
    await apiCall('ADMIN_DELETE_ORDER', { eventId, orderId });
    // Remove from cache
    State.ordersCache = State.ordersCache.filter(x => x.orderId !== orderId);
    
    // Remove from DOM to prevent scrolling issues
    const card = document.querySelector(`.order-card[data-id="${orderId}"]`);
    if (card) {
        card.remove();
        if (State.ordersCache.length === 0) {
            document.getElementById('ordersList').innerHTML = '<p class="text-sm text-gray-700 dark:text-gray-400">No orders.</p>';
        }
    } else {
        document.getElementById('ordersList').innerHTML = renderOrderList(State.ordersCache, eventId);
    }
    
    filterAdminOrders();
    
    const panelSummary = document.getElementById('panel-summary');
    if (panelSummary) {
        panelSummary.innerHTML = renderAdminSummary(State.ordersCache, State.productsCache, eventId);
    }
}

async function adminResendEmail(eventId, orderId) {
    if (await customConfirm("Resend confirmation email to this customer?")) {
        const res = await apiCall('ADMIN_RESEND_EMAIL', { eventId, orderId });
        if (res && res.emailStatus && res.emailStatus === 'Sent') {
            customAlert("Email sent successfully!");
        } else {
            customAlert("Failed to send email: " + (res.emailStatus || "Unknown error"));
        }
    }
}

// Initial Boot
Router.init();
window.addEventListener('popstate', () => {
    Router.init();
});

function adminEditOrderModal(eventId, orderId) {
    const order = State.ordersCache.find(o => o.orderId === orderId);
    if (!order) return;

    // Build product list (combining active products and items already in the order)
    const allProductsMap = new Map();
    State.productsCache.forEach(p => {
        allProductsMap.set(p.name, { price: p.price, name: p.name });
    });
    order.items.forEach(i => {
        if (!allProductsMap.has(i.name)) {
            allProductsMap.set(i.name, { price: i.price, name: i.name });
        }
    });
    const allProducts = Array.from(allProductsMap.values());

    // Build the modal HTML
    const div = document.createElement('div');
    div.id = 'editOrderModal';
    div.className = 'fixed inset-0 z-[100] flex items-center justify-center bg-black/60';
    
    let productsHtml = allProducts.map(p => {
        const existingItem = order.items.find(i => i.name === p.name);
        const qty = existingItem ? existingItem.qty : 0;
        return `
            <div class="flex justify-between items-center py-2 border-b border-gray-200 dark:border-gray-800">
                <div class="flex flex-col">
                    <span class="text-sm font-bold">${escapeHTML(p.name)}</span>
                    <span class="text-xs text-gray-500 dark:text-gray-400">$${p.price.toFixed(2)}</span>
                </div>
                <div class="flex items-center gap-2">
                    <button type="button" class="bg-gray-200 dark:bg-gray-800 rounded px-2 text-sm" onclick="this.nextElementSibling.value = Math.max(0, parseInt(this.nextElementSibling.value) - 1)">-</button>
                    <input type="number" class="edit-qty-input w-12 text-center bg-gray-50 dark:bg-black border border-gray-300 dark:border-gray-700 rounded text-sm" data-name="${escapeHTML(p.name).replace(/"/g, '&quot;')}" data-price="${p.price}" value="${qty}" min="0">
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
                    <input type="text" id="edit-customer" value="${escapeHTML(order.customer).replace(/"/g, '&quot;')}" class="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black focus:outline-none focus:ring-2 focus:ring-gray-900">
                </div>
                <div>
                    <label class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">Contact (Phone)</label>
                    <input type="text" id="edit-contact" value="${escapeHTML(order.contact).replace(/"/g, '&quot;')}" class="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black focus:outline-none focus:ring-2 focus:ring-gray-900">
                </div>
                <div>
                    <label class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">Email</label>
                    <input type="email" id="edit-email" value="${escapeHTML(order.email || '').replace(/"/g, '&quot;')}" class="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black focus:outline-none focus:ring-2 focus:ring-gray-900">
                </div>
                <div>
                    <label class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">Customer Type</label>
                    <select id="edit-custType" onchange="handleAdminEditCustType()" class="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black focus:outline-none focus:ring-2 focus:ring-gray-900">
                        <option value="">Select...</option>
                        <option value="Volunteer" ${order.custType === 'Volunteer' ? 'selected' : ''}>Volunteer</option>
                        <option value="Friend of Volunteer" ${order.custType === 'Friend of Volunteer' ? 'selected' : ''}>Friend of Volunteer</option>
                        <option value="Caregiver" ${order.custType === 'Caregiver' ? 'selected' : ''}>Caregiver</option>
                        <option value="Public" ${order.custType === 'Public' ? 'selected' : ''}>Public</option>
                    </select>
                </div>
                <div id="edit-relationContainer" class="${(order.custType === 'Friend of Volunteer' || order.custType === 'Caregiver') ? '' : 'hidden'} md:col-span-2">
                    <label id="edit-relationLabel" class="block text-xs font-bold text-gray-600 dark:text-gray-400 mb-1">${order.custType === 'Caregiver' ? "Trainee's Name" : "Volunteer's Name"}</label>
                    <input type="text" id="edit-relation" value="${escapeHTML(order.custRelationName || '').replace(/"/g, '&quot;')}" class="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black focus:outline-none focus:ring-2 focus:ring-gray-900">
                </div>
                
                <div class="mt-4 md:col-span-2">
                    <label class="block text-sm font-bold mb-2 border-b pb-1 dark:border-gray-800">Order Items</label>
                    <div class="max-h-60 overflow-y-auto">
                        ${productsHtml}
                    </div>
                </div>
            </div>

            <div class="flex justify-end gap-3 mt-6">
                <button class="flex-1 bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300 px-4 py-2 rounded-lg text-sm font-bold" onclick="document.getElementById('editOrderModal').remove()">Cancel</button>
                <button class="flex-1 bg-gray-900 text-white dark:bg-white dark:text-black px-4 py-2 rounded-lg text-sm font-bold" onclick="submitAdminEditOrder('${eventId}', '${orderId}')">Save Changes</button>
            </div>
        </div>
    `;
    document.body.appendChild(div);
}

window.handleAdminEditCustType = function() {
    const val = document.getElementById('edit-custType').value;
    const container = document.getElementById('edit-relationContainer');
    const label = document.getElementById('edit-relationLabel');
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
};

async function submitAdminEditOrder(eventId, orderId) {
    const customer = document.getElementById('edit-customer').value;
    const contact = document.getElementById('edit-contact').value;
    const email = document.getElementById('edit-email').value;
    const custType = document.getElementById('edit-custType').value;
    const custRelationName = document.getElementById('edit-relation').value;
    
    if(!customer || !contact) {
        customAlert("Name and Contact are required.");
        return;
    }

    const items = [];
    let total = 0;
    document.querySelectorAll('.edit-qty-input').forEach(input => {
        const qty = parseInt(input.value) || 0;
        if (qty > 0) {
            const name = input.getAttribute('data-name');
            const price = parseFloat(input.getAttribute('data-price'));
            const itemTotal = price * qty;
            items.push({ name, price, qty, total: itemTotal });
            total += itemTotal;
        }
    });

    if (items.length === 0) {
        customAlert("Order must have at least one item.");
        return;
    }

    const idx = State.ordersCache.findIndex(o => o.orderId === orderId);
    const isPaid = idx > -1 && State.ordersCache[idx].paymentConfirmed;
    
    let sendEmailType = 'UPDATE';
    if (email && email.includes('@')) {
        const result = await editConfirmPrompt(isPaid);
        if (!result.proceed) return;
        sendEmailType = result.type;
    }

    const updatedData = { customer, contact, email, custType, custRelationName, items, total, sendEmailType };

    document.getElementById('editOrderModal').remove();
    try {
        showLoading(true, "Updating order...");
        await apiCall('ADMIN_EDIT_ORDER', { eventId, orderId, updatedData });
        showLoading(false);
        
        // Update cache
        const idx = State.ordersCache.findIndex(o => o.orderId === orderId);
        if (idx > -1) {
            State.ordersCache[idx].customer = customer;
            State.ordersCache[idx].contact = contact;
            State.ordersCache[idx].email = email;
            State.ordersCache[idx].custType = custType;
            State.ordersCache[idx].custRelationName = custRelationName;
            State.ordersCache[idx].items = items;
            State.ordersCache[idx].total = total;
        }
        
        // Render
        document.getElementById('ordersList').innerHTML = renderOrderList(State.ordersCache, eventId);
        filterAdminOrders();
        
        const panelSummary = document.getElementById('panel-summary');
        if (panelSummary) {
            panelSummary.innerHTML = renderAdminSummary(State.ordersCache, State.productsCache, eventId);
        }
        
        customAlert("Order updated successfully!");
    } catch(e) {
        console.error(e);
    }
}


function exportConfirmPrompt(unpaidOrders) {
    return new Promise(resolve => {
        const div = document.createElement('div');
        div.className = 'fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4';
        div.innerHTML = `
            <div class="bg-white dark:bg-gray-900 text-gray-900 dark:text-white p-6 rounded-xl shadow-2xl max-w-2xl w-full border border-gray-200 dark:border-gray-800 max-h-[90vh] flex flex-col">
                <h3 class="text-lg font-bold mb-2 text-amber-600"><i class="fas fa-exclamation-triangle"></i> Unpaid Orders Detected</h3>
                <p class="text-sm text-gray-700 dark:text-gray-300 mb-4">The following orders have not been marked as paid. Please select the ones you want to <strong>INCLUDE</strong> in the vendor export.</p>
                <div class="flex-1 overflow-y-auto mb-4 border border-gray-300 dark:border-gray-700 rounded-lg bg-gray-50 dark:bg-gray-800 p-2 space-y-2">
                    ${unpaidOrders.map(o => `
                        <label class="flex items-start gap-3 p-2 hover:bg-gray-200 dark:hover:bg-gray-700 rounded cursor-pointer transition-colors">
                            <input type="checkbox" class="export-include-cb w-5 h-5 rounded text-blue-600 accent-blue-600 shrink-0 mt-0.5" value="${o.orderId}">
                            <div class="flex-1 min-w-0">
                                <p class="font-bold text-sm break-words">${escapeHTML(o.customer)} (${escapeHTML(o.orderId)})</p>
                                <p class="text-xs text-gray-500 dark:text-gray-400 break-words">${o.total.toFixed(2)} - ${o.items.map(i => i.qty + 'x ' + escapeHTML(i.name)).join(', ')}</p>
                            </div>
                        </label>
                    `).join('')}
                </div>
                <div class="flex gap-2 shrink-0">
                    <button class="flex-1 bg-gray-200 hover:bg-gray-300 text-gray-800 dark:bg-gray-800 dark:hover:bg-gray-700 dark:text-gray-300 px-4 py-2 rounded-lg text-sm font-bold transition-colors" id="ex-cancel">Cancel Export</button>
                    <button class="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-sm font-bold transition-colors" id="ex-proceed">Proceed to Export</button>
                </div>
            </div>
        `;
        document.body.appendChild(div);
        
        document.getElementById('ex-cancel').onclick = () => { div.remove(); resolve(null); };
        document.getElementById('ex-proceed').onclick = () => {
            const included = Array.from(document.querySelectorAll('.export-include-cb:checked')).map(cb => cb.value);
            div.remove();
            resolve(included);
        };
    });
}

async function adminExportVendorOrder(eventId) {
    const btn = document.getElementById('exportVendorBtn');
    const link = document.getElementById('viewExportLink');
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Exporting...';
    btn.disabled = true;
    
    try {
        const unpaidOrders = State.ordersCache.filter(o => !o.paymentConfirmed);
        let excludeOrders = [];
        if (unpaidOrders.length > 0) {
            const includedUnpaid = await exportConfirmPrompt(unpaidOrders);
            if (includedUnpaid === null) {
                btn.innerHTML = '<i class="fas fa-file-export"></i> Export';
                btn.disabled = false;
                return;
            }
            // Exclude orders that are unpaid AND were not selected to be included
            excludeOrders = unpaidOrders.filter(o => !includedUnpaid.includes(o.orderId)).map(o => o.orderId);
        }

        const itemStats = {};
        State.ordersCache.forEach(o => {
            if (excludeOrders.includes(o.orderId)) return;
            o.items.forEach(item => {
                if (!itemStats[item.name]) itemStats[item.name] = { qty: 0, revenue: 0 };
                itemStats[item.name].qty += item.qty;
                itemStats[item.name].revenue += item.total;
            });
        });
        
        const statsArray = Object.keys(itemStats).map(name => ({
            name,
            price: itemStats[name].revenue / itemStats[name].qty,
            qty: itemStats[name].qty,
            revenue: itemStats[name].revenue
        }));
        
        const store = State.masterConfig.stores.find(s => s.id === eventId);
        const res = await apiCall('ADMIN_EXPORT_VENDOR_ORDER', { eventId, eventName: store.name, itemStats: statsArray }, true);
        
        link.href = res.sheetUrl;
        link.classList.remove('hidden');
        customAlert('Export successful!');
    } catch(e) {
        console.error(e);
        customAlert('Export failed.');
    } finally {
        btn.innerHTML = '<i class="fas fa-file-export"></i> Export';
        btn.disabled = false;
    }
}

async function adminOpenVendorFolder(eventId) {
    try {
        const res = await apiCall('ADMIN_GET_VENDOR_FOLDER', { eventId }, true);
        window.open(res.folderUrl, '_blank');
    } catch(e) {
        console.error(e);
        customAlert('Failed to open folder.');
    }
}


async function renderPaymentPage(container, params) {
    let pendingOrders = JSON.parse(localStorage.getItem('pendingOrders') || '[]');
    let po = pendingOrders.find(p => p.orderId === params.orderId);
    
    if (po && po.storeId) {
        State.activeStoreId = po.storeId;
        saveState();
    }
    
    const store = State.masterConfig.stores.find(s => s.id === State.activeStoreId);
    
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
                    ${po.cart.map(i => `<li>${i.qty}x ${escapeHTML(i.name)}</li>`).join('')}
                </ul>
                <p class="font-bold text-gray-900 dark:text-white border-t border-gray-300 dark:border-gray-700 pt-2">Total: $${parseFloat(po.amount).toFixed(2)}</p>
            </div>
        `;
    }

    const isRetail = store.eventType === 'retail';
    
    container.innerHTML = `
        <div class="p-4 fade-in pb-10 max-w-4xl mx-auto">
            <h2 class="text-xl font-bold mb-4">Complete Payment</h2>
            
            <div class="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
                <div>
                    ${!isRetail ? `
                    <div class="bg-blue-50 dark:bg-blue-900/30 p-3 mb-4 rounded border border-blue-200 dark:border-blue-800 text-sm text-blue-800 dark:text-blue-300">
                        <i class="fas fa-info-circle mr-1"></i> Please make your payment using the QR code below and upload the screenshot here. You will receive an email confirmation once the screenshot is uploaded. If you lose this page before uploading, open the fundraising link again to see a notification to bring you back to this page. Alternatively, you can also WhatsApp the payment screenshot to <strong>83282989</strong>.
                    </div>
                    ` : ''}
                    
                    ${summaryHtml}
                </div>
                
                <form id="paymentForm" onsubmit="handlePaymentSubmit(event, '${escapeHTML(params.orderId)}', '${escapeHTML(params.name)}', '${escapeHTML(params.email)}')" class="space-y-4">
                    <div class="bg-white dark:bg-gray-800 border-2 border-purple-800 p-4 rounded shadow relative">
                        <h3 class="font-bold mb-2">Payment Details</h3>
                        <p class="text-sm text-gray-600 dark:text-gray-400 mb-4"><span class="font-bold text-purple-700 dark:text-purple-400 text-base">PayNow</span> using the QR code below.</p>
                        
                        <div class="flex items-center gap-4">
                            <div class="flex flex-col items-center gap-2 shrink-0">
                                <canvas id="qrCanvas" class="w-36 h-36 bg-white p-1.5 rounded-lg border border-gray-200 dark:border-gray-700 shadow-xs"></canvas>
                                <button type="button" id="downloadQrBtn" onclick="downloadQRCode('${escapeHTML(params.orderId).replace(/'/g, "\\'")}', '${escapeHTML(String(params.amount)).replace(/'/g, "\\'")}', '${escapeHTML(store.paynowNumber || '').replace(/'/g, "\\'")}')" class="w-full inline-flex items-center justify-center gap-1.5 text-xs font-bold text-purple-700 dark:text-purple-300 bg-purple-50 dark:bg-purple-900/40 hover:bg-purple-100 dark:hover:bg-purple-900/70 border border-purple-300 dark:border-purple-700 px-2.5 py-1.5 rounded-lg transition-all active:scale-95 whitespace-nowrap shadow-xs">
                                    <i class="fas fa-download text-[11px]"></i>
                                    <span>Download QR Code</span>
                                </button>
                            </div>
                            <div>
                                <p class="text-sm">Pay: <span class="text-xl font-bold text-purple-700 dark:text-purple-400">$${params.amount}</span></p>
                                <p class="text-sm break-all">To: <span class="font-mono font-bold">${store.paynowNumber || 'Not Set'}</span></p>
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
                        </div>
                        ` : ''}
                    </div>
                    
                    <button type="submit" id="submitPaymentBtn" class="w-full bg-green-600 text-white py-3 rounded-lg font-bold shadow-lg transition-transform active:scale-95">${isRetail ? 'Confirm Order' : 'Submit Payment Proof'}</button>
                    <button type="button" onclick="cancelPendingOrder('${State.activeStoreId}', '${escapeHTML(params.orderId)}')" class="w-full mt-2 bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 hover:bg-red-200 dark:hover:bg-red-900/50 py-2 rounded-lg font-bold transition-colors">Cancel Order</button>
                </form>
            </div>
        </div>
    `;

    renderQR(store.paynowNumber, params.amount, params.orderId);
}

async function cancelPendingOrder(eventId, orderId) {
    if (!await customConfirm("Are you sure you want to cancel this order? This cannot be undone.")) return;
    
    showLoading(true, "Canceling order...");
    try {
        await apiCall('CUSTOMER_CANCEL_ORDER', { eventId, orderId }, false);
        
        let pendingOrders = JSON.parse(localStorage.getItem('pendingOrders') || '[]');
        pendingOrders = pendingOrders.filter(p => p.orderId !== orderId);
        localStorage.setItem('pendingOrders', JSON.stringify(pendingOrders));
        
        // Go back to landing or store depending on what we know
        if (State.activeStoreId === eventId) {
            Router.navigate('store_shop', { id: eventId });
        } else {
            Router.navigate('landing');
        }
    } catch(e) {
        alert(e.message);
    } finally {
        showLoading(false);
    }
}

async function handlePaymentSubmit(e, orderId, name, emailParam) {
    e.preventDefault();
    const fileInput = document.getElementById('paymentProof');
    const retailEmailInput = document.getElementById('retailEmail');
    let email = emailParam;
    
    if (retailEmailInput && retailEmailInput.value.trim() !== '') {
        email = retailEmailInput.value.trim();
    }
    
    let paymentProofBase64 = null, mimeType = null;
    if(fileInput.files.length > 0) {
        paymentProofBase64 = await compressImage(fileInput.files[0], 1000);
        mimeType = 'image/jpeg';
    }

    const res = await apiCall('UPDATE_ORDER_PROOF', { 
        eventId: State.activeStoreId, 
        orderId: orderId,
        customerName: name,
        email: email,
        paymentProofBase64, 
        mimeType 
    });
    
    sessionStorage.removeItem('currentOrderRef');
    
    let pendingOrders = JSON.parse(localStorage.getItem('pendingOrders') || '[]');
    pendingOrders = pendingOrders.filter(p => p.orderId !== orderId);
    localStorage.setItem('pendingOrders', JSON.stringify(pendingOrders));
    
    if (res.emailStatus && res.emailStatus.startsWith("Failed")) {
        customAlert("Payment submitted, but failed to send confirmation email: " + res.emailStatus);
    }
    
    Router.navigate('success', { orderId: orderId, email: email, emailStatus: res.emailStatus });
}


window.addEventListener('pageshow', (event) => {
    if (window.location.pathname.includes('/shop') || window.location.pathname === '/cart' || window.location.pathname === '/' || window.location.pathname === '/index.html' || window.location.pathname.includes('/info')) {
        sessionStorage.removeItem('currentOrderRef');
    }

    if (event.persisted) {
        State.cart = JSON.parse(localStorage.getItem('cart')) || [];
        updateCartCount();
        
        if (window.location.pathname.includes('/shop')) {
            State.products.forEach(p => {
                const btnContainer = document.getElementById(`btn-container-${p.id}`);
                if (btnContainer) {
                    const inCart = State.cart.find(c => c.id === p.id);
                    btnContainer.innerHTML = inCart 
                        ? `<div class="flex items-center bg-blue-50 dark:bg-gray-700 rounded-md border border-blue-100 dark:border-gray-600 h-8 w-fit shrink-0">
                            <button onclick="updateQty('${p.id}', -1)" class="w-8 h-8 flex items-center justify-center font-bold text-lg text-blue-600 dark:text-blue-400">-</button>
                            <span class="w-6 text-center font-semibold text-sm" id="qty-${p.id}">${inCart.qty}</span>
                            <button onclick="updateQty('${p.id}', 1)" class="w-8 h-8 flex items-center justify-center font-bold text-lg text-blue-600 dark:text-blue-400">+</button>
                           </div>`
                        : `<button onclick="updateQty('${p.id}', 1)" class="bg-blue-600 text-white px-3 py-1.5 rounded-md text-sm font-semibold transition-transform hover:scale-[1.02] active:scale-95 whitespace-nowrap shrink-0">Add to Cart</button>`;
                }
            });
            const totalEl = document.getElementById('bottomTotal');
            if (totalEl) totalEl.innerText = `$${getCartTotal()}`;
        }
    }
});


async function verifyPendingOrders() {
    let pendingOrders = JSON.parse(localStorage.getItem('pendingOrders') || '[]');
    if (pendingOrders.length === 0) return;
    
    const reqOrders = pendingOrders.map(p => ({ eventId: p.storeId, orderId: p.orderId }));
    try {
        const res = await fetch('/api/gas', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ action: 'CHECK_PENDING_ORDERS', orders: reqOrders }) });
        const text = await res.text();
        let json;
        try {
            json = JSON.parse(text);
        } catch(err) {
            console.warn("verifyPendingOrders: Invalid JSON response");
            return;
        }
        
        if (json.success && json.data) {
            const paidMap = json.data;
            let changed = false;
            pendingOrders = pendingOrders.filter(p => {
                if (paidMap[p.orderId]) {
                    changed = true;
                    return false;
                }
                return true;
            });
            if (changed) {
                localStorage.setItem('pendingOrders', JSON.stringify(pendingOrders));
                const container = document.getElementById('app-container');
                if (window.location.pathname === '/' || window.location.pathname === '/index.html') {
                    renderLanding(container);
                }
            }
        }
    } catch(e) {
        console.warn("verifyPendingOrders background sync failed:", e.message);
    }
}
verifyPendingOrders();

// Fetch environment config and display banner if in Experimentation mode
fetch('/api/env')
  .then(res => res.json())
  .then(data => {
    if (data.env === 'Exp') {
      const banner = document.getElementById('experimentationBanner');
      if (banner) banner.classList.remove('hidden');
    }
  })
  .catch(err => console.error('Failed to fetch env config', err));
