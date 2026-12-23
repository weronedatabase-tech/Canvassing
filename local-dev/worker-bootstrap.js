/**
 * Internal Worker Bootstrap for Running the REAL server.js Against Local GAS Simulator
 *
 * Intercepts global.fetch BEFORE importing ../server.js so that:
 * 1. server.js runs unmodified for all API proxying & JSON stripping logic.
 * 2. Every call to Google Apps Script (script.google.com) is handled in-process by
 *    LocalGasSimulator executing the real backend/Code.js against local-drive/.
 * 3. Outbound calls to production script.google.com are strictly blocked.
 */

import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { LocalGasSimulator } from './gas-simulator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const simulator = new LocalGasSimulator();
const originalFetch = typeof global.fetch === 'function' ? global.fetch.bind(global) : null;

global.fetch = async function localSimulatedFetch(url, options = {}) {
  const urlStr = String(url || '');
  if (urlStr.includes('script.google.com')) {
    const method = String(options.method || 'GET').toUpperCase();
    let responseText;
    try {
      if (method === 'POST') {
        responseText = simulator.handlePost(options.body || '{}');
      } else {
        responseText = simulator.handleGet();
      }
    } catch (err) {
      console.error('[LOCAL GAS ERROR]', err);
      responseText = JSON.stringify({ success: false, message: 'Local GAS Error: ' + err.message });
    }

    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: new Headers({ 'content-type': 'application/json; charset=utf-8' }),
      text: async () => responseText,
      json: async () => JSON.parse(responseText),
      arrayBuffer: async () => new TextEncoder().encode(responseText).buffer
    };
  }

  if (originalFetch) {
    return originalFetch(url, options);
  }
  throw new Error(`Unexpected outbound fetch in local mode: ${urlStr}`);
};

process.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'reload-gas') {
    try {
      simulator.reload();
      console.log('[LOCAL WORKER] Reloaded backend/Code.js & cleared GAS ScriptCache');
    } catch (err) {
      console.error('[LOCAL WORKER] Failed to reload backend/Code.js:', err.message);
    }
  } else if (msg.type === 'flush-gas-cache') {
    simulator.flushCache();
    simulator.driveStore.syncIndexWithDisk();
  }
});

// Boot the REAL production server.js on the internal port (after fetch hook is installed)
const serverUrl = pathToFileURL(path.resolve(__dirname, '..', 'server.js')).href;
await import(serverUrl);
