/* ============================================================
   러비니 어드민 — 이슈 등록 모달 컴포넌트
   상품 선택(검색형 콤보박스) · 고객명 · 운송장 번호 · 이슈 내용 · 메모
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

  class AdminIssueModal {
    constructor() {
      this.rootEl = null;
      this.listEl = null;
      this.productInputEl = null;
      this.products = [];
      this.selectedProduct = null;
      this.onSubmit = null;
    }

    /**
     * @param {HTMLElement} container 모달을 붙일 어드민 루트
     * @param {Array} products 상품 선택 목록 ([상품정보] 등록 상품)
     * @param {Function} onSubmit 등록 데이터 전달 콜백
     */
    open(container, products, onSubmit) {
      this.products = products || [];
      this.selectedProduct = null;
      this.onSubmit = onSubmit;

      this.rootEl = document.createElement('div');
      this.rootEl.className = 'lu-modal';
      this.rootEl.innerHTML = this._template();
      container.appendChild(this.rootEl);

      this.listEl = this.rootEl.querySelector('#lu-issue-product-list');
      this.productInputEl = this.rootEl.querySelector('#lu-issue-product');

      this._bindEvents();
      this._renderOptions('');
      this.productInputEl.focus();
      this._closeList();   /* 자동 포커스로 목록이 열리지 않도록 */
    }

    close() {
      if (!this.rootEl) return;
      this.rootEl.remove();
      this.rootEl = null;
    }

    _template() {
      return (
        '<div class="lu-modal__dialog" role="dialog" aria-modal="true" aria-label="이슈 등록">' +
          '<h2 class="lu-modal__title">이슈 등록</h2>' +
          '<p class="lu-form__error" hidden></p>' +

          '<label class="lu-form__label" for="lu-issue-product">상품 *</label>' +
          '<div class="lu-combo">' +
            '<input type="text" id="lu-issue-product" class="lu-form__input" ' +
              'placeholder="상품명 · 도매상품명 · 상품코드로 검색" autocomplete="off">' +
            '<ul class="lu-combo__list" id="lu-issue-product-list"></ul>' +
          '</div>' +

          '<label class="lu-form__field">' +
            '<span class="lu-form__label">고객명</span>' +
            '<input type="text" id="lu-issue-customer" class="lu-form__input" ' +
              'placeholder="예: 김서연 (선택)" autocomplete="off">' +
          '</label>' +

          '<label class="lu-form__field">' +
            '<span class="lu-form__label">운송장 번호</span>' +
            '<input type="text" id="lu-issue-invoice" class="lu-form__input" ' +
              'placeholder="예: 1234-5678-9012 (선택)" autocomplete="off">' +
          '</label>' +
          '<p class="lu-form__hint">최초 발송 · 교환 재발송 · 반품 회수 운송장 등 배송 추적용입니다.</p>' +

          '<label class="lu-form__field">' +
            '<span class="lu-form__label">이슈 내용 *</span>' +
            '<textarea id="lu-issue-content" class="lu-form__textarea" rows="3" ' +
              'placeholder="예: 고객이 상품 오배송 문의"></textarea>' +
          '</label>' +

          '<label class="lu-form__field">' +
            '<span class="lu-form__label">메모 (선택)</span>' +
            '<textarea id="lu-issue-memo" class="lu-form__textarea" rows="2" ' +
              'placeholder="예: 고객 사진 요청 후 거래처 확인 예정"></textarea>' +
          '</label>' +

          '<div class="lu-modal__actions">' +
            '<button type="button" class="lu-btn" data-action="cancel">취소</button>' +
            '<button type="button" class="lu-btn lu-btn--primary" data-action="submit">등록</button>' +
          '</div>' +
        '</div>'
      );
    }

    _bindEvents() {
      this.rootEl.querySelector('[data-action="cancel"]')
        .addEventListener('click', () => this.close());

      this.rootEl.querySelector('[data-action="submit"]')
        .addEventListener('click', () => this._submit());

      this.productInputEl.addEventListener('focus', () => this._openList());
      this.productInputEl.addEventListener('click', () => this._openList());
      this.productInputEl.addEventListener('input', () => {
        this.selectedProduct = null;
        this._renderOptions(this.productInputEl.value.trim());
        this._openList();
      });

      /* 상품 항목 선택 (이벤트 위임) */
      this.listEl.addEventListener('click', (event) => {
        const item = event.target.closest('[data-code]');
        if (item) this._selectProduct(item.dataset.code);
      });

      /* 오버레이에서 누른 경우에만 닫기 */
      this.rootEl.addEventListener('mousedown', (event) => {
        if (event.target === this.rootEl) this.close();
      });
    }

    /* ---------- 상품 선택 (검색형 콤보박스) ---------- */

    _renderOptions(keyword) {
      const lower = String(keyword || '').toLowerCase();

      const list = this.products.filter(function (product) {
        if (!lower) return true;
        return product.name.toLowerCase().indexOf(lower) !== -1 ||
          String(product.wholesaleName || '').toLowerCase().indexOf(lower) !== -1 ||
          String(product.code || '').toLowerCase().indexOf(lower) !== -1;
      });

      if (!list.length) {
        this.listEl.innerHTML = '<li class="lu-combo__empty">검색 결과가 없습니다.</li>';
        return;
      }

      this.listEl.innerHTML = list.map(function (product) {
        return (
          '<li>' +
            '<button type="button" class="lu-combo__item" data-code="' + escapeHtml(product.code) + '">' +
              '<span class="lu-combo__name">' + escapeHtml(product.name) + '</span>' +
              '<span class="lu-combo__code">' + escapeHtml(product.code) + '</span>' +
            '</button>' +
          '</li>'
        );
      }).join('');
    }

    _selectProduct(code) {
      const product = this.products.filter(function (item) {
        return item.code === code;
      })[0];

      if (!product) return;

      this.selectedProduct = product;
      this.productInputEl.value = product.name;
      this._closeList();
    }

    _openList() {
      this.listEl.classList.add('is-open');
    }

    _closeList() {
      this.listEl.classList.remove('is-open');
    }

    /* ---------- 등록 ---------- */

    _submit() {
      const values = {
        productCode: this.selectedProduct ? this.selectedProduct.code : '',
        productName: this.selectedProduct ? this.selectedProduct.name : '',
        customerName: this.rootEl.querySelector('#lu-issue-customer').value.trim(),
        invoice: this.rootEl.querySelector('#lu-issue-invoice').value.trim(),
        content: this.rootEl.querySelector('#lu-issue-content').value.trim(),
        memo: this.rootEl.querySelector('#lu-issue-memo').value.trim()
      };

      if (!values.productCode) {
        this._showError('상품을 선택하세요.');
        return;
      }

      if (!values.content) {
        this._showError('이슈 내용을 입력하세요.');
        return;
      }

      this._run(values);
    }

    /** 저장 시도 — 실패하면 모달을 닫지 않고 오류를 보여줍니다 (D1 저장 오류 등) */
    async _run(values) {
      const submitBtn = this.rootEl.querySelector('[data-action="submit"]');
      submitBtn.disabled = true;

      try {
        await this.onSubmit(values);
      } catch (error) {
        submitBtn.disabled = false;
        this._showError((error && error.message) || '저장하지 못했습니다.');
        return;
      }

      this.close();
    }

    _showError(message) {
      const errorEl = this.rootEl.querySelector('.lu-form__error');
      errorEl.textContent = message;
      errorEl.hidden = false;
    }
  }

  window.LuviniAdmin.AdminIssueModal = AdminIssueModal;
})();
