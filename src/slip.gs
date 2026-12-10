/**
 * slip.gs
 * Slip upload, text reading (OCR) and slip image storage in Drive.
 *
 * Flow:
 *   1. readSlip_()      saves the image to Drive/_pending, reads it, returns a draft
 *   2. saveTransaction_() moves the image to Drive/YYYY-MM and renames it
 *      or discardSlip_() throws it away if you skip it
 */

/**
 * payload: { base64, mimeType, qrText }
 * returns: { fileId, draft, duplicate, ocrError }
 *   duplicate: null, or the matching saved transaction plus match: 'ref' (same slip, already saved)
 *              or 'datetime' (possible duplicate: same date, time and amount)
 */
function readSlip_(payload) {
  if (!payload || !payload.base64) throw new Error('No image received.');
  var blob = Utilities.newBlob(Utilities.base64Decode(payload.base64), payload.mimeType || 'image/jpeg', 'slip.jpg');

  var pendingId = folderId_(CONFIG.PENDING_FOLDER_NAME);
  var name = 'pending_' + formatDate_(new Date(), 'yyyyMMdd_HHmmss') + '.jpg';
  var fileId;
  try {
    fileId = Drive.Files.create({ name: name, parents: [pendingId] }, blob, { fields: 'id' }).id;
  } catch (e) {
    // The remembered _pending folder is gone: look it up again
    forgetFolderId_(CONFIG.PENDING_FOLDER_NAME);
    pendingId = folderId_(CONFIG.PENDING_FOLDER_NAME);
    fileId = Drive.Files.create({ name: name, parents: [pendingId] }, blob, { fields: 'id' }).id;
  }

  var qr = parseSlipQr(payload.qrText);
  var text = '';
  var ocrError = '';
  try {
    text = ocrImage_(blob, pendingId);
  } catch (e) {
    ocrError = String(e && e.message || e);
  }

  var draft = parseSlipText(text, qr);
  draft.category = guessCategory(draft.payee, draft.categoryHint, cachedTable_('rules'));

  // Match the slip's bank to one of your accounts
  var accounts = cachedTable_('accounts');
  var acc = accounts.filter(function (a) { return draft.bank && a.name.toLowerCase() === draft.bank.toLowerCase(); })[0];
  draft.account = acc ? acc.name : '';
  draft.method = acc ? (acc.default_method || 'PromptPay') : 'PromptPay';

  var dup = findDuplicate_(draft.ref, draft.date, draft.time, draft.amount, '');

  return {
    fileId: fileId,
    draft: draft,
    duplicate: dup ? Object.assign({ match: dup.match }, dup.tx) : null,
    ocrError: ocrError
  };
}

/** Throws away a slip image you skipped on the review screen. Only touches _pending files. */
function discardSlip_(fileId) {
  if (!fileId) return false;
  var file = DriveApp.getFileById(fileId);
  var pendingId = folderId_(CONFIG.PENDING_FOLDER_NAME);
  var parents = file.getParents();
  while (parents.hasNext()) {
    if (parents.next().getId() === pendingId) { file.setTrashed(true); return true; }
  }
  return false;
}

/** Returns a slip image as a data URL so the app can show it. */
function getSlipImage_(slipUrlOrId) {
  var id = fileIdFromUrl_(slipUrlOrId) || slipUrlOrId;
  var blob = DriveApp.getFileById(id).getBlob();
  return 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
}

/* ------------------------------------------------------------------ */

/**
 * Google Drive OCR: uploading an image as a Google Doc makes Drive read its text.
 * Needs the "Drive API" advanced service (already listed in appsscript.json).
 */
function ocrImage_(blob, folderId) {
  var doc = Drive.Files.create(
    { name: 'ocr_tmp_' + Date.now(), mimeType: 'application/vnd.google-apps.document', parents: [folderId] },
    blob,
    { ocrLanguage: 'th', fields: 'id' }
  );
  try {
    return DocumentApp.openById(doc.id).getBody().getText();
  } finally {
    try { DriveApp.getFileById(doc.id).setTrashed(true); } catch (e) { /* ignore */ }
  }
}

/**
 * Moves a pending slip into its month folder and gives it a readable name.
 * Fast way: ONE Drive call (rename + move together), with the folder IDs remembered in Script Properties.
 * If that fails (e.g. you deleted a remembered folder), it forgets the IDs and does it the slow, sure way.
 */
