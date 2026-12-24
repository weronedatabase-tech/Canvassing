import express from 'express';
import cors from 'cors';
import compression from 'compression';
import bodyParser from 'body-parser';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import vm from 'vm';
import { WebSocketServer } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const CACHE_DIR = process.env.LOCAL_CACHE_DIR || __dirname;

// =========================================================
// MTIME-CACHED CONFIG LOADER (backend/config.js)
// =========================================================
let _cachedConfig = null;
let _cachedConfigMtime = 0;

function getConfig() {
  try {
    const configPath = path.join(__dirname, 'backend', 'config.js');
    if (fs.existsSync(configPath)) {
      const stat = fs.statSync(configPath);
      if (_cachedConfig && stat.mtimeMs === _cachedConfigMtime) {
        return _cachedConfig;
      }
      const configContent = fs.readFileSync(configPath, 'utf8');
      const script = new vm.Script(configContent + '\n;({GAS_URL, APP_ENV, ROOT_FOLDER_ID})');
      const result = script.runInNewContext({});
      _cachedConfig = {
        GAS_URL: result.GAS_URL,
        APP_ENV: result.APP_ENV || 'Prod',
        ROOT_FOLDER_ID: result.ROOT_FOLDER_ID
      };
      _cachedConfigMtime = stat.mtimeMs;
      return _cachedConfig;
    }
  } catch (e) {
    console.error('Could not load backend/config.js', e);
  }
  return { GAS_URL: null, APP_ENV: 'Prod', ROOT_FOLDER_ID: null };
}

// =========================================================
// TTL STATE CACHE + IN-FLIGHT READ DEDUPLICATION
// =========================================================
class StateCache {
  constructor() {
    this._map = new Map();
  }
  get(key) {
    const entry = this._map.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this._map.delete(key);
      return undefined;
    }
    return entry.value;
  }
  set(key, value, ttlMs = 45000) {
    this._map.set(key, { value, expiresAt: Date.now() + ttlMs });
  }
  delete(key) {
    this._map.delete(key);
  }
  deletePrefix(prefix) {
    for (const k of this._map.keys()) {
      if (k.startsWith(prefix)) this._map.delete(k);
    }
  }
  clear() {
    this._map.clear();
  }
  size() {
    return this._map.size;
  }
}

const stateCache = new StateCache();
const inFlightReads = new Map();
const verifiedTokenCache = new StateCache(); // token/password -> true (60s TTL)
const pendingMutations = new Map(); // eventId -> Array<{ id, apply(orders) }>

// =========================================================
// FIFO ASYNC WRITE QUEUE (Prevents GAS LockService Contention)
// =========================================================
class AsyncFifoQueue {
  constructor() {
    this._queue = [];
    this._running = false;
    this._drainWaiters = [];
  }
  get pendingCount() {
    return this._queue.length + (this._running ? 1 : 0);
  }
  enqueue(taskFn) {
    return new Promise((resolve, reject) => {
      this._queue.push({ taskFn, resolve, reject });
      this._pump();
    });
  }
  async _pump() {
    if (this._running) return;
    this._running = true;
    while (this._queue.length > 0) {
      const item = this._queue.shift();
      try {
        const res = await item.taskFn();
        item.resolve(res);
      } catch (err) {
        item.reject(err);
      }
    }
    this._running = false;
    while (this._drainWaiters.length > 0) {
      this._drainWaiters.shift()();
    }
  }
  drain() {
    if (!this._running && this._queue.length === 0) return Promise.resolve();
    return new Promise((resolve) => this._drainWaiters.push(resolve));
  }
}

const gasWriteQueue = new AsyncFifoQueue();

// =========================================================
// LOGIN RATE LIMITER (Per-IP Brute-Force Protection)
// =========================================================
const loginAttempts = new Map(); // ip -> { count, resetAt }
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 20;

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now > rec.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return { allowed: true };
  }
  rec.count += 1;
  if (rec.count > LOGIN_MAX_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil((rec.resetAt - now) / 1000) };
  }
  return { allowed: true };
}

function resetLoginRateLimit(ip) {
  loginAttempts.delete(ip);
}

