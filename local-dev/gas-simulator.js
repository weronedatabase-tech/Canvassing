/**
 * Local Google Apps Script (GAS) Runtime Simulator for Canvassing
 *
 * Loads and executes the REAL backend/config.js and backend/Code.js inside a Node vm
 * sandbox wired to LocalDriveStore (filesystem-backed Google Drive & Google Sheets).
 * Automatically hot-reloads whenever backend/Code.js or backend/config.js changes.
 */

import fs from 'fs';
import path from 'path';
import vm from 'vm';
import crypto from 'crypto';
import {
  LocalDriveStore,
  ROOT_DIR,
  MIME_SHEETS,
  formatDateInTz,
  setDateConstructor
} from './drive-store.js';

const CONFIG_PATH = path.join(ROOT_DIR, 'backend', 'config.js');
const CODE_PATH = path.join(ROOT_DIR, 'backend', 'Code.js');

class LocalCacheService {
  constructor() {
    this._store = new Map();
  }

  _pruneExpired(key) {
    const entry = this._store.get(key);
    if (!entry) return null;
    if (entry.expiresAt && Date.now() > entry.expiresAt) {
      this._store.delete(key);
      return null;
    }
    return entry.value;
  }

  get(key) {
    return this._pruneExpired(String(key));
  }

  put(key, value, expirationInSeconds = 600) {
    const ttlMs = (Number(expirationInSeconds) || 600) * 1000;
    this._store.set(String(key), {
      value: String(value),
      expiresAt: Date.now() + ttlMs
    });
  }

  remove(key) {
    this._store.delete(String(key));
  }

  clear() {
    this._store.clear();
  }
}

export class LocalGasSimulator {
  constructor() {
    this.driveStore = new LocalDriveStore();
    this.scriptCache = new LocalCacheService();
    this._sandbox = null;
    this._loadedMtimes = { config: 0, code: 0 };
    this._lastOpenedSpreadsheet = null;
    this._ensureLoaded();
  }

  _buildSandbox() {
    const self = this;
    const store = this.driveStore;
    const scriptCache = this.scriptCache;

    const DriveApp = {
      Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK', PRIVATE: 'PRIVATE' },
      Permission: { VIEW: 'VIEW', EDIT: 'EDIT' },
      getFolderById: (id) => store.getFolderById(id),
      getFileById: (id) => store.getFileById(id)
    };

    const SpreadsheetApp = {
      open: (file) => {
        if (!file || typeof file.getId !== 'function') {
          throw new Error('SpreadsheetApp.open requires a Drive File object');
        }
        const ss = store.openSpreadsheetById(file.getId());
        self._lastOpenedSpreadsheet = ss;
        return ss;
      },
      openById: (id) => {
        const ss = store.openSpreadsheetById(id);
        self._lastOpenedSpreadsheet = ss;
        return ss;
      },
      openByUrl: (url) => {
        const ss = store.openSpreadsheetByUrl(url);
        self._lastOpenedSpreadsheet = ss;
        return ss;
      },
      create: (name) => {
        const ss = store.createSpreadsheet(name);
        self._lastOpenedSpreadsheet = ss;
        return ss;
      },
      getActiveSpreadsheet: () => {
        if (self._lastOpenedSpreadsheet) return self._lastOpenedSpreadsheet;
        throw new Error('No active spreadsheet');
      },
      flush: () => {}
    };

    const PropertiesService = {
      getScriptProperties: () => ({
        getProperty: (key) => {
          const props = store.readProperties();
          return Object.prototype.hasOwnProperty.call(props, key) ? props[key] : null;
        },
        setProperty: (key, val) => {
          const props = store.readProperties();
          props[String(key)] = String(val);
          store.writeProperties(props);
        },
        deleteProperty: (key) => {
          const props = store.readProperties();
          delete props[String(key)];
          store.writeProperties(props);
        }
      })
    };

    const CacheService = {
      getScriptCache: () => scriptCache
    };

    const LockService = {
      getScriptLock: () => ({
        waitLock: () => true,
        releaseLock: () => {}
      })
    };

    const ContentService = {
      MimeType: { JSON: 'application/json', TEXT: 'text/plain' },
      createTextOutput: (text) => ({
        _text: String(text ?? ''),
        _mime: 'text/plain',
        setMimeType(m) {
          this._mime = m;
          return this;
        },
        getContent() {
          return this._text;
        }
      })
    };

    const HtmlService = {
      XFrameOptionsMode: { ALLOWALL: 'ALLOWALL', DEFAULT: 'DEFAULT' },
      createHtmlOutputFromFile: (name) => ({
        _html: `<!-- Simulated HtmlService output: ${name} -->`,
        setTitle() { return this; },
        setXFrameOptionsMode() { return this; },
        addMetaTag() { return this; },
        getContent() { return this._html; }
      })
    };

    const MailApp = {
      sendEmail: (arg1, arg2, arg3, arg4) => {
        const mailObj = typeof arg1 === 'object' && arg1 !== null
          ? arg1
          : { to: arg1, subject: arg2, body: arg3, ...(arg4 || {}) };
        store.appendSentEmail(mailObj);
        console.log(`[LOCAL MAIL] Recorded email to=${mailObj.to} subject="${mailObj.subject}"`);
      },
      getRemainingDailyQuota: () => 100
    };

    const Utilities = {
      formatDate: (date, timeZone, format) => formatDateInTz(date, timeZone, format),
      base64Decode: (str) => Buffer.from(String(str || ''), 'base64'),
      base64Encode: (bytes) => Buffer.from(bytes || '').toString('base64'),
      base64EncodeWebSafe: (bytes) => Buffer.from(bytes || '').toString('base64url'),
      getUuid: () => crypto.randomUUID(),
      computeHmacSha256Signature: (value, key) => {
        const digest = crypto.createHmac('sha256', String(key || '')).update(String(value || ''), 'utf8').digest();
        return Array.from(digest, (b) => (b > 127 ? b - 256 : b));
      },
      newBlob: (bytes, contentType, name) => {
        const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || '');
        return {
          getBytes: () => buf,
          getDataAsString: (charset = 'utf8') => buf.toString(charset === 'UTF-8' ? 'utf8' : charset),
          getContentType: () => contentType || 'application/octet-stream',
          getName: () => name || 'blob.bin'
        };
      }
    };

