/* ============================================================
   러비니 어드민 — 발주서 생성: 템플릿 파일 · 고정값 저장소
   - 템플릿 파일(거래처 발주서 .xlsx): IndexedDB (공통 Storage 재사용)
   - 고정값(송화인명·전번·주소·우편번호): localStorage
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  const TEMPLATE_KEY = 'luvini-admin-purchase-order-template';
  const SETTINGS_KEY = 'luvini-admin-purchase-order-settings';
  const COL_WIDTHS_KEY = 'luvini-admin-purchase-order-col-widths';
  const SAVE_DIR_KEY = 'luvini-admin-purchase-order-save-dir';

  const EMPTY_SETTINGS = {
    senderName: '',
    senderPhone: '',
    senderAddress: '',
    senderZip: ''
  };

  function storage() {
    return (window.App && window.App.Storage) || null;
  }

  function readLocalSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  /* ---------- 템플릿 파일 (거래처 발주서) ---------- */

  /**
   * 최초 1회 등록한 발주서 파일을 IndexedDB에 보관합니다.
   * @param {File} file
   */
  async function saveTemplate(file) {
    const buffer = await file.arrayBuffer();
    const record = { name: file.name, buffer: buffer, savedAt: Date.now() };

    const store = storage();
    if (store) await store.idbPut(TEMPLATE_KEY, record);

    return { name: record.name, savedAt: record.savedAt };
  }

  async function getTemplate() {
    const store = storage();
    if (!store) return null;

    const record = await store.idbGet(TEMPLATE_KEY);
    return record || null;
  }

  async function getTemplateInfo() {
    const record = await getTemplate();
    if (!record) return null;

    return { name: record.name, savedAt: record.savedAt };
  }

  async function clearTemplate() {
    const store = storage();
    if (store) await store.idbDelete(TEMPLATE_KEY);
  }

  /* ---------- 고정값 ---------- */

  function getSettings() {
    return Object.assign({}, EMPTY_SETTINGS, readLocalSettings() || {});
  }

  function saveSettings(settings) {
    const merged = Object.assign({}, EMPTY_SETTINGS, settings || {});

    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
    } catch (e) {
      /* 저장 실패는 무시 */
    }

    return merged;
  }

  /* ---------- 결과 표 열 너비 (드래그로 조절 · 저장) ---------- */

  function getColumnWidths() {
    try {
      const raw = localStorage.getItem(COL_WIDTHS_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function saveColumnWidths(widths) {
    try {
      localStorage.setItem(COL_WIDTHS_KEY, JSON.stringify(widths || {}));
    } catch (e) {
      /* 저장 실패는 무시 */
    }
  }

  /* ---------- 발주서 저장 폴더 (사용자 지정) ---------- */

  function getSaveDir() {
    try {
      return localStorage.getItem(SAVE_DIR_KEY) || '';
    } catch (e) {
      return '';
    }
  }

  function saveSaveDir(dir) {
    const value = dir ? String(dir) : '';

    try {
      if (value) localStorage.setItem(SAVE_DIR_KEY, value);
      else localStorage.removeItem(SAVE_DIR_KEY);
    } catch (e) {
      /* 저장 실패는 무시 */
    }

    return value;
  }

  window.LuviniAdmin.PurchaseOrderStore = {
    getTemplate: getTemplate,
    getTemplateInfo: getTemplateInfo,
    saveTemplate: saveTemplate,
    clearTemplate: clearTemplate,
    getSettings: getSettings,
    saveSettings: saveSettings,
    getColumnWidths: getColumnWidths,
    saveColumnWidths: saveColumnWidths,
    getSaveDir: getSaveDir,
    saveSaveDir: saveSaveDir
  };
})();