// =========================================================
// GOOGLE APPS SCRIPT FETCH HELPER (302 Redirects + Retries)
// =========================================================
async function fetchGAS(url, options, retries = 2, timeoutMs = 60000) {
  let lastError = null;
  for (let i = 0; i <= retries; i++) {
    let timer = null;
    let controller = null;
    try {
      controller = new AbortController();
      timer = setTimeout(() => controller.abort(), timeoutMs);

      let res = await fetch(url, { ...options, redirect: 'manual', signal: controller.signal });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        try { await res.arrayBuffer(); } catch (e) {}
        if (timer) clearTimeout(timer);

        if (location) {
          const redirectController = new AbortController();
          const redirectTimer = setTimeout(() => redirectController.abort(), timeoutMs);
          try {
            res = await fetch(location, { method: 'GET', redirect: 'follow', signal: redirectController.signal });
          } finally {
            clearTimeout(redirectTimer);
          }
        }
      } else {
        if (timer) clearTimeout(timer);
      }

      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('text/html') && i < retries) {
        console.log(`GAS returned HTML instead of JSON. Retrying (${i + 1}/${retries})...`);
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }

      return res;
    } catch (err) {
      if (timer) clearTimeout(timer);
      lastError = err;
      const isAbort = err.name === 'AbortError' || err.message?.includes('aborted');
      console.warn(`GAS request attempt ${i + 1}/${retries + 1} failed: ${err.message}${isAbort ? ` (timed out after ${timeoutMs}ms)` : ''}`);
      if (i < retries) {
        const waitTime = isAbort ? 2000 : 1000;
        await new Promise((r) => setTimeout(r, waitTime));
        continue;
      }
      throw err;
    }
  }
  if (lastError) throw lastError;
}

async function callGasJson(payload, retries = 2, timeoutMs = 60000) {
  const { GAS_URL, APP_ENV, ROOT_FOLDER_ID } = getConfig();
  if (!GAS_URL || !GAS_URL.startsWith('http')) {
    throw new Error(`Invalid or unconfigured GAS_URL for environment '${APP_ENV}'. Please verify backend/config.js.`);
  }

  const outbound = { ...payload };
  if (!outbound.rootFolderId && ROOT_FOLDER_ID) {
    outbound.rootFolderId = ROOT_FOLDER_ID;
  }

  const response = await fetchGAS(GAS_URL, {
    method: 'POST',
    body: JSON.stringify(outbound),
    headers: { 'Content-Type': 'text/plain' }
  }, retries, timeoutMs);

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    if (text.trim().startsWith('<')) {
      let hint = "This usually means your Google Apps Script Web App is misconfigured. Ensure it is deployed with 'Execute as: Me' and 'Who has access: Anyone'.";
      if (text.includes('Google Drive') && text.includes('Page not found')) hint = 'The GAS_URL is invalid or the script was deleted.';
      else if (text.includes('accounts.google.com')) hint = "The script requires login. Deploy it with 'Execute as: Me' and 'Access: Anyone'.";
      else hint += ' It could also be a temporary Google server error (500/502) or a payload that is too large.';
      throw new Error(`The backend returned an HTML page instead of JSON. ${hint}`);
    }
    throw new Error('Failed to parse response from Apps Script: ' + e.message);
  }

  if (outbound.action === 'INIT' && data?.data?.stores) {
    data.data.stores.forEach((s) => {
      delete s.imageBase64;
      delete s.mimeType;
      delete s.summaryImageBase64;
      delete s.summaryImageMimeType;
      delete s.summaryPdfBase64;
      delete s.summaryPdfMimeType;
    });
  } else if (outbound.action === 'GET_STORE' && Array.isArray(data?.data)) {
    data.data.forEach((p) => {
      delete p.imageBase64;
      delete p.mimeType;
    });
  }

  return data;
}

async function verifyAdminCreds(token, password) {
  const key = token ? `tok:${token}` : (password ? `pwd:${password}` : null);
  if (!key) return false;
  if (verifiedTokenCache.get(key) === true) return true;
  try {
    const res = await callGasJson({ action: 'VERIFY_ADMIN_TOKEN', token, password }, 1, 15000);
    if (res && res.success) {
      verifiedTokenCache.set(key, true, 60000);
      return true;
    }
  } catch (e) {}
  return false;
}

function addPendingOrderMutation(eventId, mutationId, applyFn) {
  if (!pendingMutations.has(eventId)) pendingMutations.set(eventId, []);
  pendingMutations.get(eventId).push({ id: mutationId, apply: applyFn });
}

