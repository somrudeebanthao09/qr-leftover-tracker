/**
 * Google Apps Script Backend for QR Leftover & Blank QR Database
 * Spreadsheet ID: 1OrpkqaXSRyoD5S50OiKZu7GcnA2ZxvfNy2Fowlaj9os
 *
 * วิธีติดตั้ง (Deploy):
 * 1. เปิด Google Sheet -> เมนู Extensions (ส่วนขยาย) -> Apps Script
 * 2. ลบโค้ดเดิมออก แล้ววางโค้ดนี้ทั้งหมดลงไป -> กด Save
 * 3. กด Deploy (ทำให้ใช้งานได้) -> New deployment (การทำให้ใช้งานได้รายการใหม่)
 * 4. เลือก Type: Web app
 * 5. Execute as: Me (ฉัน) | Who has access: Anyone (ทุกคน)
 * 6. กด Deploy แล้วคัดลอก Web app URL ไปวางในหน้า "ตั้งค่า Google Sheet" ของเว็บแอป
 */

const SPREADSHEET_ID = '1OrpkqaXSRyoD5S50OiKZu7GcnA2ZxvfNy2Fowlaj9os';
const SHEET_BLANKS = 'Blank_QRs';
const SHEET_LOGS = 'Scan_Logs';
const SHEET_CONFIG = 'Config';
const SHEET_OPERATORS = 'Operators';

function getDb_() {
  return SpreadsheetApp.openById(SPREADSHEET_ID);
}

function jsonResponse_(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) ? e.parameter.action : 'ping';
  try {
    if (action === 'ping') {
      const ss = getDb_();
      return jsonResponse_({
        ok: true,
        spreadsheetName: ss.getName(),
        spreadsheetId: SPREADSHEET_ID,
        timestamp: new Date().toISOString()
      });
    }
    if (action === 'lookup') {
      return jsonResponse_(handleLookup_(e.parameter.blankId || ''));
    }
    if (action === 'history') {
      return jsonResponse_(handleGetHistory_());
    }
    if (action === 'operators') {
      return jsonResponse_(handleGetOperators_());
    }
    return jsonResponse_({ ok: false, error: 'Unknown GET action: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);
    const action = body.action || '';

    if (action === 'registerBlankQRs') {
      return jsonResponse_(handleRegisterBlanks_(body));
    }
    if (action === 'bindBlankQR') {
      return jsonResponse_(handleBindBlankQR_(body));
    }
    if (action === 'lookupBlankQR') {
      return jsonResponse_(handleLookup_(body.blankId || ''));
    }
    if (action === 'getHistory') {
      return jsonResponse_(handleGetHistory_());
    }
    if (action === 'getOperators') {
      return jsonResponse_(handleGetOperators_());
    }
    if (action === 'addOperator') {
      return jsonResponse_(handleAddOperator_(body));
    }
    return jsonResponse_({ ok: false, error: 'Unknown POST action: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err) });
  }
}

function getNextUniqueSeq_(ss) {
  const cfgSheet = ss.getSheetByName(SHEET_CONFIG);
  const data = cfgSheet.getDataRange().getValues();
  let seqRow = -1;
  let currentSeq = 0;

  for (let i = 1; i < data.length; i++) {
    const k = String(data[i][0]).trim();
    if (k === 'Last_Unique_Seq') {
      seqRow = i + 1;
      currentSeq = Number(data[i][1]) || 0;
      break;
    }
  }

  const nextSeq = currentSeq + 1;
  if (seqRow > 0) {
    cfgSheet.getRange(seqRow, 2).setValue(nextSeq);
  } else {
    cfgSheet.appendRow(['Last_Unique_Seq', nextSeq]);
  }

  return String(nextSeq).padStart(4, '0');
}

function rowToBlankRecord_(row) {
  return {
    blankId: String(row[0] || ''),
    status: String(row[1] || ''),
    createdAt: row[2] ? String(row[2]) : '',
    boundAt: row[3] ? String(row[3]) : '',
    newQrString: String(row[4] || ''),
    mat: String(row[5] || ''),
    lot: String(row[6] || ''),
    newQty: row[7] !== '' && row[7] !== undefined ? Number(row[7]) : '',
    newUnique: String(row[8] || ''),
    originalQr: String(row[9] || ''),
    originalQty: row[10] !== '' && row[10] !== undefined ? Number(row[10]) : '',
    note: String(row[11] || '')
  };
}

function handleRegisterBlanks_(body) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const items = Array.isArray(body.items) ? body.items : [];
    if (items.length === 0) {
      return { ok: false, error: 'No items provided' };
    }
    const ss = getDb_();
    const sheet = ss.getSheetByName(SHEET_BLANKS);
    const existingData = sheet.getDataRange().getValues();
    const existingIds = new Set();
    for (let i = 1; i < existingData.length; i++) {
      existingIds.add(String(existingData[i][0]).trim());
    }

    const nowIso = new Date().toISOString();
    const rowsToAdd = [];
    for (let i = 0; i < items.length; i++) {
      const id = String(items[i].blankId || '').trim();
      if (!id || existingIds.has(id)) continue;
      existingIds.add(id);
      rowsToAdd.push([
        id,
        'AVAILABLE',
        items[i].createdAt || nowIso,
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        items[i].note || ''
      ]);
    }

    if (rowsToAdd.length > 0) {
      const startRow = sheet.getLastRow() + 1;
      sheet.getRange(startRow, 1, rowsToAdd.length, 12).setValues(rowsToAdd);
      SpreadsheetApp.flush();
    }

    return { ok: true, added: rowsToAdd.length };
  } finally {
    lock.releaseLock();
  }
}

function handleLookup_(blankId) {
  const id = String(blankId || '').trim();
  if (!id) {
    return { ok: false, error: 'Missing blankId' };
  }
  const ss = getDb_();
  const sheet = ss.getSheetByName(SHEET_BLANKS);
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]).trim() === id) {
      return { ok: true, found: true, record: rowToBlankRecord_(data[i]) };
    }
  }
  return { ok: true, found: false, record: null };
}

