/* ============================================================
   러비니 어드민 — 재고 등록 모달 컴포넌트
   상품 선택(검색형 콤보박스) → 상품정보 옵션 자동 표시 → 옵션별 수량 입력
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

  class AdminStockModal {
    constructor() {
      this.rootEl = null;
      this.listEl = null;
      this.productInputEl = null;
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
     * @param {{productCode: string, quantities: Object}} [existing] 수정 시 기존 재고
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

      this.listEl = this.rootEl.querySelector('#lu-stock-product-list');
      this.productInputEl = this.rootEl.querySelector('#lu-stock-product');
      this.optionsEl = this.rootEl.querySelector('#lu-stock-options');
      this.submitBtn = this.rootEl.querySelector('[data-action="submit"]');

      this._bindEvents();
      this._renderProductList('');
      this._renderOptionInputs();
      if (existing) this._fillExisting(existing);
      this.productInputEl.focus();
      this._closeList();   /* 자동 포커스로 목록이 열리지 않도록 */
    }

    close() {
      if (!this.rootEl) return;
      this.rootEl.remove();
      this.rootEl = null;
    }

    _template(existing) {
      const editing = !!existing;
      const title = editing ? '재고 수정' : '재고 등록';

      return (
        '<div class="lu-modal__dialog" role="dialog" aria-modal="true" aria-label="' + title + '">' +
          '<h2 class="lu-modal__title">' + title + '</h2>' +
          '<p class="lu-form__error" hidden></p>' +

          '<label class="lu-form__label" for="lu-stock-product">상품 *</label>' +
          '<div class="lu-combo">' +
            '<input type="text" id="lu-stock-product" class="lu-form__input" ' +
              'placeholder="상품명 · 도매상품명 · 상품코드로 검색" autocomplete="off">' +
            '<ul class="lu-combo__list" id="lu-stock-product-list"></ul>' +
          '</div>' +

          '<div id="lu-stock-options"></div>' +

          '<div class="lu-modal__actions">' +
            '<button type="button" class="lu-btn" data-action="cancel">취소</button>' +
            '<button type="button" class="lu-btn lu-btn--primary" data-action="submit">' +
              (editing ? '저장' : '등록') +
            '</button>' +
          '</div>' +
        '</div>'
      );
    }

    /** 수정 시 기존 재고 값 채우기 (상품 · 옵션별 수량) */
    _fillExisting(existing) {
      const product = this.products.filter(function (item) {
        return item.code === existing.productCode;
      })[0];

      if (!product) return;

      this.selectedProduct = product;
      this.productInputEl.value = product.name;
      this._renderOptionInputs();

      const quantities = existing.quantities || {};

      Array.prototype.forEach.call(this.optionsEl.querySelectorAll('[data-option]'), function (input) {
        const value = quantities[input.dataset.option];
        if (value != null) input.value = value;
      });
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

      /* 옵션 수량 — 숫자만 허용 */
      this.optionsEl.addEventListener('input', (event) => {
        const input = event.target.closest('[data-option]');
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

    /* ---------- 옵션별 수량 입력 ---------- */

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

      this.optionsEl.innerHTML =
        '<p class="lu-form__label lu-form__label--block">등록된 옵션</p>' +
        '<div class="lu-option-list">' +
          options.map(function (option) {
            return (
              '<div class="lu-option-row">' +
                '<span class="lu-option-row__name">' + escapeHtml(option) + '</span>' +
                '<input type="number" min="0" step="1" inputmode="numeric" ' +
                  'class="lu-form__input lu-option-row__input" ' +
                  'data-option="' + escapeHtml(option) + '" value="0" ' +
                  'aria-label="' + escapeHtml(option) + ' 재고 수량">' +
              '</div>'
            );
          }).join('') +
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

      const inputs = Array.prototype.slice.call(this.optionsEl.querySelectorAll('[data-option]'));

      if (!inputs.length) {
        this._showError('등록된 상품 옵션이 없습니다. 상품정보에서 옵션을 먼저 등록하세요.');
        return;
      }

      const entries = inputs.map(function (input) {
        return {
          option: input.dataset.option,
          quantity: Number(input.value) || 0
        };
      });

      this._run(this.selectedProduct, entries);
    }

    /** 저장 시도 — 실패하면 모달을 닫지 않고 오류를 보여줍니다 (D1 저장 오류 등) */
    async _run(product, entries) {
      this.submitBtn.disabled = true;

      try {
        await this.onSubmit(product, entries);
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

  window.LuviniAdmin.AdminStockModal = AdminStockModal;
})();