    const Session = {
      getScriptTimeZone: () => 'Asia/Singapore',
      getEffectiveUser: () => ({ getEmail: () => 'werone.database@gmail.com' }),
      getActiveUser: () => ({ getEmail: () => 'werone.database@gmail.com' })
    };

    const MimeType = {
      GOOGLE_SHEETS: MIME_SHEETS,
      PLAIN_TEXT: 'text/plain',
      PDF: 'application/pdf',
      PNG: 'image/png',
      JPEG: 'image/jpeg'
    };

    const ScriptApp = {
      getProjectTriggers: () => [],
      deleteTrigger: () => {},
      newTrigger: () => ({
        timeBased() { return this; },
        everyMinutes() { return this; },
        create() { return {}; }
      })
    };

    const Logger = {
      log: (...args) => console.log('[GAS Logger]', ...args)
    };

    const sandbox = {
      DriveApp,
      SpreadsheetApp,
      PropertiesService,
      CacheService,
      LockService,
      ContentService,
      HtmlService,
      MailApp,
      Utilities,
      Session,
      MimeType,
      ScriptApp,
      Logger,
      console,
      Buffer,
      setTimeout,
      clearTimeout
    };

    return vm.createContext(sandbox);
  }

  _ensureLoaded(force = false) {
    const cfgStat = fs.statSync(CONFIG_PATH);
    const codeStat = fs.statSync(CODE_PATH);
    if (
      !force &&
      this._sandbox &&
      cfgStat.mtimeMs === this._loadedMtimes.config &&
      codeStat.mtimeMs === this._loadedMtimes.code
    ) {
      return false;
    }

    const cfgSrc = fs.readFileSync(CONFIG_PATH, 'utf8');
    const codeSrc = fs.readFileSync(CODE_PATH, 'utf8');

    const ctx = this._buildSandbox();
    setDateConstructor(vm.runInContext('Date', ctx));
    vm.runInContext(cfgSrc, ctx, { filename: 'backend/config.js' });
    vm.runInContext(codeSrc, ctx, { filename: 'backend/Code.js' });

    this._sandbox = ctx;
    this._loadedMtimes = { config: cfgStat.mtimeMs, code: codeStat.mtimeMs };
    if (force) {
      this.scriptCache.clear();
    }
    return true;
  }

  reload() {
    this.scriptCache.clear();
    this.driveStore.syncIndexWithDisk();
    return this._ensureLoaded(true);
  }

  flushCache() {
    this.scriptCache.clear();
    if (this.driveStore && this.driveStore._openWorkbooks) {
      this.driveStore._openWorkbooks.clear();
    }
  }

  handleGet() {
    this._ensureLoaded();
    const out = this._sandbox.doGet({});
    return out && typeof out.getContent === 'function' ? out.getContent() : String(out || '');
  }

  handlePost(rawBody) {
    const reloaded = this._ensureLoaded();
    if (reloaded) {
      this.scriptCache.clear();
      console.log('[LOCAL GAS] Hot-reloaded backend/Code.js & backend/config.js');
    }
    const contents = typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody || {});
    const out = this._sandbox.doPost({
      postData: { contents }
    });
    return out && typeof out.getContent === 'function'
      ? out.getContent()
      : JSON.stringify({ success: false, message: 'No response from local GAS' });
  }
}
