// QR Leftover & Blank QR Tracker Application
const DEFAULT_GAS_URL = 'https://script.google.com/macros/s/AKfycbwm2HCzpnqJl2LfHjXPD0CtQV_o7oJsNNzOT_Xp0EKU7bTB-OvZdSnoemTlMWUDF3VG/exec';
const APP_BASE_URL = 'https://somrudeebanthao09.github.io/qr-leftover-tracker/';

function extractBlankId(raw) {
  const val = String(raw || '').trim();
  if (!val) return '';
  try {
    if (val.startsWith('http://') || val.startsWith('https://')) {
      const u = new URL(val);
      const id = u.searchParams.get('id');
      if (id) return id.trim();
    }
  } catch {}
  return val;
}

const STORAGE_KEYS = {
  GAS_URL: 'qr_leftover_gas_url',
  LOCAL_BLANKS: 'qr_leftover_local_blanks',
  LOCAL_SEQ: 'qr_leftover_local_seq',
  LOCAL_BLANK_SEQ: 'qr_leftover_local_blank_seq',
  LOCAL_OPERATORS: 'qr_leftover_local_operators'
};

let html5QrScanner = null;
let activeScannerTarget = null;
let cachedHistory = [];
let pendingAdminTab = null;

const ADMIN_PASS = '12345';
const ADMIN_SESSION_KEY = 'qr_leftover_admin_unlocked';

// ---------- Initialization ----------
document.addEventListener('DOMContentLoaded', () => {
  initTabs();
  initBindEvents();
  initGenerateEvents();
  initLookupEvents();
  initSettingsEvents();
  updateConnectionBadge();
  loadOperators();
  refreshHistory();
  handleInitialUrlParam();
});

async function handleInitialUrlParam() {
  const params = new URLSearchParams(window.location.search);
  const qrId = extractBlankId(params.get('id') || '');
  if (!qrId) return;

  try {
    const res = await apiPost({ action: 'lookupBlankQR', blankId: qrId });
    if (res.found && res.record && res.record.status === 'USED') {
      switchTab('lookup');
      document.getElementById('inputLookupBlank').value = qrId;
      await lookupBlank();
    } else {
      switchTab('bind');
      document.getElementById('inputBlankId').value = qrId;
      await checkBlankStatus();
      document.getElementById('inputOriginalQr').focus();
    }
  } catch (err) {
    console.error('handleInitialUrlParam error:', err);
  }
}

function initTabs() {
  const buttons = document.querySelectorAll('.tab-btn');
  buttons.forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  document.getElementById('btnConnectionStatus').addEventListener('click', () => {
    switchTab('settings');
  });

  // Admin modal events
  document.getElementById('btnSubmitAdmin').addEventListener('click', verifyAdminPassword);
  document.getElementById('inputAdminPassword').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      verifyAdminPassword();
    }
  });
  document.getElementById('btnCloseAdminModal').addEventListener('click', closeAdminModal);
  document.getElementById('btnCancelAdmin').addEventListener('click', closeAdminModal);
}

function isAdminUnlocked() {
  return sessionStorage.getItem(ADMIN_SESSION_KEY) === '1';
}

function openAdminModal(targetTab) {
  pendingAdminTab = targetTab;
  document.getElementById('inputAdminPassword').value = '';
  document.getElementById('adminError').classList.add('hidden');
  document.getElementById('adminModal').classList.remove('hidden');
  setTimeout(() => document.getElementById('inputAdminPassword').focus(), 50);
}

function closeAdminModal() {
  pendingAdminTab = null;
  document.getElementById('adminModal').classList.add('hidden');
}

function verifyAdminPassword() {
  const pw = document.getElementById('inputAdminPassword').value;
  const err = document.getElementById('adminError');
  if (pw === ADMIN_PASS) {
    sessionStorage.setItem(ADMIN_SESSION_KEY, '1');
    const target = pendingAdminTab;
    closeAdminModal();
    if (target) switchTab(target);
  } else {
    err.classList.remove('hidden');
    document.getElementById('inputAdminPassword').value = '';
    document.getElementById('inputAdminPassword').focus();
  }
}