function removePendingOrderMutation(eventId, mutationId) {
  const list = pendingMutations.get(eventId);
  if (!list) return;
  const next = list.filter((m) => m.id !== mutationId);
  if (next.length === 0) pendingMutations.delete(eventId);
  else pendingMutations.set(eventId, next);
}

function applyPendingMutationsToOrders(eventId, orders) {
  const list = pendingMutations.get(eventId);
  if (!list || !Array.isArray(orders)) return orders;
  list.forEach((m) => {
    try { m.apply(orders); } catch (e) {}
  });
  return orders;
}

function patchCachedOrder(eventId, orderId, patchFn) {
  const cacheKey = `ADMIN_GET_ORDERS:${eventId}`;
  const cached = stateCache.get(cacheKey);
  if (cached && cached.success && Array.isArray(cached.data)) {
    const target = cached.data.find((o) => o.orderId === orderId);
    if (target) patchFn(target, cached.data);
  }
}

// =========================================================
// EXPRESS APP & MIDDLEWARE
// =========================================================
const app = express();
app.disable('x-powered-by');
app.use(cors());
app.use(compression({ threshold: 512 }));
app.use(bodyParser.json({ limit: '50mb' }));

// Static serving strictly scoped to frontend/ (never exposes server.js, package.json, or backend/)
app.use('/css', express.static(path.join(__dirname, 'frontend', 'css'), { maxAge: '5m' }));
app.use('/js', express.static(path.join(__dirname, 'frontend', 'js'), { maxAge: '5m' }));

// =========================================================
// WEBSOCKET SERVER (Authenticated Multi-Admin Live Sync)
// =========================================================
const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const wsClients = new Map(); // ws -> { clientId, isAdmin, view, storeId, lastPong }

function getOnlineAdminsCount() {
  const uniqueIds = new Set();
  for (const meta of wsClients.values()) {
    if (meta.isAdmin) uniqueIds.add(meta.clientId);
  }
  return uniqueIds.size;
}

function broadcastPresence() {
  const count = getOnlineAdminsCount();
  const payload = JSON.stringify({ type: 'presence:update', count });
  for (const [ws, meta] of wsClients.entries()) {
    if (meta.isAdmin && ws.readyState === 1) {
      try { ws.send(payload); } catch (e) {}
    }
  }
}

function broadcastDelta(type, payload, { adminOnly = false, excludeClientId = null } = {}) {
  const msg = JSON.stringify({ type, ...payload, ts: Date.now() });
  for (const [ws, meta] of wsClients.entries()) {
    if (ws.readyState !== 1) continue;
    if (adminOnly && !meta.isAdmin) continue;
    if (excludeClientId && meta.clientId === excludeClientId) continue;
    try { ws.send(msg); } catch (e) {}
  }
}

