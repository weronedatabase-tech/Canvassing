// ROOT_FOLDER_ID and GAS_URL are defined in config.js
var _activeRootFolderId = null;

var CACHE_TTL_SECONDS = 300; // 5 minutes in GAS ScriptCache
var ADMIN_TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('Fundraising Shop')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// =========================================================
// CACHE HELPERS (GAS CacheService)
// =========================================================
function _getActiveRootId() {
  if (_activeRootFolderId) return _activeRootFolderId;
  if (typeof ROOT_FOLDER_ID !== 'undefined' && ROOT_FOLDER_ID) return ROOT_FOLDER_ID;
  if (typeof CONFIG !== 'undefined' && typeof APP_ENV !== 'undefined' && CONFIG[APP_ENV]) {
    return CONFIG[APP_ENV].ROOT_FOLDER_ID;
  }
  throw new Error("ROOT_FOLDER_ID is not defined. Please ensure backend/config.js is added to your Google Apps Script project.");
}

function _cacheKeyMaster() {
  return "mc_v2_" + _getActiveRootId();
}

function _cacheKeyProducts(eventId) {
  return "pr_v2_" + String(eventId || "");
}

function _cacheGetJson(key) {
  try {
    var raw = CacheService.getScriptCache().get(key);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

function _cachePutJson(key, obj, ttlSeconds) {
  try {
    var raw = JSON.stringify(obj);
    // GAS CacheService value limit is 100KB; skip caching oversized payloads safely
    if (raw.length < 95000) {
      CacheService.getScriptCache().put(key, raw, ttlSeconds || CACHE_TTL_SECONDS);
    }
  } catch (e) {}
}

function _cacheRemove(key) {
  try {
    CacheService.getScriptCache().remove(key);
  } catch (e) {}
}

// =========================================================
// LOCK HELPER
// =========================================================
function _withScriptLock(fn, timeoutMs) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(timeoutMs || 15000);
  } catch (e) {
    throw new Error("System is busy handling other requests. Please try again.");
  }
  try {
    return fn();
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

// =========================================================
// AUTH & HMAC TOKEN HELPERS
// =========================================================
function _bytesToHex(bytes) {
  var out = "";
  for (var i = 0; i < bytes.length; i++) {
    var b = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    out += ("0" + (b & 0xff).toString(16)).slice(-2);
  }
  return out;
}

function _constantTimeEqual(a, b) {
  var sa = String(a || "");
  var sb = String(b || "");
  if (sa.length !== sb.length || sa.length === 0) return false;
  var diff = 0;
  for (var i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function _getSessionSecret() {
  var props = PropertiesService.getScriptProperties();
  var secret = props.getProperty("Session Secret");
  if (!secret) {
    secret = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
    props.setProperty("Session Secret", secret);
  }
  return secret;
}

function _signHmacHex(message) {
  var sigBytes = Utilities.computeHmacSha256Signature(String(message), _getSessionSecret());
  return _bytesToHex(sigBytes);
}

function _issueAdminToken() {
  var expiresAt = Date.now() + ADMIN_TOKEN_TTL_MS;
  var nonce = Utilities.getUuid().replace(/-/g, "").slice(0, 12);
  var payload = "adm." + expiresAt + "." + nonce;
  var sig = _signHmacHex(payload);
  return {
    token: payload + "." + sig,
    expiresAt: expiresAt
  };
}

function _verifyAdminToken(token) {
  if (!token || typeof token !== "string") return false;
  var parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== "adm") return false;
  var expiresAt = Number(parts[1]);
  if (!expiresAt || Date.now() > expiresAt) return false;
  var payload = parts[0] + "." + parts[1] + "." + parts[2];
  var expectedSig = _signHmacHex(payload);
  return _constantTimeEqual(parts[3], expectedSig);
}

function _verifyAdminPassword(rawPassword) {
  var storedPassword = PropertiesService.getScriptProperties().getProperty("Admin Password");
  var cleanStored = storedPassword ? String(storedPassword).trim() : "";
  var cleanReq = rawPassword !== undefined && rawPassword !== null ? String(rawPassword).trim() : "";
  if (!cleanStored || !cleanReq) return false;
  return _constantTimeEqual(rawPassword, storedPassword) || _constantTimeEqual(cleanReq, cleanStored);
}

function _verifyAdminAuth(req) {
  if (req && req.token && _verifyAdminToken(req.token)) return true;
  if (req && req.password && _verifyAdminPassword(req.password)) return true;
  return false;
}

function _computeOrderToken(eventId, orderId) {
  return _signHmacHex("ord|" + String(eventId || "").trim() + "|" + String(orderId || "").trim()).slice(0, 32);
}

function _verifyOrderOwnership(eventId, orderId, orderToken, rowEmail, rowContact, providedEmail, providedContact) {
  if (orderToken && _constantTimeEqual(orderToken, _computeOrderToken(eventId, orderId))) {
    return true;
  }
  var cleanRowEmail = String(rowEmail || "").trim().toLowerCase();
  var cleanProvEmail = String(providedEmail || "").trim().toLowerCase();
  if (cleanRowEmail && cleanProvEmail && cleanRowEmail === cleanProvEmail) {
    return true;
  }
  var cleanRowDigits = String(rowContact || "").replace(/\D/g, "");
  var cleanProvDigits = String(providedContact || "").replace(/\D/g, "");
  if (cleanRowDigits && cleanProvDigits && (cleanRowDigits === cleanProvDigits || (cleanProvDigits.length >= 4 && cleanRowDigits.endsWith(cleanProvDigits)))) {
    return true;
  }
  return false;
}

// =========================================================
// ENTRY POINT
// =========================================================
function doPost(e) {
  try {
    var req = JSON.parse(e.postData.contents);
    if (req.rootFolderId) {
      _activeRootFolderId = req.rootFolderId;
    }
    var data = null;

    if (req.action === 'ADMIN_LOGIN') {
      if (!_verifyAdminPassword(req.password)) {
        return ContentService.createTextOutput(JSON.stringify({
          success: false,
          message: "Invalid Admin Password"
        })).setMimeType(ContentService.MimeType.JSON);
      }
      var issued = _issueAdminToken();
      var mailDiag = _getEmailDiagnostics();
      return ContentService.createTextOutput(JSON.stringify({
        success: true,
        token: issued.token,
        expiresAt: issued.expiresAt,
        emailQuota: mailDiag.authorized ? mailDiag.remainingDailyQuota : null,
        emailAuthorized: mailDiag.authorized,
        emailError: mailDiag.error || null,
        senderEmail: mailDiag.senderEmail || ""
      })).setMimeType(ContentService.MimeType.JSON);
    }

    if (req.action === 'VERIFY_ADMIN_TOKEN') {
      var valid = _verifyAdminAuth(req);
      return ContentService.createTextOutput(JSON.stringify({
        success: valid,
        data: { authenticated: valid }
      })).setMimeType(ContentService.MimeType.JSON);
    }

    // Check Admin Auth (signed token or password) for all ADMIN_ actions
    if (req.action && req.action.indexOf('ADMIN_') === 0) {
      if (!_verifyAdminAuth(req)) {
        return ContentService.createTextOutput(JSON.stringify({
          success: false,
          isAuthError: true,
          message: "Invalid or expired Admin session"
        })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    switch (req.action) {
      case 'CHECK_PENDING_ORDERS':
        data = checkPendingOrders(req.orders);
        break;
      case 'LOOKUP_ORDER':
        data = lookupCustomerOrder(req.orderId, req.contactOrEmail, req.eventId);
        break;
      case 'LOOKUP_MY_ORDERS':
        data = lookupCustomerOrdersByContact(req.email, req.contact, req.eventId);
        break;
      case 'CUSTOMER_EDIT_ORDER':
        data = customerEditOrder(req.eventId, req.orderId, req.email, req.contact, req.orderToken, req.updatedData);
        break;
      case 'INIT':
        data = getMasterConfig(Boolean(req.forceRefresh));
        break;
      case 'GET_STORE':
        data = getStoreProducts(req.eventId, Boolean(req.forceRefresh));
        break;
      case 'ADMIN_GET_QUOTA':
        data = _getEmailDiagnostics();
        break;
      case 'ADMIN_TEST_EMAIL':
        data = sendTestEmail(req.toEmail, req.eventId);
        break;
      case 'ADMIN_SAVE_STORE':
        data = saveStoreConfig(req.payload);
        break;
      case 'ADMIN_CREATE_STORE':
        data = createStore(req.name);
        break;
      case 'ADMIN_SAVE_PRODUCT':
        data = saveProduct(req.eventId, req.product);
        break;
      case 'ADMIN_DELETE_PRODUCT':
        data = deleteProduct(req.eventId, req.productId);
        break;
      case 'ADMIN_REORDER_PRODUCTS':
        data = reorderProducts(req.eventId, req.productIds);
        break;
      case 'SUBMIT_ORDER':
        data = submitOrder(req.eventId, req.order);
        break;
      case 'ADMIN_GET_ORDERS':
        data = getOrders(req.eventId);
        break;
      case 'ADMIN_UPDATE_ORDER':
        data = updateOrderStatus(req.eventId, req.orderId, req.status);
        break;
      case 'ADMIN_UPDATE_ORDER_REMARKS':
        data = updateOrderRemarks(req.eventId, req.orderId, req.remarks);
        break;
      case 'ADMIN_EXPORT_VENDOR_ORDER':
        data = exportVendorOrder(req.eventId, req.eventName, req.itemStats);
        break;
      case 'ADMIN_GET_VENDOR_FOLDER':
        data = getVendorFolderUrl(req.eventId);
        break;
      case 'ADMIN_UPDATE_ORDER_PAYMENT':
        data = updateOrderPaymentStatus(req.eventId, req.orderId, req.isConfirmed, req.sendEmail);
        break;
      case 'ADMIN_UPDATE_RECEIPT':
        data = adminUpdateReceipt(req.eventId, req.orderId, req.customerName, req.paymentProofBase64, req.mimeType, req.remove);
        break;
      case 'ADMIN_ADD_ORDER_DOCUMENT':
        data = adminAddOrderDocument(req.eventId, req.orderId, req.customerName, req.fileName, req.label, req.fileBase64, req.mimeType);
        break;
      case 'ADMIN_DELETE_ORDER_DOCUMENT':
        data = adminDeleteOrderDocument(req.eventId, req.orderId, req.docId);
        break;
      case 'ADMIN_EDIT_ORDER':
        data = editOrder(req.eventId, req.orderId, req.updatedData);
        break;
      case 'ADMIN_RESEND_EMAIL':
        data = resendOrderEmail(req.eventId, req.orderId);
        break;
      case 'CUSTOMER_CANCEL_ORDER':
        data = customerCancelOrder(req.eventId, req.orderId, req.orderToken, req.email, req.contact);
        break;
      case 'ADMIN_DELETE_ORDER':
        data = deleteOrder(req.eventId, req.orderId);
        break;
      case 'ADMIN_DELETE_EVENT':
        data = deleteEvent(req.eventId);
        break;
      case 'UPDATE_ORDER_PROOF':
        data = updateOrderProof(req.eventId, req.orderId, req.customerName, req.email, req.paymentProofBase64, req.mimeType, req.orderToken, req.contact);
        break;
      default:
        throw new Error("Unknown action: " + req.action);
    }

    return ContentService.createTextOutput(JSON.stringify({ success: true, data: data }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ success: false, message: err.toString() }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function getRootFolder() {
  return DriveApp.getFolderById(_getActiveRootId());
}

function cleanupOldMasterConfig(root) {
  try {
    var files = root.getFilesByName("master_config.json");
    while (files.hasNext()) {
      files.next().setTrashed(true);
    }
  } catch (e) {}
}

function readOldMasterConfig(root) {
  try {
    var files = root.getFilesByName("master_config.json");
    if (files.hasNext()) {
      var f = files.next();
      return JSON.parse(f.getBlob().getDataAsString());
    }
  } catch (e) {}
  return null;
}

function getStoresRegistrySheet() {
  var root = getRootFolder();
  var files = root.getFilesByName("Stores_Registry");
  var ss = null;

  if (files.hasNext()) {
    ss = SpreadsheetApp.open(files.next());
  } else {
    var oldConfig = readOldMasterConfig(root);

    ss = SpreadsheetApp.create("Stores_Registry");
    var ssFile = DriveApp.getFileById(ss.getId());
    ssFile.moveTo(root);

    var sheet = ss.getSheets()[0];
    sheet.setName("Stores");

    var headers = [
      "ID", "Name", "EventType", "IsOpen", "ClosingDate", "PayNowNumber",
      "BannerImageId", "InfoHtml", "EmailProcessing", "EmailConfirmed",
      "EmailFooter", "SummaryImageId", "SummaryImageName", "SummaryPdfId",
      "SummaryPdfName", "SheetId", "SupportWhatsApp"
    ];
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);

    if (oldConfig && oldConfig.stores && oldConfig.stores.length > 0) {
      oldConfig.stores.forEach(function (s) {
        sheet.appendRow([
          s.id || "",
          s.name || "",
          s.eventType || "online",
          s.isOpen !== false,
          s.closingDate || "",
          s.paynowNumber || "",
          s.bannerImageId || "",
          s.infoHtml || "",
          s.emailProcessing || s.emailIntro || "",
          s.emailConfirmed || "",
          s.emailFooter || "",
          s.summaryImageId || "",
          s.summaryImageName || "",
          s.summaryPdfId || "",
          s.summaryPdfName || "",
          s.sheetId || "",
          s.supportWhatsApp || ""
        ]);
      });
    }

    cleanupOldMasterConfig(root);
  }

  return ss.getSheetByName("Stores") || ss.getSheets()[0];
}

function getMasterConfig(forceRefresh) {
  var cacheKey = _cacheKeyMaster();
  if (!forceRefresh) {
    var cached = _cacheGetJson(cacheKey);
    if (cached && Array.isArray(cached.stores)) {
      return cached;
    }
  }

  var root = getRootFolder();
  var sheet = getStoresRegistrySheet();
  var lastRow = sheet.getLastRow();

  if (lastRow < 2) {
    var folders = root.getFolders();
    var discoveredStores = [];
    while (folders.hasNext()) {
      var f = folders.next();
      var name = f.getName();
      if (name !== "Template Canvassing Event" && name !== "Archived_Deleted") {
        var sheetId = "";
        try {
          var sheets = f.getFilesByType(MimeType.GOOGLE_SHEETS);
          if (sheets.hasNext()) sheetId = sheets.next().getId();
        } catch (e) {}

        var s = {
          id: f.getId(),
          name: name,
          eventType: 'online',
          isOpen: true,
          closingDate: "",
          infoHtml: "Welcome to " + name,
          bannerImageId: "",
          paynowNumber: "",
          emailProcessing: "",
          emailConfirmed: "",
          emailFooter: "",
          summaryImageId: "",
          summaryImageName: "",
          summaryPdfId: "",
          summaryPdfName: "",
          sheetId: sheetId,
          supportWhatsApp: ""
        };
        discoveredStores.push(s);
        sheet.appendRow([
          s.id, s.name, s.eventType, s.isOpen, s.closingDate, s.paynowNumber,
          s.bannerImageId, s.infoHtml, s.emailProcessing, s.emailConfirmed,
          s.emailFooter, s.summaryImageId, s.summaryImageName, s.summaryPdfId,
          s.summaryPdfName, s.sheetId, s.supportWhatsApp
        ]);
      }
    }
    var discoveredResult = { stores: discoveredStores };
    _cachePutJson(cacheKey, discoveredResult);
    return discoveredResult;
  }

  var lastCol = Math.max(sheet.getLastColumn(), 17);
  var data = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  var stores = [];

  for (var i = 0; i < data.length; i++) {
    var row = data[i];
    var id = String(row[0] || "").trim();
    if (!id || id.toLowerCase() === "id") continue;

    stores.push({
      id: id,
      name: String(row[1] || ""),
      eventType: String(row[2] || "online"),
      isOpen: row[3] === true || String(row[3]).toLowerCase() === "true",
      closingDate: row[4] instanceof Date ? Utilities.formatDate(row[4], "Asia/Singapore", "yyyy-MM-dd") : String(row[4] || ""),
      paynowNumber: String(row[5] || ""),
      bannerImageId: row[6] || null,
      infoHtml: String(row[7] || ""),
      emailProcessing: String(row[8] || ""),
      emailConfirmed: String(row[9] || ""),
      emailFooter: String(row[10] || ""),
      summaryImageId: row[11] || null,
      summaryImageName: row[12] || null,
      summaryPdfId: row[13] || null,
      summaryPdfName: row[14] || null,
      sheetId: row[15] || null,
      supportWhatsApp: String(row[16] || "")
    });
  }

  var result = { stores: stores };
  _cachePutJson(cacheKey, result);
  return result;
}

function saveStoreConfig(payload) {
  return _withScriptLock(function () {
    var sheet = getStoresRegistrySheet();
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) throw new Error("No stores registered");

    var lastCol = Math.max(sheet.getLastColumn(), 17);
    var headerRow = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    if (!headerRow[16] || String(headerRow[16]).trim() === "") {
      sheet.getRange(1, 17).setValue("SupportWhatsApp");
      headerRow[16] = "SupportWhatsApp";
    }

    var ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues().flat();
    var rowIndex = ids.findIndex(function (id) { return String(id).trim() === String(payload.id).trim(); });
    if (rowIndex === -1) throw new Error("Store not found in registry");

    var rowNum = rowIndex + 2;

    if (payload.imageBase64) {
      var folder = DriveApp.getFolderById(payload.id);
      var blob = Utilities.newBlob(
        Utilities.base64Decode(payload.imageBase64.includes(',') ? payload.imageBase64.split(',')[1] : payload.imageBase64),
        payload.mimeType,
        "Banner_" + Date.now()
      );
      var file = folder.createFile(blob);
      file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      payload.bannerImageId = file.getId();
      delete payload.imageBase64;
      delete payload.mimeType;
    }

    if (payload.summaryImageBase64) {
      var sFolder = DriveApp.getFolderById(payload.id);
      var ext = payload.summaryImageMimeType === 'image/png' ? 'png' : 'jpg';
      var sBlob = Utilities.newBlob(
        Utilities.base64Decode(payload.summaryImageBase64.includes(',') ? payload.summaryImageBase64.split(',')[1] : payload.summaryImageBase64),
        payload.summaryImageMimeType,
        "SummaryImage_" + Date.now() + "." + ext
      );
      var sFile = sFolder.createFile(sBlob);
      sFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      payload.summaryImageId = sFile.getId();
      payload.summaryImageName = payload.summaryImageName || "Summary Image";
      delete payload.summaryImageBase64;
      delete payload.summaryImageMimeType;
    }

    if (payload.summaryPdfBase64) {
      var pFolder = DriveApp.getFolderById(payload.id);
      var pBlob = Utilities.newBlob(
        Utilities.base64Decode(payload.summaryPdfBase64.includes(',') ? payload.summaryPdfBase64.split(',')[1] : payload.summaryPdfBase64),
        payload.summaryPdfMimeType,
        "SummaryPdf_" + Date.now() + ".pdf"
      );
      var pFile = pFolder.createFile(pBlob);
      pFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      payload.summaryPdfId = pFile.getId();
      payload.summaryPdfName = payload.summaryPdfName || "Summary PDF";
      delete payload.summaryPdfBase64;
      delete payload.summaryPdfMimeType;
    }

    if (payload.removeSummaryImage) {
      payload.summaryImageId = "";
      payload.summaryImageName = "";
      delete payload.removeSummaryImage;
    }

    if (payload.removeSummaryPdf) {
      payload.summaryPdfId = "";
      payload.summaryPdfName = "";
      delete payload.removeSummaryPdf;
    }

    var colMap = {};
    for (var c = 0; c < headerRow.length; c++) {
      colMap[String(headerRow[c]).trim().toLowerCase()] = c;
    }

    // Batch read -> mutate in memory -> single setValues RPC
    var currentRow = sheet.getRange(rowNum, 1, 1, lastCol).getValues()[0];
    var setColVal = function (colKey, val, defaultIdx) {
      var idx = colMap[colKey.toLowerCase()] !== undefined ? colMap[colKey.toLowerCase()] : defaultIdx;
      if (idx >= 0 && idx < currentRow.length) {
        currentRow[idx] = val !== undefined && val !== null ? val : "";
      }
    };

    if (payload.name !== undefined) setColVal("Name", payload.name, 1);
    if (payload.eventType !== undefined) setColVal("EventType", payload.eventType, 2);
    if (payload.isOpen !== undefined) setColVal("IsOpen", payload.isOpen, 3);
    if (payload.closingDate !== undefined) setColVal("ClosingDate", payload.closingDate, 4);
    if (payload.paynowNumber !== undefined) setColVal("PayNowNumber", payload.paynowNumber, 5);
    if (payload.bannerImageId !== undefined) setColVal("BannerImageId", payload.bannerImageId, 6);
    if (payload.infoHtml !== undefined) setColVal("InfoHtml", payload.infoHtml, 7);
    if (payload.emailProcessing !== undefined) setColVal("EmailProcessing", payload.emailProcessing, 8);
    if (payload.emailConfirmed !== undefined) setColVal("EmailConfirmed", payload.emailConfirmed, 9);
    if (payload.emailFooter !== undefined) setColVal("EmailFooter", payload.emailFooter, 10);
    if (payload.summaryImageId !== undefined) setColVal("SummaryImageId", payload.summaryImageId, 11);
    if (payload.summaryImageName !== undefined) setColVal("SummaryImageName", payload.summaryImageName, 12);
    if (payload.summaryPdfId !== undefined) setColVal("SummaryPdfId", payload.summaryPdfId, 13);
    if (payload.summaryPdfName !== undefined) setColVal("SummaryPdfName", payload.summaryPdfName, 14);
    if (payload.sheetId !== undefined) setColVal("SheetId", payload.sheetId, 15);
    if (payload.supportWhatsApp !== undefined) setColVal("SupportWhatsApp", payload.supportWhatsApp, 16);

    sheet.getRange(rowNum, 1, 1, lastCol).setValues([currentRow]);
    SpreadsheetApp.flush();
    _cacheRemove(_cacheKeyMaster());
    return getMasterConfig(true);
  });
}

function saveMasterConfig(config) {
  if (config && config.stores) {
    config.stores.forEach(function (s) { saveStoreConfig(s); });
  }
}

function deleteEvent(eventId) {
  return _withScriptLock(function () {
    var root = getRootFolder();

    var archiveFolder;
    var archives = root.getFoldersByName("Archived_Deleted");
    if (archives.hasNext()) {
      archiveFolder = archives.next();
    } else {
      archiveFolder = root.createFolder("Archived_Deleted");
    }

    try {
      var eventFolder = DriveApp.getFolderById(eventId);
      eventFolder.moveTo(archiveFolder);
    } catch (e) {}

    var sheet = getStoresRegistrySheet();
    var lastRow = sheet.getLastRow();
    if (lastRow >= 2) {
      var ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues().flat();
      for (var i = 0; i < ids.length; i++) {
        if (String(ids[i]).trim() === String(eventId).trim()) {
          sheet.deleteRow(i + 2);
          break;
        }
      }
    }
    SpreadsheetApp.flush();
    _cacheRemove(_cacheKeyMaster());
    _cacheRemove(_cacheKeyProducts(eventId));

    return { success: true };
  });
}

function createStore(name) {
  var cleanName = String(name || "").trim();
  if (!cleanName) throw new Error("Store name required");

  return _withScriptLock(function () {
    var root = getRootFolder();
    var templates = root.getFoldersByName("Template Canvassing Event");
    if (!templates.hasNext()) throw new Error("Template folder not found");
    var template = templates.next();

    var newFolder = root.createFolder(cleanName);
    var sheetId = null;
    var files = template.getFiles();
    while (files.hasNext()) {
      var f = files.next();
      var copied = f.makeCopy(f.getName(), newFolder);
      if (f.getMimeType() === MimeType.GOOGLE_SHEETS) {
        copied.setName(cleanName + " Orders");
        sheetId = copied.getId();
      }
    }
    newFolder.createFolder("Products");

    var sheet = getStoresRegistrySheet();
    sheet.appendRow([
      newFolder.getId(),
      cleanName,
      'online',
      false,
      "",
      "",
      "",
      "Welcome to " + cleanName,
      "",
      "",
      "",
      "",
      "",
      "",
      "",
      sheetId || "",
      ""
    ]);
    SpreadsheetApp.flush();
    _cacheRemove(_cacheKeyMaster());

    return getMasterConfig(true);
  });
}

function _normalizeProduct(p) {
  var priceNum = Number(p.price);
  return {
    id: String(p.id || ""),
    name: String(p.name || ""),
    description: String(p.description || ""),
    price: isFinite(priceNum) ? priceNum : 0,
    imageId: p.imageId || "",
    isAvailable: p.isAvailable !== false,
    stockLimit: (p.stockLimit !== undefined && p.stockLimit !== null && p.stockLimit !== "" && Number(p.stockLimit) > 0)
      ? parseInt(p.stockLimit, 10)
      : null
  };
}

function getStoreProducts(eventId, forceRefresh) {
  var cacheKey = _cacheKeyProducts(eventId);
  if (!forceRefresh) {
    var cached = _cacheGetJson(cacheKey);
    if (Array.isArray(cached)) return cached;
  }

  var folder = DriveApp.getFolderById(eventId);
  var pFolders = folder.getFoldersByName("Products");
  if (!pFolders.hasNext()) return [];
  var pFolder = pFolders.next();

  var pFiles = pFolder.getFilesByName("products.json");
  if (pFiles.hasNext()) {
    var pFile = pFiles.next();
    var rawProducts = JSON.parse(pFile.getBlob().getDataAsString());
    var modified = false;
    var normalized = rawProducts.map(function (p) {
      if (p.imageBase64 || p.mimeType) modified = true;
      return _normalizeProduct(p);
    });
    if (modified) {
      pFile.setContent(JSON.stringify(normalized));
    }
    _cachePutJson(cacheKey, normalized);
    return normalized;
  }

  // Legacy migration
  var files = pFolder.getFiles();
  var products = [];
  while (files.hasNext()) {
    var file = files.next();
    if (file.getName() === "products.json") continue;
    var nameParts = file.getName().split('_');
    var price = parseFloat(nameParts.pop());
    var prodName = nameParts.join('_');
    if (!isNaN(price)) {
      products.push(_normalizeProduct({
        id: file.getId(),
        name: prodName,
        description: "",
        price: price,
        imageId: file.getId(),
        isAvailable: true
      }));
    }
  }
  pFolder.createFile("products.json", JSON.stringify(products), MimeType.PLAIN_TEXT);
  _cachePutJson(cacheKey, products);
  return products;
}

function saveProduct(eventId, productData) {
  if (!productData || !String(productData.name || "").trim()) {
    throw new Error("Product name is required.");
  }
  var parsedPrice = Number(productData.price);
  if (!isFinite(parsedPrice) || parsedPrice < 0) {
    throw new Error("Product price must be a valid non-negative number.");
  }

  return _withScriptLock(function () {
    var folder = DriveApp.getFolderById(eventId);
    var pFolders = folder.getFoldersByName("Products");
    var pFolder = pFolders.hasNext() ? pFolders.next() : folder.createFolder("Products");

    var products = [];
    var pFiles = pFolder.getFilesByName("products.json");
    var pFile = null;
    if (pFiles.hasNext()) {
      pFile = pFiles.next();
      products = JSON.parse(pFile.getBlob().getDataAsString());
    }

    var nextData = {
      id: productData.id || ('prod_' + Date.now()),
      name: String(productData.name).trim(),
      description: String(productData.description || ""),
      price: parsedPrice,
      isAvailable: productData.isAvailable !== false,
      stockLimit: (productData.stockLimit !== undefined && productData.stockLimit !== null && productData.stockLimit !== "" && Number(productData.stockLimit) > 0)
        ? parseInt(productData.stockLimit, 10)
        : null
    };

    if (productData.imageBase64) {
      var blob = Utilities.newBlob(
        Utilities.base64Decode(productData.imageBase64.includes(',') ? productData.imageBase64.split(',')[1] : productData.imageBase64),
        productData.mimeType || 'image/jpeg',
        "Product_" + Date.now()
      );
      var imgFile = pFolder.createFile(blob);
      imgFile.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      nextData.imageId = imgFile.getId();
    } else if (productData.removeImage) {
      nextData.imageId = "";
    }

    var idx = products.findIndex(function (p) { return p.id === nextData.id; });
    if (idx > -1) {
      if (nextData.imageId === undefined) nextData.imageId = products[idx].imageId || "";
      products[idx] = _normalizeProduct(Object.assign({}, products[idx], nextData));
    } else {
      if (nextData.imageId === undefined) nextData.imageId = "";
      products.push(_normalizeProduct(nextData));
    }

    if (pFile) pFile.setContent(JSON.stringify(products));
    else pFolder.createFile("products.json", JSON.stringify(products), MimeType.PLAIN_TEXT);

    _cachePutJson(_cacheKeyProducts(eventId), products);
    return products;
  });
}

function deleteProduct(eventId, productId) {
  return _withScriptLock(function () {
    var folder = DriveApp.getFolderById(eventId);
    var pFolders = folder.getFoldersByName("Products");
    if (!pFolders.hasNext()) return [];
    var pFolder = pFolders.next();
    var pFiles = pFolder.getFilesByName("products.json");
    if (pFiles.hasNext()) {
      var pFile = pFiles.next();
      var products = JSON.parse(pFile.getBlob().getDataAsString());
      products = products.filter(function (p) { return p.id !== productId; });
      pFile.setContent(JSON.stringify(products));
      _cachePutJson(_cacheKeyProducts(eventId), products);
      return products;
    }
    return [];
  });
}

function reorderProducts(eventId, productIds) {
  return _withScriptLock(function () {
    var folder = DriveApp.getFolderById(eventId);
    var pFolders = folder.getFoldersByName("Products");
    if (!pFolders.hasNext()) return [];
    var pFolder = pFolders.next();
    var pFiles = pFolder.getFilesByName("products.json");
    if (pFiles.hasNext()) {
      var pFile = pFiles.next();
      var products = JSON.parse(pFile.getBlob().getDataAsString());

      var reordered = [];
      (productIds || []).forEach(function (id) {
        var p = products.find(function (prod) { return prod.id === id; });
        if (p) reordered.push(p);
      });
      products.forEach(function (p) {
        if ((productIds || []).indexOf(p.id) === -1) reordered.push(p);
      });

      pFile.setContent(JSON.stringify(reordered));
      _cachePutJson(_cacheKeyProducts(eventId), reordered);
      return reordered;
    }
    return [];
  });
}

function getSheetIdForEvent(eventId) {
  var config = getMasterConfig(false);
  var store = config.stores.find(function (s) { return s.id === eventId; });
  if (store && store.sheetId) return store.sheetId;

  var folder = DriveApp.getFolderById(eventId);
  var sheets = folder.getFilesByType(MimeType.GOOGLE_SHEETS);
  if (sheets.hasNext()) return sheets.next().getId();
  throw new Error("Sheet not found for event");
}

function _ensureOrderSheetHeaders(sheet) {
  var lastCol = Math.max(sheet.getLastColumn(), 16);
  var headerRow = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var changed = false;
  var defaults = [
    "Order ID", "Date", "Item Name", "Price", "Qty", "Total",
    "Customer Name", "Contact", "Email", "Image URL", "Status",
    "Customer Type", "Relation Name", "Payment Confirmed", "Remarks", "Documents"
  ];
  for (var i = 0; i < defaults.length; i++) {
    if (!headerRow[i] || String(headerRow[i]).trim() === "") {
      headerRow[i] = defaults[i];
      changed = true;
    }
  }
  if (changed) {
    sheet.getRange(1, 1, 1, headerRow.length).setValues([headerRow]);
  }
  return headerRow;
}

function submitOrder(eventId, data) {
  var config = getMasterConfig(false);
  var store = config.stores.find(function (s) { return s.id === eventId; });
  if (!store) throw new Error("Store not found");

  if (store.closingDate) {
    var tz = Session.getScriptTimeZone();
    var todayStr = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd");
    var closeStr = store.closingDate.substring(0, 10);
    if (todayStr > closeStr) throw new Error("Shop is closed.");
  }
  if (!store.isOpen) throw new Error("Shop is currently closed.");

  if (!data || !Array.isArray(data.cart) || data.cart.length === 0) {
    throw new Error("Order cart cannot be empty.");
  }

  // Server-side authoritative price & availability validation against products.json
  var catalog = getStoreProducts(eventId, false);
  var byId = {};
  var byName = {};
  catalog.forEach(function (p) {
    if (p.id) byId[p.id] = p;
    if (p.name) byName[p.name.toLowerCase()] = p;
  });

  var validatedCart = [];
  var serverTotal = 0;
  for (var c = 0; c < data.cart.length; c++) {
    var rawItem = data.cart[c];
    var qty = parseInt(rawItem.qty, 10);
    if (!isFinite(qty) || qty <= 0) continue;
    var match = (rawItem.id && byId[rawItem.id]) || (rawItem.name && byName[String(rawItem.name).toLowerCase()]);
    if (!match) {
      throw new Error("Item no longer exists in store catalog: " + (rawItem.name || rawItem.id));
    }
    if (match.isAvailable === false) {
      throw new Error("Sorry, \"" + match.name + "\" is currently sold out.");
    }
    var lineTotal = Math.round(match.price * qty * 100) / 100;
    validatedCart.push({
      id: match.id,
      name: match.name,
      price: match.price,
      qty: qty,
      total: lineTotal,
      stockLimit: match.stockLimit
    });
    serverTotal += lineTotal;
  }

  if (validatedCart.length === 0) {
    throw new Error("Order must include at least one valid item.");
  }
  serverTotal = Math.round(serverTotal * 100) / 100;

  // Upload payment proof outside lock if provided (Drive upload can take a second)
  var imageUrl = "No Image";
  if (data.paymentProofBase64) {
    var folder = DriveApp.getFolderById(eventId);
    var blob = Utilities.newBlob(
      Utilities.base64Decode(data.paymentProofBase64.includes(',') ? data.paymentProofBase64.split(',')[1] : data.paymentProofBase64),
      data.mimeType || 'image/jpeg',
      "Payment_" + (data.customerName || "Customer") + "_" + Date.now()
    );
    var file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    imageUrl = file.getUrl();
  }

  var fallbackRef = Math.random().toString(36).substring(2, 8).toUpperCase();
  var orderId = data.orderId || (fallbackRef + "_" + store.name);
  var orderToken = _computeOrderToken(eventId, orderId);

  var nowDate = new Date();
  var rows = validatedCart.map(function (item) {
    return [
      orderId, nowDate, item.name, item.price, item.qty, item.total,
      String(data.customerName || ""),
      "'" + String(data.contact || ""),
      String(data.email || ""),
      imageUrl,
      data.paymentProofBase64 ? "Pending" : "Awaiting Payment",
      String(data.custType || ""),
      String(data.custRelationName || ""),
      false,
      ""
    ];
  });

  var sheetId = getSheetIdForEvent(eventId);
  var ss = SpreadsheetApp.openById(sheetId);
  var sheet = ss.getSheets()[0];

  _withScriptLock(function () {
    _ensureOrderSheetHeaders(sheet);

    var lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      var existing = sheet.getRange(2, 1, lastRow - 1, 5).getValues();

      // Check optional stockLimit before inserting
      var soldCounts = {};
      for (var r = 0; r < existing.length; r++) {
        var rowOrdId = String(existing[r][0] || "").trim();
        if (rowOrdId === String(orderId).trim()) continue; // exclude self on resubmit
        var rowItemName = String(existing[r][2] || "").trim().toLowerCase();
        var rowQty = parseInt(existing[r][4], 10) || 0;
        if (rowItemName) soldCounts[rowItemName] = (soldCounts[rowItemName] || 0) + rowQty;
      }
      for (var v = 0; v < validatedCart.length; v++) {
        var item = validatedCart[v];
        if (item.stockLimit && item.stockLimit > 0) {
          var alreadySold = soldCounts[item.name.toLowerCase()] || 0;
          if (alreadySold + item.qty > item.stockLimit) {
            var remaining = Math.max(0, item.stockLimit - alreadySold);
            throw new Error("Only " + remaining + " left in stock for \"" + item.name + "\".");
          }
        }
      }

      // Remove duplicate rows for this orderId safely inside lock
      for (var i = existing.length - 1; i >= 0; i--) {
        if (existing[i][0] && String(existing[i][0]).trim() === String(orderId).trim()) {
          sheet.deleteRow(i + 2);
        }
      }
    }

    sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
    SpreadsheetApp.flush();
  }, 15000);

  var emailStatus = "Not Sent";
  var cleanEmail = _sanitizeEmail(data.email);
  if (data.paymentProofBase64 && cleanEmail) {
    emailStatus = _sendOrderEmail(cleanEmail, orderId, data.customerName, validatedCart, serverTotal, store, 'PROCESSING');
  }

  return {
    orderId: orderId,
    orderToken: orderToken,
    totalAmount: serverTotal,
    items: validatedCart,
    emailStatus: emailStatus
  };
}

function _sanitizeEmail(raw) {
  var s = String(raw || "").trim();
  if (!s || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return "";
  return s;
}

function _escapeEmailHtml(str) {
  return String(str === null || str === undefined ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function _getSenderEmailSafe() {
  try {
    var eff = Session.getEffectiveUser().getEmail();
    if (eff) return String(eff).trim();
  } catch (e) {}
  try {
    var act = Session.getActiveUser().getEmail();
    if (act) return String(act).trim();
  } catch (e) {}
  return "";
}

function _getEmailDiagnostics() {
  var senderEmail = _getSenderEmailSafe();
  try {
    var remaining = MailApp.getRemainingDailyQuota();
    return {
      authorized: true,
      remainingDailyQuota: remaining,
      senderEmail: senderEmail,
      error: null
    };
  } catch (e) {
    return {
      authorized: false,
      remainingDailyQuota: null,
      senderEmail: senderEmail,
      error: e && e.message ? e.message : String(e)
    };
  }
}

function _getOrderColMap(headerRow) {
  var findCol = function (regex, fallback) {
    var idx = headerRow.findIndex(function (h) { return regex.test(String(h).trim()); });
    return idx >= 0 ? idx : fallback;
  };
  return {
    idCol: findCol(/order\s*id/i, 0),
    dateCol: findCol(/^date/i, 1),
    itemCol: findCol(/item\s*name|^item$/i, 2),
    priceCol: findCol(/price|unit\s*price/i, 3),
    qtyCol: findCol(/qty|quantity/i, 4),
    totalCol: findCol(/^total|subtotal/i, 5),
    custCol: findCol(/customer\s*name|^customer$/i, 6),
    contactCol: findCol(/contact|phone|mobile/i, 7),
    emailCol: findCol(/email/i, 8),
    imgCol: findCol(/image|receipt|proof/i, 9),
    statusCol: findCol(/status/i, 10),
    typeCol: findCol(/customer\s*type|custtype/i, 11),
    relCol: findCol(/relation/i, 12),
    payCol: findCol(/payment.*confirm|paid/i, 13),
    remarksCol: findCol(/remark|notes?/i, 14),
    docsCol: findCol(/document|attachment|files/i, 15)
  };
}

function _parseOrderDocuments(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  var str = String(raw).trim();
  if (!str) return [];
  try {
    var parsed = JSON.parse(str);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function _sendOrderEmail(email, orderId, customerName, cart, totalAmount, store, emailType) {
  emailType = emailType || 'PROCESSING';
  var recipient = _sanitizeEmail(email);
  if (!recipient) {
    return "Not Sent: Invalid or missing recipient email";
  }

  try {
    var quota = MailApp.getRemainingDailyQuota();
    if (quota <= 0) {
      return "Failed: Daily Google Apps Script email quota exhausted (0 remaining).";
    }

    var safeStoreName = (store && store.name) ? String(store.name).trim() : "Fundraising Hub";
    var safeCustomer = String(customerName || "Supporter").trim() || "Supporter";
    var shortRef = String(orderId || "").split("_")[0] || String(orderId || "");
    var tz = Session.getScriptTimeZone() || "Asia/Singapore";
    var sentAtStr = Utilities.formatDate(new Date(), tz, "dd MMM yyyy, HH:mm") + " (SGT)";
    var formattedTotal = Number(totalAmount || 0).toFixed(2);
    var supportWa = (store && store.supportWhatsApp) ? String(store.supportWhatsApp).trim() : "";
    var senderEmail = _getSenderEmailSafe();

    var titleText = "Order Confirmation";
    var subjectText = "Order Confirmation #" + shortRef + " - " + safeStoreName;
    var preheaderText = "We have received your order #" + shortRef + " ($" + formattedTotal + ") for " + safeStoreName + ".";
    var introPlain = (store && store.emailProcessing && String(store.emailProcessing).trim())
      ? String(store.emailProcessing).trim()
      : "Hi " + safeCustomer + ",\n\nThank you for supporting " + safeStoreName + ". We have received your order and payment details, and our volunteer team is currently reviewing them.";

    if (emailType === 'CONFIRMED') {
      titleText = "Payment Received";
      subjectText = "Payment Received #" + shortRef + " - " + safeStoreName;
      preheaderText = "Your payment of $" + formattedTotal + " for order #" + shortRef + " has been confirmed.";
      introPlain = (store && store.emailConfirmed && String(store.emailConfirmed).trim())
        ? String(store.emailConfirmed).trim()
        : "Hi " + safeCustomer + ",\n\nThank you for your generous support! Your payment of $" + formattedTotal + " for " + safeStoreName + " has been confirmed.";
    } else if (emailType === 'UPDATE') {
      titleText = "Updated Order Summary";
      subjectText = "Updated Order #" + shortRef + " - " + safeStoreName;
      preheaderText = "Your order #" + shortRef + " for " + safeStoreName + " has been updated.";
      introPlain = "Hi " + safeCustomer + ",\n\nYour order details for " + safeStoreName + " have been updated. Please review your latest order summary below.";
    }

    var footerPlain = (store && store.emailFooter && String(store.emailFooter).trim())
      ? String(store.emailFooter).trim()
      : "Thank you for supporting " + safeStoreName + ".";

    var contactLinePlain = "Need help with your order?";
    if (supportWa) contactLinePlain += " WhatsApp us at " + supportWa + (senderEmail ? " or reply directly to this email." : ".");
    else contactLinePlain += " Simply reply directly to this email.";

    // Complete matching plain-text body (multipart/alternative reduces junk/spam filtering)
    var itemsPlain = (cart || []).map(function (i) {
      var p = Number(i.price || 0);
      var q = Number(i.qty || 0);
      return "- " + i.name + " ($" + p.toFixed(2) + " x " + q + ") = $" + (p * q).toFixed(2);
    }).join("\n");

    var plainBody = [
      titleText + " - " + safeStoreName,
      "Order Reference: " + orderId,
      "Date: " + sentAtStr,
      "",
      introPlain,
      "",
      "Order Summary:",
      itemsPlain,
      "----------------------------------------",
      "Total: $" + formattedTotal,
      "",
      footerPlain,
      "",
      contactLinePlain
    ].join("\n");

    // Clean, standards-compliant HTML body matching plain-text content
    var itemRowsHtml = (cart || []).map(function (i) {
      var p = Number(i.price || 0);
      var q = Number(i.qty || 0);
      return '<tr>' +
        '<td style="padding:10px 8px;border-bottom:1px solid #e5e7eb;color:#111827;font-size:14px;">' + _escapeEmailHtml(i.name) + '</td>' +
        '<td style="padding:10px 8px;border-bottom:1px solid #e5e7eb;color:#374151;font-size:14px;text-align:right;">$' + p.toFixed(2) + '</td>' +
        '<td style="padding:10px 8px;border-bottom:1px solid #e5e7eb;color:#374151;font-size:14px;text-align:center;">' + q + '</td>' +
        '<td style="padding:10px 8px;border-bottom:1px solid #e5e7eb;color:#111827;font-size:14px;font-weight:600;text-align:right;">$' + (p * q).toFixed(2) + '</td>' +
        '</tr>';
    }).join('');

    var introHtml = _escapeEmailHtml(introPlain).replace(/\n/g, '<br>');
    var footerHtml = _escapeEmailHtml(footerPlain).replace(/\n/g, '<br>');
    var accentColor = emailType === 'CONFIRMED' ? '#059669' : '#1d4ed8';

    var htmlBody =
      '<!DOCTYPE html>' +
      '<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">' +
      '<title>' + _escapeEmailHtml(subjectText) + '</title></head>' +
      '<body style="margin:0;padding:0;background-color:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Arial,sans-serif;color:#1f2937;">' +
      '<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">' + _escapeEmailHtml(preheaderText) + '</div>' +
      '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f3f4f6;padding:24px 12px;">' +
        '<tr><td align="center">' +
          '<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background-color:#ffffff;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;">' +
            '<tr><td style="background-color:' + accentColor + ';padding:20px 24px;color:#ffffff;">' +
              '<div style="font-size:12px;letter-spacing:0.04em;text-transform:uppercase;opacity:0.9;">' + _escapeEmailHtml(safeStoreName) + '</div>' +
              '<h1 style="margin:6px 0 0 0;font-size:22px;line-height:1.3;font-weight:700;color:#ffffff;">' + _escapeEmailHtml(titleText) + '</h1>' +
            '</td></tr>' +
            '<tr><td style="padding:24px;">' +
              '<p style="margin:0 0 4px 0;font-size:14px;color:#374151;"><strong>Order Reference:</strong> ' + _escapeEmailHtml(orderId) + '</p>' +
              '<p style="margin:0 0 18px 0;font-size:13px;color:#6b7280;"><strong>Date:</strong> ' + _escapeEmailHtml(sentAtStr) + '</p>' +
              '<p style="margin:0 0 22px 0;font-size:15px;line-height:1.6;color:#1f2937;">' + introHtml + '</p>' +
              '<h2 style="margin:0 0 10px 0;font-size:15px;font-weight:700;color:#111827;border-bottom:1px solid #e5e7eb;padding-bottom:8px;">Order Summary</h2>' +
              '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin-bottom:20px;">' +
                '<thead><tr style="background-color:#f9fafb;">' +
                  '<th style="padding:10px 8px;text-align:left;font-size:12px;text-transform:uppercase;color:#6b7280;border-bottom:1px solid #d1d5db;">Item</th>' +
                  '<th style="padding:10px 8px;text-align:right;font-size:12px;text-transform:uppercase;color:#6b7280;border-bottom:1px solid #d1d5db;">Price</th>' +
                  '<th style="padding:10px 8px;text-align:center;font-size:12px;text-transform:uppercase;color:#6b7280;border-bottom:1px solid #d1d5db;">Qty</th>' +
                  '<th style="padding:10px 8px;text-align:right;font-size:12px;text-transform:uppercase;color:#6b7280;border-bottom:1px solid #d1d5db;">Subtotal</th>' +
                '</tr></thead>' +
                '<tbody>' + itemRowsHtml + '</tbody>' +
                '<tfoot><tr>' +
                  '<td colspan="3" style="padding:12px 8px;text-align:right;font-size:15px;font-weight:700;color:#111827;border-top:2px solid #d1d5db;">Total</td>' +
                  '<td style="padding:12px 8px;text-align:right;font-size:16px;font-weight:700;color:' + accentColor + ';border-top:2px solid #d1d5db;">$' + formattedTotal + '</td>' +
                '</tr></tfoot>' +
              '</table>' +
              '<div style="padding-top:16px;border-top:1px solid #e5e7eb;font-size:13px;line-height:1.5;color:#4b5563;">' +
                '<p style="margin:0 0 8px 0;">' + footerHtml + '</p>' +
                '<p style="margin:0;font-size:12px;color:#6b7280;">' + _escapeEmailHtml(contactLinePlain) + '</p>' +
              '</div>' +
            '</td></tr>' +
          '</table>' +
        '</td></tr>' +
      '</table>' +
      '</body></html>';

    var displaySenderName = (safeStoreName + " Fundraising").replace(/[\r\n<>"]/g, "").slice(0, 64);
    var mailOptions = {
      to: recipient,
      subject: subjectText,
      body: plainBody,
      htmlBody: htmlBody,
      name: displaySenderName
    };
    if (senderEmail) {
      mailOptions.replyTo = senderEmail;
    }

    MailApp.sendEmail(mailOptions);
    return "Sent";
  } catch (e) {
    return "Failed: " + (e && e.message ? e.message : String(e));
  }
}

function sendTestEmail(toEmail, eventId) {
  var recipient = _sanitizeEmail(toEmail);
  if (!recipient) throw new Error("Please enter a valid recipient email address.");
  var config = getMasterConfig(false);
  var store = (eventId && config.stores.find(function (s) { return s.id === eventId; })) ||
    (config.stores && config.stores[0]) ||
    { name: "Fundraising Hub", emailProcessing: "", emailConfirmed: "", emailFooter: "", supportWhatsApp: "" };

  var status = _sendOrderEmail(
    recipient,
    "TEST01_" + store.name,
    "Admin Test",
    [{ name: "Sample Charity Item", price: 10.00, qty: 1 }],
    10.00,
    store,
    'CONFIRMED'
  );
  var diag = _getEmailDiagnostics();
  return {
    emailStatus: status,
    recipient: recipient,
    remainingDailyQuota: diag.remainingDailyQuota,
    senderEmail: diag.senderEmail
  };
}

function getOrders(eventId) {
  var sheetId = getSheetIdForEvent(eventId);
  var ss = SpreadsheetApp.openById(sheetId);
  var sheet = ss.getSheets()[0];
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  var headerRow = _ensureOrderSheetHeaders(sheet);
  var cols = _getOrderColMap(headerRow);
  var lastCol = Math.max(sheet.getLastColumn(), headerRow.length, 16);

  var data = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  var orders = {};

  data.forEach(function (row) {
    var id = row[cols.idCol];
    if (!id || String(id).trim() === "" || String(id).trim().toLowerCase() === "order id") return;
    var cleanId = String(id).trim();

    var isPaid = row[cols.payCol] === true || String(row[cols.payCol]).toLowerCase() === 'true' || String(row[cols.payCol]).toLowerCase() === 'yes';
    var remarkVal = (row[cols.remarksCol] !== undefined && row[cols.remarksCol] !== null) ? String(row[cols.remarksCol]).trim() : "";
    var docsVal = _parseOrderDocuments(row[cols.docsCol]);

    if (!orders[cleanId]) {
      orders[cleanId] = {
        orderId: cleanId,
        date: row[cols.dateCol],
        customer: row[cols.custCol] || "",
        contact: row[cols.contactCol] ? String(row[cols.contactCol]).replace(/^'/, '') : "",
        email: row[cols.emailCol] || "",
        imageUrl: row[cols.imgCol] || "No Image",
        status: row[cols.statusCol] || "Pending",
        custType: row[cols.typeCol] || "",
        custRelationName: row[cols.relCol] || "",
        paymentConfirmed: isPaid,
        remarks: remarkVal,
        documents: docsVal,
        items: [],
        total: 0
      };
    } else {
      if (row[cols.custCol] && !orders[cleanId].customer) orders[cleanId].customer = row[cols.custCol];
      if (row[cols.contactCol] && !orders[cleanId].contact) orders[cleanId].contact = String(row[cols.contactCol]).replace(/^'/, '');
      if (row[cols.emailCol] && !orders[cleanId].email) orders[cleanId].email = row[cols.emailCol];
      if (row[cols.statusCol] && orders[cleanId].status === "Pending") orders[cleanId].status = row[cols.statusCol];
      if (isPaid && !orders[cleanId].paymentConfirmed) orders[cleanId].paymentConfirmed = true;
      if (remarkVal && !orders[cleanId].remarks) orders[cleanId].remarks = remarkVal;
      if (docsVal.length > 0 && orders[cleanId].documents.length === 0) orders[cleanId].documents = docsVal;
    }

    var priceVal = parseFloat(row[cols.priceCol]) || 0;
    var qtyVal = parseInt(row[cols.qtyCol], 10) || 0;
    var itemTotal = parseFloat(row[cols.totalCol]) || (priceVal * qtyVal) || 0;
    if (row[cols.itemCol] || qtyVal > 0) {
      orders[cleanId].items.push({ name: row[cols.itemCol] || "Item", price: priceVal, qty: qtyVal, total: itemTotal });
      orders[cleanId].total += itemTotal;
    }
  });

  return Object.values(orders).sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
}

// Customer Self-Service Order Status Lookup
function lookupCustomerOrder(orderId, contactOrEmail, preferredEventId) {
  var cleanId = String(orderId || "").trim();
  var cleanCred = String(contactOrEmail || "").trim();
  if (!cleanId) throw new Error("Please enter your Order ID.");
  if (!cleanCred) throw new Error("Please enter the Email or Phone Number used for this order.");

  var config = getMasterConfig(false);
  var candidateStores = config.stores.slice();
  if (preferredEventId) {
    candidateStores.sort(function (a, b) {
      return a.id === preferredEventId ? -1 : (b.id === preferredEventId ? 1 : 0);
    });
  } else {
    // Prioritize store whose name appears in orderId suffix
    candidateStores.sort(function (a, b) {
      var aMatch = cleanId.toLowerCase().indexOf(a.name.toLowerCase()) > -1 ? 1 : 0;
      var bMatch = cleanId.toLowerCase().indexOf(b.name.toLowerCase()) > -1 ? 1 : 0;
      return bMatch - aMatch;
    });
  }

  for (var s = 0; s < candidateStores.length; s++) {
    var store = candidateStores[s];
    try {
      var orders = getOrders(store.id);
      var found = orders.find(function (o) { return o.orderId.toLowerCase() === cleanId.toLowerCase(); });
      if (!found) continue;

      var verified = _verifyOrderOwnership(
        store.id, found.orderId, null, found.email, found.contact, cleanCred, cleanCred
      );
      if (!verified) {
        throw new Error("Email or phone number does not match this Order ID.");
      }

      var hasReceipt = Boolean(found.imageUrl && found.imageUrl !== "No Image");
      return {
        eventId: store.id,
        storeName: store.name,
        orderId: found.orderId,
        orderToken: _computeOrderToken(store.id, found.orderId),
        date: found.date,
        customer: found.customer,
        email: found.email,
        items: found.items,
        total: Math.round(found.total * 100) / 100,
        status: found.status,
        paymentConfirmed: found.paymentConfirmed,
        hasReceipt: hasReceipt,
        canUploadProof: !found.paymentConfirmed && found.status !== 'Collected',
        canCancel: !found.paymentConfirmed && found.status !== 'Collected'
      };
    } catch (e) {
      if (e.message && e.message.indexOf("does not match") > -1) throw e;
    }
  }

  throw new Error("Order not found. Please check your Order ID and try again.");
}

// Batched single-column update helper
function _batchUpdateOrderColumn(eventId, orderId, colRegex, defaultColNum, headerLabel, newValue) {
  return _withScriptLock(function () {
    var sheetId = getSheetIdForEvent(eventId);
    var ss = SpreadsheetApp.openById(sheetId);
    var sheet = ss.getSheets()[0];
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) throw new Error("No orders found.");

    var headerRow = _ensureOrderSheetHeaders(sheet);
    var targetCol = headerRow.findIndex(function (h) { return colRegex.test(String(h).trim()); }) + 1;
    if (targetCol <= 0) {
      targetCol = defaultColNum;
      sheet.getRange(1, targetCol).setValue(headerLabel);
    }

    var idCol = headerRow.findIndex(function (h) { return /order\s*id/i.test(String(h).trim()); }) + 1;
    if (idCol <= 0) idCol = 1;

    var numRows = lastRow - 1;
    var ids = sheet.getRange(2, idCol, numRows, 1).getValues();
    var colRange = sheet.getRange(2, targetCol, numRows, 1);
    var colVals = colRange.getValues();

    var found = false;
    var cleanTargetId = String(orderId).trim();
    for (var i = 0; i < numRows; i++) {
      if (String(ids[i][0]).trim() === cleanTargetId) {
        colVals[i][0] = newValue;
        found = true;
      }
    }
    if (!found) throw new Error("Order ID not found.");

    colRange.setValues(colVals);
    SpreadsheetApp.flush();
    return true;
  });
}

function updateOrderRemarks(eventId, orderId, remarks) {
  var cleanRemarks = remarks !== undefined && remarks !== null ? String(remarks) : "";
  _batchUpdateOrderColumn(eventId, orderId, /remark|notes?/i, 15, "Remarks", cleanRemarks);
  return { success: true, remarks: cleanRemarks };
}

function updateOrderStatus(eventId, orderId, newStatus) {
  _batchUpdateOrderColumn(eventId, orderId, /status/i, 11, "Status", newStatus);
  return { success: true };
}

function _normalizeSgPhone(raw) {
  var digits = String(raw || "").replace(/\D/g, "");
  if (digits.length === 10 && digits.indexOf("65") === 0) {
    return digits.slice(2);
  }
  return digits;
}

function _isStoreCurrentlyOpen(store) {
  if (!store || !store.isOpen) return false;
  if (store.closingDate) {
    var tz = Session.getScriptTimeZone() || "Asia/Singapore";
    var todayStr = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd");
    var closeStr = String(store.closingDate).substring(0, 10);
    if (todayStr > closeStr) return false;
  }
  return true;
}

// Lookup orders belonging to a customer using BOTH Email & Phone Number (scoped to eventId when provided)
function lookupCustomerOrdersByContact(email, contact, eventId) {
  var cleanEmail = _sanitizeEmail(email);
  var cleanPhone = _normalizeSgPhone(contact);
  var cleanEventId = eventId ? String(eventId).trim() : "";
  if (!cleanEmail) throw new Error("Please enter a valid email address.");
  if (!cleanPhone || cleanPhone.length < 8) throw new Error("Please enter your 8-digit WhatsApp phone number.");

  var config = getMasterConfig(false);
  var storesToScan = config.stores || [];
  if (cleanEventId) {
    storesToScan = storesToScan.filter(function (s) { return s.id === cleanEventId; });
    if (storesToScan.length === 0) throw new Error("Fundraiser event not found.");
  }

  var matched = [];
  var catalogCache = {};

  storesToScan.forEach(function (store) {
    try {
      var orders = getOrders(store.id);
      var storeIsOpen = _isStoreCurrentlyOpen(store);
      orders.forEach(function (o) {
        var rowEmail = _sanitizeEmail(o.email);
        var rowPhone = _normalizeSgPhone(o.contact);
        if (!rowEmail || !rowPhone) return;
        if (rowEmail.toLowerCase() !== cleanEmail.toLowerCase()) return;
        if (rowPhone !== cleanPhone) return;

        var hasReceipt = Boolean(o.imageUrl && o.imageUrl !== "No Image");
        var canEdit = storeIsOpen && !o.paymentConfirmed && o.status !== 'Collected';
        var canUploadProof = !o.paymentConfirmed && o.status !== 'Collected';

        if (canEdit && !catalogCache[store.id]) {
          try { catalogCache[store.id] = getStoreProducts(store.id, false); } catch (ce) { catalogCache[store.id] = []; }
        }

        matched.push({
          eventId: store.id,
          storeName: store.name,
          eventType: store.eventType || 'online',
          storeIsOpen: storeIsOpen,
          paynowNumber: store.paynowNumber || "",
          supportWhatsApp: store.supportWhatsApp || "",
          orderId: o.orderId,
          orderToken: _computeOrderToken(store.id, o.orderId),
          date: o.date,
          customer: o.customer,
          contact: o.contact,
          email: o.email,
          custType: o.custType || "",
          custRelationName: o.custRelationName || "",
          items: o.items || [],
          total: Math.round(Number(o.total || 0) * 100) / 100,
          status: o.status || "Pending",
          paymentConfirmed: Boolean(o.paymentConfirmed),
          hasReceipt: hasReceipt,
          canEdit: canEdit,
          canUploadProof: canUploadProof,
          catalog: canEdit ? (catalogCache[store.id] || []) : []
        });
      });
    } catch (e) {}
  });

  matched.sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
  return { orders: matched, count: matched.length };
}

// Customer Self-Service Order Edit (authoritative server pricing + ownership verification + LockService)
function customerEditOrder(eventId, orderId, email, contact, orderToken, updatedData) {
  var config = getMasterConfig(false);
  var store = config.stores.find(function (s) { return s.id === eventId; });
  if (!store) throw new Error("Store not found.");
  if (!_isStoreCurrentlyOpen(store)) {
    throw new Error("This fundraiser is closed. Please contact our POC via WhatsApp for changes.");
  }

  var cleanEmail = _sanitizeEmail(email);
  var cleanPhone = _normalizeSgPhone(contact);
  if (!cleanEmail || !cleanPhone || cleanPhone.length < 8) {
    throw new Error("Email and phone number are required to verify order ownership.");
  }

  var nextCustomer = String((updatedData && updatedData.customer) || "").trim();
  if (!nextCustomer) throw new Error("Full Name is required.");
  var nextCustType = String((updatedData && updatedData.custType) || "").trim();
  var nextRelation = String((updatedData && updatedData.custRelationName) || "").trim();

  var rawItems = (updatedData && Array.isArray(updatedData.items)) ? updatedData.items : [];
  var requestedItems = rawItems.filter(function (i) { return parseInt(i.qty, 10) > 0; });
  if (requestedItems.length === 0) {
    throw new Error("Order must contain at least one item. To cancel an order, please contact our POC via WhatsApp.");
  }

  var catalog = getStoreProducts(eventId, false);
  var byId = {};
  var byName = {};
  catalog.forEach(function (p) {
    if (p.id) byId[p.id] = p;
    if (p.name) byName[p.name.toLowerCase()] = p;
  });

  var finalItems = [];
  var serverTotal = 0;
  var emailPayload = null;

  _withScriptLock(function () {
    var sheetId = getSheetIdForEvent(eventId);
    var ss = SpreadsheetApp.openById(sheetId);
    var sheet = ss.getSheets()[0];
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) throw new Error("Order not found.");

    var headerRow = _ensureOrderSheetHeaders(sheet);
    var cols = _getOrderColMap(headerRow);
    var lastCol = Math.max(sheet.getLastColumn(), headerRow.length, 16);
    var allData = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    var cleanTargetId = String(orderId || "").trim();

    var existingRowIndices = [];
    var existingByName = {};
    var soldCountsOther = {};

    for (var r = 0; r < allData.length; r++) {
      var rId = String(allData[r][cols.idCol] || "").trim();
      var rItemName = String(allData[r][cols.itemCol] || "").trim();
      var rQty = parseInt(allData[r][cols.qtyCol], 10) || 0;
      if (rId === cleanTargetId) {
        existingRowIndices.push(r + 2);
        if (rItemName) {
          var lk = rItemName.toLowerCase();
          existingByName[lk] = {
            name: rItemName,
            price: parseFloat(allData[r][cols.priceCol]) || 0,
            qty: (existingByName[lk] ? existingByName[lk].qty : 0) + rQty
          };
        }
      } else if (rItemName) {
        var ok = rItemName.toLowerCase();
        soldCountsOther[ok] = (soldCountsOther[ok] || 0) + rQty;
      }
    }

    if (existingRowIndices.length === 0) throw new Error("Order not found.");

    var firstRow = allData[existingRowIndices[0] - 2];
    var rowEmail = _sanitizeEmail(firstRow[cols.emailCol]);
    var rowPhone = _normalizeSgPhone(firstRow[cols.contactCol]);
    var isPaid = firstRow[cols.payCol] === true || String(firstRow[cols.payCol]).toLowerCase() === 'true';
    var status = String(firstRow[cols.statusCol] || "");

    // Strict ownership verification: BOTH email & phone must match
    var emailMatches = rowEmail && rowEmail.toLowerCase() === cleanEmail.toLowerCase();
    var phoneMatches = rowPhone && rowPhone === cleanPhone;
    if (!emailMatches || !phoneMatches) {
      throw new Error("Unable to verify order ownership.");
    }

    if (isPaid || status === 'Collected') {
      throw new Error("Confirmed or collected orders cannot be edited online. Please contact our POC via WhatsApp.");
    }

    // Validate items against authoritative catalog prices, availability, and stock limits
    for (var c = 0; c < requestedItems.length; c++) {
      var reqItem = requestedItems[c];
      var qty = parseInt(reqItem.qty, 10);
      var keyName = String(reqItem.name || "").trim().toLowerCase();
      var catMatch = (reqItem.id && byId[reqItem.id]) || (keyName && byName[keyName]);
      var prevMatch = keyName ? existingByName[keyName] : null;

      if (!catMatch && !prevMatch) {
        throw new Error("Item not found in store catalog: " + (reqItem.name || reqItem.id));
      }

      var itemName = catMatch ? catMatch.name : prevMatch.name;
      var itemPrice = catMatch ? catMatch.price : prevMatch.price;

      if (catMatch && catMatch.isAvailable === false) {
        var prevQty = prevMatch ? prevMatch.qty : 0;
        if (qty > prevQty) {
          throw new Error("Sorry, \"" + itemName + "\" is sold out and quantity cannot be increased.");
        }
      }

      if (catMatch && catMatch.stockLimit && catMatch.stockLimit > 0) {
        var othersSold = soldCountsOther[itemName.toLowerCase()] || 0;
        if (othersSold + qty > catMatch.stockLimit) {
          var remaining = Math.max(0, catMatch.stockLimit - othersSold);
          throw new Error("Only " + remaining + " available for \"" + itemName + "\".");
        }
      }

      var lineTotal = Math.round(itemPrice * qty * 100) / 100;
      finalItems.push({ name: itemName, price: itemPrice, qty: qty, total: lineTotal });
      serverTotal += lineTotal;
    }

    serverTotal = Math.round(serverTotal * 100) / 100;

    var date = firstRow[cols.dateCol];
    var storedContact = firstRow[cols.contactCol];
    var storedEmail = firstRow[cols.emailCol];
    var imageUrl = firstRow[cols.imgCol];
    var remarks = firstRow[cols.remarksCol] !== undefined && firstRow[cols.remarksCol] !== null ? String(firstRow[cols.remarksCol]) : "";
    var docsJson = firstRow[cols.docsCol] !== undefined && firstRow[cols.docsCol] !== null ? String(firstRow[cols.docsCol]) : "";

    var i = 0;
    for (; i < finalItems.length; i++) {
      var item = finalItems[i];
      var rowValues = [
        cleanTargetId, date, item.name, item.price, item.qty, item.total,
        nextCustomer, "'" + String(storedContact || cleanPhone).replace(/^'/, ''), storedEmail,
        imageUrl, status, nextCustType, nextRelation,
        isPaid, remarks, docsJson
      ];
      if (i < existingRowIndices.length) {
        sheet.getRange(existingRowIndices[i], 1, 1, 16).setValues([rowValues]);
      } else {
        var insertAt = existingRowIndices[existingRowIndices.length - 1] + (i - existingRowIndices.length) + 1;
        sheet.insertRowAfter(insertAt - 1);
        sheet.getRange(insertAt, 1, 1, 16).setValues([rowValues]);
      }
    }

    for (var j = existingRowIndices.length - 1; j >= i; j--) {
      sheet.deleteRow(existingRowIndices[j]);
    }
    SpreadsheetApp.flush();

    if (rowEmail) {
      emailPayload = { email: rowEmail, customer: nextCustomer, items: finalItems, total: serverTotal };
    }
  });

  var emailStatus = "Not Sent";
  if (emailPayload) {
    emailStatus = _sendOrderEmail(
      emailPayload.email, orderId, emailPayload.customer, emailPayload.items, emailPayload.total, store, 'UPDATE'
    );
  }

  return {
    success: true,
    orderId: orderId,
    customer: nextCustomer,
    custType: nextCustType,
    custRelationName: nextRelation,
    items: finalItems,
    total: serverTotal,
    emailStatus: emailStatus
  };
}

function customerCancelOrder() {
  throw new Error("Customers cannot cancel or delete orders online. Please contact our POC via WhatsApp.");
}

function _deleteOrderUnlocked(ss, mainSheet, cleanTargetId) {
  var deleteSheet = ss.getSheetByName("Deleted Orders");
  if (!deleteSheet) {
    deleteSheet = ss.insertSheet("Deleted Orders");
    var headerRange = mainSheet.getRange(1, 1, 1, mainSheet.getLastColumn());
    deleteSheet.appendRow(headerRange.getValues()[0]);
  }

  var lastRow = mainSheet.getLastRow();
  if (lastRow < 2) return { success: true, deletedCount: 0 };

  var lastCol = mainSheet.getLastColumn();
  var allRows = mainSheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  var deletedRows = [];
  var indicesToDelete = [];

  for (var i = allRows.length - 1; i >= 0; i--) {
    if (allRows[i][0] && String(allRows[i][0]).trim() === cleanTargetId) {
      deletedRows.unshift(allRows[i]);
      indicesToDelete.push(i + 2);
    }
  }

  if (deletedRows.length === 0) throw new Error("Order ID not found.");

  deleteSheet.getRange(deleteSheet.getLastRow() + 1, 1, deletedRows.length, lastCol).setValues(deletedRows);
  for (var d = 0; d < indicesToDelete.length; d++) {
    mainSheet.deleteRow(indicesToDelete[d]);
  }
  SpreadsheetApp.flush();
  return { success: true, deletedCount: deletedRows.length };
}

function deleteOrder(eventId, orderId) {
  return _withScriptLock(function () {
    var sheetId = getSheetIdForEvent(eventId);
    var ss = SpreadsheetApp.openById(sheetId);
    var mainSheet = ss.getSheets()[0];
    return _deleteOrderUnlocked(ss, mainSheet, String(orderId).trim());
  });
}

function forceEmailAuthorization() {
  var quota = MailApp.getRemainingDailyQuota();
  console.log("Email Quota Remaining: " + quota);
  return quota;
}

function editOrder(eventId, orderId, updatedData) {
  var emailPayload = null;

  _withScriptLock(function () {
    var sheetId = getSheetIdForEvent(eventId);
    var ss = SpreadsheetApp.openById(sheetId);
    var sheet = ss.getSheets()[0];
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) throw new Error("No orders found.");

    var headerRow = _ensureOrderSheetHeaders(sheet);
    var lastCol = Math.max(sheet.getLastColumn(), headerRow.length, 16);
    var ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues().flat();

    var existingRowIndices = [];
    for (var r = 0; r < ids.length; r++) {
      if (ids[r] && String(ids[r]).trim() === String(orderId).trim()) {
        existingRowIndices.push(r + 2);
      }
    }
    if (existingRowIndices.length === 0) throw new Error("Order ID not found.");

    // Preserve ALL 16 columns including Payment Confirmed (col 14), Remarks (col 15), and Documents (col 16)
    var firstRowData = sheet.getRange(existingRowIndices[0], 1, 1, lastCol).getValues()[0];
    var date = firstRowData[1];
    var email = updatedData.email !== undefined ? updatedData.email : firstRowData[8];
    var imageUrl = firstRowData[9];
    var status = firstRowData[10];
    var paymentConfirmed = firstRowData[13] === true || String(firstRowData[13]).toLowerCase() === 'true';
    var remarks = firstRowData[14] !== undefined && firstRowData[14] !== null ? String(firstRowData[14]) : "";
    var docsJson = firstRowData[15] !== undefined && firstRowData[15] !== null ? String(firstRowData[15]) : "";

    var items = (updatedData.items || []).filter(function (item) { return Number(item.qty) > 0; });
    if (items.length === 0) throw new Error("Order must contain at least one item.");

    var i = 0;
    for (; i < items.length; i++) {
      var item = items[i];
      var rowValues = [
        orderId, date, item.name, Number(item.price), parseInt(item.qty, 10), Number(item.total),
        updatedData.customer, "'" + updatedData.contact, email, imageUrl, status,
        updatedData.custType || "", updatedData.custRelationName || "",
        paymentConfirmed, remarks, docsJson
      ];

      if (i < existingRowIndices.length) {
        sheet.getRange(existingRowIndices[i], 1, 1, 16).setValues([rowValues]);
      } else {
        var insertAt = existingRowIndices[existingRowIndices.length - 1] + (i - existingRowIndices.length) + 1;
        sheet.insertRowAfter(insertAt - 1);
        sheet.getRange(insertAt, 1, 1, 16).setValues([rowValues]);
      }
    }

    for (var j = existingRowIndices.length - 1; j >= i; j--) {
      sheet.deleteRow(existingRowIndices[j]);
    }

    SpreadsheetApp.flush();

    var cleanEmail = _sanitizeEmail(email);
    if (cleanEmail && updatedData.sendEmailType !== 'NONE') {
      emailPayload = {
        email: cleanEmail,
        customer: updatedData.customer,
        items: items,
        total: updatedData.total,
        type: updatedData.sendEmailType || 'UPDATE'
      };
    }
  });

  var emailStatus = null;
  if (emailPayload) {
    var config = getMasterConfig(false);
    var store = config.stores.find(function (s) { return s.id === eventId; });
    if (store) {
      emailStatus = _sendOrderEmail(
        emailPayload.email, orderId, emailPayload.customer, emailPayload.items, emailPayload.total, store, emailPayload.type
      );
    }
  }

  return { success: true, emailStatus: emailStatus };
}

function resendOrderEmail(eventId, orderId) {
  var sheetId = getSheetIdForEvent(eventId);
  var ss = SpreadsheetApp.openById(sheetId);
  var sheet = ss.getSheets()[0];
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) throw new Error("No orders found.");

  var headerRow = _ensureOrderSheetHeaders(sheet);
  var cols = _getOrderColMap(headerRow);
  var lastCol = Math.max(sheet.getLastColumn(), headerRow.length, 15);
  var data = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  var cleanTargetId = String(orderId).trim();

  var customerName = "";
  var email = "";
  var isPaid = false;
  var items = [];
  var totalAmount = 0;

  for (var i = 0; i < data.length; i++) {
    if (String(data[i][cols.idCol] || "").trim() === cleanTargetId) {
      if (!customerName && data[i][cols.custCol]) customerName = String(data[i][cols.custCol]).trim();
      if (!email && data[i][cols.emailCol]) email = _sanitizeEmail(data[i][cols.emailCol]);
      if (data[i][cols.payCol] === true || String(data[i][cols.payCol]).toLowerCase() === 'true' || String(data[i][cols.payCol]).toLowerCase() === 'yes') isPaid = true;
      var itemPrice = parseFloat(data[i][cols.priceCol]) || 0;
      var itemQty = parseInt(data[i][cols.qtyCol], 10) || 0;
      var itemTotal = parseFloat(data[i][cols.totalCol]) || (itemPrice * itemQty);
      items.push({ name: data[i][cols.itemCol], price: itemPrice, qty: itemQty });
      totalAmount += itemTotal;
    }
  }

  if (items.length === 0) throw new Error("Order ID not found.");
  if (!email) throw new Error("No valid email address found for this order.");

  var config = getMasterConfig(false);
  var store = config.stores.find(function (s) { return s.id === eventId; });
  var emailStatus = _sendOrderEmail(email, orderId, customerName, items, totalAmount, store, isPaid ? 'CONFIRMED' : 'PROCESSING');
  return { emailStatus: emailStatus, recipient: email };
}

function updateOrderPaymentStatus(eventId, orderId, isConfirmed, sendEmail) {
  var emailInfo = null;
  var missingEmailReason = null;

  _withScriptLock(function () {
    var sheetId = getSheetIdForEvent(eventId);
    var ss = SpreadsheetApp.openById(sheetId);
    var sheet = ss.getSheets()[0];
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) throw new Error("No orders found.");

    var headerRow = _ensureOrderSheetHeaders(sheet);
    var cols = _getOrderColMap(headerRow);
    var payColNum = cols.payCol + 1;

    var numRows = lastRow - 1;
    var lastCol = Math.max(sheet.getLastColumn(), headerRow.length, 15);
    var data = sheet.getRange(2, 1, numRows, lastCol).getValues();
    var payColRange = sheet.getRange(2, payColNum, numRows, 1);
    var payColVals = payColRange.getValues();

    var found = false;
    var cleanTargetId = String(orderId).trim();
    var cart = [];
    var totalAmount = 0;
    var customerName = "";
    var email = "";

    for (var i = 0; i < numRows; i++) {
      if (String(data[i][cols.idCol] || "").trim() === cleanTargetId) {
        payColVals[i][0] = Boolean(isConfirmed);
        found = true;
        if (!customerName && data[i][cols.custCol]) customerName = String(data[i][cols.custCol]).trim();
        if (!email && data[i][cols.emailCol]) email = _sanitizeEmail(data[i][cols.emailCol]);
        var itemPrice = parseFloat(data[i][cols.priceCol]) || 0;
        var itemQty = parseInt(data[i][cols.qtyCol], 10) || 0;
        var itemTotal = parseFloat(data[i][cols.totalCol]) || (itemPrice * itemQty);
        cart.push({
          name: data[i][cols.itemCol],
          price: itemPrice,
          qty: itemQty
        });
        totalAmount += itemTotal;
      }
    }

    if (!found) throw new Error("Order ID not found.");
    payColRange.setValues(payColVals);
    SpreadsheetApp.flush();

    if (isConfirmed && sendEmail) {
      if (email) {
        emailInfo = { email: email, customerName: customerName, cart: cart, totalAmount: totalAmount };
      } else {
        missingEmailReason = "Not Sent: No valid customer email address recorded for this order.";
      }
    }
  });

  var emailStatus = missingEmailReason || "Not Sent";
  if (emailInfo) {
    var config = getMasterConfig(false);
    var store = config.stores.find(function (s) { return s.id === eventId; });
    if (store) {
      emailStatus = _sendOrderEmail(
        emailInfo.email, orderId, emailInfo.customerName, emailInfo.cart, emailInfo.totalAmount, store, 'CONFIRMED'
      );
    }
  }

  return { success: true, emailStatus: emailStatus, recipient: emailInfo ? emailInfo.email : "" };
}

function getOrCreateVendorFolder(eventId) {
  var parentFolder = DriveApp.getFolderById(eventId);
  var folders = parentFolder.getFoldersByName("Vendor Order Submission");
  if (folders.hasNext()) return folders.next();
  return parentFolder.createFolder("Vendor Order Submission");
}

function getVendorFolderUrl(eventId) {
  var folder = getOrCreateVendorFolder(eventId);
  return { folderUrl: folder.getUrl() };
}

function adminUpdateReceipt(eventId, orderId, customerName, paymentProofBase64, mimeType, remove) {
  var config = getMasterConfig(false);
  var store = config.stores.find(function (s) { return s.id === eventId; });
  if (!store) throw new Error("Store not found");

  var imageUrl = "No Image";
  if (!remove && paymentProofBase64) {
    var folder = DriveApp.getFolderById(eventId);
    var blob = Utilities.newBlob(
      Utilities.base64Decode(paymentProofBase64.includes(',') ? paymentProofBase64.split(',')[1] : paymentProofBase64),
      mimeType || 'image/jpeg',
      "Payment_" + (customerName || "Customer") + "_" + Date.now()
    );
    var file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    imageUrl = file.getUrl();
  } else if (!remove) {
    throw new Error("No image provided");
  }

  _batchUpdateOrderColumn(eventId, orderId, /image|receipt|proof/i, 10, "Image URL", imageUrl);
  return { success: true, imageUrl: imageUrl };
}

function _getOrCreateOrderDocsFolder(eventId) {
  var parentFolder = DriveApp.getFolderById(eventId);
  var folders = parentFolder.getFoldersByName("Order Documents");
  if (folders.hasNext()) return folders.next();
  return parentFolder.createFolder("Order Documents");
}

function adminAddOrderDocument(eventId, orderId, customerName, fileName, label, fileBase64, mimeType) {
  if (!fileBase64) throw new Error("No document file provided.");
  var config = getMasterConfig(false);
  var store = config.stores.find(function (s) { return s.id === eventId; });
  if (!store) throw new Error("Store not found");

  var cleanOrderId = String(orderId || "").trim();
  var shortRef = cleanOrderId.split("_")[0] || cleanOrderId;
  var origName = String(fileName || "Document").trim() || "Document";
  var displayLabel = String(label || "").trim() || origName;
  var extMatch = origName.match(/(\.[a-zA-Z0-9]{1,8})$/);
  var ext = extMatch ? extMatch[1] : (mimeType === 'application/pdf' ? '.pdf' : (mimeType === 'image/png' ? '.png' : '.jpg'));
  var safeStem = displayLabel.replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 48).trim() || "Doc";
  var driveFileName = shortRef + "_" + safeStem + "_" + Date.now() + (safeStem.toLowerCase().endsWith(ext.toLowerCase()) ? "" : ext);

  // Upload to Drive outside lock
  var docsFolder = _getOrCreateOrderDocsFolder(eventId);
  var base64Data = fileBase64.includes(',') ? fileBase64.split(',')[1] : fileBase64;
  var blob = Utilities.newBlob(
    Utilities.base64Decode(base64Data),
    mimeType || 'application/octet-stream',
    driveFileName
  );
  var file = docsFolder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  var newDoc = {
    id: file.getId(),
    name: displayLabel,
    fileName: origName,
    url: file.getUrl(),
    mimeType: mimeType || 'application/octet-stream',
    uploadedAt: new Date().toISOString()
  };

  var updatedDocs = [];
  _withScriptLock(function () {
    var sheetId = getSheetIdForEvent(eventId);
    var ss = SpreadsheetApp.openById(sheetId);
    var sheet = ss.getSheets()[0];
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) throw new Error("No orders found.");

    var headerRow = _ensureOrderSheetHeaders(sheet);
    var cols = _getOrderColMap(headerRow);
    var numRows = lastRow - 1;
    var ids = sheet.getRange(2, cols.idCol + 1, numRows, 1).getValues();
    var docsRange = sheet.getRange(2, cols.docsCol + 1, numRows, 1);
    var docsVals = docsRange.getValues();

    var found = false;
    var existingDocs = null;
    for (var i = 0; i < numRows; i++) {
      if (String(ids[i][0] || "").trim() === cleanOrderId) {
        if (existingDocs === null) {
          existingDocs = _parseOrderDocuments(docsVals[i][0]);
          existingDocs.push(newDoc);
        }
        docsVals[i][0] = JSON.stringify(existingDocs);
        found = true;
      }
    }
    if (!found) throw new Error("Order ID not found.");

    docsRange.setValues(docsVals);
    SpreadsheetApp.flush();
    updatedDocs = existingDocs || [newDoc];
  });

  return { success: true, added: newDoc, documents: updatedDocs };
}

function adminDeleteOrderDocument(eventId, orderId, docId) {
  var cleanOrderId = String(orderId || "").trim();
  var cleanDocId = String(docId || "").trim();
  if (!cleanDocId) throw new Error("Document ID is required.");

  var updatedDocs = [];
  _withScriptLock(function () {
    var sheetId = getSheetIdForEvent(eventId);
    var ss = SpreadsheetApp.openById(sheetId);
    var sheet = ss.getSheets()[0];
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) throw new Error("No orders found.");

    var headerRow = _ensureOrderSheetHeaders(sheet);
    var cols = _getOrderColMap(headerRow);
    var numRows = lastRow - 1;
    var ids = sheet.getRange(2, cols.idCol + 1, numRows, 1).getValues();
    var docsRange = sheet.getRange(2, cols.docsCol + 1, numRows, 1);
    var docsVals = docsRange.getValues();

    var found = false;
    var filtered = null;
    for (var i = 0; i < numRows; i++) {
      if (String(ids[i][0] || "").trim() === cleanOrderId) {
        if (filtered === null) {
          filtered = _parseOrderDocuments(docsVals[i][0]).filter(function (d) { return String(d.id) !== cleanDocId; });
        }
        docsVals[i][0] = filtered.length > 0 ? JSON.stringify(filtered) : "";
        found = true;
      }
    }
    if (!found) throw new Error("Order ID not found.");

    docsRange.setValues(docsVals);
    SpreadsheetApp.flush();
    updatedDocs = filtered || [];
  });

  try { DriveApp.getFileById(cleanDocId).setTrashed(true); } catch (e) {}
  return { success: true, documents: updatedDocs };
}

function exportVendorOrder(eventId, eventName, itemStats) {
  var folder = getOrCreateVendorFolder(eventId);

  var now = new Date();
  var tz = Session.getScriptTimeZone();
  var timestamp = Utilities.formatDate(now, tz, "yyyyMMdd_HHmmss");
  var fileName = eventName + "-Full Order for Vendor-" + timestamp;

  var ss = SpreadsheetApp.create(fileName);
  var sheet = ss.getSheets()[0];

  var file = DriveApp.getFileById(ss.getId());
  file.moveTo(folder);

  var headers = ["Item", "Price", "Sold", "Revenue"];
  var rows = [headers];

  var totalQty = 0;
  var totalRevenue = 0;

  (itemStats || []).forEach(function (item) {
    rows.push([item.name, item.price, item.qty, item.revenue]);
    totalQty += item.qty;
    totalRevenue += item.revenue;
  });

  rows.push(["TOTAL", "", totalQty, totalRevenue]);

  sheet.getRange(1, 1, rows.length, 4).setValues(rows);
  sheet.getRange("A1:D1").setFontWeight("bold").setBackground("#f3f4f6");
  sheet.getRange(rows.length, 1, 1, 4).setFontWeight("bold");
  sheet.autoResizeColumns(1, 4);

  return { sheetUrl: ss.getUrl(), folderUrl: folder.getUrl() };
}

function updateOrderProof(eventId, orderId, customerName, email, paymentProofBase64, mimeType, orderToken, contact) {
  var config = getMasterConfig(false);
  var store = config.stores.find(function (s) { return s.id === eventId; });
  if (!store) throw new Error("Store not found");

  var imageUrl = "No Image";
  if (paymentProofBase64) {
    var folder = DriveApp.getFolderById(eventId);
    var blob = Utilities.newBlob(
      Utilities.base64Decode(paymentProofBase64.includes(',') ? paymentProofBase64.split(',')[1] : paymentProofBase64),
      mimeType || 'image/jpeg',
      "Payment_" + (customerName || "Customer") + "_" + Date.now()
    );
    var file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    imageUrl = file.getUrl();
  } else if (!store.eventType || store.eventType !== 'retail') {
    throw new Error("No image provided");
  }

  var cart = [];
  var totalAmount = 0;
  var resolvedEmail = _sanitizeEmail(email);
  var resolvedCustomer = String(customerName || "").trim();

  _withScriptLock(function () {
    var sheetId = getSheetIdForEvent(eventId);
    var ss = SpreadsheetApp.openById(sheetId);
    var sheet = ss.getSheets()[0];
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) throw new Error("Order not found");

    var headerRow = _ensureOrderSheetHeaders(sheet);
    var cols = _getOrderColMap(headerRow);
    var numRows = lastRow - 1;
    var lastCol = Math.max(sheet.getLastColumn(), headerRow.length, 15);
    var data = sheet.getRange(2, 1, numRows, lastCol).getValues();
    var cleanTargetId = String(orderId).trim();

    var verified = false;
    var modified = false;

    for (var i = 0; i < data.length; i++) {
      if (String(data[i][cols.idCol] || "").trim() === cleanTargetId) {
        var rowEmail = _sanitizeEmail(data[i][cols.emailCol]);
        var rowCustomer = String(data[i][cols.custCol] || "").trim();
        if (!resolvedEmail && rowEmail) resolvedEmail = rowEmail;
        if (!resolvedCustomer && rowCustomer) resolvedCustomer = rowCustomer;

        if (!verified) {
          var isPaid = data[i][cols.payCol] === true || String(data[i][cols.payCol]).toLowerCase() === 'true';
          if (isPaid) throw new Error("Payment for this order is already confirmed.");
          var isRetailBlank = store.eventType === 'retail' || (!rowEmail && !String(data[i][cols.contactCol] || "").replace(/^'/, ''));
          if (!isRetailBlank && !_verifyOrderOwnership(eventId, cleanTargetId, orderToken, data[i][cols.emailCol], data[i][cols.contactCol], resolvedEmail, contact)) {
            throw new Error("Unable to verify order ownership.");
          }
          verified = true;
        }
        if (resolvedEmail) data[i][cols.emailCol] = resolvedEmail;
        data[i][cols.imgCol] = imageUrl;
        data[i][cols.statusCol] = "Pending";
        modified = true;

        var itemPrice = parseFloat(data[i][cols.priceCol]) || 0;
        var itemQty = parseInt(data[i][cols.qtyCol], 10) || 0;
        var itemTotal = parseFloat(data[i][cols.totalCol]) || (itemPrice * itemQty);
        cart.push({
          name: data[i][cols.itemCol],
          price: itemPrice,
          qty: itemQty
        });
        totalAmount += itemTotal;
      }
    }

    if (!modified || cart.length === 0) throw new Error("Order not found");

    // Batch update dynamic email, receipt, and status columns safely
    sheet.getRange(2, cols.emailCol + 1, numRows, 1).setValues(data.map(function (r) { return [r[cols.emailCol]]; }));
    sheet.getRange(2, cols.imgCol + 1, numRows, 1).setValues(data.map(function (r) { return [r[cols.imgCol]]; }));
    sheet.getRange(2, cols.statusCol + 1, numRows, 1).setValues(data.map(function (r) { return [r[cols.statusCol]]; }));
    SpreadsheetApp.flush();
  });

  var emailStatus = "Not Sent";
  if (resolvedEmail) {
    emailStatus = _sendOrderEmail(resolvedEmail, orderId, resolvedCustomer, cart, totalAmount, store, 'PROCESSING');
  }

  return { success: true, imageUrl: imageUrl, emailStatus: emailStatus, recipient: resolvedEmail };
}

function checkPendingOrders(ordersToCheck) {
  var results = {};
  if (!ordersToCheck || !ordersToCheck.length) return results;

  var byEvent = {};
  ordersToCheck.forEach(function (p) {
    if (!p || !p.eventId || !p.orderId) return;
    if (!byEvent[p.eventId]) byEvent[p.eventId] = [];
    byEvent[p.eventId].push(String(p.orderId).trim());
  });

  for (var eventId in byEvent) {
    try {
      var sheetId = getSheetIdForEvent(eventId);
      if (!sheetId) continue;
      var ss = SpreadsheetApp.openById(sheetId);
      var sheet = ss.getSheets()[0];
      var lastRow = sheet.getLastRow();
      if (lastRow < 2) {
        byEvent[eventId].forEach(function (orderId) { results[orderId] = true; });
        continue;
      }

      var headerRow = _ensureOrderSheetHeaders(sheet);
      var cols = _getOrderColMap(headerRow);
      var lastCol = Math.max(sheet.getLastColumn(), headerRow.length, 15);
      var data = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();

      byEvent[eventId].forEach(function (orderId) {
        var matchingRows = data.filter(function (r) {
          return String(r[cols.idCol] || "").trim() === orderId;
        });
        if (matchingRows.length === 0) {
          // Order was deleted/cancelled by admin -> no longer pending payment
          results[orderId] = true;
          return;
        }
        var row = matchingRows[0];
        var isPaid = row[cols.payCol] === true || String(row[cols.payCol]).toLowerCase() === 'true' || String(row[cols.payCol]).toLowerCase() === 'yes';
        var status = String(row[cols.statusCol] || "").trim();
        var imgUrl = String(row[cols.imgCol] || "").trim();
        var hasReceipt = Boolean(imgUrl && imgUrl !== "No Image");
        if (isPaid || status === 'Collected' || hasReceipt) {
          results[orderId] = true;
        }
      });
    } catch (e) {}
  }
  return results;
}