function switchTab(tabName) {
  if ((tabName === 'generate' || tabName === 'settings') && !isAdminUnlocked()) {
    openAdminModal(tabName);
    return;
  }
  document.querySelectorAll('.tab-btn').forEach(b => {
    const active = b.dataset.tab === tabName;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-panel').forEach(p => {
    p.classList.toggle('active', p.id === `tab-${tabName}`);
  });
  if (tabName === 'lookup') {
    refreshHistory();
  }
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

// ---------- Data Layer (GAS Web App + LocalStorage Fallback) ----------
function getGasUrl() {
  const saved = (localStorage.getItem(STORAGE_KEYS.GAS_URL) || '').trim();
  return saved || DEFAULT_GAS_URL;
}

function updateConnectionBadge() {
  const pill = document.getElementById('btnConnectionStatus');
  const txt = document.getElementById('statusText');
  const url = getGasUrl();
  if (url) {
    pill.classList.remove('status-local');
    pill.classList.add('status-online');
    txt.textContent = 'Google Sheet: เชื่อมต่อแล้ว';
  } else {
    pill.classList.remove('status-online');
    pill.classList.add('status-local');
    txt.textContent = 'โหมดทดสอบในเครื่อง (Local)';
  }
}

async function apiPost(payload) {
  const url = getGasUrl();
  if (!url) {
    return localApi(payload);
  }
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function getLocalBlanks() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.LOCAL_BLANKS) || '[]');
  } catch {
    return [];
  }
}

function saveLocalBlanks(list) {
  localStorage.setItem(STORAGE_KEYS.LOCAL_BLANKS, JSON.stringify(list));
}

function nextLocalUniqueSeq() {
  const cur = Number(localStorage.getItem(STORAGE_KEYS.LOCAL_SEQ) || '0') + 1;
  localStorage.setItem(STORAGE_KEYS.LOCAL_SEQ, String(cur));
  return String(cur).padStart(4, '0');
}

function localApi(payload) {
  const blanks = getLocalBlanks();
  const nowIso = new Date().toISOString();

  if (payload.action === 'registerBlankQRs') {
    const existing = new Set(blanks.map(b => b.blankId));
    let added = 0;
    for (const item of (payload.items || [])) {
      if (!item.blankId || existing.has(item.blankId)) continue;
      existing.add(item.blankId);
      blanks.push({
        blankId: item.blankId,
        status: 'AVAILABLE',
        createdAt: item.createdAt || nowIso,
        boundAt: '',
        newQrString: '',
        mat: '',
        lot: '',
        newQty: '',
        newUnique: '',
        originalQr: '',
        originalQty: '',
        note: item.note || ''
      });
      added++;
    }
    saveLocalBlanks(blanks);
    return { ok: true, added };
  }

  if (payload.action === 'lookupBlankQR') {
    const rec = blanks.find(b => b.blankId === payload.blankId);
    return { ok: true, found: Boolean(rec), record: rec || null };
  }

  if (payload.action === 'bindBlankQR') {
    const idx = blanks.findIndex(b => b.blankId === payload.blankId);
    if (idx >= 0 && blanks[idx].status === 'USED' && !payload.allowOverwrite) {
      return { ok: false, error: 'ALREADY_USED', existing: blanks[idx] };
    }
    const newUnique = nextLocalUniqueSeq();
    const newQrString = `${payload.mat}*${payload.lot}*${payload.newQty}*${newUnique}`;
    const record = {
      blankId: payload.blankId,
      status: 'USED',
      createdAt: idx >= 0 ? blanks[idx].createdAt : nowIso,
      boundAt: nowIso,
      newQrString,
      mat: payload.mat,
      lot: payload.lot,
      newQty: Number(payload.newQty),
      newUnique,
      originalQr: payload.originalQr,
      originalQty: payload.originalQty,
      note: payload.note || ''
    };
    if (idx >= 0) {
      blanks[idx] = record;
    } else {
      blanks.push(record);
    }
    saveLocalBlanks(blanks);
    return { ok: true, record };
  }

  if (payload.action === 'getHistory') {
    const reversed = [...blanks].reverse();
    return {
      ok: true,
      summary: {
        total: reversed.length,
        available: reversed.filter(r => r.status === 'AVAILABLE').length,
        used: reversed.filter(r => r.status === 'USED').length
      },
      records: reversed
    };
  }

  if (payload.action === 'getOperators') {
    return { ok: true, operators: getLocalOperators() };
  }

  if (payload.action === 'addOperator') {
    const name = String(payload.name || '').trim();
    if (!name) return { ok: false, error: 'กรุณาระบุชื่อผู้บันทึก' };
    const ops = getLocalOperators();
    if (!ops.some(o => o.toLowerCase() === name.toLowerCase())) {
      ops.push(name);
      localStorage.setItem(STORAGE_KEYS.LOCAL_OPERATORS, JSON.stringify(ops));
    }
    return { ok: true, operators: ops };
  }

  return { ok: false, error: 'Unknown local action' };
}