function fileSlip_(fileId, tx) {
  var month = tx.date.slice(0, 7);
  var name = [tx.date, (tx.time || '').replace(':', ''), tx.amount.toFixed(2), tx.payee || tx.person || tx.type]
    .filter(String).join('_').replace(/[\\\/:*?"<>|]/g, '').slice(0, 120) + '.jpg';
  try {
    Drive.Files.update({ name: name }, fileId, null,
      { addParents: folderId_(month), removeParents: folderId_(CONFIG.PENDING_FOLDER_NAME), fields: 'id' });
  } catch (e) {
    forgetFolderId_(month);
    forgetFolderId_(CONFIG.PENDING_FOLDER_NAME);
    var file = DriveApp.getFileById(fileId);
    file.setName(name);
    file.moveTo(childFolder_(month));
  }
  return 'https://drive.google.com/file/d/' + fileId + '/view';
}

/** ID of a folder inside the slips folder (a month, or _pending), looked up in Drive only the first time. */
function folderId_(name) {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('folder_' + name);
  if (!id) {
    id = childFolder_(name).getId();
    props.setProperty('folder_' + name, id);
  }
  return id;
}

function forgetFolderId_(name) {
  PropertiesService.getScriptProperties().deleteProperty('folder_' + name);
}

function rootFolder_() {
  return DriveApp.getFolderById(CONFIG.SLIP_FOLDER_ID);
}

function childFolder_(name) {
  var root = rootFolder_();
  var it = root.getFoldersByName(name);
  return it.hasNext() ? it.next() : root.createFolder(name);
}

function pendingFolder_() { return childFolder_(CONFIG.PENDING_FOLDER_NAME); }

function fileIdFromUrl_(url) {
  var m = String(url || '').match(/\/d\/([A-Za-z0-9_-]{20,})|[?&]id=([A-Za-z0-9_-]{20,})/);
  return m ? (m[1] || m[2]) : '';
}

/* ------------------------------------------------------------------ */
/* Old slip images                                                     */
/* ------------------------------------------------------------------ */

var SLIP_KEEP_DAYS = 60;     // slip images saved in the last 60 days are kept...
var SLIP_KEEP_NEWEST = 150;  // ...and so are the newest 150 slips, however old
var PENDING_KEEP_HOURS = 24; // a photo still in _pending after a day was never saved (the app was closed mid-review)

/**
 * Runs by itself once a day (setup() turns it on). Older slip images go to the Drive trash,
 * which Drive empties after 30 days. The transactions stay; only their slip link is cleared.
 * "Saved" means when you saved the slip in the app (created_at), not the date printed on it.
 * Also clears out _pending photos that were never saved or skipped.
 * Returns how many saved slip images were removed.
 */
function cleanOldSlips() {
  var removed = cleanSavedSlips_();
  cleanPending_();
  return removed;
}

/** Trashes photos left in _pending for over a day. Returns how many. */
function cleanPending_() {
  var cutoff = Date.now() - PENDING_KEEP_HOURS * 3600 * 1000;
  var it = DriveApp.getFolderById(folderId_(CONFIG.PENDING_FOLDER_NAME)).getFiles();
  var n = 0;
  while (it.hasNext()) {
    var f = it.next();
    if (f.getDateCreated().getTime() < cutoff) { f.setTrashed(true); n++; }
  }
  return n;
}

function cleanSavedSlips_() {
  return withLock_(function () {
    var sh = sheet_('transactions');
    var last = sh.getLastRow();
    if (last < 2) return 0;
    var h = TABLES.transactions.headers;
    function column(name) { return sh.getRange(2, h.indexOf(name) + 1, last - 1, 1); }
    var urlRange = column('slip_url');
    var urls = urlRange.getValues();
    var created = column('created_at').getValues();
    var dates = column('date').getValues();

    var slips = [];
    for (var i = 0; i < urls.length; i++) {
      if (!fileIdFromUrl_(urls[i][0])) continue;
      slips.push({ i: i, when: String(fromCell_('created_at', created[i][0]) || fromCell_('date', dates[i][0]) || '') });
    }
    // Newest first (rows lower down were added later, so they win a tie)
    slips.sort(function (a, b) { return a.when < b.when ? 1 : a.when > b.when ? -1 : b.i - a.i; });

    var cutoff = formatDate_(new Date(Date.now() - SLIP_KEEP_DAYS * 24 * 3600 * 1000), 'yyyy-MM-dd HH:mm:ss');
    var removed = 0;
    slips.forEach(function (s, rank) {
      if (rank < SLIP_KEEP_NEWEST || s.when >= cutoff) return;
      try { DriveApp.getFileById(fileIdFromUrl_(urls[s.i][0])).setTrashed(true); } catch (e) { /* already gone */ }
      urls[s.i][0] = '';
      removed++;
    });
    if (removed) urlRange.setValues(urls);
    return removed;
  });
}
