/* ============================================================
   러비니 어드민 — 상품 등록 모달 컴포넌트
   썸네일(이미지 URL) · 판매자 상품코드 · 상품명 · 옵션 · 거래처명 · 도매상품명 입력
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  const FIELDS = [
    { key: 'thumbnail', label: '썸네일 (이미지 URL)', placeholder: 'https://example.com/thumb.jpg' },
    { key: 'sellerCode', label: '판매자 상품코드', placeholder: '예: LV-1006', required: true },
    { key: 'name', label: '상품명', placeholder: '예: 베이직 코튼 반팔 티셔츠', required: true },
    { key: 'options', label: '옵션', type: 'chips', placeholder: '옵션 입력 후 Enter (예: 블랙)' },
    { key: 'price', label: '판매가 (원)', type: 'number', placeholder: '예: 19900' },
    { key: 'cost', label: '원가 (원)', type: 'number', placeholder: '예: 9000' },
    { key: 'vendorName', label: '거래처명', placeholder: '예: 동대문 A도매' },
    { key: 'contact', label: '연락처', placeholder: '예: 010-2345-6789' },
    { key: 'kakao', label: '카카오톡', placeholder: '예: luvini_a' },
    { key: 'wholesaleName', label: '도매상품명', placeholder: '예: 코튼 반팔 20수' }
  ];

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  class AdminProductModal {
    constructor() {
      this.rootEl = null;
      this.optionInputEl = null;
      this.chipsEl = null;
      this.options = [];

      this.typeEl = null;
      this.normalOptionsEl = null;
      this.clearanceEl = null;
      this.optionRowsEl = null;

      this.productType = 'normal';
      this.optionRows = [];
      this.sourceProducts = [];
      this.stockGroups = [];

      this.onSubmit = null;
    }

    /**
     * @param {HTMLElement} container 모달을 붙일 어드민 루트
     * @param {Function} onSubmit 등록/저장 데이터 전달 콜백
     * @param {Object} [product] 수정 시 기존 상품 데이터
     * @param {{products: Array, stockGroups: Array}} [context] 원본 상품 선택 · 연동 재고 표시용
     */
    open(container, onSubmit, product, context) {
      const ctx = context || {};

      this.onSubmit = onSubmit;
      this.sourceProducts = this._normalizeSourceProducts(ctx.products);
      this.stockGroups = ctx.stockGroups || [];

      this.productType = product && product.productType === 'clearance' ? 'clearance' : 'normal';
      this.options = product && Array.isArray(product.options) ? product.options.slice() : [];
      this.optionRows = this._initialOptionRows(product);

      this.rootEl = document.createElement('div');
      this.rootEl.className = 'lu-modal';
      this.rootEl.innerHTML = this._template(product);
      container.appendChild(this.rootEl);

      this.optionInputEl = this.rootEl.querySelector('#lu-product-option-input');
      this.chipsEl = this.rootEl.querySelector('#lu-product-chips');
      this.typeEl = this.rootEl.querySelector('#lu-product-type');
      this.normalOptionsEl = this.rootEl.querySelector('#lu-product-options-normal');
      this.clearanceEl = this.rootEl.querySelector('#lu-product-options-clearance');
      this.optionRowsEl = this.rootEl.querySelector('#lu-co-rows');

      if (product) this._fillFields(product);
      this._renderChips();
      this._renderOptionRows();
      this._setType(this.productType);

      this._bindEvents();
      this.rootEl.querySelector('.lu-form__input').focus();
    }

    /** 수정 시 기존 값 채우기 */
    _fillFields(product) {
      FIELDS.forEach((field) => {
        if (field.type === 'chips') return;

        this.rootEl.querySelector('#lu-product-' + field.key).value = product[field.key] || '';
      });
    }

    /* ---------- 재고정리 옵션 (옵션별 도매정보 · 원본 재고 연동) ---------- */

    /**
     * 원본 상품 후보 정규화
     * - 상품정보 페이지는 sellerCode, 재고 모달은 code 를 쓰므로 둘 다 받아 code 로 통일합니다.
     */
    _normalizeSourceProducts(products) {
      return (products || []).filter(function (item) {
        return item.productType !== 'clearance';
      }).map(function (item) {
        const code = String(item.code || item.sellerCode || '').trim();
        const name = String(item.name || '').trim();

        return {
          code: code,
          name: name,
          label: code + ' · ' + name,
          vendorName: item.vendorName || '',
          wholesaleName: item.wholesaleName || '',
          options: Array.isArray(item.options) ? item.options.slice() : []
        };
      }).filter(function (item) {
        return item.code;   /* 코드 없는 행은 선택 목록에서 제외 */
      });
    }

    _blankRow() {
      return {
        name: '', sourceProductCode: '', sourceOptionName: '',
        wholesaleName: '', vendorName: '', price: 0, cost: 0
      };
    }

    /** 수정 시 옵션 → 옵션 행 (옵션별 도매정보 · 원본 링크 포함) */
    _initialOptionRows(product) {
      if (!product) return this.productType === 'clearance' ? [this._blankRow()] : [];

      const meta = Array.isArray(product.optionMeta) ? product.optionMeta : [];
      const options = Array.isArray(product.options) ? product.options : [];

      return options.map((name) => {
        const found = meta.filter(function (item) { return item.name === name; })[0] || {};

        return {
          name: name,
          sourceProductCode: found.sourceProductCode || '',
          sourceOptionName: found.sourceOptionName || '',
          wholesaleName: found.wholesaleName || '',
          vendorName: found.vendorName || '',
          price: Number(found.price) || 0,
          cost: Number(found.cost) || 0
        };
      });
    }

    _sourceProduct(code) {
      return this.sourceProducts.filter(function (item) {
        return item.code === code;
      })[0] || null;
    }

    /** 선택된 원본 상품의 표시 문구 (코드 · 상품명) */
    _sourceLabel(code) {
      const product = this._sourceProduct(code);
      return product ? product.label : '';
    }

    /** 입력한 문구 → 원본 상품 (검색 목록에서 고른 경우) */
    _resolveSource(text) {
      const target = String(text || '').trim();
      if (!target) return null;

      return this.sourceProducts.filter(function (item) {
        return item.label === target;
      })[0] || null;
    }

    /** 연결된 원본 재고 표시 (일반 재고 + 반품 재고) */
    _stockLabel(row) {
      if (!row.sourceProductCode) return '-';

      const group = this.stockGroups.filter(function (item) {
        return item.productCode === row.sourceProductCode && !item.isClearance;
      })[0];

      if (!group) return '재고 없음';

      const normal = (group.normalOptions || []).filter(function (item) {
        return item.option === row.sourceOptionName;
      })[0];

      const returns = (group.returnItems || []).filter(function (item) {
        return item.option === row.sourceOptionName;
      }).reduce(function (sum, item) {
        return sum + item.quantity;
      }, 0);

      const quantity = (normal ? normal.quantity : 0) + returns;

      return '재고 ' + quantity + '개';
    }

    close() {
      if (!this.rootEl) return;
      this.rootEl.remove();
      this.rootEl = null;
    }

    _template(product) {
      const editing = !!product;
      const title = editing ? '상품 수정' : '상품 등록';

      const fields = FIELDS.map((field) => this._fieldTemplate(field)).join('');

      return (
        '<div class="lu-modal__dialog" role="dialog" aria-modal="true" aria-label="' + title + '">' +
          '<h2 class="lu-modal__title">' + title + '</h2>' +
          '<p class="lu-form__error" hidden></p>' +
          '<div class="lu-form__field">' +
            '<span class="lu-form__label">상품 유형</span>' +
            '<div class="lu-segmented" id="lu-product-type">' +
              '<button type="button" class="lu-segmented__item" data-type="normal">일반 상품</button>' +
              '<button type="button" class="lu-segmented__item" data-type="clearance">재고정리</button>' +
            '</div>' +
            '<p class="lu-form__hint">재고정리는 옵션마다 도매상품명 · 도매거래처가 다르고, ' +
              '원본 상품의 남은 재고를 사용합니다.</p>' +
          '</div>' +
          fields +
          '<div class="lu-modal__actions">' +
            '<button type="button" class="lu-btn" data-action="cancel">취소</button>' +
            '<button type="button" class="lu-btn lu-btn--primary" data-action="submit">' +
              (editing ? '저장' : '등록') +
            '</button>' +
          '</div>' +
        '</div>'
      );
    }

    _fieldTemplate(field) {
      if (field.type === 'number') {
        return (
          '<label class="lu-form__field" id="lu-product-field-' + field.key + '">' +
            '<span class="lu-form__label">' + escapeHtml(field.label) + '</span>' +
            '<input type="number" min="0" step="1" inputmode="numeric" ' +
              'id="lu-product-' + field.key + '" class="lu-form__input" ' +
              'placeholder="' + escapeHtml(field.placeholder || '') + '" autocomplete="off">' +
          '</label>'
        );
      }

      if (field.type === 'chips') return this._optionsFieldTemplate(field);

      return (
        '<label class="lu-form__field" id="lu-product-field-' + field.key + '">' +
          '<span class="lu-form__label">' + escapeHtml(field.label) +
            (field.required ? ' *' : '') + '</span>' +
          '<input type="text" id="lu-product-' + field.key + '" class="lu-form__input" ' +
            'placeholder="' + escapeHtml(field.placeholder || '') + '" autocomplete="off">' +
        '</label>'
      );
    }

    /** 옵션 입력 — 일반(태그) / 재고정리(옵션별 도매정보 · 원본 재고 표) */
    _optionsFieldTemplate(field) {
      return (
        '<div class="lu-form__field">' +
          '<span class="lu-form__label">' + escapeHtml(field.label) + '</span>' +

          '<div id="lu-product-options-normal">' +
            '<div class="lu-chips" id="lu-product-chips"></div>' +
            '<input type="text" id="lu-product-option-input" class="lu-form__input" ' +
              'placeholder="' + escapeHtml(field.placeholder || '') + '" autocomplete="off">' +
          '</div>' +

          '<div id="lu-product-options-clearance" hidden>' +
            '<p class="lu-form__hint lu-co-guide">' +
              '옵션명은 에이블리에 올릴 옵션명과 똑같이 입력하세요. (예: A001-블랙)<br>' +
              '색상/코드를 "/" 앞에 둡니다. (A001-블랙/FREE → "A001-블랙"로 인식)<br>' +
              '옵션명에 (킵) · (합) 은 입력하지 마세요. 자동으로 붙습니다.' +
            '</p>' +
            '<div class="lu-co-head">' +
              '<span>옵션명</span><span>원본 상품 (검색)</span><span>원본 옵션</span>' +
              '<span>도매상품명</span><span>도매거래처</span><span>판매가</span><span>원가</span>' +
              '<span>연동 재고</span><span></span>' +
            '</div>' +
            '<div id="lu-co-rows"></div>' +
            '<div class="lu-co-actions">' +
              '<button type="button" class="lu-btn" data-action="add-option-row">' +
                '<i class="fa-solid fa-plus" aria-hidden="true"></i>옵션 추가</button>' +
            '</div>' +
            '<datalist id="lu-co-source-list">' +
              this.sourceProducts.map(function (product) {
                return '<option value="' + escapeHtml(product.label) + '"></option>';
              }).join('') +
            '</datalist>' +
          '</div>' +
        '</div>'
      );
    }

    /* ---------- 재고정리 옵션 행 렌더 ---------- */

    _renderOptionRows() {
      if (!this.optionRowsEl) return;

      if (!this.optionRows.length) this.optionRows.push(this._blankRow());

      this.optionRowsEl.innerHTML = this.optionRows.map((row, index) => (
        this._optionRowTemplate(row, index)
      )).join('');
    }

    _optionRowTemplate(row, index) {
      const sourceLabel = this._sourceLabel(row.sourceProductCode) || row.sourceProductCode || '';
      const source = this._sourceProduct(row.sourceProductCode);
      let optionOptions = '<option value="">원본 상품 먼저 선택</option>';

      if (source) {
        const options = source.options || [];

        optionOptions = options.length
          ? '<option value="">옵션 선택</option>' + options.map(function (option) {
            return '<option value="' + escapeHtml(option) + '"' +
              (option === row.sourceOptionName ? ' selected' : '') + '>' + escapeHtml(option) + '</option>';
          }).join('')
          : '<option value="">옵션 없음</option>';
      }

      return (
        '<div class="lu-co-row" data-index="' + index + '">' +
          '<input type="text" class="lu-form__input" data-role="name" placeholder="예: A001-블랙" ' +
            'autocomplete="off" value="' + escapeHtml(row.name) + '">' +
          '<input type="text" class="lu-form__input" data-role="source" list="lu-co-source-list" ' +
            'placeholder="상품명 · 코드 검색" autocomplete="off" value="' + escapeHtml(sourceLabel) + '">' +
          '<select class="lu-form__input lu-select" data-role="sourceOption">' + optionOptions + '</select>' +
          '<input type="text" class="lu-form__input" data-role="wholesaleName" placeholder="도매상품명" ' +
            'autocomplete="off" value="' + escapeHtml(row.wholesaleName) + '">' +
          '<input type="text" class="lu-form__input" data-role="vendorName" placeholder="도매거래처" ' +
            'autocomplete="off" value="' + escapeHtml(row.vendorName) + '">' +
          '<input type="number" min="0" step="1" inputmode="numeric" class="lu-form__input" data-role="price" ' +
            'placeholder="판매가" value="' + (Number(row.price) || 0) + '">' +
          '<input type="number" min="0" step="1" inputmode="numeric" class="lu-form__input" data-role="cost" ' +
            'placeholder="원가" value="' + (Number(row.cost) || 0) + '">' +
          '<span class="lu-co-stock" data-role="stock">' + escapeHtml(this._stockLabel(row)) + '</span>' +
          '<button type="button" class="lu-icon-btn lu-icon-btn--danger" data-action="remove-option-row" ' +
            'data-index="' + index + '" title="옵션 삭제">' +
            '<i class="fa-solid fa-xmark" aria-hidden="true"></i></button>' +
        '</div>'
      );
    }

    /** 옵션 행의 연동 재고 표시만 갱신 */
    _updateStockLabel(index) {
      const rowEl = this.optionRowsEl.querySelector('.lu-co-row[data-index="' + index + '"]');
      if (!rowEl) return;

      const target = rowEl.querySelector('[data-role="stock"]');
      if (target) target.textContent = this._stockLabel(this.optionRows[index]);
    }

    /** 상품 유형 전환 — 재고정리 상품은 상품 단위 도매정보를 숨김 */
    _setType(type) {
      this.productType = type === 'clearance' ? 'clearance' : 'normal';

      Array.prototype.slice.call(this.typeEl.querySelectorAll('[data-type]')).forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.type === this.productType);
      });

      this.normalOptionsEl.hidden = this.productType !== 'normal';
      this.clearanceEl.hidden = this.productType !== 'clearance';

      ['vendorName', 'contact', 'kakao', 'wholesaleName', 'price', 'cost'].forEach((key) => {
        const fieldEl = this.rootEl.querySelector('#lu-product-field-' + key);
        if (fieldEl) fieldEl.hidden = this.productType === 'clearance';
      });

      const dialogEl = this.rootEl.querySelector('.lu-modal__dialog');
      if (dialogEl) dialogEl.classList.toggle('lu-modal__dialog--wide', this.productType === 'clearance');

      if (this.productType === 'clearance') this._renderOptionRows();
    }

    _bindEvents() {
      this.rootEl.querySelector('[data-action="cancel"]')
        .addEventListener('click', () => this.close());

      this.rootEl.querySelector('[data-action="submit"]')
        .addEventListener('click', () => this._submit());

      /* 옵션 태그 — Enter 로 개별 추가 */
      this.optionInputEl.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;

        event.preventDefault();
        this._addOption(this.optionInputEl.value);
      });

      /* 금액 입력 — 숫자만 허용 */
      this.rootEl.addEventListener('input', (event) => {
        const input = event.target.closest('input[type="number"]');
        if (!input) return;

        const cleaned = input.value.replace(/[^0-9]/g, '');
        if (input.value !== cleaned) input.value = cleaned;
      });

      /* 옵션 태그 — × 로 개별 삭제 (이벤트 위임) */
      this.chipsEl.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-action="remove-option"]');
        if (btn) this._removeOption(btn.dataset.value);
      });

      /* 상품 유형 — 일반 ↔ 재고정리 (옵션 입력 방식 전환) */
      this.typeEl.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-type]');
        if (!btn || btn.dataset.type === this.productType) return;

        const self = this;

        if (btn.dataset.type === 'clearance') {
          /* 일반 옵션(태그) → 재고정리 옵션 행 (이미 연결한 원본 링크는 유지) */
          this.optionRows = this.options.map(function (name) {
            const existing = self.optionRows.filter(function (row) { return row.name === name; })[0];
            return existing || Object.assign(self._blankRow(), { name: name });
          });
          this.options = [];
          this._renderChips();
        } else {
          /* 재고정리 옵션 행 → 일반 옵션(태그) — 옵션 행은 유지해 다시 전환해도 링크 보존 */
          this.options = this.optionRows.map(function (row) { return row.name; }).filter(Boolean);
          this._renderChips();
        }

        this._setType(btn.dataset.type);
      });

      /* 재고정리 옵션 — 추가 · 삭제 (이벤트 위임) */
      this.clearanceEl.addEventListener('click', (event) => {
        if (event.target.closest('[data-action="add-option-row"]')) {
          this.optionRows.push(this._blankRow());
          this._renderOptionRows();
          return;
        }

        const removeBtn = event.target.closest('[data-action="remove-option-row"]');
        if (removeBtn) {
          this.optionRows.splice(Number(removeBtn.dataset.index), 1);
          this._renderOptionRows();
        }
      });

      /* 재고정리 옵션 — 텍스트 · 금액 입력 */
      this.optionRowsEl.addEventListener('input', (event) => {
        const rowEl = event.target.closest('.lu-co-row');
        const role = event.target.dataset.role;
        const roles = ['name', 'wholesaleName', 'vendorName', 'price', 'cost'];

        if (!rowEl || roles.indexOf(role) === -1) return;

        const index = Number(rowEl.dataset.index);

        /* 금액은 숫자만 저장 (입력창 숫자 정리 규칙과 동일) */
        if (role === 'price' || role === 'cost') {
          this.optionRows[index][role] = String(event.target.value || '').replace(/[^0-9]/g, '');
          return;
        }

        this.optionRows[index][role] = event.target.value;
      });

      /* 재고정리 옵션 — 원본 상품/옵션 선택 (도매정보 자동 채움 · 연동 재고 표시) */
      this.optionRowsEl.addEventListener('change', (event) => {
        const rowEl = event.target.closest('.lu-co-row');
        const role = event.target.dataset.role;
        if (!rowEl || (role !== 'source' && role !== 'sourceOption')) return;

        const index = Number(rowEl.dataset.index);
        const row = this.optionRows[index];

        if (role === 'source') {
          const product = this._resolveSource(event.target.value);

          /* 검색 목록에 없는 문구면 기존 선택으로 되돌림 */
          if (!product) {
            event.target.value = this._sourceLabel(row.sourceProductCode) || row.sourceProductCode || '';
            return;
          }

          row.sourceProductCode = product.code;
          row.sourceOptionName = '';
          row.wholesaleName = product.wholesaleName || '';
          row.vendorName = product.vendorName || '';
          this._renderOptionRows();
          return;
        }

        row.sourceOptionName = event.target.value;
        this._updateStockLabel(index);
      });

      /* 오버레이에서 누른 경우에만 닫기
         (입력창에서 드래그를 시작해 오버레이에서 마우스를 뗀 경우 닫히지 않도록 mousedown 기준) */
      this.rootEl.addEventListener('mousedown', (event) => {
        if (event.target === this.rootEl) this.close();
      });
    }

    _submit() {
      const values = { productType: this.productType };

      FIELDS.forEach((field) => {
        if (field.type === 'chips') return;

        if (field.type === 'number') {
          const raw = this.rootEl.querySelector('#lu-product-' + field.key).value.trim();
          values[field.key] = raw ? Math.max(0, Math.round(Number(raw))) : 0;
          return;
        }

        values[field.key] = this.rootEl.querySelector('#lu-product-' + field.key).value.trim();
      });

      const missing = FIELDS.filter((field) => field.required && !values[field.key]);
      if (missing.length) {
        this._showError("'" + missing[0].label + "' 항목을 입력하세요.");
        return;
      }

      if (this.productType === 'clearance') {
        let rows;

        try {
          rows = this._collectOptionRows();
        } catch (error) {
          this._showError(error.message);
          return;
        }

        values.options = rows.map(function (row) { return row.name; });
        values.optionMeta = rows;

        const totalPrice = rows.reduce(function (sum, row) { return sum + row.price; }, 0);
        const totalCost = rows.reduce(function (sum, row) { return sum + row.cost; }, 0);

        /* 재고정리 상품은 옵션마다 도매정보·금액이 다르므로 상품 단위 값은 비우고,
           금액은 목록 KPI 계산용 평균값만 보관합니다. */
        values.vendorName = '';
        values.contact = '';
        values.kakao = '';
        values.wholesaleName = '';
        values.price = Math.round(totalPrice / rows.length);
        values.cost = Math.round(totalCost / rows.length);
      } else {
        values.options = this.options.slice();
        values.optionMeta = [];
      }

      this._run(values);
    }

    /** 재고정리 옵션 행 → 저장용 데이터 (필수값 · 중복 검사) */
    _collectOptionRows() {
      const rows = [];
      const seen = {};

      for (let i = 0; i < this.optionRows.length; i += 1) {
        const item = this.optionRows[i];
        const row = {
          name: String(item.name || '').trim(),
          sourceProductCode: String(item.sourceProductCode || '').trim(),
          sourceOptionName: String(item.sourceOptionName || '').trim(),
          wholesaleName: String(item.wholesaleName || '').trim(),
          vendorName: String(item.vendorName || '').trim(),
          price: Math.max(0, Math.round(Number(item.price) || 0)),
          cost: Math.max(0, Math.round(Number(item.cost) || 0))
        };

        /* 완전히 빈 행은 건너뜀 */
        if (!row.name && !row.sourceProductCode && !row.wholesaleName && !row.vendorName) continue;

        if (!row.name) throw new Error((i + 1) + '번째 옵션의 옵션명을 입력하세요.');
        if (seen[row.name]) throw new Error("'" + row.name + "' 옵션명이 중복되었습니다.");
        if (!row.sourceProductCode) throw new Error("'" + row.name + "' 옵션에 원본 재고를 선택하세요.");

        seen[row.name] = true;
        rows.push(row);
      }

      if (!rows.length) throw new Error('옵션을 1개 이상 등록하세요.');

      return rows;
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

    /* ---------- 옵션 태그 (Chip) ---------- */

    _renderChips() {
      this.chipsEl.innerHTML = this.options.map((option) => (
        '<span class="lu-chip">' +
          escapeHtml(option) +
          '<button type="button" class="lu-chip__remove" data-action="remove-option" ' +
            'data-value="' + escapeHtml(option) + '" aria-label="옵션 삭제">' +
            '<i class="fa-solid fa-xmark" aria-hidden="true"></i>' +
          '</button>' +
        '</span>'
      )).join('');
    }

    /** 옵션 추가 (중복 · 빈 값은 무시) */
    _addOption(value) {
      const option = String(value || '').trim();

      if (!option) return;

      if (this.options.indexOf(option) === -1) {
        this.options.push(option);
        this._renderChips();
      }

      this.optionInputEl.value = '';
    }

    _removeOption(value) {
      this.options = this.options.filter(function (option) {
        return option !== value;
      });

      this._renderChips();
    }
  }

  window.LuviniAdmin.AdminProductModal = AdminProductModal;
})();
