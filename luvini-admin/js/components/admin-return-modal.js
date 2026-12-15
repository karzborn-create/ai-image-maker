/* ============================================================
   러비니 어드민 — 반품 상품 등록 모달 컴포넌트
   [재고] 등록 모달 구조 재사용 + 고객명(반품건 주문자) 입력
   고객명 입력 → 상품 선택(검색형 콤보박스) → 상품정보 옵션 선택 → 반품 수량 입력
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

  class AdminReturnModal {
    constructor() {
      this.rootEl = null;
      this.listEl = null;
      this.productInputEl = null;
      this.customerInputEl = null;
      this.optionsEl = null;
      this.submitBtn = null;

      this.products = [];
      this.selectedProduct = null;
      this.onSubmit = null;
      this.onGoProductInfo = null;
    }

    /**
     * @param {HTMLElement} container 모달을 붙일 어드민 루트
     * @param {Array} products 상품 선택 목록 ([상품정보] 등록 상품 · 옵션 포함)
     * @param {{onSubmit: Function, onGoProductInfo: Function}} handlers
     * @param {Object} [existing] 수정 시 기존 반품건
     */
    open(container, products, handlers, existing) {
      const h = handlers || {};

      this.products = products || [];
      this.selectedProduct = null;
      this.onSubmit = h.onSubmit;
      this.onGoProductInfo = h.onGoProductInfo;

      this.rootEl = document.createElement('div');
      this.rootEl.className = 'lu-modal';
      this.rootEl.innerHTML = this._template(existing);
      container.appendChild(this.rootEl);

      this.listEl = this.rootEl.querySelector('#lu-return-product-list');
      this.productInputEl = this.rootEl.querySelector('#lu-return-product');
      this.customerInputEl = this.rootEl.querySelector('#lu-return-customer');
      this.optionsEl = this.rootEl.querySelector('#lu-return-options');
      this.submitBtn = this.rootEl.querySelector('[data-action="submit"]');

      this._bindEvents();
      this._renderProductList('');
      this._renderOptionInputs();
      if (existing) this._fillExisting(existing);
      this.customerInputEl.focus();
      this._closeList();   /* 자동 포커스로 목록이 열리지 않도록 */
    }

    close() {
      if (!this.rootEl) return;
      this.rootEl.remove();
      this.rootEl = null;
    }

    _template(existing) {
      const editing = !!existing;
      const title = editing ? '반품 수정' : '반품 상품 등록';

      return (
        '<div class="lu-modal__dialog" role="dialog" aria-modal="true" aria-label="' + title + '">' +
          '<h2 class="lu-modal__title">' + title + '</h2>' +
          '<p class="lu-form__error" hidden></p>' +

          '<label class="lu-form__field">' +
            '<span class="lu-form__label">고객명 *</span>' +
            '<input type="text" id="lu-return-customer" class="lu-form__input" ' +
              'placeholder="예: 김민지" autocomplete="off">' +
          '</label>' +

          '<label class="lu-form__label" for="lu-return-product">상품 *</label>' +
          '<div class="lu-combo">' +
            '<input type="text" id="lu-return-product" class="lu-form__input" ' +
              'placeholder="상품명 · 도매상품명 · 상품코드로 검색" autocomplete="off">' +
            '<ul class="lu-combo__list" id="lu-return-product-list"></ul>' +
          '</div>' +

          '<div id="lu-return-options"></div>' +

          '<div class="lu-modal__actions">' +
            '<button type="button" class="lu-btn" data-action="cancel">취소</button>' +
            '<button type="button" class="lu-btn lu-btn--primary" data-action="submit">' +
              (editing ? '저장' : '등록') +
            '</button>' +
          '</div>' +
        '</div>'
      );
    }

    /** 수정 시 기존 값 채우기 (고객명 · 상품 · 옵션 · 수량) */
    _fillExisting(existing) {
      this.customerInputEl.value = existing.customerName || '';

      const product = this.products.filter(function (item) {
        return item.code === existing.productCode;
      })[0];

      if (!product) return;

      this.selectedProduct = product;
      this.productInputEl.value = product.name;
      this._renderOptionInputs();

      Array.prototype.forEach.call(
        this.optionsEl.querySelectorAll('input[name="lu-return-option"]'),
        function (radio) {
          if (radio.value === existing.option) radio.checked = true;
        }
      );

      const quantityEl = this.optionsEl.querySelector('#lu-return-quantity');
      if (quantityEl && existing.quantity) quantityEl.value = existing.quantity;
    }

    _bindEvents() {
      this.rootEl.querySelector('[data-action="cancel"]')
        .addEventListener('click', () => this.close());

      this.submitBtn.addEventListener('click', () => this._submit());

      this.productInputEl.addEventListener('focus', () => this._openList());
      this.productInputEl.addEventListener('click', () => this._openList());
      this.productInputEl.addEventListener('input', () => {
        this.selectedProduct = null;
        this._renderProductList(this.productInputEl.value.trim());
        this._renderOptionInputs();
        this._openList();
      });

      /* 상품 항목 선택 (이벤트 위임) */
      this.listEl.addEventListener('click', (event) => {
        const item = event.target.closest('[data-code]');
        if (item) this._selectProduct(item.dataset.code);
      });

      /* 반품 수량 — 숫자만 허용 */
      this.optionsEl.addEventListener('input', (event) => {
        const input = event.target.closest('#lu-return-quantity');
        if (!input) return;

        const cleaned = input.value.replace(/[^0-9]/g, '');
        if (input.value !== cleaned) input.value = cleaned;
      });

      /* 옵션 없음 → 상품정보로 이동 */
      this.optionsEl.addEventListener('click', (event) => {
        if (!event.target.closest('[data-action="go-product-info"]')) return;

        this.close();
        this.onGoProductInfo();
      });

      /* 오버레이에서 누른 경우에만 닫기 */
      this.rootEl.addEventListener('mousedown', (event) => {
        if (event.target === this.rootEl) this.close();
      });
    }

    /* ---------- 상품 선택 (검색형 콤보박스) ---------- */

    _renderProductList(keyword) {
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
              '<span class="lu-combo__code">' + (product.options || []).length + '개 옵션</span>' +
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
      this._renderOptionInputs();
    }

    _openList() {
      this.listEl.classList.add('is-open');
    }

    _closeList() {
      this.listEl.classList.remove('is-open');
    }


    /* ---------- 옵션 선택 · 반품 수량 입력 ---------- */

    _renderOptionInputs() {
      if (!this.selectedProduct) {
        this.optionsEl.innerHTML =
          '<p class="lu-form__notice">상품을 선택하면 [상품정보]에 등록된 옵션이 표시됩니다.</p>';
        this._setSubmitEnabled(false);
        return;
      }

      const options = this.selectedProduct.options || [];

      if (!options.length) {
        this.optionsEl.innerHTML =
          '<p class="lu-form__notice">등록된 상품 옵션이 없습니다.<br>' +
            '상품정보에서 먼저 옵션을 등록해주세요.</p>' +
          '<div class="lu-form__actions">' +
            '<button type="button" class="lu-btn" data-action="go-product-info">상품정보로 이동</button>' +
          '</div>';
        this._setSubmitEnabled(false);
        return;
      }

      const radioRows = options.map(function (option) {
        return (
          '<label class="lu-option-row lu-option-row--select">' +
            '<span class="lu-option-row__name">' + escapeHtml(option) + '</span>' +
            '<input type="radio" name="lu-return-option" class="lu-option-row__radio" ' +
              'value="' + escapeHtml(option) + '" aria-label="' + escapeHtml(option) + ' 선택">' +
          '</label>'
        );
      }).join('');

      this.optionsEl.innerHTML =
        '<p class="lu-form__label lu-form__label--block">반품 옵션 / 컬러 *</p>' +
        '<div class="lu-option-list">' + radioRows + '</div>' +
        '<div class="lu-option-list">' +
          '<div class="lu-option-row">' +
            '<span class="lu-option-row__name">반품 수량 *</span>' +
            '<input type="number" min="1" step="1" inputmode="numeric" ' +
              'class="lu-form__input lu-option-row__input" id="lu-return-quantity" value="1" ' +
              'aria-label="반품 수량">' +
          '</div>' +
        '</div>';

      this._setSubmitEnabled(true);
    }

    _setSubmitEnabled(enabled) {
      this.submitBtn.disabled = !enabled;
    }

    /* ---------- 등록 ---------- */

    _submit() {
      if (!this.selectedProduct) {
        this._showError('상품을 선택하세요.');
        return;
      }

      const customerName = this.customerInputEl.value.trim();
      if (!customerName) {
        this._showError('고객명을 입력하세요.');
        return;
      }

      const selected = this.optionsEl.querySelector('input[name="lu-return-option"]:checked');
      if (!selected) {
        this._showError('반품할 옵션 / 컬러를 선택하세요.');
        return;
      }

      const quantityEl = this.optionsEl.querySelector('#lu-return-quantity');
      const quantity = Number(quantityEl.value) || 0;
      if (quantity <= 0) {
        this._showError('반품 수량을 1개 이상 입력하세요.');
        return;
      }

      this._run({
        customerName: customerName,
        product: this.selectedProduct,
        option: selected.value,
        quantity: quantity
      });
    }

    /** 저장 시도 — 실패하면 모달을 닫지 않고 오류를 보여줍니다 (D1 저장 오류 등) */
    async _run(values) {
      this.submitBtn.disabled = true;

      try {
        await this.onSubmit(values);
      } catch (error) {
        this.submitBtn.disabled = false;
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

  window.LuviniAdmin.AdminReturnModal = AdminReturnModal;
})();

