/* ============================================================
   AI Image Maker — StorageManage 컴포넌트
   로컬 저장공간(IndexedDB 'files') 점검 · 미참조 항목 정리
   - 사용 중인 첨부·썸네일은 건드리지 않고, 참조가 끊긴 Blob만 삭제 대상으로 보여준다
   - 작업영역 입력값/설정(state 스토어)은 절대 삭제하지 않는다
   ============================================================ */
(function () {
  'use strict';

  const WS_KEY = 'ai-image-maker-workspaces';
  const STATE_KEY_PREFIX = 'ai-image-maker-state:';
  const PROMPT_FOLDERS_KEY = 'ai-image-maker-prompt-folders';
  const BG_PROMPT_FOLDERS_KEY = 'ai-image-maker-background-prompt-folders';
  const ASSETS_KEY = 'ai-image-maker-assets';
  const SAVE_DIR_KEY = 'ai-image-maker-save-dir';
  const ATTACHMENT_PREFIX = 'attachment:';
  const PRODUCT_TAB_ID = 'tab-product'; // 상품정보 탭 이미지도 attachment: 키로 저장됨
  const LIST_LIMIT = 100;               // 목록에 표시할 최대 개수 (나머지는 합계만 표시)

  function formatSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(2) + ' MB';
    return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  class StorageManage {
    constructor() {
      this.rows = [];
      this.orphans = [];
      this.scanning = false;

      this.rootEl = document.createElement('div');
      this.rootEl.className = 'sm-modal';
      this.rootEl.hidden = true;
      this.rootEl.innerHTML = this._template();
      document.body.appendChild(this.rootEl);

      this.totalEl = this.rootEl.querySelector('.sm-total');
      this.usedEl = this.rootEl.querySelector('.sm-used');
      this.orphanEl = this.rootEl.querySelector('.sm-orphan');
      this.listEl = this.rootEl.querySelector('.sm-list');
      this.emptyEl = this.rootEl.querySelector('.sm-empty');
      this.statusEl = this.rootEl.querySelector('.sm-status');
      this.cleanBtn = this.rootEl.querySelector('.sm-clean');

      this._bindEvents();
    }

    _template() {
      return (
        '<div class="sm-modal__dialog" role="dialog" aria-modal="true" aria-label="저장공간 관리">' +
          '<header class="sm-modal__header">' +
            '<h2><i class="fa-solid fa-hard-drive" aria-hidden="true"></i> 저장공간 관리</h2>' +
            '<button type="button" class="sm-modal__close" title="닫기">' +
              '<i class="fa-solid fa-xmark" aria-hidden="true"></i>' +
            '</button>' +
          '</header>' +
          '<div class="sm-summary">' +
            '<div class="sm-summary__item">' +
              '<span class="sm-summary__label">전체</span>' +
              '<strong class="sm-total">—</strong>' +
            '</div>' +
            '<div class="sm-summary__item">' +
              '<span class="sm-summary__label">사용 중</span>' +
              '<strong class="sm-used">—</strong>' +
            '</div>' +
            '<div class="sm-summary__item sm-summary__item--warn">' +
              '<span class="sm-summary__label">미참조 (정리 가능)</span>' +
              '<strong class="sm-orphan">—</strong>' +
            '</div>' +
          '</div>' +
          '<p class="sm-hint">로컬에 저장된 첨부 이미지·프롬프트 썸네일 등 이미지 파일 기준입니다. ' +
            '작업영역 입력값·설정은 삭제하지 않습니다.</p>' +
          '<ul class="sm-list"></ul>' +
          '<p class="sm-empty" hidden>미참조 항목이 없습니다.</p>' +
          '<p class="sm-status"></p>' +
          '<footer class="sm-modal__footer">' +
            '<button type="button" class="sm-btn sm-refresh">' +
              '<i class="fa-solid fa-rotate" aria-hidden="true"></i> 다시 점검' +
            '</button>' +
            '<button type="button" class="sm-btn sm-btn--danger sm-clean" disabled>' +
              '<i class="fa-solid fa-trash-can" aria-hidden="true"></i> 미참조 항목 삭제' +
            '</button>' +
          '</footer>' +
        '</div>'
      );
    }

    _bindEvents() {
      this.rootEl.querySelector('.sm-modal__close').addEventListener('click', () => this.close());
      this.rootEl.querySelector('.sm-refresh').addEventListener('click', () => this.scan());
      this.cleanBtn.addEventListener('click', () => this._clean());
      this.rootEl.addEventListener('click', (e) => {
        if (e.target === this.rootEl) this.close();
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !this.rootEl.hidden) this.close();
      });
    }

    /* ---------- 표시 / 닫기 ---------- */

    open() {
      this.rootEl.hidden = false;
      this.scan();
    }

    close() {
      this.rootEl.hidden = true;
    }

    /* ---------- 점검 ---------- */

    /** files 스토어 전체를 순회해 사용 중/미참조 용량을 계산 */
    async scan() {
      if (this.scanning) return;
      this.scanning = true;
      this.cleanBtn.disabled = true;
      this.emptyEl.hidden = true;
      this.listEl.innerHTML = '';
      this._setStatus('점검 중…');

      const keys = await window.App.Storage.idbKeys();
      const liveKeys = await this._collectLiveKeys();

      const rows = [];
      let total = 0;
      let usedCount = 0;
      let usedSize = 0;
      let orphanSize = 0;

      for (const key of keys) {
        const value = await window.App.Storage.idbGet(key);
        const size = value && typeof value.size === 'number' ? value.size : 0;
        const live = liveKeys.has(key);
        total += size;
        if (live) {
          usedCount += 1;
          usedSize += size;
        } else {
          orphanSize += size;
        }
        rows.push({ key: key, size: size, live: live });
      }

      this.rows = rows;
      this.orphans = rows.filter((r) => !r.live).sort((a, b) => b.size - a.size);

      this.totalEl.textContent = rows.length + '개 · ' + formatSize(total);
      this.usedEl.textContent = usedCount + '개 · ' + formatSize(usedSize);
      this.orphanEl.textContent = this.orphans.length + '개 · ' + formatSize(orphanSize);

      this._renderList();
      this.cleanBtn.disabled = this.orphans.length === 0;
      this._setStatus('');
      this.scanning = false;
    }

    /** 지금 사용 중인 Blob 키 집합 (작업영역 상태·프롬프트·에셋·저장 폴더) */
    async _collectLiveKeys() {
      const live = new Set();
      live.add(SAVE_DIR_KEY); // 저장 폴더 핸들 (설정값이므로 유지)

      const wsList = (await window.App.Storage.stateGet(WS_KEY)) || [];
      for (const ws of wsList) {
        const state = await window.App.Storage.stateGet(STATE_KEY_PREFIX + ws.id);
        if (!state) continue;

        Object.keys(state.workspaces || {}).forEach((tabId) => {
          const tabState = state.workspaces[tabId];
          if (!tabState || !Array.isArray(tabState.attachments)) return;
          tabState.attachments.forEach((a) => {
            if (a && a.id) live.add(ATTACHMENT_PREFIX + ws.id + ':' + tabId + ':' + a.id);
          });
        });

        // 상품정보 탭 이미지 (state.product.images)
        const product = state.product;
        if (product && Array.isArray(product.images)) {
          product.images.forEach((img) => {
            if (img && img.id) {
              live.add(ATTACHMENT_PREFIX + ws.id + ':' + PRODUCT_TAB_ID + ':' + img.id);
            }
          });
        }
      }

      // 프롬프트 썸네일 (localStorage 메타데이터에 thumbKey 보관)
      const folders = window.App.Storage.get(PROMPT_FOLDERS_KEY, []) || [];
      folders.forEach((f) => {
        (f.prompts || []).forEach((p) => {
          if (p && p.thumbKey) live.add(p.thumbKey);
        });
      });

      // 배경 프롬프트 썸네일 (이미지 제작 화면 배경 팝업에서 등록)
      const bgFolders = window.App.Storage.get(BG_PROMPT_FOLDERS_KEY, []) || [];
      bgFolders.forEach((f) => {
        (f.prompts || []).forEach((p) => {
          if (p && p.thumbKey) live.add(p.thumbKey);
        });
      });

      // 에셋 이미지 (localStorage 메타데이터에 fileKey 보관)
      const assetsData = window.App.Storage.get(ASSETS_KEY, {}) || {};
      (assetsData.assets || []).forEach((a) => {
        if (a && a.fileKey) live.add(a.fileKey);
      });

      return live;
    }

    /* ---------- 목록 / 정리 ---------- */

    _renderList() {
      this.emptyEl.hidden = this.orphans.length !== 0;

      const shown = this.orphans.slice(0, LIST_LIMIT);
      this.listEl.innerHTML = shown
        .map((r) =>
          '<li class="sm-item">' +
            '<span class="sm-item__key" title="' + escapeHtml(r.key) + '">' + escapeHtml(r.key) + '</span>' +
            '<span class="sm-item__size">' + formatSize(r.size) + '</span>' +
          '</li>'
        )
        .join('');

      if (this.orphans.length > shown.length) {
        const rest = this.orphans.slice(LIST_LIMIT);
        const restSize = rest.reduce((sum, r) => sum + r.size, 0);
        const more = document.createElement('li');
        more.className = 'sm-item sm-item--more';
        more.textContent = '외 ' + rest.length + '개 · ' + formatSize(restSize);
        this.listEl.appendChild(more);
      }
    }

    /** 미참조 항목 삭제 (확인 후 실행) */
    async _clean() {
      if (this.scanning || this.orphans.length === 0) return;

      const count = this.orphans.length;
      const size = this.orphans.reduce((sum, r) => sum + r.size, 0);
      const ok = confirm(
        '미참조 항목 ' + count + '개 (' + formatSize(size) + ')를 삭제할까요?\n\n' +
        '· 현재 사용 중인 첨부 이미지는 삭제되지 않습니다.\n' +
        '· 작업영역 입력값·설정은 삭제되지 않습니다.'
      );
      if (!ok) return;

      this.scanning = true;
      this.cleanBtn.disabled = true;
      const targets = this.orphans.slice();

      for (let i = 0; i < targets.length; i++) {
        if (i % 20 === 0) this._setStatus('삭제 중… (' + i + '/' + targets.length + ')');
        await window.App.Storage.idbDelete(targets[i].key);
      }

      this.scanning = false;
      await this.scan();
      this._setStatus('정리 완료');
    }

    _setStatus(text) {
      this.statusEl.textContent = text || '';
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    window.App = window.App || {};
    window.App.StorageManage = new StorageManage();
  });
})();