function handleBindBlankQR_(body) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const blankId = String(body.blankId || '').trim();
    const originalQr = String(body.originalQr || '').trim();
    const mat = String(body.mat || '').trim();
    const lot = String(body.lot || '').trim();
    const originalQty = body.originalQty !== undefined ? body.originalQty : '';
    const originalUnique = String(body.originalUnique || '').trim();
    const newQty = Number(body.newQty);
    const operator = String(body.operator || 'Operator').trim();
    const note = String(body.note || '').trim();

    if (!blankId || !mat || !lot || isNaN(newQty) || newQty <= 0) {
      return { ok: false, error: 'Invalid input data' };
    }

    const ss = getDb_();
    const blankSheet = ss.getSheetByName(SHEET_BLANKS);
    const logSheet = ss.getSheetByName(SHEET_LOGS);
    const data = blankSheet.getDataRange().getValues();

    let foundRow = -1;
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0]).trim() === blankId) {
        foundRow = i + 1;
        if (String(data[i][1]).trim() === 'USED' && !body.allowOverwrite) {
          return {
            ok: false,
            error: 'ALREADY_USED',
            existing: rowToBlankRecord_(data[i])
          };
        }
        break;
      }
    }

    const nowIso = new Date().toISOString();
    const newUnique = getNextUniqueSeq_(ss);
    const newQrString = mat + '*' + lot + '*' + newQty + '*' + newUnique;

    const updatedRow = [
      blankId,
      'USED',
      foundRow > 0 ? (data[foundRow - 1][2] || nowIso) : nowIso,
      nowIso,
      newQrString,
      mat,
      lot,
      newQty,
      "'" + newUnique,
      originalQr,
      originalQty,
      note
    ];

    if (foundRow > 0) {
      blankSheet.getRange(foundRow, 1, 1, 12).setValues([updatedRow]);
    } else {
      blankSheet.appendRow(updatedRow);
    }

    logSheet.appendRow([
      nowIso,
      blankId,
      originalQr,
      mat,
      lot,
      originalQty,
      originalUnique,
      newQty,
      newUnique,
      newQrString,
      operator
    ]);

    SpreadsheetApp.flush();

    return {
      ok: true,
      record: rowToBlankRecord_(updatedRow)
    };
  } finally {
    lock.releaseLock();
  }
}

function handleGetHistory_() {
  const ss = getDb_();
  const sheet = ss.getSheetByName(SHEET_BLANKS);
  const data = sheet.getDataRange().getValues();
  const records = [];
  let availableCount = 0;
  let usedCount = 0;

  for (let i = data.length - 1; i >= 1; i--) {
    const rec = rowToBlankRecord_(data[i]);
    if (rec.status === 'AVAILABLE') availableCount++;
    if (rec.status === 'USED') usedCount++;
    records.push(rec);
  }

  return {
    ok: true,
    summary: {
      total: records.length,
      available: availableCount,
      used: usedCount
    },
    records: records.slice(0, 300)
  };
}

function handleGetOperators_() {
  const ss = getDb_();
  let sheet = ss.getSheetByName(SHEET_OPERATORS);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_OPERATORS);
    sheet.appendRow(['Name', 'Created_At']);
    sheet.appendRow(['ภาคภูมิ', new Date().toISOString()]);
    sheet.appendRow(['อรรถพร', new Date().toISOString()]);
  }
  const data = sheet.getDataRange().getValues();
  const operators = [];
  for (let i = 1; i < data.length; i++) {
    const name = String(data[i][0] || '').trim();
    if (name && operators.indexOf(name) === -1) {
      operators.push(name);
    }
  }
  return { ok: true, operators: operators };
}

function handleAddOperator_(body) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const name = String(body.name || '').trim();
    if (!name) {
      return { ok: false, error: 'กรุณาระบุชื่อผู้บันทึก' };
    }
    const ss = getDb_();
    let sheet = ss.getSheetByName(SHEET_OPERATORS);
    if (!sheet) {
      sheet = ss.insertSheet(SHEET_OPERATORS);
      sheet.appendRow(['Name', 'Created_At']);
    }
    const data = sheet.getDataRange().getValues();
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][0] || '').trim().toLowerCase() === name.toLowerCase()) {
        return handleGetOperators_();
      }
    }
    sheet.appendRow([name, new Date().toISOString()]);
    return handleGetOperators_();
  } finally {
    lock.releaseLock();
  }
}
