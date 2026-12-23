import { State, saveState } from './state.js';
import { showLoading, customAlert } from './ui.js';

let _clientId = null;
export function getClientId() {
  if (_clientId) return _clientId;
  _clientId = sessionStorage.getItem('canvassing_client_id');
  if (!_clientId) {
    _clientId = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    sessionStorage.setItem('canvassing_client_id', _clientId);
  }
  return _clientId;
}

let appEnvPromise = null;
export async function getAppEnv() {
  if (!appEnvPromise) {
    appEnvPromise = fetch('/api/env')
      .then((res) => res.json())
      .then((data) => {
        const env = data.env || 'Prod';
        const cachedEnv = sessionStorage.getItem('active_env');
        if (cachedEnv && cachedEnv !== env) {
          sessionStorage.removeItem('masterConfig');
          sessionStorage.removeItem('activeStoreId');
          State.masterConfig = null;
          State.activeStoreId = null;
        }
        sessionStorage.setItem('active_env', env);
        const banner = document.getElementById('experimentationBanner');
        if (banner) {
          banner.classList.toggle('hidden', env !== 'Exp');
        }
        return env;
      })
      .catch(() => 'Prod');
  }
  return appEnvPromise;
}

export async function apiCall(action, payload = {}, skipLoading = false) {
  if (!skipLoading) showLoading(true);
  try {
    const body = { action, ...payload };
    if (State.adminToken && action.startsWith('ADMIN_')) {
      body.token = State.adminToken;
    }

    const res = await fetch('/api/gas', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Client-Id': getClientId()
      },
      body: JSON.stringify(body)
    });

    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (err) {
      if (text.trim().startsWith('<')) {
        throw new Error('Received an HTML error page from the server. This could be a temporary connection issue, a server timeout, or a misconfigured Apps Script. Please try again.');
      }
      throw new Error('Failed to parse server response: ' + err.message);
    }

    if (!json.success) {
      if (json.isAuthError || res.status === 401) {
        localStorage.removeItem('adminSessionToken');
        State.adminToken = null;
        if (window.Router && State.currentView.startsWith('admin_')) {
          window.Router.navigate('admin_login');
        }
      }
      if (json.message && (json.message.includes('Invalid Action') || json.message.includes('Unknown action'))) {
        throw new Error('Backend Outdated! Please deploy the latest backend/Code.js to Google Apps Script.');
      }
      throw new Error(json.message || 'Request failed');
    }
    return json.data;
  } catch (e) {
    if (!payload._silent) {
      customAlert(e.message);
    }
    throw e;
  } finally {
    if (!skipLoading) showLoading(false);
  }
}

export async function loadMasterConfig(force = false) {
  await getAppEnv();
  if (!State.masterConfig || force) {
    State.masterConfig = await apiCall('INIT', force ? { forceRefresh: true } : {});
    saveState();
  }
  return State.masterConfig;
}

export async function adminLoginRequest(password) {
  const res = await fetch('/api/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password })
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    if (text.trim().startsWith('<')) {
      throw new Error('Received an unexpected HTML response from Google services. The script may still be waking up. Please try again.');
    }
    throw new Error('Invalid response format from server.');
  }
  if (!json.success) {
    throw new Error(json.message || 'Invalid Admin Password');
  }
  return json;
}
