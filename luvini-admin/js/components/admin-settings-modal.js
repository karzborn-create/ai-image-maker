/* ============================================================
   러비니 어드민 — API 설정 모달
   Worker 주소 · 어드민 토큰 입력 + 연결 테스트
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  class AdminSettingsModal {
    constructor() {
      this.rootEl = null;
      this.onSaved = null;
    }

    /**
     * @param {HTMLElement} container 설정 모달을 붙일 어드민 루트
     * @param {Function} [onSaved] 저장 완료 콜백 (화면 새로고침용)
     */
    open(container, onSaved) {
      const Api = window.LuviniAdmin.AdminApi;

      this.onSaved = onSaved;
      this.rootEl = document.createElement('div');
      this.rootEl.className = 'lu-modal';
      this.rootEl.innerHTML = this._template(Api.suggestedUrl(), Api.getToken());
      container.appendChild(this.rootEl);

      this.urlEl = this.rootEl.querySelector('#lu-api-url');
      this.tokenEl = this.rootEl.querySelector('#lu-api-token');
      this.statusEl = this.rootEl.querySelector('#lu-api-status');
      this.testBtn = this.rootEl.querySelector('[data-action="test"]');

      this._bindEvents();
      this.urlEl.focus();
    }

    close() {
      if (!this.rootEl) return;
      this.rootEl.remove();
      this.rootEl = null;
    }

    _template(url, token) {
      return (
        '<div class="lu-modal__dialog" role="dialog" aria-modal="true" aria-label="러비니 어드민 API 설정">' +
          '<h2 class="lu-modal__title">러비니 어드민 API 설정</h2>' +
          '<p class="lu-modal__message">Cloudflare Worker 주소와 어드민 토큰을 입력하면 D1 데이터베이스에 연결됩니다. ' +
            '입력하지 않으면 화면 확인용 mock 데이터로 동작합니다.</p>' +

          '<label class="lu-form__field">' +
            '<span class="lu-form__label">Worker 주소</span>' +
            '<input type="text" id="lu-api-url" class="lu-form__input" autocomplete="off" ' +
              'placeholder="https://ai-image-maker.xxxx.workers.dev" value="' + escapeHtml(url) + '">' +
          '</label>' +

          '<label class="lu-form__field">' +
            '<span class="lu-form__label">어드민 토큰</span>' +
            '<input type="text" id="lu-api-token" class="lu-form__input" autocomplete="off" ' +
              'placeholder="Worker 에 설정한 ADMIN_API_TOKEN 값" value="' + escapeHtml(token) + '">' +
          '</label>' +

          '<p class="lu-settings__status" id="lu-api-status" hidden></p>' +

          '<div class="lu-modal__actions">' +
            '<button type="button" class="lu-btn" data-action="cancel">취소</button>' +
            '<button type="button" class="lu-btn" data-action="test">연결 테스트</button>' +
            '<button type="button" class="lu-btn lu-btn--primary" data-action="save">저장</button>' +
          '</div>' +
        '</div>'
      );
    }

    _bindEvents() {
      this.rootEl.querySelector('[data-action="cancel"]')
        .addEventListener('click', () => this.close());

      this.rootEl.querySelector('[data-action="save"]')
        .addEventListener('click', () => this._save());

      this.testBtn.addEventListener('click', () => this._test());

      this.rootEl.addEventListener('mousedown', (event) => {
        if (event.target === this.rootEl) this.close();
      });
    }

    /** 입력값 저장 (빈 값이면 해당 설정 해제) */
    _apply() {
      const Api = window.LuviniAdmin.AdminApi;

      Api.setUrl(this.urlEl.value);
      Api.setToken(this.tokenEl.value);

      return Api.isConfigured();
    }

    _status(message, ok) {
      this.statusEl.textContent = message;
      this.statusEl.hidden = false;
      this.statusEl.classList.toggle('is-ok', !!ok);
    }

    /** 연결 테스트 — 입력값을 저장한 뒤 /admin/health 호출 */
    async _test() {
      this.testBtn.disabled = true;
      this._status('연결 확인 중...', false);

      const configured = this._apply();

      if (!configured) {
        this.testBtn.disabled = false;
        this._status('Worker 주소와 어드민 토큰을 모두 입력하세요.', false);
        return;
      }

      try {
        await window.LuviniAdmin.AdminApi.health();
        this._status('연결 성공 — D1 데이터베이스에 정상 연결되었습니다.', true);
      } catch (error) {
        this._status((error && error.message) || '연결에 실패했습니다.', false);
      }

      this.testBtn.disabled = false;
    }

    _save() {
      this._apply();
      this.close();

      if (typeof this.onSaved === 'function') this.onSaved();
    }
  }

  window.LuviniAdmin.AdminSettingsModal = AdminSettingsModal;
})();
