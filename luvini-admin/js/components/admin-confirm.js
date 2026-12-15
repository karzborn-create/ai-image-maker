/* ============================================================
   러비니 어드민 — 확인 모달 컴포넌트 (삭제 등)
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

  class AdminConfirmModal {
    constructor() {
      this.rootEl = null;
      this.onConfirm = null;
    }

    /**
     * @param {HTMLElement} container 모달을 붙일 어드민 루트
     * @param {{title?: string, message?: string, confirmLabel?: string, onConfirm: Function}} options
     */
    open(container, options) {
      const o = options || {};
      this.onConfirm = o.onConfirm;

      this.rootEl = document.createElement('div');
      this.rootEl.className = 'lu-modal';
      this.rootEl.innerHTML =
        '<div class="lu-modal__dialog lu-modal__dialog--sm" role="dialog" aria-modal="true">' +
          '<h2 class="lu-modal__title">' + escapeHtml(o.title || '확인') + '</h2>' +
          '<p class="lu-modal__message">' + escapeHtml(o.message || '') + '</p>' +
          '<p class="lu-form__error" hidden></p>' +
          '<div class="lu-modal__actions">' +
            '<button type="button" class="lu-btn" data-action="cancel">취소</button>' +
            '<button type="button" class="lu-btn lu-btn--danger" data-action="confirm">' +
              escapeHtml(o.confirmLabel || '삭제') +
            '</button>' +
          '</div>' +
        '</div>';
      container.appendChild(this.rootEl);

      this.rootEl.querySelector('[data-action="cancel"]')
        .addEventListener('click', () => this.close());

      this.rootEl.querySelector('[data-action="confirm"]')
        .addEventListener('click', () => this._run());

      /* 오버레이에서 누른 경우에만 닫기 */
      this.rootEl.addEventListener('mousedown', (event) => {
        if (event.target === this.rootEl) this.close();
      });
    }

    /** 확인 처리 — 실패하면 모달을 닫지 않고 오류를 보여줍니다 (D1 삭제 오류 등) */
    async _run() {
      const confirmBtn = this.rootEl.querySelector('[data-action="confirm"]');
      confirmBtn.disabled = true;

      try {
        await this.onConfirm();
      } catch (error) {
        confirmBtn.disabled = false;

        const errorEl = this.rootEl.querySelector('.lu-form__error');
        errorEl.textContent = (error && error.message) || '처리하지 못했습니다.';
        errorEl.hidden = false;
        return;
      }

      this.close();
    }

    close() {
      if (!this.rootEl) return;
      this.rootEl.remove();
      this.rootEl = null;
    }
  }

  window.LuviniAdmin.AdminConfirmModal = AdminConfirmModal;
})();