wss.on('connection', (ws) => {
  wsClients.set(ws, {
    clientId: `anon_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    isAdmin: false,
    view: 'landing',
    storeId: null,
    lastPong: Date.now()
  });

  ws.on('pong', () => {
    const meta = wsClients.get(ws);
    if (meta) meta.lastPong = Date.now();
  });

  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(String(raw)); } catch (e) { return; }
    const meta = wsClients.get(ws);
    if (!meta) return;

    if (msg.type === 'presence:join') {
      const nextClientId = String(msg.clientId || meta.clientId).slice(0, 64);

      // Evict duplicate socket for same clientId
      for (const [otherWs, otherMeta] of wsClients.entries()) {
        if (otherWs !== ws && otherMeta.clientId === nextClientId) {
          wsClients.delete(otherWs);
          try { otherWs.terminate(); } catch (e) {}
        }
      }

      meta.clientId = nextClientId;
      meta.view = String(msg.view || 'landing');
      meta.storeId = msg.storeId || null;

      let authed = false;
      if (msg.role === 'admin' && (msg.token || msg.password)) {
        authed = await verifyAdminCreds(msg.token, msg.password);
      }
      meta.isAdmin = authed;

      if (ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'presence:ack', isAdmin: authed, count: authed ? getOnlineAdminsCount() : 0 }));
      }
      broadcastPresence();
    } else if (msg.type === 'presence:view') {
      meta.view = String(msg.view || meta.view);
      meta.storeId = msg.storeId || null;
    } else if (msg.type === 'ping') {
      meta.lastPong = Date.now();
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'pong' }));
    }
  });

  ws.on('close', () => {
    const meta = wsClients.get(ws);
    wsClients.delete(ws);
    if (meta?.isAdmin) broadcastPresence();
  });
});

// 15s ping heartbeat & 45s stale socket sweeper
const heartbeatInterval = setInterval(() => {
  const now = Date.now();
  let changed = false;
  for (const [ws, meta] of wsClients.entries()) {
    if (now - meta.lastPong > 45000) {
      if (meta.isAdmin) changed = true;
      wsClients.delete(ws);
      try { ws.terminate(); } catch (e) {}
      continue;
    }
    try { ws.ping(); } catch (e) {}
  }
  if (changed) broadcastPresence();
}, 15000);
heartbeatInterval.unref();

// =========================================================
// API ENDPOINTS
// =========================================================
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    cacheEntries: stateCache.size(),
    pendingWrites: gasWriteQueue.pendingCount,
    onlineAdmins: getOnlineAdminsCount()
  });
});

app.get('/api/env', (req, res) => {
  const { APP_ENV } = getConfig();
  res.json({ env: APP_ENV });
});

app.post('/api/presence/leave', (req, res) => {
  const clientId = req.body?.clientId;
  if (clientId) {
    let changed = false;
    for (const [ws, meta] of wsClients.entries()) {
      if (meta.clientId === clientId) {
        if (meta.isAdmin) changed = true;
        wsClients.delete(ws);
        try { ws.terminate(); } catch (e) {}
      }
    }
    if (changed) broadcastPresence();
  }
  res.json({ ok: true });
});

// Internal helper for local simulator cache resets
app.post('/api/cache/flush', (req, res) => {
  const ip = req.ip || req.socket?.remoteAddress || '';
  if (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') {
    stateCache.clear();
    verifiedTokenCache.clear();
    return res.json({ success: true });
  }
  return res.status(403).json({ success: false });
});

app.post('/api/admin/login', async (req, res) => {
  const clientIp = req.ip || req.socket?.remoteAddress || 'unknown';
  const rate = checkLoginRateLimit(clientIp);
  if (!rate.allowed) {
    return res.status(429).json({
      success: false,
      isAuthError: true,
      message: `Too many login attempts. Please wait ${rate.retryAfterSec}s and try again.`
    });
  }

  try {
    const rawPassword = req.body ? req.body.password : '';
    const cleanPassword = typeof rawPassword === 'string' ? rawPassword.trim() : String(rawPassword || '');
    if (!cleanPassword) {
      return res.status(400).json({ success: false, message: 'Password is required' });
    }

    const json = await callGasJson({ action: 'ADMIN_LOGIN', password: cleanPassword }, 2, 20000);
    if (!json.success) {
      return res.status(401).json({
        success: false,
        isAuthError: true,
        message: json.message || 'Invalid Admin Password'
      });
    }

    resetLoginRateLimit(clientIp);
    if (json.token) verifiedTokenCache.set(`tok:${json.token}`, true, 60000);

    res.json({
      success: true,
      message: 'Login successful',
      token: json.token || null,
      expiresAt: json.expiresAt || null,
      emailQuota: json.emailQuota ?? null,
      emailAuthorized: json.emailAuthorized !== false,
      emailError: json.emailError || null,
      senderEmail: json.senderEmail || ''
    });
  } catch (error) {
    console.error('Admin Login Proxy Error:', error);
    const isTimeout = error.name === 'AbortError' || error.message.includes('timeout') || error.message.includes('aborted');
    res.status(isTimeout ? 504 : 500).json({
      success: false,
      isConnectionError: true,
      message: isTimeout
        ? 'Connection timed out while verifying password with Google Apps Script. Please try again.'
        : 'Backend connection error: ' + error.message
    });
  }
});

// Unified GAS Proxy with Caching, Read Collapsing, FIFO Queue & Real-Time Deltas
app.post('/api/gas', async (req, res) => {
  const { APP_ENV } = getConfig();
  const payload = { ...(req.body || {}) };
  const action = payload.action;
  const senderClientId = req.headers['x-client-id'] || null;
  const forceRefresh = Boolean(payload.forceRefresh);

  if (!action) {
    return res.status(400).json({ success: false, message: 'Missing action' });
  }

  try {
    // 1. CACHED READS (INIT, GET_STORE, ADMIN_GET_ORDERS)
    if (action === 'INIT') {
      const cacheKey = `INIT:${APP_ENV}`;
      if (!forceRefresh) {
        const cached = stateCache.get(cacheKey);
        if (cached) return res.json(cached);
      }
      if (!inFlightReads.has(cacheKey)) {
        const p = callGasJson(payload).then((data) => {
          if (data && data.success) {
            stateCache.set(cacheKey, data, 45000);
            try {
              fs.writeFileSync(path.join(CACHE_DIR, `init_${APP_ENV}.json`), JSON.stringify(data, null, 2));
              fs.writeFileSync(path.join(CACHE_DIR, 'init.json'), JSON.stringify(data, null, 2));
            } catch (e) {}
          }
          return data;
        }).finally(() => inFlightReads.delete(cacheKey));
        inFlightReads.set(cacheKey, p);
      }
      const data = await inFlightReads.get(cacheKey);
      return res.json(data);
    }

    if (action === 'GET_STORE' && payload.eventId) {
      const cacheKey = `GET_STORE:${payload.eventId}`;
      if (!forceRefresh) {
        const cached = stateCache.get(cacheKey);
        if (cached) return res.json(cached);
      }
      if (!inFlightReads.has(cacheKey)) {
        const p = callGasJson(payload).then((data) => {
          if (data && data.success) stateCache.set(cacheKey, data, 45000);
          return data;
        }).finally(() => inFlightReads.delete(cacheKey));
        inFlightReads.set(cacheKey, p);
      }
      const data = await inFlightReads.get(cacheKey);
      return res.json(data);
    }

    if (action === 'ADMIN_GET_ORDERS' && payload.eventId) {
      const authed = await verifyAdminCreds(payload.token, payload.password);
      if (!authed) {
        return res.status(401).json({ success: false, isAuthError: true, message: 'Invalid or expired Admin session' });
      }
      const cacheKey = `ADMIN_GET_ORDERS:${payload.eventId}`;
      if (!forceRefresh) {
        const cached = stateCache.get(cacheKey);
        if (cached) return res.json(cached);
      }
      if (!inFlightReads.has(cacheKey)) {
        const p = callGasJson(payload).then((data) => {
          if (data && data.success && Array.isArray(data.data)) {
            applyPendingMutationsToOrders(payload.eventId, data.data);
            stateCache.set(cacheKey, data, 30000);
          }
          return data;
        }).finally(() => inFlightReads.delete(cacheKey));
        inFlightReads.set(cacheKey, p);
      }
      const data = await inFlightReads.get(cacheKey);
      return res.json(data);
    }

    // 2. FAST-PATH 0ms OPTIMISTIC ADMIN ORDER TOGGLES (Queued FIFO to GAS)
    const isOptimisticOrderToggle =
      action === 'ADMIN_UPDATE_ORDER' ||
      action === 'ADMIN_UPDATE_ORDER_REMARKS' ||
      (action === 'ADMIN_UPDATE_ORDER_PAYMENT' && !payload.sendEmail);

    if (isOptimisticOrderToggle && payload.eventId && payload.orderId) {
      const authed = await verifyAdminCreds(payload.token, payload.password);
      if (!authed) {
        return res.status(401).json({ success: false, isAuthError: true, message: 'Invalid or expired Admin session' });
      }

      const mutId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const applyPatch = (orders) => {
        const target = orders.find((o) => o.orderId === payload.orderId);
        if (!target) return;
        if (action === 'ADMIN_UPDATE_ORDER') target.status = payload.status;
        if (action === 'ADMIN_UPDATE_ORDER_REMARKS') target.remarks = payload.remarks ?? '';
        if (action === 'ADMIN_UPDATE_ORDER_PAYMENT') target.paymentConfirmed = Boolean(payload.isConfirmed);
      };

      // Patch warm RAM cache immediately
      patchCachedOrder(payload.eventId, payload.orderId, (o) => applyPatch([o]));
      addPendingOrderMutation(payload.eventId, mutId, applyPatch);

      // Push instant delta to other connected admins (<20ms)
      const deltaPatch = {};
      if (action === 'ADMIN_UPDATE_ORDER') deltaPatch.status = payload.status;
      if (action === 'ADMIN_UPDATE_ORDER_REMARKS') deltaPatch.remarks = payload.remarks ?? '';
      if (action === 'ADMIN_UPDATE_ORDER_PAYMENT') deltaPatch.paymentConfirmed = Boolean(payload.isConfirmed);

      broadcastDelta(
        'delta:orders',
        { eventId: payload.eventId, kind: 'patch', orderId: payload.orderId, patch: deltaPatch },
        { adminOnly: true, excludeClientId: senderClientId }
      );

      // Queue durable GAS write asynchronously in FIFO order
      gasWriteQueue.enqueue(() => callGasJson(payload))
        .catch((err) => {
          console.error(`[FIFO WRITE FAILED] ${action} (${payload.orderId}):`, err.message);
          stateCache.delete(`ADMIN_GET_ORDERS:${payload.eventId}`);
          broadcastDelta('delta:orders', { eventId: payload.eventId, kind: 'reload' }, { adminOnly: true });
        })
        .finally(() => removePendingOrderMutation(payload.eventId, mutId));

      return res.json({
        success: true,
        queued: true,
        data: action === 'ADMIN_UPDATE_ORDER_REMARKS'
          ? { success: true, remarks: payload.remarks ?? '' }
          : { success: true, emailStatus: 'Not Sent' }
      });
    }

    // 3. ALL OTHER READS (direct) vs WRITES (serialized via FIFO queue)
    const isReadOnly = action === 'CHECK_PENDING_ORDERS' || action === 'LOOKUP_ORDER' || action === 'LOOKUP_MY_ORDERS' || action === 'ADMIN_GET_QUOTA' || action === 'ADMIN_TEST_EMAIL' || action === 'ADMIN_GET_VENDOR_FOLDER' || action === 'VERIFY_ADMIN_TOKEN';
    const data = isReadOnly
      ? await callGasJson(payload)
      : await gasWriteQueue.enqueue(() => callGasJson(payload));

    // Cache synchronization & real-time WebSocket broadcasts on successful mutations
    if (data && data.success) {
      if (action === 'ADMIN_SAVE_STORE' || action === 'ADMIN_CREATE_STORE') {
        stateCache.set(`INIT:${APP_ENV}`, data, 45000);
        broadcastDelta('delta:stores', { stores: data.data?.stores || [] }, { excludeClientId: senderClientId });
      } else if (action === 'ADMIN_DELETE_EVENT') {
        stateCache.delete(`INIT:${APP_ENV}`);
        stateCache.delete(`GET_STORE:${payload.eventId}`);
        stateCache.delete(`ADMIN_GET_ORDERS:${payload.eventId}`);
        broadcastDelta('delta:stores', { deletedEventId: payload.eventId, reload: true }, { excludeClientId: senderClientId });
      } else if (action === 'ADMIN_SAVE_PRODUCT' || action === 'ADMIN_DELETE_PRODUCT' || action === 'ADMIN_REORDER_PRODUCTS') {
        stateCache.set(`GET_STORE:${payload.eventId}`, data, 45000);
        broadcastDelta('delta:products', { eventId: payload.eventId, products: data.data || [] }, { excludeClientId: senderClientId });
      } else if (
        action === 'SUBMIT_ORDER' ||
        action === 'UPDATE_ORDER_PROOF' ||
        action === 'CUSTOMER_EDIT_ORDER' ||
        action === 'CUSTOMER_CANCEL_ORDER' ||
        action === 'ADMIN_DELETE_ORDER' ||
        action === 'ADMIN_EDIT_ORDER' ||
        action === 'ADMIN_UPDATE_RECEIPT' ||
        action === 'ADMIN_ADD_ORDER_DOCUMENT' ||
        action === 'ADMIN_DELETE_ORDER_DOCUMENT' ||
        action === 'ADMIN_UPDATE_ORDER_PAYMENT'
      ) {
        if (action === 'ADMIN_DELETE_ORDER' || action === 'CUSTOMER_CANCEL_ORDER') {
          const cacheKey = `ADMIN_GET_ORDERS:${payload.eventId}`;
          const cached = stateCache.get(cacheKey);
          if (cached?.success && Array.isArray(cached.data)) {
            cached.data = cached.data.filter((o) => o.orderId !== payload.orderId);
          }
          broadcastDelta('delta:orders', { eventId: payload.eventId, kind: 'delete', orderId: payload.orderId }, { adminOnly: true, excludeClientId: senderClientId });
        } else if (action === 'ADMIN_UPDATE_RECEIPT') {
          patchCachedOrder(payload.eventId, payload.orderId, (o) => { o.imageUrl = data.data?.imageUrl || 'No Image'; });
          broadcastDelta('delta:orders', { eventId: payload.eventId, kind: 'patch', orderId: payload.orderId, patch: { imageUrl: data.data?.imageUrl || 'No Image' } }, { adminOnly: true, excludeClientId: senderClientId });
        } else if (action === 'ADMIN_ADD_ORDER_DOCUMENT' || action === 'ADMIN_DELETE_ORDER_DOCUMENT') {
          const nextDocs = Array.isArray(data.data?.documents) ? data.data.documents : [];
          patchCachedOrder(payload.eventId, payload.orderId, (o) => { o.documents = nextDocs; });
          broadcastDelta('delta:orders', { eventId: payload.eventId, kind: 'patch', orderId: payload.orderId, patch: { documents: nextDocs } }, { adminOnly: true, excludeClientId: senderClientId });
        } else if (action === 'ADMIN_UPDATE_ORDER_PAYMENT') {
          patchCachedOrder(payload.eventId, payload.orderId, (o) => { o.paymentConfirmed = Boolean(payload.isConfirmed); });
          broadcastDelta('delta:orders', { eventId: payload.eventId, kind: 'patch', orderId: payload.orderId, patch: { paymentConfirmed: Boolean(payload.isConfirmed) } }, { adminOnly: true, excludeClientId: senderClientId });
        } else if (action === 'ADMIN_EDIT_ORDER' && payload.updatedData) {
          patchCachedOrder(payload.eventId, payload.orderId, (o) => {
            o.customer = payload.updatedData.customer;
            o.contact = payload.updatedData.contact;
            o.email = payload.updatedData.email;
            o.custType = payload.updatedData.custType;
            o.custRelationName = payload.updatedData.custRelationName;
            o.items = payload.updatedData.items;
            o.total = payload.updatedData.total;
          });
          broadcastDelta('delta:orders', { eventId: payload.eventId, kind: 'reload' }, { adminOnly: true, excludeClientId: senderClientId });
        } else {
          stateCache.delete(`ADMIN_GET_ORDERS:${payload.eventId}`);
          broadcastDelta('delta:orders', { eventId: payload.eventId, kind: 'reload' }, { adminOnly: true, excludeClientId: senderClientId });
        }
      }
    }

    res.json(data);
  } catch (error) {
    console.error('GAS Proxy Error:', error);
    if (action === 'INIT') {
      try {
        const envInitPath = path.join(CACHE_DIR, `init_${APP_ENV}.json`);
        const initPath = path.join(CACHE_DIR, 'init.json');
        const pathToUse = fs.existsSync(envInitPath) ? envInitPath : (fs.existsSync(initPath) ? initPath : null);
        if (pathToUse) {
          console.log(`Serving cached fallback ${path.basename(pathToUse)}`);
          const initData = JSON.parse(fs.readFileSync(pathToUse, 'utf8'));
          return res.json(initData);
        }
      } catch (err) {
        console.error('Failed to read fallback init.json:', err);
      }
    }
    res.status(500).json({ success: false, message: error.toString() });
  }
});

// Explicit 404 for sensitive root/backend files (never leak source files via SPA fallback)
const BLOCKED_PREFIXES = ['/backend/', '/local-dev/', '/local-drive/', '/.git', '/node_modules/'];
const BLOCKED_EXACT = new Set(['/server.js', '/package.json', '/package-lock.json', '/tailwind.config.js', '/AGENTS.md']);

app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  if (BLOCKED_EXACT.has(req.path) || BLOCKED_PREFIXES.some((p) => req.path.startsWith(p))) {
    return res.status(404).send('Not Found');
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'frontend', 'index.html'));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Server listening on port ${PORT}`);
});

// Graceful shutdown: drain queued GAS writes before exiting
async function gracefulShutdown(signal) {
  console.log(`Received ${signal}. Draining ${gasWriteQueue.pendingCount} pending GAS write(s)...`);
  clearInterval(heartbeatInterval);
  try {
    await Promise.race([
      gasWriteQueue.drain(),
      new Promise((r) => setTimeout(r, 8000))
    ]);
  } catch (e) {}
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
