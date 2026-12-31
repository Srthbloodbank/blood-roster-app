/* ============================================================
 *  ระบบลงทะเบียนรับเสื้อผู้บริจาคโลหิต 3 ครั้ง
 *  งานธนาคารเลือด โรงพยาบาลสุราษฎร์ธานี
 *  ---------------------------------------------------------
 *  Google Apps Script  –  Code.gs
 *  v2 — รองรับ API mode สำหรับ GitHub Pages
 * ============================================================ */

/* ---------- CONFIG ---------- */
const SPREADSHEET_ID = '1gdUmm9EljXbJlgdAFxzACPY4zmbmtgutwOwLITP9js8';
const SHEET_VERIFIED = 'รายชื่อครบ';
const SHEET_NEW      = 'เพิ่มใหม่ (ต้องเช็ก)';
// รหัสผ่านเริ่มต้น — ตั้งค่าใน Script Properties > ADMIN_DEFAULT_PASSWORDS (คั่นด้วยคอมมา)
// หรือถ้าไม่ตั้ง จะใช้ค่าจาก PropertiesService
const DEFAULT_PASSWORDS = (function(){
  try {
    var val = PropertiesService.getScriptProperties().getProperty('ADMIN_DEFAULT_PASSWORDS');
    if (val) return val.split(',').map(function(s){ return s.trim(); });
  } catch(e){}
  return ['changeme'];
})();
const PROP_PWD  = 'ADMIN_PWD_HASH';
const PROP_QR   = 'QR_SECRET';
const COL = { ORDER:0, NAME:1, PHONE:2, SIZE:3, DONOR_ID:4, RECEIVED:5, LOCATION:6, CONFIRM_DATE:7, RECEIVE_DATE:8 };

/* ---------- ROUTING ---------- */
function doGet(e) {
  var p = (e && e.parameter) || {};

  // === API MODE (สำหรับ GitHub Pages / Dashboard) ===
  if (p.api === '1') {
    var result;
    switch (p.action) {
      case 'stats':    result = pub_getStats(); break;
      case 'search':   result = pub_search(p.q || ''); break;
      default:         result = { error: 'unknown action' };
    }
    var json = JSON.stringify(result), cb = p.callback;
    if (cb) return ContentService.createTextOutput(cb + '(' + json + ')').setMimeType(ContentService.MimeType.JAVASCRIPT);
    return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
  }

  // === HTML MODE (เดิม) ===
  var page = p.page || 'user';
  var file = page === 'admin' ? 'Admin' : 'Index';
  var tpl  = HtmlService.createTemplateFromFile(file);
  tpl.scriptUrl = ScriptApp.getService().getUrl();
  tpl.qrData    = p.qr || '';
  return tpl.evaluate()
    .setTitle(page === 'admin' ? 'ระบบหลังบ้าน - รับเสื้อผู้บริจาค' : 'ลงทะเบียนรับเสื้อผู้บริจาคโลหิต')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function doPost(e) {
  var body;
  try { body = JSON.parse(e.postData.contents); } catch(err) { body = {}; }
  var result;

  switch (body.action) {
    case 'register':
      result = pub_register(body.data || {});
      break;
    case 'confirmPickup':
      result = pub_confirmPickup(body.qrToken, body.location);
      break;
    case 'adm_login':
      result = adm_login(body.password);
      break;
    case 'adm_getInfo':
      result = adm_getInfo(body.token, body.qrToken);
      break;
    case 'adm_confirmReceive':
      result = adm_confirmReceive(body.token, body.qrToken);
      break;
    case 'adm_search':
      result = adm_search(body.token, body.q);
      break;
    case 'adm_stats':
      result = adm_stats(body.token);
      break;
    case 'adm_changePassword':
      result = adm_changePassword(body.token, body.newPwd);
      break;
    default:
      result = { error: 'unknown action' };
  }
  return ContentService.createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ---------- UTILITIES ---------- */
function getSheet_(name) {
  return SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(name);
}
function norm_(v) { return String(v || '').trim().replace(/\s+/g, ' '); }
function safe_(v) { v = String(v || ''); return /^[=+\-@\t\r]/.test(v) ? "'" + v : v; }

function hashPwd_(pwd) {
  var raw = norm_(pwd).toLowerCase();
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw);
  return d.map(function(b){ return ((b<0?b+256:b).toString(16)).padStart(2,'0'); }).join('');
}

function getQrSecret_() {
  var props = PropertiesService.getScriptProperties();
  var s = props.getProperty(PROP_QR);
  if (!s) { s = Utilities.getUuid(); props.setProperty(PROP_QR, s); }
  return s;
}

function makeQrToken_(sheet, row) {
  var payload = sheet + '|' + row;
  var d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, getQrSecret_() + payload);
  var sig = d.slice(0,4).map(function(b){ return ((b<0?b+256:b).toString(16)).padStart(2,'0'); }).join('');
  return Utilities.base64Encode(Utilities.newBlob(payload + '|' + sig).getBytes());
}

