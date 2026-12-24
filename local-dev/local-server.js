/**
 * Local Preview Server for Canvassing (Fundraising Hub)
 *
 * Features:
 * - Runs the REAL server.js backed by the REAL backend/Code.js running locally
 *   against local-drive/ (filesystem-backed Google Drive & Google Sheets).
 * - Guarantees ZERO production GAS/Drive/Sheets/Email calls.
 * - Rewrites Drive image & PDF URLs in memory (/js/app.js) so uploaded banners,
 *   product thumbnails, receipts, and PDFs render directly from local-drive/.
 * - Live-reloads browser tabs on frontend edits, hot-reloads backend/Code.js,
 *   and auto-restarts server.js on server edits.
 * - Built-in Local Google Drive, Google Sheets & Simulated Emails Inspector (/local-drive).
 * - Built-in interactive Auto-Demo Runner (?demo=1 or "Run Demo" button).
 */

import fs from 'fs';
import path from 'path';
import http from 'http';
import net from 'net';
import { fork, spawn } from 'child_process';
import { fileURLToPath } from 'url';
import express from 'express';
import { seedLocalDrive } from './seed-drive.js';
import {
  LocalDriveStore,
  ROOT_DIR,
  DRIVE_FILES_ROOT,
  STATE_DIR,
  MIME_SHEETS,
  cellDisplayValue,
  displayNameFromFilename
} from './drive-store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const INTERNAL_PORT = Number(process.env.LOCAL_INTERNAL_PORT) || (PORT + 100);
const PREVIEW_ORIGIN = `http://localhost:${PORT}`;

// Ensure local-drive/ exists before booting
const seedResult = seedLocalDrive({ force: false });
if (seedResult.seeded) {
  console.log(`[LOCAL DRIVE] Initialized local Google Drive & Sheets at ${seedResult.driveRoot}`);
}

const driveStore = new LocalDriveStore();

// =========================================================
// CHILD WORKER (REAL server.js + LOCAL GAS SIMULATOR)
// =========================================================
let workerProc = null;
let isShuttingDown = false;
let workerReady = false;

function waitForWorkerHealth(timeoutMs = 10000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(
        { hostname: '127.0.0.1', port: INTERNAL_PORT, path: '/api/health', timeout: 1000 },
        (res) => {
          res.resume();
          if (res.statusCode === 200) {
            workerReady = true;
            return resolve();
          }
          retry();
        }
      );
      req.on('error', retry);
      req.on('timeout', () => {
        req.destroy();
        retry();
      });
    };
    const retry = () => {
      if (Date.now() - start > timeoutMs) {
        return reject(new Error('Timed out waiting for internal server.js worker'));
      }
      setTimeout(check, 150);
    };
    check();
  });
}

function startWorker() {
  workerReady = false;
  const child = fork(path.join(__dirname, 'worker-bootstrap.js'), [], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      PORT: String(INTERNAL_PORT),
      LOCAL_PREVIEW_ORIGIN: PREVIEW_ORIGIN,
      LOCAL_CACHE_DIR: STATE_DIR
    },
    stdio: 'inherit'
  });

  child.on('exit', (code, signal) => {
    if (workerProc === child) {
      workerProc = null;
      workerReady = false;
    }
    if (!isShuttingDown && signal !== 'SIGTERM') {
      console.warn(`[LOCAL PREVIEW] Worker exited (code=${code}, signal=${signal}). Restarting in 1s...`);
      setTimeout(() => {
        if (!isShuttingDown && !workerProc) startWorker();
      }, 1000);
    }
  });

  workerProc = child;
  return child;
}

async function restartWorker() {
  const old = workerProc;
  workerProc = null;
  workerReady = false;
  if (old && !old.killed) {
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try { old.kill('SIGKILL'); } catch (e) {}
        resolve();
      }, 3000);
      old.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      try { old.kill('SIGTERM'); } catch (e) { clearTimeout(timer); resolve(); }
    });
  }
  startWorker();
  await waitForWorkerHealth();
}

// =========================================================
// LIVE RELOAD SSE HUB
// =========================================================
const sseClients = new Set();

function broadcastLocalEvent(eventName, payload = {}) {
  const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(data);
    } catch (e) {
      sseClients.delete(res);
    }
  }
}

