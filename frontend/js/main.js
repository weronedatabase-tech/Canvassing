import { State, initTheme, toggleDarkMode, updateCartCount, getCartTotal } from './state.js';
import { getAppEnv } from './api.js';
import { LiveSync } from './live-sync.js';
import { downloadQRCode } from './paynow.js';
import { Router, adminLogout, refreshAdminDashboard } from './router.js';
import {
  renderLanding,
  renderStoreShop,
  updateQty,
  handleCartCheckout,
  handleCustTypeChange,
  handleOrderSubmit,
  cancelPendingOrder,
  handlePaymentSubmit,
  verifyPendingOrders,
  openOrderLookupModal
} from './shop.js';
import {
  togglePassword,
  handleAdminLogin,
  renderAdminDashboard,
  promptDeleteEvent,
  createNewStorePrompt,
  adminSendTestEmailPrompt,
  toggleStoreStatus,
  manageStore,
  switchAdminTab,
  updateStoreTypeDescription,
  saveStoreSettings
} from './admin-dashboard.js';
import {
  renderAdminProductsList,
  initProductsSortable,
  adminUploadSummaryFile,
  adminRemoveSummaryFile,
  adminAddProduct,
  adminEditProductModal,
  adminDeleteProduct
} from './admin-products.js';
import {
  filterAdminOrders,
  debouncedFilterAdminOrders,
  sortAndRenderAdminOrders,
  toggleOrdersFilterDrawer,
  resetOrdersFilters,
  startEditRemark,
  cancelEditRemark,
  saveRemark,
  deleteRemark,
  updateOrdPaymentStatus,
  updateOrdCollectedStatus,
  handleAdminReceiptUpload,
  adminDeleteReceipt,
  adminOrderDocsModal,
  adminDeleteOrder,
  adminResendEmail,
  adminEditOrderModal,
  handleAdminEditCustType,
  submitAdminEditOrder,
  adminExportVendorOrder,
  adminOpenVendorFolder,
  exportCollectionCsv,
  printCollectionChecklist,
  applyRemoteOrdersDelta
} from './admin-orders.js';

initTheme();

// Expose globals for inline DOM handlers and local demo runner compatibility
Object.assign(window, {
  State,
  Router,
  LiveSync,
  toggleDarkMode,
  adminLogout,
  refreshAdminDashboard,
  refreshOrdersFromSheet: refreshAdminDashboard,
  downloadQRCode,
  updateQty,
  handleCartCheckout,
  handleCustTypeChange,
  handleOrderSubmit,
  cancelPendingOrder,
  handlePaymentSubmit,
  openOrderLookupModal,
  togglePassword,
  handleAdminLogin,
  promptDeleteEvent,
  createNewStorePrompt,
  adminSendTestEmailPrompt,
  toggleStoreStatus,
  manageStore,
  switchAdminTab,
  updateStoreTypeDescription,
  saveStoreSettings,
  adminUploadSummaryFile,
  adminRemoveSummaryFile,
  adminAddProduct,
  adminEditProductModal,
  adminDeleteProduct,
  filterAdminOrders,
  debouncedFilterAdminOrders,
  sortAndRenderAdminOrders,
  toggleOrdersFilterDrawer,
  resetOrdersFilters,
  startEditRemark,
  cancelEditRemark,
  saveRemark,
  deleteRemark,
  updateOrdPaymentStatus,
  updateOrdCollectedStatus,
  handleAdminReceiptUpload,
  adminDeleteReceipt,
  adminOrderDocsModal,
  adminDeleteOrder,
  adminResendEmail,
  adminEditOrderModal,
  handleAdminEditCustType,
  submitAdminEditOrder,
  adminExportVendorOrder,
  adminOpenVendorFolder,
  exportCollectionCsv,
  printCollectionChecklist
});

// Wire LiveSync remote delta handlers
LiveSync.subscribe((msg) => {
  if (msg.type === 'delta:orders') {
    applyRemoteOrdersDelta(msg);
  } else if (msg.type === 'delta:stores') {
    const container = document.getElementById('app-container');
    if (State.currentView === 'landing') renderLanding(container);
    else if (State.currentView === 'admin_dashboard') renderAdminDashboard(container, false);
  } else if (msg.type === 'delta:products' && msg.eventId) {
    if (State.currentView === 'store_shop' && State.activeStoreId === msg.eventId) {
      renderStoreShop(document.getElementById('app-container'), msg.eventId);
    } else if (State.currentView === 'admin_manage_store' && State.currentStoreId === msg.eventId) {
      const listEl = document.getElementById('adminProductsList');
      if (listEl) {
        listEl.innerHTML = renderAdminProductsList(State.productsCache, msg.eventId);
        initProductsSortable(msg.eventId);
      }
    }
  }
});

window.addEventListener('popstate', () => Router.init());

window.addEventListener('pageshow', (event) => {
  if (
    window.location.pathname.includes('/shop') ||
    window.location.pathname === '/cart' ||
    window.location.pathname === '/' ||
    window.location.pathname === '/index.html' ||
    window.location.pathname.includes('/info')
  ) {
    sessionStorage.removeItem('currentOrderRef');
  }

  if (event.persisted) {
    try { State.cart = JSON.parse(localStorage.getItem('cart')) || []; } catch { State.cart = []; }
    updateCartCount();
    const totalEl = document.getElementById('bottomTotal');
    if (totalEl) totalEl.innerText = `$${getCartTotal()}`;
  }
});

// Boot application
LiveSync.init();
getAppEnv();
Router.init();
verifyPendingOrders();