function getLocalOperators() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.LOCAL_OPERATORS) || 'null');
    if (Array.isArray(saved) && saved.length > 0) return saved;
  } catch {}
  const defaults = ['ภาคภูมิ', 'อรรถพร'];
  localStorage.setItem(STORAGE_KEYS.LOCAL_OPERATORS, JSON.stringify(defaults));
  return defaults;
}

// ---------- Tab 1: Scan & Bind ----------
function parseOriginalQr(raw) {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  const parts = trimmed.split('*');
  if (parts.length < 4) return { valid: false, error: 'รูปแบบ QR เดิมต้องคั่นด้วย * 4 ส่วน: Mat*Lot*จำนวน*รันเลขไม่ซ้ำ' };
  const [mat, lot, origQty, origUnique] = parts.map(p => p.trim());
  if (!mat || !lot || !origQty || !origUnique) {
    return { valid: false, error: 'ข้อมูลบางส่วนใน QR เดิมว่างเปล่า กรุณาตรวจสอบ' };
  }
  return { valid: true, raw: trimmed, mat, lot, origQty, origUnique };
}

function initBindEvents() {
  const inputBlank = document.getElementById('inputBlankId');
  const inputOrig = document.getElementById('inputOriginalQr');
  const inputNewQty = document.getElementById('inputNewQty');

  inputBlank.addEventListener('change', checkBlankStatus);
  inputBlank.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      checkBlankStatus();
      inputOrig.focus();
    }
  });

  inputOrig.addEventListener('input', updateOriginalPreview);
  inputOrig.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      updateOriginalPreview();
      inputNewQty.focus();
    }
  });

  inputNewQty.addEventListener('input', updateNewQrPreview);

  document.getElementById('btnFillSampleOriginal').addEventListener('click', () => {
    inputOrig.value = 'MAT-1024*LOT2612A*500*0123';
    updateOriginalPreview();
    inputNewQty.focus();
  });

  document.getElementById('btnPickLatestBlank').addEventListener('click', async () => {
    try {
      const res = await apiPost({ action: 'getHistory' });
      const avail = (res.records || []).find(r => r.status === 'AVAILABLE');
      if (avail) {
        inputBlank.value = avail.blankId;
        checkBlankStatus();
      } else {
        showToast('ยังไม่มี QR เปล่าที่พร้อมใช้ กรุณาสร้างในแท็บที่ 2 ก่อน');
      }
    } catch (err) {
      showToast('ดึงข้อมูลไม่สำเร็จ: ' + err.message);
    }
  });

  document.getElementById('btnBindSubmit').addEventListener('click', () => submitBind(false));
  document.getElementById('btnResetBind').addEventListener('click', resetBindForm);
  document.getElementById('btnNextScan').addEventListener('click', resetBindForm);

  document.getElementById('btnCopyResult').addEventListener('click', () => {
    const txt = document.getElementById('resNewQrString').textContent;
    navigator.clipboard.writeText(txt).then(() => showToast('คัดลอกรหัส QR ใหม่แล้ว'));
  });

  // Operator dropdown & add new name
  document.getElementById('btnToggleAddOperator').addEventListener('click', () => {
    const box = document.getElementById('addOperatorBox');
    box.classList.toggle('hidden');
    if (!box.classList.contains('hidden')) {
      document.getElementById('inputNewOperatorName').focus();
    }
  });
  document.getElementById('btnCancelNewOperator').addEventListener('click', () => {
    document.getElementById('addOperatorBox').classList.add('hidden');
    document.getElementById('inputNewOperatorName').value = '';
  });
  document.getElementById('btnSaveNewOperator').addEventListener('click', addNewOperator);
  document.getElementById('inputNewOperatorName').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addNewOperator();
    }
  });
}