// =========================================================
// HTML INJECTION: SLIM LOCAL PREVIEW BAR + LIVE RELOAD + DEMO
// =========================================================
const LOCAL_DEV_SNIPPET = `
<!-- Local Preview Mode Helper (injected in memory only; source HTML untouched) -->
<div id="canvassingLocalDevBar" style="position:fixed;bottom:10px;right:10px;z-index:99999;display:flex;align-items:center;gap:6px;padding:5px 10px;border-radius:9999px;background:rgba(17,24,39,0.92);color:#f9fafb;font-family:system-ui,-apple-system,sans-serif;font-size:11px;font-weight:700;border:1px solid rgba(250,204,21,0.55);box-shadow:0 6px 20px rgba(0,0,0,0.35);backdrop-filter:blur(6px);">
  <span style="width:7px;height:7px;border-radius:9999px;background:#facc15;display:inline-block;"></span>
  <span style="color:#fde047;letter-spacing:0.03em;">LOCAL SIM</span>
  <a href="/local-drive" target="_blank" rel="noopener" style="color:#93c5fd;text-decoration:none;padding:2px 6px;border-radius:6px;background:rgba(59,130,246,0.18);">Drive &amp; Sheets</a>
  <a href="/local-drive/emails" target="_blank" rel="noopener" style="color:#c4b5fd;text-decoration:none;padding:2px 6px;border-radius:6px;background:rgba(139,92,246,0.18);">Emails</a>
  <button type="button" id="canvassingLocalDemoBtn" style="color:#86efac;background:rgba(34,197,94,0.18);border:none;border-radius:6px;padding:2px 6px;font-size:11px;font-weight:700;cursor:pointer;" title="Auto-run interactive demo walkthrough">&#9654; Demo</button>
  <button type="button" id="canvassingLocalResetBtn" style="color:#fca5a5;background:rgba(239,68,68,0.18);border:none;border-radius:6px;padding:2px 6px;font-size:11px;font-weight:700;cursor:pointer;" title="Reset local Drive & Sheets to clean seed data">Reset</button>
  <button type="button" onclick="document.getElementById('canvassingLocalDevBar').style.display='none'" style="color:#9ca3af;background:transparent;border:none;cursor:pointer;font-size:12px;line-height:1;padding:0 2px;" title="Hide bar">&times;</button>
</div>
<script src="/__local/demo-runner.js"></script>
<script>
(function() {
  var demoBtn = document.getElementById('canvassingLocalDemoBtn');
  if (demoBtn) {
    demoBtn.addEventListener('click', function() {
      if (window.CanvassingLocalDemo) window.CanvassingLocalDemo.run('full');
    });
  }
  var btn = document.getElementById('canvassingLocalResetBtn');
  if (btn) {
    btn.addEventListener('click', function() {
      var overlay = document.createElement('div');
      overlay.style.cssText = 'position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,0.65);display:flex;align-items:center;justify-content:center;padding:16px;font-family:system-ui,-apple-system,sans-serif;';
      overlay.innerHTML = '<div style="background:#0f172a;color:#f8fafc;border:1px solid #334155;border-radius:14px;padding:20px;max-width:360px;width:100%;box-shadow:0 20px 40px rgba(0,0,0,0.5);">' +
        '<div style="font-size:15px;font-weight:800;margin-bottom:8px;">Reset Local Simulator Data?</div>' +
        '<div style="font-size:13px;color:#cbd5e1;margin-bottom:18px;line-height:1.45;">All local Google Drive folders, Sheets, and simulated emails will be reset back to clean seed data.</div>' +
        '<div style="display:flex;gap:8px;">' +
        '<button type="button" id="lrm-cancel" style="flex:1;padding:8px 12px;border-radius:8px;border:1px solid #475569;background:#1e293b;color:#e2e8f0;font-weight:700;font-size:12px;cursor:pointer;">Cancel</button>' +
        '<button type="button" id="lrm-confirm" style="flex:1;padding:8px 12px;border-radius:8px;border:none;background:#dc2626;color:#ffffff;font-weight:700;font-size:12px;cursor:pointer;">Reset Data</button>' +
        '</div></div>';
      document.body.appendChild(overlay);
      overlay.querySelector('#lrm-cancel').onclick = function() { overlay.remove(); };
      overlay.querySelector('#lrm-confirm').onclick = function() {
        overlay.remove();
        btn.disabled = true;
        btn.textContent = 'Resetting...';
        fetch('/__local/reset-drive', { method: 'POST' })
          .then(function(r) { return r.json(); })
          .then(function() {
            try {
              localStorage.removeItem('pendingOrders');
              localStorage.removeItem('canvassingCart');
              sessionStorage.removeItem('currentOrderRef');
            } catch(e) {}
            window.location.href = '/';
          })
          .catch(function() { btn.disabled = false; btn.textContent = 'Reset'; });
      };
    });
  }
  if (typeof EventSource !== 'undefined') {
    var es = new EventSource('/__local/events');
    es.addEventListener('reload', function(ev) {
      try {
        var info = JSON.parse(ev.data || '{}');
        console.log('[LOCAL PREVIEW] Change detected:', info.file || 'files', '— reloading...');
      } catch(e) {}
      window.location.reload();
    });
    es.addEventListener('backend-reloaded', function() {
      console.log('[LOCAL PREVIEW] backend/Code.js hot-reloaded — reloading view...');
      window.location.reload();
    });
  }
})();
</script>
`;

