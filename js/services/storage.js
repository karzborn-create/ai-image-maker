/* ============================================================
   AI Image Maker — Storage 서비스
   - localStorage: 레거시/테마 등 초소형 값 (5MB 한계 대응)
   - IndexedDB 'state' 스토어: 작업영역/탭 상태 JSON (대용량)
   - IndexedDB 'files' 스토어: 첨부 이미지 바이너리 (Blob)
   ============================================================ */
(function () {
  'use strict';

  window.App = window.App || {};

  const DB_NAME = 'ai-image-maker';
  const DB_VERSION = 2;
  const STATE_STORE = 'state';
  const FILES_STORE = 'files';

  function openDb() {
    return new Promise(function (resolve, reject) {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        const db = req.result;
        if (!db.objectStoreNames.contains(FILES_STORE)) {
          db.createObjectStore(FILES_STORE);
        }
        if (!db.objectStoreNames.contains(STATE_STORE)) {
          db.createObjectStore(STATE_STORE);
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  /** IndexedDB 공통 — 저장 */
  function idbPut(storeName, key, value) {
    return openDb()
      .then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).put(value, key);
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { reject(tx.error); };
        });
      })
      .catch(function () {});
  }

  /** IndexedDB 공통 — 조회 (실패 시 null) */
  function idbGet(storeName, key) {
    return openDb()
      .then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction(storeName, 'readonly');
          const req = tx.objectStore(storeName).get(key);
          req.onsuccess = function () { resolve(req.result === undefined ? null : req.result); };
          req.onerror = function () { reject(req.error); };
        });
      })
      .catch(function () { return null; });
  }

  /** IndexedDB 공통 — 삭제 */
  function idbDelete(storeName, key) {
    return openDb()
      .then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).delete(key);
          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { reject(tx.error); };
        });
      })
      .catch(function () {});
  }

  /** IndexedDB 공통 — 키 목록 조회 (실패 시 빈 배열) */
  function idbKeys(storeName) {
    return openDb()
      .then(function (db) {
        return new Promise(function (resolve, reject) {
          const tx = db.transaction(storeName, 'readonly');
          const req = tx.objectStore(storeName).getAllKeys();
          req.onsuccess = function () { resolve(req.result || []); };
          req.onerror = function () { reject(req.error); };
        });
      })
      .catch(function () { return []; });
  }

  window.App.Storage = {
    /** localStorage — JSON 직렬화 저장/로드 (레거시 호환용) */
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch (e) {
        return fallback;
      }
    },

    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 용량 초과 등 무시 */ }
    },

    remove(key) {
      try { localStorage.removeItem(key); } catch (e) {}
    },

    /** IndexedDB 'state' — 작업영역/탭 상태 JSON */
    statePut(key, value) {
      return idbPut(STATE_STORE, key, value);
    },
    stateGet(key) {
      return idbGet(STATE_STORE, key);
    },
    stateDelete(key) {
      return idbDelete(STATE_STORE, key);
    },

    /** IndexedDB 'files' — 첨부 이미지 Blob */
    idbKeys() {
      return idbKeys(FILES_STORE);
    },
    idbPut(key, blob) {
      return idbPut(FILES_STORE, key, blob);
    },
    idbGet(key) {
      return idbGet(FILES_STORE, key);
    },
    idbDelete(key) {
      return idbDelete(FILES_STORE, key);
    }
  };
})();