async function loadOperators(selectName = '') {
  const sel = document.getElementById('inputOperator');
  const prev = selectName || sel.value;
  try {
    const res = await apiPost({ action: 'getOperators' });
    const list = (res && res.ok && Array.isArray(res.operators)) ? res.operators : ['ภาคภูมิ', 'อรรถพร'];
    sel.innerHTML = '<option value="">-- เลือกผู้บันทึก --</option>' +
      list.map(name => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join('');
    if (prev && list.includes(prev)) {
      sel.value = prev;
    }
  } catch (err) {
    console.error('loadOperators error:', err);
  }
}

async function addNewOperator() {
  const input = document.getElementById('inputNewOperatorName');
  const name = input.value.trim();
  if (!name) {
    showToast('กรุณากรอกชื่อผู้บันทึก');
    input.focus();
    return;
  }
  const btn = document.getElementById('btnSaveNewOperator');
  btn.disabled = true;
  try {
    const res = await apiPost({ action: 'addOperator', name });
    if (!res.ok) {
      showToast('เพิ่มชื่อไม่สำเร็จ: ' + (res.error || ''));
      return;
    }
    await loadOperators(name);
    input.value = '';
    document.getElementById('addOperatorBox').classList.add('hidden');
    showToast(`เพิ่มผู้บันทึก "${name}" เรียบร้อยแล้ว`);
  } catch (err) {
    showToast('เพิ่มชื่อไม่สำเร็จ: ' + err.message);
  } finally {
    btn.disabled = false;
  }
}

async function checkBlankStatus() {
  const inputEl = document.getElementById('inputBlankId');
  const blankId = extractBlankId(inputEl.value);
  if (blankId && inputEl.value.trim() !== blankId) inputEl.value = blankId;
  const badge = document.getElementById('blankStateBadge');
  const warn = document.getElementById('blankWarning');
  badge.textContent = '';
  badge.className = 'mini-badge';
  warn.classList.add('hidden');

  if (!blankId) return;

  try {
    const res = await apiPost({ action: 'lookupBlankQR', blankId });
    if (res.found && res.record) {
      if (res.record.status === 'USED') {
        badge.textContent = 'ใช้งานแล้ว (USED)';
        badge.classList.add('badge-danger');
        warn.innerHTML = `<strong>คำเตือน:</strong> QR เปล่านี้ถูกผูกข้อมูลไปแล้วกับ <code>${escapeHtml(res.record.newQrString)}</code>`;
        warn.classList.remove('hidden');
      } else {
        badge.textContent = 'พร้อมใช้งาน (AVAILABLE)';
        badge.classList.add('badge-success');
      }
    } else {
      badge.textContent = 'รหัสใหม่ (Ad-hoc)';
      badge.classList.add('badge-info');
    }
  } catch (err) {
    console.error(err);
  }
}

function updateOriginalPreview() {
  const raw = document.getElementById('inputOriginalQr').value;
  const parsedCard = document.getElementById('parsedOriginalCard');
  const errBox = document.getElementById('originalError');

  if (!raw.trim()) {
    parsedCard.classList.add('hidden');
    errBox.classList.add('hidden');
    updateNewQrPreview();
    return;
  }

  const parsed = parseOriginalQr(raw);
  if (!parsed || !parsed.valid) {
    parsedCard.classList.add('hidden');
    errBox.textContent = parsed ? parsed.error : 'ข้อมูลไม่ถูกต้อง';
    errBox.classList.remove('hidden');
    updateNewQrPreview();
    return;
  }

  errBox.classList.add('hidden');
  document.getElementById('parsedMat').textContent = parsed.mat;
  document.getElementById('parsedLot').textContent = parsed.lot;
  document.getElementById('parsedOrigQty').textContent = parsed.origQty;
  document.getElementById('parsedOrigUnique').textContent = parsed.origUnique;
  parsedCard.classList.remove('hidden');
  updateNewQrPreview();
}

function updateNewQrPreview() {
  const parsed = parseOriginalQr(document.getElementById('inputOriginalQr').value);
  const qty = document.getElementById('inputNewQty').value.trim();
  const preview = document.getElementById('previewNewQr');
  if (parsed && parsed.valid) {
    preview.textContent = `${parsed.mat}*${parsed.lot}*${qty || '[จำนวนใหม่]'}*[รันเลขUniqueอัตโนมัติ]`;
  } else {
    preview.textContent = 'Mat*Lot*จำนวนใหม่*รันเลขUniqueอัตโนมัติ';
  }
}

async function submitBind(allowOverwrite = false) {
  const errBanner = document.getElementById('bindErrorBanner');
  errBanner.classList.add('hidden');
  errBanner.innerHTML = '';

  const blankId = extractBlankId(document.getElementById('inputBlankId').value);
  const origRaw = document.getElementById('inputOriginalQr').value.trim();
  const newQty = Number(document.getElementById('inputNewQty').value);
  const operator = document.getElementById('inputOperator').value.trim();

  if (!blankId) {
    showBindError('กรุณาสแกนหรือกรอก QR Code เปล่า');
    document.getElementById('inputBlankId').focus();
    return;
  }

  const parsed = parseOriginalQr(origRaw);
  if (!parsed || !parsed.valid) {
    showBindError('กรุณาสแกน QR Code งานเศษเดิมให้ถูกต้อง (Mat*Lot*จำนวน*รันเลข)');
    document.getElementById('inputOriginalQr').focus();
    return;
  }

  if (!newQty || isNaN(newQty) || newQty <= 0) {
    showBindError('กรุณากรอกจำนวนที่เป็นเศษให้ถูกต้อง (> 0)');
    document.getElementById('inputNewQty').focus();
    return;
  }

  const btn = document.getElementById('btnBindSubmit');
  btn.disabled = true;
  btn.textContent = 'กำลังบันทึก...';

  try {
    const res = await apiPost({
      action: 'bindBlankQR',
      blankId,
      originalQr: parsed.raw,
      mat: parsed.mat,
      lot: parsed.lot,
      originalQty: parsed.origQty,
      originalUnique: parsed.origUnique,
      newQty,
      operator,
      allowOverwrite
    });

    if (!res.ok) {
      if (res.error === 'ALREADY_USED') {
        errBanner.innerHTML = `
          <div><strong>QR เปล่านี้ถูกใช้งานไปแล้ว</strong> (${escapeHtml(res.existing?.newQrString || '')})</div>
          <button type="button" class="btn btn-secondary btn-sm" style="margin-top:8px;" onclick="submitBind(true)">ยืนยันบันทึกทับข้อมูลเดิม</button>
        `;
        errBanner.classList.remove('hidden');
        showToast('QR เปล่านี้ถูกใช้งานไปแล้ว');
      } else {
        showBindError('เกิดข้อผิดพลาด: ' + res.error);
      }
      return;
    }

    renderBindResult(res.record);
    showToast('บันทึกข้อมูลและสร้างรหัส Unique ใหม่สำเร็จ!');
    refreshHistory();
  } catch (err) {
    showBindError('บันทึกไม่สำเร็จ: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'บันทึกข้อมูล & สร้างรหัส Unique ใหม่';
  }
}

function showBindError(msg) {
  const errBanner = document.getElementById('bindErrorBanner');
  errBanner.textContent = msg;
  errBanner.classList.remove('hidden');
  showToast(msg);
}

function renderBindResult(rec) {
  document.getElementById('resultEmpty').classList.add('hidden');
  document.getElementById('resultContent').classList.remove('hidden');
  document.getElementById('resultStatusBadge').textContent = 'บันทึกสำเร็จ (USED)';

  document.getElementById('resBlankId').textContent = rec.blankId;
  document.getElementById('resNewQrString').textContent = rec.newQrString;
  document.getElementById('resMat').textContent = rec.mat;
  document.getElementById('resLot').textContent = rec.lot;
  document.getElementById('resNewQty').textContent = rec.newQty;
  document.getElementById('resNewUnique').textContent = rec.newUnique;
  document.getElementById('resOrigQr').textContent = rec.originalQr;

  const qrBox = document.getElementById('resultQrCanvas');
  qrBox.innerHTML = '';
  new QRCode(qrBox, {
    text: rec.newQrString,
    width: 168,
    height: 168,
    correctLevel: QRCode.CorrectLevel.M
  });
}

function resetBindForm() {
  document.getElementById('inputBlankId').value = '';
  document.getElementById('inputOriginalQr').value = '';
  document.getElementById('inputNewQty').value = '';
  document.getElementById('blankStateBadge').textContent = '';
  document.getElementById('blankStateBadge').className = 'mini-badge';
  document.getElementById('blankWarning').classList.add('hidden');
  document.getElementById('parsedOriginalCard').classList.add('hidden');
  document.getElementById('originalError').classList.add('hidden');
  updateNewQrPreview();
  document.getElementById('inputBlankId').focus();
}

function printResultSticker() {
  const newStr = document.getElementById('resNewQrString').textContent;
  const blankId = document.getElementById('resBlankId').textContent;
  const win = window.open('', '_blank', 'width=420,height=420');
  if (!win) {
    showToast('เบราว์เซอร์บล็อกหน้าต่างพิมพ์ กรุณาอนุญาต Popup');
    return;
  }
  const qrImg = document.querySelector('#resultQrCanvas img')?.src || document.querySelector('#resultQrCanvas canvas')?.toDataURL() || '';
  win.document.write(`
    <!DOCTYPE html><html><head><title>Print Label</title>
    <style>@page{margin:2mm;} body{font-family:sans-serif;text-align:center;margin:0;padding:2mm;} img{max-width:100%;height:auto;} .code{font-family:monospace;font-weight:bold;font-size:9pt;margin-top:4px;word-break:break-all;} .sub{font-size:7.5pt;color:#555;margin-top:2px;}</style>
    </head><body>
      <img src="${qrImg}" width="140" height="140" />
      <div class="code">${escapeHtml(newStr)}</div>
      <div class="sub">Blank Ref: ${escapeHtml(blankId)}</div>
      <script>window.onload = () => { window.print(); }</script>
    </body></html>
  `);
  win.document.close();
}

// ---------- Tab 2: Generate & Print Blank QRs ----------
function initGenerateEvents() {
  document.getElementById('btnGenerateBlanks').addEventListener('click', generateBlankBatch);
}

function nextBlankCode(prefix) {
  const seq = Number(localStorage.getItem(STORAGE_KEYS.LOCAL_BLANK_SEQ) || '0') + 1;
  localStorage.setItem(STORAGE_KEYS.LOCAL_BLANK_SEQ, String(seq));
  const now = new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).substring(2, 5).toUpperCase();
  return `${prefix}-${yy}${mm}${dd}-${String(seq).padStart(4, '0')}-${rand}`;
}

async function generateBlankBatch() {
  const prefix = (document.getElementById('genPrefix').value || 'BLK').trim().toUpperCase();
  const count = Math.min(100, Math.max(1, Number(document.getElementById('genCount').value) || 12));
  const labelTitle = document.getElementById('genLabelTitle').value.trim();
  const note = document.getElementById('genNote').value.trim();
  const showBottomText = document.getElementById('genShowBottomText').checked;

  const items = [];
  const nowIso = new Date().toISOString();
  for (let i = 0; i < count; i++) {
    items.push({
      blankId: nextBlankCode(prefix),
      createdAt: nowIso,
      note
    });
  }

  const btn = document.getElementById('btnGenerateBlanks');
  btn.disabled = true;
  btn.textContent = 'กำลังสร้าง...';

  try {
    const res = await apiPost({ action: 'registerBlankQRs', items });
    if (!res.ok) {
      showToast('บันทึกไม่สำเร็จ: ' + res.error);
      return;
    }

    const grid = document.getElementById('blankQrGrid');
    grid.innerHTML = '';
    items.forEach(item => {
      const card = document.createElement('div');
      card.className = 'sticker-item';
      card.innerHTML = `
        ${labelTitle ? `<div class="sticker-tag">${escapeHtml(labelTitle)}</div>` : ''}
        <div class="sticker-qr"></div>
        ${showBottomText ? `<div class="sticker-id">${escapeHtml(item.blankId)}</div>` : ''}
        ${showBottomText && note ? `<div class="sticker-note">${escapeHtml(note)}</div>` : ''}
      `;
      grid.appendChild(card);
      new QRCode(card.querySelector('.sticker-qr'), {
        text: `${APP_BASE_URL}?id=${encodeURIComponent(item.blankId)}`,
        width: 112,
        height: 112,
        correctLevel: QRCode.CorrectLevel.M
      });
    });

    document.getElementById('genBatchCount').textContent = String(items.length);
    document.getElementById('generatedPrintArea').classList.remove('hidden');
    showToast(`สร้าง QR เปล่า ${items.length} ดวง และบันทึกแล้ว!`);
    refreshHistory();
  } catch (err) {
    showToast('เกิดข้อผิดพลาด: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'สร้าง & บันทึกลงฐานข้อมูล';
  }
}

// ---------- Tab 3: Lookup & History ----------
function initLookupEvents() {
  document.getElementById('btnLookupSubmit').addEventListener('click', lookupBlank);
  document.getElementById('inputLookupBlank').addEventListener('change', lookupBlank);
  document.getElementById('inputLookupBlank').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      lookupBlank();
    }
  });
  document.getElementById('btnRefreshHistory').addEventListener('click', refreshHistory);
  document.getElementById('filterStatus').addEventListener('change', renderHistoryTable);
  document.getElementById('searchHistory').addEventListener('input', renderHistoryTable);
  document.getElementById('btnExportCsv').addEventListener('click', exportCsv);
}

