import { State, saveState, escapeHTML, compressImage } from './state.js';
import { apiCall, loadMasterConfig, adminLoginRequest } from './api.js';
import { loadQuill } from './lib-loader.js';
import { customAlert, customPrompt, showLoading, showToast } from './ui.js';
import { LiveSync } from './live-sync.js';
import { renderProductsPanelHtml, initProductsSortable } from './admin-products.js';
import { renderOrdersPanelHtml, renderAdminSummary, filterAdminOrders } from './admin-orders.js';

export function renderAdminLogin(container) {
  if (State.adminToken) {
    window.Router.navigate('admin_dashboard');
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
  setTimeout(() => document.getElementById('adminPwd')?.focus(), 80);
}

export function togglePassword(icon, id) {
  const input = document.getElementById(id);
  if (!input) return;
  if (input.type === 'password') {
    input.type = 'text';
    icon.classList.replace('fa-eye', 'fa-eye-slash');
  } else {
    input.type = 'password';
    icon.classList.replace('fa-eye-slash', 'fa-eye');
  }
}

export async function handleAdminLogin(e) {
  e.preventDefault();
  const pwdInput = document.getElementById('adminPwd');
  const pwd = pwdInput ? pwdInput.value.trim() : '';
  if (!pwd) {
    customAlert('Please enter the admin password.');
    return;
  }

  const btn = document.getElementById('adminLoginBtn');
  if (btn) {
    btn.disabled = true;
    btn.classList.add('opacity-60', 'cursor-not-allowed');
  }

  showLoading(true, 'Authenticating with Google Apps Script...');
  try {
    const json = await adminLoginRequest(pwd);
    const sessionToken = json.token || pwd;
    localStorage.setItem('adminSessionToken', sessionToken);
    State.adminToken = sessionToken;
    if (json.emailQuota !== null && json.emailQuota !== undefined) {
      State.emailQuota = json.emailQuota;
    }
    State.emailAuthorized = json.emailAuthorized !== false;
    State.emailError = json.emailError || null;
    State.senderEmail = json.senderEmail || '';
    LiveSync.refreshAuth();
    await window.Router.navigate('admin_dashboard');
  } catch (err) {
    customAlert(err.message || 'Login error. Please try again.');
  } finally {
    showLoading(false);
    if (btn) {
      btn.disabled = false;
      btn.classList.remove('opacity-60', 'cursor-not-allowed');
    }
  }
}

export async function renderAdminDashboard(container, forceRefresh = false) {
  if (!State.adminToken) return window.Router.navigate('admin_login');
  const config = await loadMasterConfig(forceRefresh);

  // Fetch email quota & authorization status asynchronously
  apiCall('ADMIN_GET_QUOTA', { _silent: true }, true)
    .then((q) => {
      if (!q) return;
      State.emailAuthorized = q.authorized !== false;
      State.emailError = q.error || null;
      State.senderEmail = q.senderEmail || '';
      if (q.remainingDailyQuota !== null && q.remainingDailyQuota !== undefined) {
        State.emailQuota = q.remainingDailyQuota;
      }
      const badge = document.getElementById('emailQuotaBadge');
      const warnBox = document.getElementById('emailAuthWarning');
      if (badge) {
        if (State.emailAuthorized) {
          badge.innerHTML = `<i class="fas fa-envelope-open-text"></i> Email Quota: ${State.emailQuota ?? '--'}/day`;
          badge.classList.remove('hidden');
        } else {
          badge.innerHTML = `<i class="fas fa-exclamation-triangle"></i> Email Not Authorized`;
          badge.className = 'inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300 border border-red-300 dark:border-red-800';
        }
      }
      if (warnBox) {
        if (!State.emailAuthorized) {
          warnBox.classList.remove('hidden');
          const errSpan = warnBox.querySelector('[data-mail-err]');
          if (errSpan) errSpan.textContent = State.emailError || 'MailApp permission required.';
        } else {
          warnBox.classList.add('hidden');
        }
      }
    })
    .catch(() => {});

  container.innerHTML = `
    <div class="p-0 sm:p-4 fade-in pb-16">
      <div class="flex flex-wrap justify-between items-center gap-2 mb-5 px-3 sm:px-0 pt-3 sm:pt-0">
        <h2 class="text-2xl font-display font-bold">Dashboard</h2>
        <div class="flex flex-wrap items-center gap-2">
          <span id="emailQuotaBadge" class="${State.emailQuota === null ? 'hidden' : ''} inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
            <i class="fas fa-envelope-open-text"></i> Email Quota: ${State.emailQuota ?? '--'}/day
          </span>
          <button type="button" id="sendTestEmailBtn" onclick="adminSendTestEmailPrompt()" class="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 border border-gray-300 dark:border-gray-700 transition-colors">
            <i class="fas fa-paper-plane text-blue-600 dark:text-blue-400"></i> Test Email
          </button>
        </div>
      </div>

      <div id="emailAuthWarning" class="${State.emailAuthorized === false ? '' : 'hidden'} mb-4 mx-3 sm:mx-0 p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 text-xs text-red-800 dark:text-red-200">
        <p class="font-bold mb-1"><i class="fas fa-exclamation-triangle mr-1"></i> Google Apps Script Email Permission Required</p>
        <p>Automated emails cannot be sent until the script owner authorizes <code>MailApp</code>. Open the Google Apps Script editor for this project and run <code>forceEmailAuthorization()</code> once, then re-authorize permissions.</p>
        <p class="mt-1 font-mono opacity-80" data-mail-err>${escapeHTML(State.emailError || '')}</p>
      </div>

      <div class="mb-5 bg-white dark:bg-[#111] p-3 sm:p-5 sm:rounded-2xl shadow-sm border-y sm:border border-gray-400 dark:border-gray-800">
        <h3 class="font-bold mb-4 flex items-center justify-between text-lg">
          Stores
          <button onclick="createNewStorePrompt()" class="bg-gray-900 text-white dark:bg-white dark:text-gray-900 px-4 py-1.5 rounded-lg text-sm font-semibold transition-transform active:scale-95"><i class="fas fa-plus mr-1"></i> New</button>
        </h3>
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          ${config.stores.map((s) => {
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
            const closeStr = s.closingDate ? String(s.closingDate).substring(0, 10) : '';
            const isPastDate = s.closingDate ? todayStr > closeStr : false;
            const actuallyOpen = s.isOpen && !isPastDate;
            const statusText = isPastDate ? 'CLOSED (Past Date)' : (s.isOpen ? 'OPEN' : 'CLOSED');
            const isRetail = s.eventType === 'retail';
            const safeId = escapeHTML(s.id);
            const safeName = escapeHTML(s.name);
            return `
            <div class="border border-gray-300 dark:border-gray-800 p-4 rounded-xl flex flex-col justify-between h-full transition-all shadow-xs hover:shadow-md ${actuallyOpen ? 'bg-white dark:bg-[#151515]' : 'bg-red-50/40 dark:bg-red-950/10'}">
              <div>
                <div class="flex items-start justify-between gap-2 mb-2">
                  <h4 class="font-bold text-base text-gray-900 dark:text-gray-100 leading-snug break-words flex-1" title="${safeName}">${safeName}</h4>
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
                  ${closeStr ? `<span class="text-gray-500 dark:text-gray-400 flex items-center gap-1 font-medium"><i class="far fa-calendar-alt text-gray-400 text-xs"></i> Closes: ${escapeHTML(closeStr)}</span>` : ''}
                </div>
              </div>
              <div class="pt-3 border-t border-gray-200 dark:border-gray-800 flex items-center justify-between gap-2 mt-auto">
                <button data-sid="${safeId}" data-open="${!s.isOpen}" onclick="toggleStoreStatus(this.dataset.sid, this.dataset.open === 'true')" class="text-xs px-3 py-1.5 rounded-lg font-semibold border border-gray-300 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-300 transition-colors">
                  ${s.isOpen ? 'Set Closed' : 'Set Open'}
                </button>
                <div class="flex items-center gap-1.5">
                  <button data-sid="${safeId}" onclick="Router.navigate('admin_manage_store', {id: this.dataset.sid})" class="bg-gray-900 hover:bg-black text-white dark:bg-white dark:text-gray-900 dark:hover:bg-gray-200 px-3.5 py-1.5 rounded-lg text-xs font-bold shadow-xs transition-transform active:scale-95 flex items-center gap-1.5">
                    <span>Manage</span>
                    <i class="fas fa-arrow-right text-[10px]"></i>
                  </button>
                  <button data-sid="${safeId}" data-name="${safeName}" onclick="promptDeleteEvent(this.dataset.sid, this.dataset.name)" class="text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 transition-colors p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30" title="Delete Event">
                    <i class="fas fa-trash text-sm"></i>
                  </button>
                </div>
              </div>
            </div>`;
          }).join('')}
        </div>
      </div>
      <div id="adminWorkArea"></div>
    </div>
  `;
}

export async function promptDeleteEvent(eventId, eventName) {
  const div = document.createElement('div');
  div.className = 'fixed inset-0 z-[100] flex items-center justify-center bg-black/60';
  div.innerHTML = `
    <div class="bg-white dark:bg-gray-900 text-gray-900 dark:text-white p-6 rounded-xl shadow-2xl max-w-sm w-full mx-4 border border-gray-200 dark:border-gray-800">
      <h3 class="text-lg font-bold mb-3 text-red-600">Delete Event</h3>
      <p class="text-sm text-gray-700 dark:text-gray-300 mb-2">You are about to delete <strong>${escapeHTML(eventName)}</strong>.</p>
      <p class="text-xs text-gray-500 dark:text-gray-400 mb-4">This action cannot be undone. To confirm, type <strong>delete</strong> below:</p>
      <input type="text" id="delete-confirm-input" class="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-red-500 mb-6" placeholder="Type delete here">
      <div class="flex justify-end gap-3">
        <button class="flex-1 bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300 px-4 py-2 rounded-lg text-sm font-bold" id="cd-cancel">Cancel</button>
        <button class="flex-1 bg-red-600 text-white px-4 py-2 rounded-lg text-sm font-bold opacity-50 cursor-not-allowed transition-colors" id="cd-ok" disabled>Delete Event</button>
      </div>
    </div>
  `;
  document.body.appendChild(div);

  const input = div.querySelector('#delete-confirm-input');
  const okBtn = div.querySelector('#cd-ok');
  input.addEventListener('input', (e) => {
    const match = e.target.value === 'delete';
    okBtn.disabled = !match;
    okBtn.classList.toggle('opacity-50', !match);
    okBtn.classList.toggle('cursor-not-allowed', !match);
  });

  div.querySelector('#cd-cancel').onclick = () => div.remove();
  okBtn.onclick = async () => {
    div.remove();
    await apiCall('ADMIN_DELETE_EVENT', { eventId });
    renderAdminDashboard(document.getElementById('app-container'), true);
  };
}

export async function createNewStorePrompt() {
  const name = await customPrompt({
    title: 'Create New Fundraiser',
    message: 'Enter a name for the new fundraising store. A Google Drive folder and Orders sheet will be created automatically.',
    placeholder: 'e.g. Mid-Autumn Festival 2027',
    confirmText: 'Create Store'
  });
  if (name && name.trim()) {
    await apiCall('ADMIN_CREATE_STORE', { name: name.trim() });
    renderAdminDashboard(document.getElementById('app-container'), true);
  }
}

export async function adminSendTestEmailPrompt() {
  const toEmail = await customPrompt({
    title: 'Send GAS Test Email',
    message: 'Enter a recipient email address to test Google Apps Script email delivery and inbox placement.',
    placeholder: 'name@example.com',
    defaultValue: State.senderEmail || '',
    inputType: 'email',
    confirmText: 'Send Test Email'
  });
  if (!toEmail || !toEmail.trim()) return;
  try {
    const res = await apiCall('ADMIN_TEST_EMAIL', { toEmail: toEmail.trim() });
    if (res && res.emailStatus === 'Sent') {
      if (res.remainingDailyQuota !== null && res.remainingDailyQuota !== undefined) {
        State.emailQuota = res.remainingDailyQuota;
      }
      customAlert(`Test email sent to ${res.recipient}! Remaining daily quota: ${res.remainingDailyQuota ?? '--'}/day.`);
    } else {
      customAlert(`Test email failed:\n${res?.emailStatus || 'Unknown error'}`);
    }
  } catch (e) {}
}

export async function toggleStoreStatus(storeId, isOpen) {
  State.masterConfig = await apiCall('ADMIN_SAVE_STORE', { payload: { id: storeId, isOpen } });
  saveState();
  renderAdminDashboard(document.getElementById('app-container'), false);
}

export async function manageStore(storeId, initialTab = 'info') {
  if (!State.adminToken) return window.Router.navigate('admin_login');
  const master = await loadMasterConfig();
  const config = master.stores.find((s) => s.id === storeId);
  if (!config) return window.Router.navigate('admin_dashboard');

  const area = document.getElementById('app-container');
  window.scrollTo(0, 0);

  const [products, orders] = await Promise.all([
    apiCall('GET_STORE', { eventId: storeId }),
    apiCall('ADMIN_GET_ORDERS', { eventId: storeId })
  ]);

  State.ordersCache = orders;
  State.productsCache = products;
  sessionStorage.setItem(`products_${storeId}`, JSON.stringify(products));

  const safeStoreId = escapeHTML(storeId);
  area.innerHTML = `
    <div class="p-0 sm:p-4 fade-in pb-16">
      <div class="flex items-center justify-between mb-5 px-3 sm:px-0 pt-3 sm:pt-0">
        <div class="flex items-center gap-3">
          <button onclick="Router.navigate('admin_dashboard')" class="text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white transition-colors">
            <i class="fas fa-arrow-left text-lg"></i>
          </button>
          <h2 class="text-xl md:text-2xl font-display font-bold text-gray-900 dark:text-gray-100">Managing: ${escapeHTML(config.name)}</h2>
        </div>
      </div>

      <div class="bg-white dark:bg-[#111] p-3 sm:p-5 sm:rounded-2xl shadow-sm border-y sm:border border-gray-400 dark:border-gray-800 mb-6">
        <div class="flex overflow-x-auto border-b border-gray-400 dark:border-gray-800 mb-4 text-sm font-semibold hide-scrollbar">
          <button onclick="switchAdminTab('info')" id="tab-info" class="shrink-0 px-4 py-2 text-gray-900 dark:text-white border-b-2 border-gray-900 dark:border-white transition-colors">Info &amp; Settings</button>
          <button onclick="switchAdminTab('products')" id="tab-products" class="shrink-0 px-4 py-2 text-gray-700 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white transition-colors">Products</button>
          <button onclick="switchAdminTab('orders')" id="tab-orders" class="shrink-0 px-4 py-2 text-gray-700 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white transition-colors">Orders</button>
          <button onclick="switchAdminTab('summary')" id="tab-summary" class="shrink-0 px-4 py-2 text-gray-700 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white transition-colors">Summary</button>
        </div>

        <div id="panel-info" class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label class="block text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider mb-1">Fundraiser Name</label>
            <input type="text" id="stName" value="${escapeHTML(config.name || '')}" class="w-full p-2.5 border border-gray-400 dark:border-gray-800 rounded-lg dark:bg-[#1a1a1a] text-sm">
          </div>
          <div class="bg-indigo-50/70 dark:bg-indigo-950/40 border-2 border-indigo-500/70 dark:border-indigo-400/60 rounded-xl p-3 shadow-xs">
            <div class="flex items-center justify-between mb-1.5">
              <label for="stEventType" class="text-xs font-bold text-indigo-700 dark:text-indigo-300 uppercase tracking-wider flex items-center gap-1.5 cursor-pointer">
                <i class="fas fa-store text-indigo-600 dark:text-indigo-400"></i>
                <span>Store Type</span>
              </label>
              <span class="inline-flex items-center gap-1 bg-indigo-600 text-white text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full tracking-wide"><i class="fas fa-star text-[8px]"></i> Important</span>
            </div>
            <select id="stEventType" onchange="updateStoreTypeDescription(this.value)" class="w-full p-2.5 font-bold text-sm border-2 border-indigo-300 dark:border-indigo-600 rounded-lg dark:bg-[#1a1a1a] bg-white text-gray-900 dark:text-white cursor-pointer shadow-xs">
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
            <input type="date" id="stClose" value="${escapeHTML(config.closingDate ? String(config.closingDate).split('T')[0] : '')}" class="w-full p-2.5 border border-gray-400 dark:border-gray-800 rounded-lg dark:bg-[#1a1a1a] text-sm">
          </div>
          <div>
            <label class="block text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider mb-1">PayNow Number / UEN</label>
            <input type="text" id="stPaynow" value="${escapeHTML(config.paynowNumber || '')}" class="w-full p-2.5 border border-gray-400 dark:border-gray-800 rounded-lg dark:bg-[#1a1a1a] text-sm">
          </div>
          <div>
            <label class="block text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider mb-1">Support WhatsApp Number</label>
            <input type="text" id="stSupportWhatsApp" placeholder="e.g. 83282989" value="${escapeHTML(config.supportWhatsApp || '')}" class="w-full p-2.5 border border-gray-400 dark:border-gray-800 rounded-lg dark:bg-[#1a1a1a] text-sm">
          </div>
          <div>
            <label class="block text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider mb-1">Banner Image (Will overwrite existing)</label>
            <input type="file" id="stBanner" accept="image/*" class="w-full text-sm file:mr-4 file:py-1.5 file:px-4 file:rounded-full file:border-0 file:text-xs file:font-semibold file:bg-gray-100 file:text-gray-700 hover:file:bg-gray-200 dark:file:bg-gray-800 dark:file:text-gray-300">
          </div>
          <div class="md:col-span-2">
            <label class="block text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider mb-1">Info Rich Text</label>
            <div class="border border-gray-400 dark:border-gray-800 rounded-lg overflow-hidden">
              <div id="stInfo" class="min-h-[120px] text-sm dark:bg-[#1a1a1a] bg-white">${config.infoHtml || ''}</div>
            </div>
          </div>
          <div class="md:col-span-2">
            <label class="block text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider mb-1">Order Processing Email Message</label>
            <textarea id="stEmailProcessing" rows="2" class="w-full p-2.5 border border-gray-400 dark:border-gray-800 rounded-lg text-sm dark:bg-[#1a1a1a]">${escapeHTML(config.emailProcessing || '')}</textarea>
          </div>
          <div class="md:col-span-2">
            <label class="block text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider mb-1">Payment Confirmed Email Message</label>
            <textarea id="stEmailConfirmed" rows="2" class="w-full p-2.5 border border-gray-400 dark:border-gray-800 rounded-lg text-sm dark:bg-[#1a1a1a]">${escapeHTML(config.emailConfirmed || '')}</textarea>
          </div>
          <div class="md:col-span-2">
            <label class="block text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider mb-1">Email Footer</label>
            <textarea id="stEmailFooter" rows="2" placeholder="Footer signature shown at the bottom of customer emails..." class="w-full p-2.5 border border-gray-400 dark:border-gray-800 rounded-lg text-sm dark:bg-[#1a1a1a]">${escapeHTML(config.emailFooter || '')}</textarea>
          </div>
          <div class="md:col-span-2 mt-2">
            <button data-sid="${safeStoreId}" onclick="saveStoreSettings(this.dataset.sid)" class="w-full bg-gray-900 text-white dark:bg-white dark:text-gray-900 py-2.5 rounded-lg font-bold shadow-md hover:bg-gray-800 dark:hover:bg-gray-100 transition-colors active:scale-95">Save Settings</button>
          </div>
        </div>

        <div id="panel-products" class="hidden">
          ${renderProductsPanelHtml(config, products, storeId)}
        </div>

        <div id="panel-orders" class="hidden">
          ${renderOrdersPanelHtml(orders, storeId)}
        </div>

        <div id="panel-summary" class="hidden">
          ${renderAdminSummary(orders, products, storeId)}
        </div>
      </div>
    </div>
  `;

  switchAdminTab(initialTab);
  filterAdminOrders();

  // Lazy-load Quill rich text editor only in Manage Store view
  loadQuill().then((Quill) => {
    const el = document.getElementById('stInfo');
    if (el && Quill && !el.classList.contains('ql-container')) {
      window.quillEditor = new Quill('#stInfo', {
        theme: 'snow',
        modules: {
          toolbar: [
            [{ font: [] }],
            ['bold', 'italic', 'underline', 'strike'],
            [{ color: [] }, { background: [] }],
            ['emoji'],
            ['clean']
          ],
          'emoji-toolbar': true,
          'emoji-shortname': true
        }
      });
    }
  }).catch(() => {});

  initProductsSortable(storeId);
}

export function switchAdminTab(tab) {
  ['info', 'products', 'orders', 'summary'].forEach((t) => {
    const tabBtn = document.getElementById(`tab-${t}`);
    const panel = document.getElementById(`panel-${t}`);
    if (tabBtn) {
      tabBtn.className = `shrink-0 px-4 py-3 font-semibold transition-colors ${t === tab ? 'text-gray-900 dark:text-white border-b-2 border-gray-900 dark:border-white' : 'text-gray-700 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'}`;
    }
    if (panel) panel.classList.toggle('hidden', t !== tab);
  });
}

export function updateStoreTypeDescription(val) {
  const helper = document.getElementById('stEventTypeHelper');
  const textSpan = helper?.querySelector('span');
  if (textSpan) {
    textSpan.textContent = val === 'retail'
      ? 'Retail: Walk-in point-of-sale for instant in-person sales.'
      : 'Online: Pre-orders with collection at a later date.';
  }
}

export async function saveStoreSettings(id) {
  const bannerInput = document.getElementById('stBanner');
  let imageBase64 = null;
  let mimeType = null;
  if (bannerInput && bannerInput.files.length > 0) {
    try {
      const compressed = await compressImage(bannerInput.files[0], 1200);
      imageBase64 = compressed.base64;
      mimeType = compressed.mimeType;
    } catch (err) {
      customAlert(err.message);
      return;
    }
  }

  let infoHtml = '';
  const stInfo = document.getElementById('stInfo');
  if (window.quillEditor) infoHtml = window.quillEditor.root.innerHTML;
  else if (stInfo) infoHtml = stInfo.innerHTML;

  const payload = {
    id,
    name: document.getElementById('stName').value.trim(),
    eventType: document.getElementById('stEventType').value,
    closingDate: document.getElementById('stClose').value,
    paynowNumber: document.getElementById('stPaynow').value.trim(),
    supportWhatsApp: document.getElementById('stSupportWhatsApp')?.value.trim() || '',
    infoHtml,
    emailProcessing: document.getElementById('stEmailProcessing').value,
    emailConfirmed: document.getElementById('stEmailConfirmed').value,
    emailFooter: document.getElementById('stEmailFooter')?.value || ''
  };
  if (imageBase64) {
    payload.imageBase64 = imageBase64;
    payload.mimeType = mimeType;
  }

  State.masterConfig = await apiCall('ADMIN_SAVE_STORE', { payload });
  saveState();
  showToast('Store settings saved', 'success');
  renderAdminDashboard(document.getElementById('app-container'), false);
}