function readQrToken_(token) {
  try {
    var decoded = Utilities.newBlob(Utilities.base64Decode(token)).getDataAsString();
    var p = decoded.split('|');
    if (p.length < 3) return null;
    var sheet = p[0], row = parseInt(p[1]), sig = p[2];
    var payload = sheet + '|' + row;
    var d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, getQrSecret_() + payload);
    var expected = d.slice(0,4).map(function(b){ return ((b<0?b+256:b).toString(16)).padStart(2,'0'); }).join('');
    if (sig !== expected) return null;
    return { sheetName: sheet, rowIndex: row };
  } catch(e) { return null; }
}

function fmtDate_(d) {
  if (!d) return '';
  try { return Utilities.formatDate(new Date(d), 'Asia/Bangkok', 'dd/MM/yyyy'); } catch(e) { return ''; }
}
function fmtDateTime_(d) {
  if (!d) return '';
  try { return Utilities.formatDate(new Date(d), 'Asia/Bangkok', 'dd/MM/yyyy HH:mm'); } catch(e) { return ''; }
}
function maskPhone_(p) {
  p = norm_(p);
  if (p.length <= 4) return p;
  return p.substring(0,3) + p.substring(3, p.length-2).replace(/./g,'*') + p.substring(p.length-2);
}

/* ---------- SETUP (run once) ---------- */
function setupSheet() {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var headers = ['ลำดับ','ชื่อ-นามสกุล','เบอร์โทร','ไซส์','Donor ID','รับเสื้อแล้ว','สถานที่รับ','วันที่ยืนยัน','วันที่รับเสื้อ'];
  [SHEET_VERIFIED, SHEET_NEW].forEach(function(name) {
    var sh = ss.getSheetByName(name);
    if (!sh) { sh = ss.insertSheet(name, 0); }
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    var headerRange = sh.getRange(1, 1, 1, headers.length);
    headerRange.setFontWeight('bold').setBackground('#008080').setFontColor('#ffffff');
    sh.setFrozenRows(1);
    sh.setColumnWidth(1, 60);
    sh.setColumnWidth(2, 200);
    sh.setColumnWidth(3, 120);
    sh.setColumnWidth(4, 60);
    sh.setColumnWidth(5, 120);
    sh.setColumnWidth(6, 100);
    sh.setColumnWidth(7, 150);
    sh.setColumnWidth(8, 120);
    sh.setColumnWidth(9, 120);
  });
  Logger.log('setupSheet done');
}
function setupHeaders() { setupSheet(); }

/* ============================================================
 *  PUBLIC API
 * ============================================================ */
function pub_getStats() {
  var total = 0, received = 0, confirmed = 0;
  [SHEET_VERIFIED, SHEET_NEW].forEach(function(name) {
    var sh = getSheet_(name);
    if (!sh || sh.getLastRow() < 2) return;
    var data = sh.getRange(2, 1, sh.getLastRow()-1, 9).getValues();
    data.forEach(function(r) {
      if (!norm_(r[COL.NAME])) return;
      total++;
      if (norm_(r[COL.RECEIVED]) === 'รับแล้ว') received++;
      else if (norm_(r[COL.LOCATION])) confirmed++;
    });
  });
  return { total: total, received: received, confirmed: confirmed, remaining: total - received };
}

function pub_search(query) {
  query = norm_(query);
  if (!query || query.length < 2) return { error: 'กรุณาใส่อย่างน้อย 2 ตัวอักษร' };

  var now = new Date();
  var openDate = new Date(2027, 0, 1, 0, 0, 0); // Jan 1, 2027 (พ.ศ. 2570)
  if (now < openDate) return { error: 'เปิดให้ตรวจสอบรายชื่อตั้งแต่ มกราคม 2570 เป็นต้นไป' };

  var results = [], q = query.toLowerCase();
  var url = ScriptApp.getService().getUrl();
  [SHEET_VERIFIED, SHEET_NEW].forEach(function(sheetName) {
    var sh = getSheet_(sheetName);
    if (!sh || sh.getLastRow() < 2) return;
    var data = sh.getRange(2, 1, sh.getLastRow()-1, 9).getValues();
    for (var i = 0; i < data.length; i++) {
      var name = norm_(data[i][COL.NAME]);
      if (!name) continue;
      var phone = norm_(data[i][COL.PHONE]), did = norm_(data[i][COL.DONOR_ID]);
      if (name.toLowerCase().indexOf(q)>=0 || phone.indexOf(q)>=0 || did.toLowerCase().indexOf(q)>=0) {
        var rowIdx = i + 2;
        var token = makeQrToken_(sheetName, rowIdx);
        results.push({
          name: name,
          phone: maskPhone_(phone),
          size: norm_(data[i][COL.SIZE]),
          donorId: norm_(data[i][COL.DONOR_ID]),
          received: norm_(data[i][COL.RECEIVED]) === 'รับแล้ว',
          pickupLocation: norm_(data[i][COL.LOCATION]),
          confirmDate: fmtDate_(data[i][COL.CONFIRM_DATE]),
          receiveDate: fmtDate_(data[i][COL.RECEIVE_DATE]),
          qrToken: token,
          qrUrl: url + '?page=admin&qr=' + encodeURIComponent(token),
          _sheet: sheetName,
          _row: rowIdx
        });
      }
    }
  });
  return { results: results };
}