// =========================================================
// EXPRESS APP
// =========================================================
const app = express();

// Never cache in local preview mode
app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  next();
});

// Serve demo-runner.js (local preview only)
app.get('/__local/demo-runner.js', (req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.sendFile(path.join(__dirname, 'demo-runner.js'));
});

// Live-reload SSE endpoint
app.get('/__local/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  res.write('event: connected\ndata: {"ok":true}\n\n');
  sseClients.add(res);
  req.on('close', () => sseClients.delete(res));
});

function triggerWorkerCacheFlush() {
  return new Promise((resolve) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: INTERNAL_PORT,
      path: '/api/cache/flush',
      method: 'POST',
      headers: { 'Content-Length': 0 }
    }, (res) => {
      res.resume();
      res.on('end', resolve);
    });
    req.on('error', resolve);
    req.end();
  });
}

// Reset local Drive & Sheets endpoint
app.post('/__local/reset-drive', async (req, res) => {
  try {
    const result = seedLocalDrive({ force: true });
    driveStore.syncIndexWithDisk();
    if (workerProc && workerProc.connected) {
      workerProc.send({ type: 'flush-gas-cache' });
    }
    await triggerWorkerCacheFlush();
    broadcastLocalEvent('reload', { file: 'local-drive (reset)' });
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Proxy /api and /api/* directly to internal real server.js
function proxyToInternalServer(req, res) {
  const proxyReq = http.request(
    {
      hostname: '127.0.0.1',
      port: INTERNAL_PORT,
      path: req.originalUrl,
      method: req.method,
      headers: { ...req.headers, host: `127.0.0.1:${INTERNAL_PORT}` }
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 500, proxyRes.headers);
      proxyRes.pipe(res, { end: true });
    }
  );

  proxyReq.on('error', (err) => {
    console.error('[LOCAL PROXY ERROR]', err.message);
    if (!res.headersSent) {
      res.status(502).json({ success: false, message: 'Internal server worker restarting, please retry.' });
    }
  });

  req.pipe(proxyReq, { end: true });
}

app.use('/api', proxyToInternalServer);

// =========================================================
// LOCAL GOOGLE DRIVE, SHEETS & EMAILS WEB INSPECTOR
// =========================================================
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderLocalDriveShell(title, bodyHtml) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>${escapeHtml(title)} — Local Drive Simulator</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f172a; color: #e2e8f0; }
  header { position: sticky; top: 0; z-index: 20; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 20px; background: #1e293b; border-bottom: 1px solid #334155; }
  header h1 { margin: 0; font-size: 16px; display: flex; align-items: center; gap: 8px; }
  .pill { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #facc15; color: #111827; font-weight: 800; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .btn { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 8px; font-size: 12px; font-weight: 700; text-decoration: none; border: 1px solid #475569; background: #334155; color: #f8fafc; cursor: pointer; }
  .btn:hover { background: #475569; }
  .btn-primary { background: #2563eb; border-color: #3b82f6; }
  .btn-primary:hover { background: #1d4ed8; }
  .btn-green { background: #15803d; border-color: #22c55e; }
  .btn-green:hover { background: #166534; }
  .btn-danger { background: #991b1b; border-color: #dc2626; }
  .btn-danger:hover { background: #b91c1c; }
  main { max-width: 1400px; margin: 0 auto; padding: 20px; }
  .crumbs { display: flex; gap: 6px; align-items: center; font-size: 13px; color: #94a3b8; margin-bottom: 16px; flex-wrap: wrap; }
  .crumbs a { color: #60a5fa; text-decoration: none; }
  .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; overflow: hidden; margin-bottom: 16px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 8px 12px; border-bottom: 1px solid #334155; text-align: left; white-space: nowrap; }
  th { background: #0f172a; color: #94a3b8; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; position: sticky; top: 0; }
  tr:hover td { background: rgba(51, 65, 85, 0.45); }
  a.item-link { color: #f8fafc; text-decoration: none; font-weight: 600; }
  a.item-link:hover { color: #60a5fa; text-decoration: underline; }
  .tabs { display: flex; gap: 6px; padding: 10px 14px; background: #0f172a; border-bottom: 1px solid #334155; overflow-x: auto; }
  .tab { padding: 6px 12px; border-radius: 8px; font-size: 12px; font-weight: 700; text-decoration: none; color: #cbd5e1; background: #1e293b; border: 1px solid #334155; white-space: nowrap; }
  .tab.active { background: #16a34a; border-color: #22c55e; color: #fff; }
  .sheet-wrap { overflow: auto; max-height: 72vh; }
  .sheet-grid td, .sheet-grid th { border-right: 1px solid #334155; max-width: 340px; overflow: hidden; text-overflow: ellipsis; }
  .row-num { color: #64748b; background: #0f172a; text-align: right; font-variant-numeric: tabular-nums; width: 42px; }
  .bool-true { color: #4ade80; font-weight: 800; }
  .bool-false { color: #64748b; }
  .meta-bar { display: flex; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 12px; font-size: 12px; color: #94a3b8; flex-wrap: wrap; }
  code { background: #0f172a; padding: 2px 6px; border-radius: 5px; color: #fde047; font-size: 12px; }
  .email-card { padding: 16px; border-bottom: 1px solid #334155; }
  .email-body { margin-top: 10px; background: #ffffff; color: #111827; padding: 16px; border-radius: 8px; overflow: auto; }
</style>
</head>
<body>
<header>
  <h1><span class="pill">LOCAL DRIVE</span> ${escapeHtml(title)}</h1>
  <div class="actions">
    <a class="btn btn-primary" href="/">Open Canvassing App</a>
    <a class="btn btn-green" href="/?demo=1">Run Auto Demo</a>
    <a class="btn" href="/local-drive">Drive Root</a>
    <a class="btn" href="/local-drive/emails">Sent Emails</a>
    <button class="btn" onclick="location.reload()">Refresh</button>
    <button class="btn btn-danger" onclick="resetDrive()">Reset Seed Data</button>
  </div>
</header>
<main>${bodyHtml}</main>
<script>
function resetDrive() {
  var overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.65);display:flex;align-items:center;justify-content:center;padding:16px;';
  overlay.innerHTML = '<div style="background:#1e293b;color:#f8fafc;border:1px solid #475569;border-radius:14px;padding:20px;max-width:360px;width:100%;box-shadow:0 20px 40px rgba(0,0,0,0.5);">' +
    '<div style="font-size:15px;font-weight:800;margin-bottom:8px;">Reset Local Seed Data?</div>' +
    '<div style="font-size:13px;color:#cbd5e1;margin-bottom:18px;line-height:1.45;">Reset all local Drive folders, Sheets, and simulated emails back to clean seed data?</div>' +
    '<div style="display:flex;gap:8px;">' +
    '<button type="button" id="dr-cancel" class="btn" style="flex:1;justify-content:center;">Cancel</button>' +
    '<button type="button" id="dr-ok" class="btn btn-danger" style="flex:1;justify-content:center;">Reset Data</button>' +
    '</div></div>';
  document.body.appendChild(overlay);
  overlay.querySelector('#dr-cancel').onclick = function() { overlay.remove(); };
  overlay.querySelector('#dr-ok').onclick = function() {
    overlay.remove();
    fetch('/__local/reset-drive', { method: 'POST' })
      .then(function(r) { return r.json(); })
      .then(function() { location.href = '/local-drive'; });
  };
}
</script>
</body>
</html>`;
}

function renderFolderPage(folderId, res) {
  driveStore.syncIndexWithDisk();
  const rec = driveStore.resolveEntryById(folderId || 'LOCAL_ROOT_FOLDER');
  if (!rec || rec.type !== 'folder') {
    return res.status(404).send(renderLocalDriveShell('Not Found', '<p>Local Drive folder not found.</p>'));
  }
  const absDir = driveStore.getAbsPath(rec.relPath);
  const entries = fs.readdirSync(absDir, { withFileTypes: true })
    .filter(e => !e.name.startsWith('.'))
    .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : (a.isDirectory() ? -1 : 1)));

  const parts = rec.relPath ? rec.relPath.split('/') : [];
  const crumbs = [`<a href="/local-drive">Canvassing-Drive</a>`];
  let acc = '';
  parts.forEach((p, idx) => {
    acc = acc ? `${acc}/${p}` : p;
    const cRec = driveStore.getEntryByRelPath(acc);
    if (idx === parts.length - 1 || !cRec) {
      crumbs.push(`<span>/</span><span>${escapeHtml(p)}</span>`);
    } else {
      crumbs.push(`<span>/</span><a href="/local-drive/folders/${encodeURIComponent(cRec.id)}">${escapeHtml(p)}</a>`);
    }
  });

  const rowsHtml = entries.map(entry => {
    const childRel = rec.relPath ? `${rec.relPath}/${entry.name}` : entry.name;
    const childRec = driveStore.getEntryByRelPath(childRel);
    if (!childRec) return '';
    const stat = fs.statSync(path.join(absDir, entry.name));
    const isDir = entry.isDirectory();
    const isSheet = childRec.mimeType === MIME_SHEETS;
    const isImg = /\.(png|jpe?g|svg|webp|gif)$/i.test(entry.name);
    const icon = isDir ? '📁' : (isSheet ? '📊' : (isImg ? '🖼️' : '📄'));
    const href = isDir
      ? `/local-drive/folders/${encodeURIComponent(childRec.id)}`
      : (isSheet
          ? `/local-drive/spreadsheets/d/${encodeURIComponent(childRec.id)}/edit`
          : `/local-drive/files/${encodeURIComponent(childRec.id)}`);
    const label = displayNameFromFilename(entry.name, childRec.mimeType);
    const typeLabel = isDir ? 'Folder' : (isSheet ? 'Google Sheet (Local JSON)' : childRec.mimeType);
    const sizeStr = isDir ? '—' : `${(stat.size / 1024).toFixed(1)} KB`;
    return `<tr>
      <td>${icon} <a class="item-link" href="${href}">${escapeHtml(label)}</a></td>
      <td>${escapeHtml(typeLabel)}</td>
      <td>${sizeStr}</td>
      <td>${escapeHtml(stat.mtime.toLocaleString())}</td>
      <td><code>${escapeHtml(childRec.id)}</code></td>
    </tr>`;
  }).join('');

  const props = driveStore.readProperties();
  const emailCount = driveStore.readSentEmails().length;
  const html = `
    <div class="crumbs">${crumbs.join(' ')}</div>
    <div class="meta-bar">
      <div>Disk path: <code>${escapeHtml(absDir)}</code></div>
      <div>Simulated Admin Password: <code>${escapeHtml(props['Admin Password'] || '(unset)')}</code> &nbsp;|&nbsp; Simulated Emails Sent: <a style="color:#60a5fa;" href="/local-drive/emails"><strong>${emailCount}</strong></a></div>
    </div>
    <div class="card">
      <table>
        <thead><tr><th>Name</th><th>Type</th><th>Size</th><th>Modified</th><th>Drive ID</th></tr></thead>
        <tbody>${rowsHtml || '<tr><td colspan="5" style="color:#94a3b8;">Empty folder</td></tr>'}</tbody>
      </table>
    </div>
  `;
  res.send(renderLocalDriveShell(rec.relPath ? path.posix.basename(rec.relPath) : 'Canvassing-Drive', html));
}

app.get('/local-drive', (req, res) => renderFolderPage('LOCAL_ROOT_FOLDER', res));
app.get('/local-drive/folders/:id', (req, res) => renderFolderPage(req.params.id, res));

app.get('/local-drive/emails', (req, res) => {
  const emails = driveStore.readSentEmails();
  const bodyHtml = emails.length === 0
    ? '<div class="card" style="padding:24px;color:#94a3b8;">No simulated emails sent yet. Uploading a payment receipt, confirming payment, or sending a test email will record emails here without sending real mail.</div>'
    : `<div class="card">${emails.map(m => `
        <div class="email-card">
          <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:6px;">
            <div>
              <strong>To:</strong> <code>${escapeHtml(m.to)}</code>
              ${m.fromName ? `&nbsp;|&nbsp; <strong>From Name:</strong> <code>${escapeHtml(m.fromName)}</code>` : ''}
              ${m.replyTo ? `&nbsp;|&nbsp; <strong>Reply-To:</strong> <code>${escapeHtml(m.replyTo)}</code>` : ''}
            </div>
            <div style="font-size:12px;color:#94a3b8;">${escapeHtml(new Date(m.timestamp).toLocaleString())}</div>
          </div>
          <div style="margin-bottom:8px;"><strong>Subject:</strong> ${escapeHtml(m.subject)}</div>
          <div class="email-body">${m.htmlBody || ''}</div>
          ${m.textBody ? `<details style="margin-top:8px;font-size:12px;color:#94a3b8;"><summary style="cursor:pointer;font-weight:700;">View Plain-Text MIME Part (Anti-Spam Fallback)</summary><pre style="white-space:pre-wrap;background:#0f172a;color:#e2e8f0;padding:12px;border-radius:8px;margin-top:6px;">${escapeHtml(m.textBody)}</pre></details>` : ''}
        </div>
      `).join('')}</div>`;
  res.send(renderLocalDriveShell(`Simulated Sent Emails (${emails.length})`, bodyHtml));
});

app.get('/local-drive/spreadsheets/d/:id/edit', (req, res) => {
  driveStore.syncIndexWithDisk();
  const rec = driveStore.resolveEntryById(req.params.id);
  if (!rec || rec.mimeType !== MIME_SHEETS) {
    return res.status(404).send(renderLocalDriveShell('Not Found', '<p>Spreadsheet not found.</p>'));
  }
  const absPath = driveStore.getAbsPath(rec.relPath);
  const wb = JSON.parse(fs.readFileSync(absPath, 'utf8'));
  const sheets = Array.isArray(wb.sheets) ? wb.sheets : [];
  const activeTabName = req.query.tab || (sheets[0] ? sheets[0].name : '');
  const activeSheet = sheets.find(s => s.name === activeTabName) || sheets[0];

  if (req.query.format === 'csv' && activeSheet) {
    const tz = wb.timeZone || 'Asia/Singapore';
    const csv = (activeSheet.rows || []).map(row =>
      (row || []).map(cell => {
        const s = cellDisplayValue(cell, tz);
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      }).join(',')
    ).join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${activeSheet.name.replace(/[^a-z0-9_-]/gi, '_')}.csv"`);
    return res.send(csv);
  }

  const parentRel = path.posix.dirname(rec.relPath) === '.' ? '' : path.posix.dirname(rec.relPath);
  const parentRec = driveStore.getEntryByRelPath(parentRel);

  const tabsHtml = sheets.map(s => {
    const cls = activeSheet && s.name === activeSheet.name ? 'tab active' : 'tab';
    return `<a class="${cls}" href="?tab=${encodeURIComponent(s.name)}">${escapeHtml(s.name)}</a>`;
  }).join('');

  let gridHtml = '<p style="padding:16px;">No tabs in workbook.</p>';
  if (activeSheet) {
    const tz = wb.timeZone || 'Asia/Singapore';
    const rows = activeSheet.rows || [];
    const maxCols = rows.reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 0), 1);
    const colLetters = (idx) => {
      let n = idx + 1;
      let s = '';
      while (n > 0) {
        const rem = (n - 1) % 26;
        s = String.fromCharCode(65 + rem) + s;
        n = Math.floor((n - 1) / 26);
      }
      return s;
    };
    const headCols = Array.from({ length: maxCols }, (_, c) => `<th>${colLetters(c)}</th>`).join('');
    const bodyRows = rows.map((r, rIdx) => {
      const cells = Array.from({ length: maxCols }, (_, cIdx) => {
        const raw = Array.isArray(r) ? r[cIdx] : '';
        const disp = cellDisplayValue(raw, tz);
        const cls = raw === true ? 'bool-true' : (raw === false ? 'bool-false' : '');
        return `<td class="${cls}" title="${escapeHtml(disp)}">${escapeHtml(disp)}</td>`;
      }).join('');
      return `<tr><td class="row-num">${rIdx + 1}</td>${cells}</tr>`;
    }).join('');
    gridHtml = `<div class="sheet-wrap"><table class="sheet-grid"><thead><tr><th class="row-num">#</th>${headCols}</tr></thead><tbody>${bodyRows}</tbody></table></div>`;
  }

  const title = wb.title || displayNameFromFilename(path.posix.basename(rec.relPath), rec.mimeType);
  const html = `
    <div class="crumbs">
      <a href="/local-drive">Canvassing-Drive</a>
      ${parentRec && parentRel ? `<span>/</span><a href="/local-drive/folders/${encodeURIComponent(parentRec.id)}">${escapeHtml(path.posix.basename(parentRel))}</a>` : ''}
      <span>/</span><span>${escapeHtml(title)}</span>
    </div>
    <div class="meta-bar">
      <div>Disk file: <code>${escapeHtml(absPath)}</code></div>
      <div>${activeSheet ? `<a class="btn" href="?tab=${encodeURIComponent(activeSheet.name)}&format=csv">Download Tab CSV</a>` : ''}</div>
    </div>
    <div class="card">
      <div class="tabs">${tabsHtml}</div>
      ${gridHtml}
    </div>
  `;
  res.send(renderLocalDriveShell(title, html));
});

app.get('/local-drive/files/:id', (req, res) => {
  driveStore.syncIndexWithDisk();
  const rec = driveStore.resolveEntryById(req.params.id);
  if (!rec || rec.type !== 'file') {
    return res.status(404).send('File not found in local Drive');
  }
  const absPath = driveStore.getAbsPath(rec.relPath);
  if (!fs.existsSync(absPath)) {
    return res.status(404).send('File missing on disk');
  }
  if (rec.mimeType) {
    res.setHeader('Content-Type', rec.mimeType);
  }
  res.sendFile(absPath);
});

// =========================================================
// STATIC FRONTEND SERVING (IN-MEMORY LOCAL URL REWRITING)
// =========================================================

// Rewrite Google Drive image/PDF URLs in all /js/*.js modules in memory only
app.get('/js/:file', (req, res, next) => {
  const file = path.basename(String(req.params.file || ''));
  if (!file.endsWith('.js')) return next();
  const abs = path.join(ROOT_DIR, 'frontend', 'js', file);
  if (!fs.existsSync(abs)) return next();
  let src = fs.readFileSync(abs, 'utf8');
  src = src
    .replace(/https:\/\/lh3\.googleusercontent\.com\/d\//g, '/local-drive/files/')
    .replace(/https:\/\/drive\.google\.com\/file\/d\/(\$\{[^}]+\})\/view/g, '/local-drive/files/$1');
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.send(src);
});

app.use('/css', express.static(path.join(ROOT_DIR, 'frontend', 'css'), { etag: false, maxAge: 0 }));
app.use('/js', express.static(path.join(ROOT_DIR, 'frontend', 'js'), { etag: false, maxAge: 0 }));

function serveIndexWithLocalBar(req, res) {
  let html = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'index.html'), 'utf8');
  if (html.includes('</body>')) {
    html = html.replace('</body>', `${LOCAL_DEV_SNIPPET}\n</body>`);
  } else {
    html += LOCAL_DEV_SNIPPET;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(html);
}

app.get('/', serveIndexWithLocalBar);
app.get('/index.html', serveIndexWithLocalBar);

// SPA fallback matching server.js
app.use((req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/local-drive') || req.path.startsWith('/__local/')) {
    return next();
  }
  return serveIndexWithLocalBar(req, res);
});

// =========================================================
// FILE WATCHERS
// =========================================================
const debounceTimers = new Map();
function debounced(key, delayMs, fn) {
  if (debounceTimers.has(key)) clearTimeout(debounceTimers.get(key));
  debounceTimers.set(key, setTimeout(() => {
    debounceTimers.delete(key);
    fn();
  }, delayMs));
}

function setupWatchers() {
  const watchSafe = (targetPath, handler) => {
    try {
      fs.watch(targetPath, { persistent: false }, (eventType, filename) => {
        if (!filename || filename.startsWith('.')) return;
        handler(eventType, String(filename));
      });
    } catch (e) {
      console.warn(`[WATCH] Could not watch ${targetPath}: ${e.message}`);
    }
  };

  watchSafe(ROOT_DIR, (evt, filename) => {
    if (filename === 'server.js') {
      debounced('server.js', 250, async () => {
        console.log('[LOCAL PREVIEW] server.js updated — restarting internal worker...');
        try {
          await restartWorker();
          broadcastLocalEvent('reload', { file: 'server.js' });
        } catch (err) {
          console.error('[LOCAL PREVIEW] Worker restart failed:', err.message);
        }
      });
    }
  });

  watchSafe(path.join(ROOT_DIR, 'frontend'), (evt, filename) => {
    if (filename === 'index.html') {
      debounced('frontend/index.html', 120, () => {
        console.log('[LOCAL PREVIEW] frontend/index.html updated — reloading browser...');
        broadcastLocalEvent('reload', { file: 'frontend/index.html' });
      });
    }
  });

  watchSafe(path.join(ROOT_DIR, 'frontend', 'js'), (evt, filename) => {
    debounced(`js:${filename}`, 120, () => {
      console.log(`[LOCAL PREVIEW] frontend/js/${filename} updated — reloading browser...`);
      broadcastLocalEvent('reload', { file: `frontend/js/${filename}` });
    });
  });

  watchSafe(path.join(ROOT_DIR, 'frontend', 'css'), (evt, filename) => {
    debounced(`css:${filename}`, 120, () => {
      console.log(`[LOCAL PREVIEW] frontend/css/${filename} updated — reloading browser...`);
      broadcastLocalEvent('reload', { file: `frontend/css/${filename}` });
    });
  });

  watchSafe(path.join(ROOT_DIR, 'backend'), (evt, filename) => {
    if (filename === 'Code.js' || filename === 'config.js') {
      debounced(`backend:${filename}`, 180, async () => {
        console.log(`[LOCAL PREVIEW] backend/${filename} updated — hot-reloading simulated GAS...`);
        if (workerProc && workerProc.connected) {
          workerProc.send({ type: 'reload-gas' });
        }
        await triggerWorkerCacheFlush();
        broadcastLocalEvent('backend-reloaded', { file: `backend/${filename}` });
      });
    }
  });
}

function openBrowserUrl(targetUrl) {
  try {
    const cmd = process.platform === 'darwin' ? 'open' : (process.platform === 'win32' ? 'cmd' : 'xdg-open');
    const args = process.platform === 'win32' ? ['/c', 'start', '', targetUrl] : [targetUrl];
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.unref();
    console.log(`[LOCAL PREVIEW] Opened browser -> ${targetUrl}`);
  } catch (e) {
    console.warn(`[LOCAL PREVIEW] Could not auto-open browser: ${e.message}`);
  }
}

// =========================================================
// HTTP SERVER + RAW WEBSOCKET TUNNEL PROXY TO server.js
// =========================================================
const server = http.createServer(app);

server.on('upgrade', (req, clientSocket, head) => {
  const targetSocket = net.connect(INTERNAL_PORT, '127.0.0.1', () => {
    let rawReq = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const key = req.rawHeaders[i];
      const val = key.toLowerCase() === 'host' ? `127.0.0.1:${INTERNAL_PORT}` : req.rawHeaders[i + 1];
      rawReq += `${key}: ${val}\r\n`;
    }
    rawReq += '\r\n';
    targetSocket.write(rawReq);
    if (head && head.length > 0) targetSocket.write(head);
    targetSocket.pipe(clientSocket);
    clientSocket.pipe(targetSocket);
  });

  const cleanup = () => {
    try { clientSocket.destroy(); } catch {}
    try { targetSocket.destroy(); } catch {}
  };
  targetSocket.on('error', cleanup);
  clientSocket.on('error', cleanup);
});

async function boot() {
  startWorker();
  await waitForWorkerHealth();
  setupWatchers();

  server.listen(PORT, '0.0.0.0', () => {
    const props = driveStore.readProperties();
    const shouldDemo = process.argv.includes('--demo');
    const shouldOpen = shouldDemo || process.argv.includes('--open');

    console.log('');
    console.log('==============================================================');
    console.log('  Canvassing (Fundraising Hub) — LOCAL PREVIEW & SIMULATOR');
    console.log('==============================================================');
    console.log(`  App Preview URL : ${PREVIEW_ORIGIN}`);
    console.log(`  Auto-Demo URL   : ${PREVIEW_ORIGIN}/?demo=1`);
    console.log(`  Local Drive UI  : ${PREVIEW_ORIGIN}/local-drive`);
    console.log(`  Sent Emails UI  : ${PREVIEW_ORIGIN}/local-drive/emails`);
    console.log(`  Local Drive Dir : ${DRIVE_FILES_ROOT}`);
    console.log(`  Admin Password  : ${props['Admin Password'] || 'admin123'}`);
    console.log(`  GAS Simulation  : Active (executes real backend/Code.js)`);
    console.log(`  Production GAS  : BLOCKED (safe local sandbox)`);
    console.log(`  Auto-Reload     : Watching frontend/*, backend/*, server.js`);
    console.log('==============================================================');
    console.log('');

    if (shouldOpen) {
      openBrowserUrl(shouldDemo ? `${PREVIEW_ORIGIN}/?demo=1` : PREVIEW_ORIGIN);
    }
  });
}

function shutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n[LOCAL PREVIEW] Received ${signal}. Shutting down...`);
  for (const res of sseClients) {
    try { res.end(); } catch (e) {}
  }
  sseClients.clear();
  server.close();
  if (workerProc && !workerProc.killed) {
    workerProc.kill('SIGTERM');
  }
  setTimeout(() => process.exit(0), 500);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

boot().catch((err) => {
  console.error('[LOCAL PREVIEW] Failed to start:', err);
  process.exit(1);
});
