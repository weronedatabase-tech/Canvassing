import { State } from './state.js';
import { loadMasterConfig } from './api.js';
import { LiveSync } from './live-sync.js';
import { customAlert } from './ui.js';
import {
  renderLanding,
  renderMyOrdersPage,
  renderStoreInfo,
  renderStoreShop,
  renderCartPage,
  renderCheckout,
  renderPaymentPage,
  renderSuccess
} from './shop.js';
import {
  renderAdminLogin,
  renderAdminDashboard,
  manageStore
} from './admin-dashboard.js';
import { filterAdminOrders } from './admin-orders.js';

export async function renderView(view, params = {}) {
  const container = document.getElementById('app-container');
  const headerContainer = document.getElementById('header-container');

  document.getElementById('backBtn')?.classList.toggle('hidden', view === 'landing');
  document.getElementById('headerCartIcon')?.classList.toggle('hidden', view !== 'store_shop');

  const isAdminView = view.startsWith('admin_') && view !== 'admin_login';
  document.getElementById('adminRefreshBtn')?.classList.toggle('hidden', !isAdminView);
  document.getElementById('adminLogoutBtn')?.classList.toggle('hidden', !isAdminView);
  document.getElementById('settingsGearIcon')?.classList.toggle('hidden', isAdminView);

  if (isAdminView) {
    container.classList.remove('max-w-lg', 'max-w-7xl');
    container.classList.add('w-full', 'max-w-[1600px]');
    headerContainer.classList.remove('max-w-lg', 'max-w-7xl');
    headerContainer.classList.add('w-full', 'max-w-[1600px]');
  } else {
    container.classList.remove('max-w-lg', 'max-w-[1600px]');
    container.classList.add('w-full', 'max-w-7xl');
    headerContainer.classList.remove('max-w-lg', 'max-w-[1600px]');
    headerContainer.classList.add('w-full', 'max-w-7xl');
  }

  LiveSync.setView(view, params.id || null);
  container.innerHTML = '';

  if (view === 'landing') await renderLanding(container);
  else if (view === 'my_orders') await renderMyOrdersPage(container, params.id);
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

export const Router = {
  navigate: async (view, params = {}) => {
    let path = '/';
    if (view === 'my_orders') {
      const targetId = params.id || State.activeStoreId;
      if (!targetId) {
        path = '/';
      } else {
        path = `/store/${targetId}/orders`;
      }
    }
    else if (view === 'store_info') path = `/store/${params.id}/info`;
    else if (view === 'store_shop') path = `/store/${params.id}/shop`;
    else if (view === 'cart') path = '/cart';
    else if (view === 'checkout') path = '/checkout';
    else if (view === 'payment') path = `/payment?${new URLSearchParams(params).toString()}`;
    else if (view === 'admin_login') {
      if (State.adminToken) return await Router.navigate('admin_dashboard');
      path = '/admin/login';
    }
    else if (view === 'admin_dashboard') path = '/admin/dashboard';
    else if (view === 'admin_manage_store') path = `/admin/store/${params.id}`;
    else if (view === 'success') path = `/success?${new URLSearchParams(params).toString()}`;

    if (window.location.pathname + window.location.search !== path) {
      window.history.pushState({}, '', path);
    }
    return await Router.init();
  },
  init: async () => {
    const path = window.location.pathname;
    let view = 'landing';
    let params = {};

    if (path === '/my-orders') {
      if (State.activeStoreId) {
        view = 'my_orders';
        params.id = State.activeStoreId;
      } else {
        view = 'landing';
      }
    } else if (path.startsWith('/store/')) {
      const parts = path.split('/');
      params.id = parts[2];
      if (parts[3] === 'shop') view = 'store_shop';
      else if (parts[3] === 'orders') view = 'my_orders';
      else view = 'store_info';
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
      params = Object.fromEntries(new URLSearchParams(window.location.search).entries());
    } else if (path === '/success') {
      view = 'success';
      params = Object.fromEntries(new URLSearchParams(window.location.search).entries());
    }

    return await renderView(view, params);
  }
};

export function adminLogout() {
  localStorage.removeItem('adminSessionToken');
  localStorage.removeItem('adminToken');
  State.adminToken = null;
  State.emailQuota = null;
  LiveSync.refreshAuth();
  Router.navigate('landing');
}

export async function refreshAdminDashboard() {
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
      const activeTab = ['info', 'products', 'orders', 'summary'].find((t) => {
        const el = document.getElementById('panel-' + t);
        return el && !el.classList.contains('hidden');
      }) || 'orders';

      const currentSearch = document.getElementById('orderSearch')?.value || '';
      const currentFilter = document.getElementById('orderFilter')?.value || 'all';
      const currentType = document.getElementById('orderTypeFilter')?.value || 'all';

      await loadMasterConfig(true);
      await manageStore(storeId, activeTab);

      if (activeTab === 'orders') {
        const s = document.getElementById('orderSearch');
        const f = document.getElementById('orderFilter');
        const tf = document.getElementById('orderTypeFilter');
        if (s && currentSearch) s.value = currentSearch;
        if (f && currentFilter !== 'all') f.value = currentFilter;
        if (tf && currentType !== 'all') tf.value = currentType;
        filterAdminOrders();
      }
    } else {
      await loadMasterConfig(true);
      await renderAdminDashboard(container, true);
    }
  } catch (e) {
    console.error('Dashboard refresh error:', e);
    customAlert('Failed to refresh: ' + (e.message || e));
  } finally {
    if (icon) icon.classList.remove('fa-spin');
    if (btn) {
      btn.disabled = false;
      btn.classList.remove('opacity-50', 'pointer-events-none');
    }
  }
}