function pub_confirmPickup(qrToken, location) {
  if (!location || !location.trim()) return { error: 'กรุณาระบุสถานที่รับเสื้อ' };
  var info = readQrToken_(qrToken);
  if (!info) return { error: 'ข้อมูลไม่ถูกต้อง' };

  var sh = getSheet_(info.sheetName);
  if (!sh) return { error: 'ไม่พบข้อมูล' };
  var row = sh.getRange(info.rowIndex, 1, 1, 9).getValues()[0];
  if (norm_(row[COL.RECEIVED]) === 'รับแล้ว') return { error: 'ท่านรับเสื้อไปแล้ว' };

  sh.getRange(info.rowIndex, COL.LOCATION + 1).setValue(safe_(location.trim()));
  sh.getRange(info.rowIndex, COL.CONFIRM_DATE + 1).setValue(new Date());
  SpreadsheetApp.flush();
  return { success: true };
}

function pub_register(data) {
  if (!data.name || !data.phone) return { error: 'กรุณากรอกชื่อ-นามสกุลและเบอร์โทร' };
  if (!data.size) return { error: 'กรุณาเลือกไซส์เสื้อ' };

  var now = new Date();
  var deadline = new Date(2026, 11, 31, 23, 59, 59);
  if (now > deadline) return { error: 'หมดเขตลงทะเบียนแล้ว (31 ธันวาคม 2569)' };

  var nameNorm = norm_(data.name).toLowerCase();
  var sheets = [SHEET_VERIFIED, SHEET_NEW];
  for (var s = 0; s < sheets.length; s++) {
    var sh = getSheet_(sheets[s]);
    if (!sh || sh.getLastRow() < 2) continue;
    var existing = sh.getRange(2, 1, sh.getLastRow()-1, 5).getValues();
    for (var i = 0; i < existing.length; i++) {
      if (norm_(existing[i][COL.NAME]).toLowerCase() === nameNorm) {
        return { error: sheets[s] === SHEET_VERIFIED
          ? 'ชื่อนี้มีในรายชื่อที่ตรวจสอบแล้ว กรุณาค้นหาชื่อของท่าน'
          : 'ชื่อนี้ลงทะเบียนไปแล้ว' };
      }
    }
  }

  var sh = getSheet_(SHEET_NEW);
  if (!sh) return { error: 'ระบบขัดข้อง กรุณาลองใหม่' };
  var nextOrder = sh.getLastRow();

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    sh.appendRow([
      nextOrder,
      safe_(norm_(data.name)),
      safe_(norm_(data.phone)),
      safe_(norm_(data.size)),
      safe_(norm_(data.donorId || '')),
      '',
      safe_(norm_(data.pickupLocation || '')),
      new Date(),
      ''
    ]);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return { success: true, name: norm_(data.name), phone: norm_(data.phone), donorId: norm_(data.donorId || '') };
}

/* ============================================================
 *  ADMIN API
 * ============================================================ */
function adm_login(password) {
  var props = PropertiesService.getScriptProperties();
  var hashed = hashPwd_(password);
  var stored = props.getProperty(PROP_PWD);
  if (stored && hashed === stored) { /* pass */ }
  else if (DEFAULT_PASSWORDS.some(function(p){ return hashPwd_(p) === hashed; })) { /* pass */ }
  else { return { error: 'รหัสผ่านไม่ถูกต้อง' }; }

  var token = Utilities.getUuid();
  CacheService.getScriptCache().put('adm_' + token, '1', 21600);
  return { success: true, token: token };
}

function adm_check_(token) {
  return CacheService.getScriptCache().get('adm_' + token) === '1';
}