async function lookupBlank() {
  const inputEl = document.getElementById('inputLookupBlank');
  const blankId = extractBlankId(inputEl.value);
  if (blankId && inputEl.value.trim() !== blankId) inputEl.value = blankId;
  const box = document.getElementById('lookupResultBox');
  if (!blankId) return;

  try {
    const res = await apiPost({ action: 'lookupBlankQR', blankId });
    box.classList.remove('hidden');
    if (!res.found || !res.record) {
      box.innerHTML = `<div class="alert alert-danger">ไม่พบรหัส QR เปล่า <code>${escapeHtml(blankId)}</code> ในฐานข้อมูล</div>`;
      return;
    }
    const r = res.record;
    if (r.status !== 'USED') {
      box.innerHTML = `
        <div class="alert alert-warning">
          <strong>${escapeHtml(r.blankId)}</strong> ยังไม่ได้ผูกข้อมูลงานเศษ (สถานะ: <strong>AVAILABLE</strong>)
        </div>`;
      return;
    }

    box.innerHTML = `
      <div class="qr-showcase">
        <div id="lookupQrCanvas" class="qr-box"></div>
        <div class="qr-meta">
          <div class="meta-label">ข้อมูลที่ผูกกับ ${escapeHtml(r.blankId)} (พร้อมใช้งานเหมือน QR จริง):</div>
          <div class="copy-box">
            <code class="mono-text">${escapeHtml(r.newQrString)}</code>
          </div>
          <div class="summary-table" style="margin-top:10px; text-align:left;">
            <div><span>Mat:</span><strong>${escapeHtml(r.mat)}</strong></div>
            <div><span>Lot:</span><strong>${escapeHtml(r.lot)}</strong></div>
            <div><span>จำนวนเศษ:</span><strong class="text-primary">${escapeHtml(String(r.newQty))}</strong></div>
            <div><span>รันเลข Unique:</span><strong class="mono-text">${escapeHtml(r.newUnique)}</strong></div>
          </div>
        </div>
      </div>
    `;
    new QRCode(document.getElementById('lookupQrCanvas'), {
      text: r.newQrString,
      width: 150,
      height: 150,
      correctLevel: QRCode.CorrectLevel.M
    });
  } catch (err) {
    showToast('ค้นหาไม่สำเร็จ: ' + err.message);
  }
}

