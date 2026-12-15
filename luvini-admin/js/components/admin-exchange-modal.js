/* ============================================================
   러비니 어드민 — 교환건 등록 · 수정 모달 컴포넌트
   [상품정보] 등록 상품 선택(검색형 콤보박스) → 옵션/컬러 선택
   → 교환일(캘린더) → 상태(접수 · 교환대기중 · 교환완료) → 메모
   * 교환대기중은 교환일을 반드시 선택해야 저장됩니다.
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

  class AdminExchangeModal {
    constructor() {
      this.rootEl = null;
      this.listEl = null;
      this.productInputEl = null;
      this.optionsEl = null;
      this.statusEl = null;
      this.memoEl = null;
      this.dateTextEl = null;
      this.datePicker = null;
      this.pickupTextEl = null;
      this.pickupPicker = null;
      this.submitBtn = null;

      this.products = [];
      this.selectedProduct = null;
      this.exchangeDate = '';
      this.pickupDate = '';
      this.singleOption = false;
      this.onSubmit = null;
      this.onGoProductInfo = null;
    }

    /**
     * @param {HTMLElement} container 모달을 붙일 어드민 루트
     * @param {Array} products 상품 선택 목록 ([상품정보] 등록 상품 · 옵션 포함)
     * @param {{onSubmit: Function, onGoProductInfo: Function}} handlers
     * @param {Object} [existing] 수정 시 기존 교환건
     */
    open(container, products, handlers, existing) {
      const h = handlers || {};

      this.products = products || [];
      this.selectedProduct = null;
      this.exchangeDate = '';
      this.pickupDate = '';
      this.singleOption = !!existing;   /* 수정은 1건 = 1옵션이므로 한 옵션만 선택 */
      this.onSubmit = h.onSubmit;
      this.onGoProductInfo = h.onGoProductInfo;

      this.rootEl = document.createElement('div');
      this.rootEl.className = 'lu-modal';
      this.rootEl.innerHTML = this._template(existing);
      container.appendChild(this.rootEl);

      this.listEl = this.rootEl.querySelector('#lu-exchange-product-list');
      this.productInputEl = this.rootEl.querySelector('#lu-exchange-product');
      this.optionsEl = this.rootEl.querySelector('#lu-exchange-options');
      this.statusEl = this.rootEl.querySelector('#lu-exchange-status');
      this.memoEl = this.rootEl.querySelector('#lu-exchange-memo');
      this.dateTextEl = this.rootEl.querySelector('#lu-exchange-date-text');
      this.pickupTextEl = this.rootEl.querySelector('#lu-exchange-pickup-text');
      this.submitBtn = this.rootEl.querySelector('[data-action="submit"]');

      this.datePicker = new window.LuviniAdmin.AdminDatePicker({
        onSelect: (dateKey) => this._setDate(dateKey)
      });
      this.datePicker.mount(this.rootEl.querySelector('#lu-exchange-calendar'));

      this.pickupPicker = new window.LuviniAdmin.AdminDatePicker({
        onSelect: (dateKey) => this._setPickupDate(dateKey)
      });
      this.pickupPicker.mount(this.rootEl.querySelector('#lu-exchange-pickup-calendar'));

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
      const title = editing ? '교환건 수정' : '교환건 추가';

      const statusOptions = window.LuviniAdmin.ExchangeStatus.ALL.map(function (status) {
        return '<option value="' + status.value + '">' + status.label + '</option>';
      }).join('');

      return (
        '<div class="lu-modal__dialog" role="dialog" aria-modal="true" aria-label="' + title + '">' +
          '<h2 class="lu-modal__title">' + title + '</h2>' +
          '<p class="lu-form__error" hidden></p>' +

          '<label class="lu-form__label" for="lu-exchange-product">상품 *</label>' +
          '<div class="lu-combo">' +
            '<input type="text" id="lu-exchange-product" class="lu-form__input" ' +
              'placeholder="상품명 · 도매상품명 · 상품코드로 검색" autocomplete="off">' +
            '<ul class="lu-combo__list" id="lu-exchange-product-list"></ul>' +
          '</div>' +

          '<div id="lu-exchange-options"></div>' +

          '<p class="lu-form__label lu-form__label--block">교환 가는날 (교환대기중은 필수)</p>' +
          '<p class="lu-form__hint" id="lu-exchange-date-text">날짜를 선택하세요. (예: 11/3 화밤)</p>' +
          '<div id="lu-exchange-calendar"></div>' +

          '<p class="lu-form__label lu-form__label--block">교환 픽업날 (선택)</p>' +
          '<p class="lu-form__hint" id="lu-exchange-pickup-text">날짜를 선택하세요. (예: 11/5 목밤)</p>' +
          '<div id="lu-exchange-pickup-calendar"></div>' +

          '<label class="lu-form__label lu-form__label--block" for="lu-exchange-status">상태 *</label>' +
          '<select id="lu-exchange-status" class="lu-select lu-select--block" aria-label="교환 상태">' +
            statusOptions +
          '</select>' +

          '<label class="lu-form__label lu-form__label--block" for="lu-exchange-memo">메모 (선택)</label>' +
          '<textarea id="lu-exchange-memo" class="lu-form__textarea" rows="3" ' +
            'placeholder="예: 봉제 마감 불량 · 거래처 확인 완료"></textarea>' +

          '<div class="lu-modal__actions">' +
            '<button type="button" class="lu-btn" data-action="cancel">취소</button>' +
            '<button type="button" class="lu-btn lu-btn--primary" data-action="submit">' +
              (editing ? '저장' : '등록') +
            '</button>' +
          '</div>' +
        '</div>'
      );
    }

    /** 수정 시 기존 값 채우기 (상품 · 옵션 · 교환일 · 상태 · 메모) */
    _fillExisting(existing) {
      const product = this.products.filter(function (item) {
        return item.code === existing.productCode;
      })[0];

      if (product) {
        this.selectedProduct = product;
        this.productInputEl.value = product.name;
        this._renderOptionInputs();
        this._fillOptionValues(existing);
      }

      this.statusEl.value = existing.status || 'received';
      this.memoEl.value = existing.memo || '';

      if (existing.exchangeDate) this.datePicker.setValue(existing.exchangeDate);
      if (existing.pickupDate) this.pickupPicker.setValue(existing.pickupDate);
    }

    /** 기존 교환건의 옵션 체크 + 옵션별 수량 채우기 */
    _fillOptionValues(existing) {
      const checks = this.optionsEl.querySelectorAll('.lu-exchange-option');
      const quantities = this.optionsEl.querySelectorAll('.lu-exchange-qty');

      Array.prototype.forEach.call(checks, function (checkbox, index) {
        if (checkbox.value !== existing.option) return;

        checkbox.checked = true;
        if (quantities[index] && existing.quantity) quantities[index].value = existing.quantity;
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

      /* 옵션 없음 → 상품정보로 이동 */
      this.optionsEl.addEventListener('click', (event) => {
        if (!event.target.closest('[data-action="go-product-info"]')) return;

        this.close();
        this.onGoProductInfo();
      });

      /* 교환 수량 — 숫자만 허용 */
      this.optionsEl.addEventListener('input', (event) => {
        const input = event.target.closest('.lu-exchange-qty');
        if (!input) return;

        const cleaned = input.value.replace(/[^0-9]/g, '');
        if (input.value !== cleaned) input.value = cleaned;
      });

      /* 수정은 1건 = 1옵션이므로 한 옵션만 선택되게 처리 */
      this.optionsEl.addEventListener('change', (event) => {
        const checkbox = event.target;

        if (!this.singleOption || !checkbox.checked) return;
        if (!checkbox.classList.contains('lu-exchange-option')) return;

        Array.prototype.forEach.call(
          this.optionsEl.querySelectorAll('.lu-exchange-option'),
          function (item) {
            if (item !== checkbox) item.checked = false;
          }
        );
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

    /* ---------- 옵션 / 컬러 선택 ---------- */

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

      const optionRows = options.map(function (option) {
        return (
          '<div class="lu-option-row lu-option-row--select">' +
            '<label class="lu-option-row__check">' +
              '<input type="checkbox" class="lu-exchange-option" ' +
                'value="' + escapeHtml(option) + '" aria-label="' + escapeHtml(option) + ' 선택">' +
              '<span class="lu-option-row__name">' + escapeHtml(option) + '</span>' +
            '</label>' +
            '<input type="number" min="1" step="1" inputmode="numeric" ' +
              'class="lu-form__input lu-option-row__input lu-exchange-qty" value="1" ' +
              'aria-label="' + escapeHtml(option) + ' 교환 수량">' +
          '</div>'
        );
      }).join('');

      this.optionsEl.innerHTML =
        '<p class="lu-form__label lu-form__label--block">교환 옵션 / 컬러 * (여러 개 선택 가능)</p>' +
        '<div class="lu-option-list">' + optionRows + '</div>';

      this._setSubmitEnabled(true);
    }

    _setSubmitEnabled(enabled) {
      this.submitBtn.disabled = !enabled;
    }

    /* ---------- 교환 가는날 · 픽업날 ---------- */

    _setDate(dateKey) {
      this.exchangeDate = dateKey;
      this.dateTextEl.textContent = window.LuviniAdmin.DateUtil.formatExchangeDay(dateKey);
      this.dateTextEl.classList.add('is-set');
    }

    _setPickupDate(dateKey) {
      this.pickupDate = dateKey;
      this.pickupTextEl.textContent = window.LuviniAdmin.DateUtil.formatExchangeDay(dateKey);
      this.pickupTextEl.classList.add('is-set');
    }

    /* ---------- 등록 · 저장 ---------- */

    _submit() {
      if (!this.selectedProduct) {
        this._showError('상품을 선택하세요.');
        return;
      }

      const items = this._collectItems();

      if (!items.length) {
        this._showError('교환할 옵션 / 컬러를 선택하세요.');
        return;
      }

      if (items.some(function (item) { return item.quantity <= 0; })) {
        this._showError('교환 수량을 1개 이상 입력하세요.');
        return;
      }

      const status = this.statusEl.value;

      /* 교환대기중일 때는 언제 교환 가는지 날짜를 반드시 기록합니다 */
      if (status === 'waiting' && !this.exchangeDate) {
        this._showError('교환대기중은 교환 가는날을 선택해야 합니다.');
        return;
      }

      this._run({
        product: this.selectedProduct,
        items: items,
        exchangeDate: this.exchangeDate,
        pickupDate: this.pickupDate,
        status: status,
        memo: this.memoEl.value.trim()
      });
    }

    /** 체크된 옵션 + 옵션별 교환 수량 수집 */
    _collectItems() {
      const items = [];

      Array.prototype.forEach.call(this.optionsEl.querySelectorAll('.lu-option-row'), function (row) {
        const checkbox = row.querySelector('.lu-exchange-option');
        if (!checkbox || !checkbox.checked) return;

        const quantityEl = row.querySelector('.lu-exchange-qty');
        items.push({
          option: checkbox.value,
          quantity: Number(quantityEl && quantityEl.value) || 0
        });
      });

      return items;
    }

    /** 저장 시도 — 실패하면 모달을 닫지 않고 오류를 보여줍니다 */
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

  window.LuviniAdmin.AdminExchangeModal = AdminExchangeModal;
})();