function adm_getInfo(token, qrToken) {
  if (!adm_check_(token)) return { error: 'กรุณาเข้าสู่ระบบ' };
  var info = readQrToken_(qrToken);
  if (!info) return { error: 'QR Code ไม่ถูกต้องหรือหมดอายุ' };

  var sh = getSheet_(info.sheetName);
  if (!sh) return { error: 'ไม่พบข้อมูล' };
  var r = sh.getRange(info.rowIndex, 1, 1, 9).getValues()[0];
  return {
    name: norm_(r[COL.NAME]),
    phone: norm_(r[COL.PHONE]),
    size: norm_(r[COL.SIZE]),
    donorId: norm_(r[COL.DONOR_ID]),
    received: norm_(r[COL.RECEIVED]) === 'รับแล้ว',
    receiveDate: fmtDateTime_(r[COL.RECEIVE_DATE]),
    pickupLocation: norm_(r[COL.LOCATION]),
    sheetName: info.sheetName,
    rowIndex: info.rowIndex,
    qrToken: qrToken
  };
}

function adm_confirmReceive(token, qrToken) {
  if (!adm_check_(token)) return { error: 'กรุณาเข้าสู่ระบบ' };
  var info = readQrToken_(qrToken);
  if (!info) return { error: 'QR Code ไม่ถูกต้อง' };

  var sh = getSheet_(info.sheetName);
  if (!sh) return { error: 'ไม่พบข้อมูล' };
  var r = sh.getRange(info.rowIndex, 1, 1, 9).getValues()[0];
  var name = norm_(r[COL.NAME]);
  if (!name) return { error: 'ไม่พบข้อมูลในแถวนี้' };
  if (norm_(r[COL.RECEIVED]) === 'รับแล้ว') {
    return { error: 'รับเสื้อไปแล้วเมื่อ ' + fmtDateTime_(r[COL.RECEIVE_DATE]) };
  }

  sh.getRange(info.rowIndex, COL.RECEIVED + 1).setValue('รับแล้ว');
  sh.getRange(info.rowIndex, COL.RECEIVE_DATE + 1).setValue(new Date());
  SpreadsheetApp.flush();
  return { success: true, name: name, size: norm_(r[COL.SIZE]) };
}

function adm_search(token, query) {
  if (!adm_check_(token)) return { error: 'กรุณาเข้าสู่ระบบ' };
  query = norm_(query);
  if (!query || query.length < 2) return { error: 'ใส่คำค้นหาอย่างน้อย 2 ตัวอักษร' };

  var results = [], q = query.toLowerCase();
  [SHEET_VERIFIED, SHEET_NEW].forEach(function(sn) {
    var sh = getSheet_(sn);
    if (!sh || sh.getLastRow() < 2) return;
    var data = sh.getRange(2, 1, sh.getLastRow()-1, 9).getValues();
    for (var i = 0; i < data.length; i++) {
      var name = norm_(data[i][COL.NAME]);
      if (!name) continue;
      var phone = norm_(data[i][COL.PHONE]), did = norm_(data[i][COL.DONOR_ID]);
      if (name.toLowerCase().indexOf(q)>=0 || phone.indexOf(q)>=0 || did.toLowerCase().indexOf(q)>=0) {
        var ri = i + 2;
        results.push({
          name:name, phone:phone, size:norm_(data[i][COL.SIZE]), donorId:did,
          received: norm_(data[i][COL.RECEIVED])==='รับแล้ว',
          pickupLocation: norm_(data[i][COL.LOCATION]),
          receiveDate: fmtDateTime_(data[i][COL.RECEIVE_DATE]),
          qrToken: makeQrToken_(sn, ri),
          sheetName:sn, rowIndex:ri
        });
      }
    }
  });
  return { results: results };
}

function adm_stats(token) {
  if (!adm_check_(token)) return { error: 'กรุณาเข้าสู่ระบบ' };
  var total=0, received=0, confirmed=0, sizeMap={}, locMap={};
  [SHEET_VERIFIED, SHEET_NEW].forEach(function(sn) {
    var sh = getSheet_(sn);
    if (!sh || sh.getLastRow() < 2) return;
    var data = sh.getRange(2, 1, sh.getLastRow()-1, 9).getValues();
    data.forEach(function(r) {
      if (!norm_(r[COL.NAME])) return;
      total++;
      var sz = norm_(r[COL.SIZE]) || '?';
      sizeMap[sz] = (sizeMap[sz]||0) + 1;
      if (norm_(r[COL.RECEIVED])==='รับแล้ว') { received++; }
      else if (norm_(r[COL.LOCATION])) {
        confirmed++;
        var loc = norm_(r[COL.LOCATION]);
        locMap[loc] = (locMap[loc]||0) + 1;
      }
    });
  });
  return { total:total, received:received, confirmed:confirmed, remaining:total-received, sizeMap:sizeMap, locMap:locMap };
}

function adm_changePassword(token, newPwd) {
  if (!adm_check_(token)) return { error: 'กรุณาเข้าสู่ระบบ' };
  if (!newPwd || newPwd.trim().length < 4) return { error: 'รหัสผ่านต้องมีอย่างน้อย 4 ตัวอักษร' };
  PropertiesService.getScriptProperties().setProperty(PROP_PWD, hashPwd_(newPwd));
  return { success: true };
}