async function refreshHistory() {
  try {
    const res = await apiPost({ action: 'getHistory' });
    if (!res.ok) return;
    cachedHistory = res.records || [];
    const sum = res.summary || { total: 0, available: 0, used: 0 };
    document.getElementById('statTotal').textContent = sum.total;
    document.getElementById('statAvail').textContent = sum.available;
    document.getElementById('statUsed').textContent = sum.used;
    renderHistoryTable();
  } catch (err) {
    console.error(err);
  }
}

function renderHistoryTable() {
  const status = document.getElementById('filterStatus').value;
  const q = document.getElementById('searchHistory').value.trim().toLowerCase();
  const tbody = document.getElementById('historyTbody');

  const filtered = cachedHistory.filter(r => {
    if (status !== 'ALL' && r.status !== status) return false;
    if (q) {
      const hay = `${r.blankId} ${r.newQrString} ${r.mat} ${r.lot} ${r.newUnique}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="text-center">ไม่พบข้อมูลที่ตรงเงื่อนไข</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map(r => {
    const badgeClass = r.status === 'USED' ? 'badge-info' : 'badge-success';
    const boundTime = r.boundAt ? new Date(r.boundAt).toLocaleString('th-TH') : '-';
    return `
      <tr>
        <td class="mono-text">${escapeHtml(r.blankId)}</td>
        <td><span class="badge ${badgeClass}">${escapeHtml(r.status)}</span></td>
        <td class="mono-text">${escapeHtml(r.newQrString || '-')}</td>
        <td>${escapeHtml(r.mat || '-')}</td>
        <td>${escapeHtml(r.lot || '-')}</td>
        <td><strong>${r.newQty !== '' ? escapeHtml(String(r.newQty)) : '-'}</strong></td>
        <td class="mono-text">${escapeHtml(r.newUnique || '-')}</td>
        <td class="small">${escapeHtml(boundTime)}</td>
      </tr>
    `;
  }).join('');
}

function exportCsv() {
  const headers = ['Blank_ID', 'Status', 'New_QR_String', 'Mat', 'Lot', 'New_Qty', 'New_Unique', 'Original_QR', 'Bound_At'];
  const rows = cachedHistory.map(r => [
    r.blankId, r.status, r.newQrString, r.mat, r.lot, r.newQty, r.newUnique, r.originalQr, r.boundAt
  ].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','));
  const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `qr-leftover-export-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}

// ---------- Tab 4: Settings ----------
function initSettingsEvents() {
  document.getElementById('inputGasUrl').value = getGasUrl();

  document.getElementById('btnSaveGasUrl').addEventListener('click', async () => {
    const url = document.getElementById('inputGasUrl').value.trim();
    const resBox = document.getElementById('gasTestResult');
    if (!url) {
      showToast('กรุณาวาง Google Apps Script Web App URL');
      return;
    }
    resBox.className = 'alert alert-info';
    resBox.textContent = 'กำลังทดสอบการเชื่อมต่อ...';
    resBox.classList.remove('hidden');

    try {
      const resp = await fetch(`${url}?action=ping`);
      const data = await resp.json();
      if (data.ok) {
        localStorage.setItem(STORAGE_KEYS.GAS_URL, url);
        updateConnectionBadge();
        resBox.className = 'alert alert-success';
        resBox.textContent = `เชื่อมต่อสำเร็จ! ฐานข้อมูล: ${data.spreadsheetName}`;
        loadOperators();
        refreshHistory();
      } else {
        throw new Error(data.error || 'Ping failed');
      }
    } catch (err) {
      resBox.className = 'alert alert-danger';
      resBox.textContent = 'เชื่อมต่อไม่สำเร็จ: ' + err.message + ' (ตรวจสอบว่า Deploy เป็น Anyone หรือยัง)';
    }
  });

  document.getElementById('btnClearGasUrl').addEventListener('click', () => {
    localStorage.setItem(STORAGE_KEYS.GAS_URL, '');
    document.getElementById('inputGasUrl').value = '';
    document.getElementById('gasTestResult').classList.add('hidden');
    updateConnectionBadge();
    refreshHistory();
    showToast('สลับกลับเป็นโหมด Local แล้ว');
  });

  document.getElementById('btnCopyGasCode').addEventListener('click', async () => {
    try {
      const resp = await fetch('./gas/Code.gs');
      const code = await resp.text();
      await navigator.clipboard.writeText(code);
      showToast('คัดลอกโค้ด gas/Code.gs แล้ว!');
    } catch {
      showToast('กรุณาเปิดคัดลอกจากไฟล์ gas/Code.gs โดยตรง');
    }
  });
}

// ---------- Camera QR Scanner ----------
function openScanner(targetInputId) {
  activeScannerTarget = targetInputId;
  const modal = document.getElementById('scannerModal');
  modal.classList.remove('hidden');

  if (typeof Html5Qrcode === 'undefined') {
    showToast('ไม่สามารถโหลดตัวสแกนกล้องได้');
    return;
  }

  html5QrScanner = new Html5Qrcode('qr-reader');
  html5QrScanner.start(
    { facingMode: 'environment' },
    { fps: 10, qrbox: { width: 250, height: 250 } },
    (decodedText) => {
      const input = document.getElementById(activeScannerTarget);
      if (input) {
        input.value = decodedText.trim();
        input.dispatchEvent(new Event('input'));
        input.dispatchEvent(new Event('change'));
      }
      closeScanner();
      showToast('สแกนสำเร็จ!');
    },
    () => {}
  ).catch(err => {
    showToast('เปิดกล้องไม่สำเร็จ: ' + err);
    closeScanner();
  });
}

function closeScanner() {
  const modal = document.getElementById('scannerModal');
  modal.classList.add('hidden');
  if (html5QrScanner) {
    html5QrScanner.stop().then(() => html5QrScanner.clear()).catch(() => {});
    html5QrScanner = null;
  }
}

document.getElementById('btnCloseScanner').addEventListener('click', closeScanner);

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
