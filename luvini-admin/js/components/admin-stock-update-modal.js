/* ============================================================
   러비니 어드민 — 재고 업데이트 확인 모달 (발주서 다운로드 전)
   변경될 재고(일반 · 반품)를 목록으로 보여주고, 확인 시 반영합니다.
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

  class AdminStockUpdateModal {
    constructor() {
      this.rootEl = null;
      this.onConfirm = null;
    }

    /**
     * @param {HTMLElement} container 모달을 붙일 어드민 루트
     * @param {{plan: Array, onConfirm: Function}} options
     */
    open(container, options) {
      const o = options || {};
      this.onConfirm = o.onConfirm;

      this.rootEl = document.createElement('div');
      this.rootEl.className = 'lu-modal';
      this.rootEl.innerHTML = this._template(o.plan || []);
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

    _template(plan) {
      const items = plan.map(function (item) {
        const tag = item.type === 'return'
          ? '<span class="lu-stock-update__tag is-return">반품 · ' +
              escapeHtml(item.customerName || '고객 미상') + '</span>'
          : '<span class="lu-stock-update__tag is-general">일반 재고</span>';

        return (
          '<div class="lu-stock-update__item">' +
            '<div class="lu-stock-update__head">' +
              '<span class="lu-stock-update__name">' + escapeHtml(item.productName) + '</span>' +
              tag +
            '</div>' +
            '<div class="lu-stock-update__body">' +
              '<span class="lu-stock-update__option">' + escapeHtml(item.option || '옵션 없음') + '</span>' +
              '<span class="lu-stock-update__change">' + item.before + '개 → ' + item.after + '개 ' +
                '<b>-' + item.used + '개</b></span>' +
            '</div>' +
          '</div>'
        );
      }).join('');

      return (
        '<div class="lu-modal__dialog lu-stock-update__dialog" role="dialog" aria-modal="true" aria-label="재고 업데이트">' +
          '<h2 class="lu-modal__title">재고 업데이트</h2>' +
          '<p class="lu-modal__message">재고를 업데이트합니까? 아래 ' + plan.length + '건의 재고가 변경됩니다.</p>' +
          '<div class="lu-stock-update">' + items + '</div>' +
          '<p class="lu-form__error" hidden></p>' +
          '<div class="lu-modal__actions">' +
            '<button type="button" class="lu-btn" data-action="cancel">취소</button>' +
            '<button type="button" class="lu-btn lu-btn--primary" data-action="confirm">확인</button>' +
          '</div>' +
        '</div>'
      );
    }

    /** 확인 처리 — 실패하면 모달을 닫지 않고 오류를 보여줍니다 */
    async _run() {
      const confirmBtn = this.rootEl.querySelector('[data-action="confirm"]');
      confirmBtn.disabled = true;

      try {
        await this.onConfirm();
      } catch (error) {
        confirmBtn.disabled = false;

        const errorEl = this.rootEl.querySelector('.lu-form__error');
        errorEl.textContent = (error && error.message) || '재고를 반영하지 못했습니다.';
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

  window.LuviniAdmin.AdminStockUpdateModal = AdminStockUpdateModal;
})();
