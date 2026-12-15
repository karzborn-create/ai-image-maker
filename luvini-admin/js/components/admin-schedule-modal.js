/* ============================================================
   러비니 어드민 — 일정 등록 모달 컴포넌트
   상품 선택(검색형 콤보박스) · 입고일(캘린더) · 메모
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

  /** 'YYYY-MM-DD' → 'MM-DD' (옵션 태그칩 표시용) */
  function shortDate(key) {
    if (!key) return '';

    const date = window.LuviniAdmin.DateUtil.parse(key);
    return (date.getMonth() + 1) + '-' + String(date.getDate()).padStart(2, '0');
  }

  class AdminScheduleModal {
    constructor() {
      this.rootEl = null;
      this.datePicker = null;
      this.listEl = null;
      this.productInputEl = null;
      this.dateTextEl = null;
      this.optionsEl = null;
      this.optionHintEl = null;
      this.tagsEl = null;

      this.products = [];
      this.selectedProduct = null;
      this.arrivalDate = '';
      this.arrivalEndDate = '';
      this.optionDates = { '': { start: '', end: '' } };
      this.optionMemos = { '': '' };
      this.selectedNames = [];
      this.activeOption = '';
      this.onSubmit = null;
    }

    /**
     * @param {HTMLElement} container 모달을 붙일 어드민 루트
     * @param {Array} products 상품 선택 목록 ([상품정보] 등록 상품)
     * @param {Function} onSubmit 등록/저장 데이터 전달 콜백
     * @param {Object} [schedule] 수정 시 기존 일정 데이터
     */
    open(container, products, onSubmit, schedule) {
      this.products = products || [];
      this.selectedProduct = null;
      this.arrivalDate = '';
      this.arrivalEndDate = '';
      this.optionDates = { '': { start: '', end: '' } };
      this.optionMemos = { '': '' };
      this.selectedNames = [];
      this.activeOption = '';
      this.onSubmit = onSubmit;

      this.rootEl = document.createElement('div');
      this.rootEl.className = 'lu-modal';
      this.rootEl.innerHTML = this._template(schedule);
      container.appendChild(this.rootEl);

      this.listEl = this.rootEl.querySelector('#lu-sched-product-list');
      this.productInputEl = this.rootEl.querySelector('#lu-sched-product');
      this.dateTextEl = this.rootEl.querySelector('#lu-sched-date-text');
      this.memoEl = this.rootEl.querySelector('#lu-sched-memo');
      this.memoHintEl = this.rootEl.querySelector('#lu-sched-memo-hint');
      this.optionsEl = this.rootEl.querySelector('#lu-sched-options');
      this.optionHintEl = this.rootEl.querySelector('#lu-sched-option-hint');
      this.tagsEl = this.rootEl.querySelector('#lu-sched-tags');

      this.datePicker = new window.LuviniAdmin.AdminDatePicker({
        range: true,
        onSelect: (startKey, endKey) => this._setDate(startKey, endKey)
      });
      this.datePicker.mount(this.rootEl.querySelector('#lu-sched-calendar'));

      this._bindEvents();
      this._renderOptions('');
      this._renderOptionCheckboxes(null, '');
      this._renderTags();
      this._loadActiveMemo();

      if (schedule) this._fillSchedule(schedule);

      this.productInputEl.focus();
      this._closeList();   /* 자동 포커스로 목록이 열리지 않도록 */
    }

    /** 수정 시 기존 값 채우기 (해당 옵션의 날짜만 채움) */
    _fillSchedule(schedule) {
      this.selectedProduct = this.products.filter(function (product) {
        return product.code === schedule.productCode;
      })[0] || null;

      this.productInputEl.value = schedule.productName || '';

      this.optionDates = { '': { start: '', end: '' } };
      this.optionMemos = { '': '' };
      this.selectedNames = [];
      this.activeOption = schedule.optionName || '';

      if (schedule.optionName) {
        this.selectedNames = [schedule.optionName];
        this.optionDates[schedule.optionName] = {
          start: schedule.arrivalDate || '',
          end: schedule.arrivalEndDate || ''
        };
        this.optionMemos[schedule.optionName] = schedule.memo || '';
      } else {
        this.optionDates[''] = {
          start: schedule.arrivalDate || '',
          end: schedule.arrivalEndDate || ''
        };
        this.optionMemos[''] = schedule.memo || '';
      }

      this._renderOptionCheckboxes(this.selectedProduct, schedule.optionName || '');
      this._loadActiveDates();
      this._loadActiveMemo();
      this._renderTags();
    }

    close() {
      if (!this.rootEl) return;
      this.rootEl.remove();
      this.rootEl = null;
    }

    _template(schedule) {
      const editing = !!schedule;
      const title = editing ? '일정 수정' : '일정 등록';

      return (
        '<div class="lu-modal__dialog" role="dialog" aria-modal="true" aria-label="' + title + '">' +
          '<h2 class="lu-modal__title">' + title + '</h2>' +
          '<p class="lu-form__error" hidden></p>' +

          '<label class="lu-form__label" for="lu-sched-product">상품 *</label>' +
          '<div class="lu-combo">' +
            '<input type="text" id="lu-sched-product" class="lu-form__input" ' +
              'placeholder="상품명 · 도매상품명 · 상품코드로 검색" autocomplete="off">' +
            '<ul class="lu-combo__list" id="lu-sched-product-list"></ul>' +
          '</div>' +

          '<p class="lu-form__label lu-form__label--block">옵션</p>' +
          '<div id="lu-sched-options" class="lu-sched-options"></div>' +
          '<p class="lu-form__hint" id="lu-sched-option-hint">상품을 선택하면 옵션을 선택할 수 있습니다.</p>' +

          '<p class="lu-form__label lu-form__label--block">입고일 *</p>' +
          '<div id="lu-sched-tags" class="lu-sched-tags"></div>' +
          '<p class="lu-form__hint" id="lu-sched-date-text">날짜를 선택하세요. (두 번 선택하면 입고 기간으로 등록됩니다)</p>' +
          '<div id="lu-sched-calendar"></div>' +

          '<label class="lu-form__label lu-form__label--block" for="lu-sched-memo">메모 (선택)</label>' +
          '<p class="lu-form__hint" id="lu-sched-memo-hint">옵션을 선택하면 해당 옵션 메모를 입력합니다. (선택하지 않으면 전체 옵션 메모)</p>' +
          '<textarea id="lu-sched-memo" class="lu-form__textarea" rows="3" ' +
            'placeholder="전체 옵션 메모"></textarea>' +

          '<div class="lu-modal__actions">' +
            '<button type="button" class="lu-btn" data-action="cancel">취소</button>' +
            '<button type="button" class="lu-btn lu-btn--primary" data-action="submit">' +
              (editing ? '저장' : '등록') +
            '</button>' +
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
        this._renderOptionCheckboxes(null, '');
        this._resetOptionDates();
        this._renderOptions(this.productInputEl.value.trim());
        this._openList();
      });

      /* 옵션 체크 → 태그칩(옵션별 입고일) 동기화 */
      this.optionsEl.addEventListener('change', (event) => {
        const input = event.target.closest('input[type="checkbox"]');
        if (!input) return;

        const label = input.closest('.lu-sched-option');
        if (label) label.classList.toggle('is-checked', input.checked);

        this._syncOptions();
      });

      /* 옵션 칩 클릭 → 해당 옵션의 입고일 설정 */
      this.tagsEl.addEventListener('click', (event) => {
        const tag = event.target.closest('[data-option]');
        if (tag) this._setActiveOption(tag.dataset.option);
      });

      /* 메모 — 현재 활성 옵션에 저장 */
      this.memoEl.addEventListener('input', () => this._saveActiveMemo());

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

      /* 추후 썸네일 등 항목 확장 가능 */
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
      this._renderOptionCheckboxes(product, '');
      this._resetOptionDates();
      this._closeList();
    }

    _openList() {
      this.listEl.classList.add('is-open');
    }

    _closeList() {
      this.listEl.classList.remove('is-open');
    }

    /* ---------- 옵션 선택 ---------- */

    /** 선택한 상품의 옵션 체크박스 (선택 없음 = 전체 옵션) */
    _renderOptionCheckboxes(product, selected) {
      const names = (product && product.options) || [];
      const checked = String(selected || '');

      if (!product) {
        this.optionsEl.innerHTML = '';
        this.optionHintEl.textContent = '상품을 선택하면 옵션을 선택할 수 있습니다.';
        return;
      }

      if (!names.length) {
        this.optionsEl.innerHTML = '';
        this.optionHintEl.textContent = '옵션이 없는 상품입니다. 전체 옵션 일정으로 등록됩니다.';
        return;
      }

      this.optionsEl.innerHTML = names.map(function (name) {
        const isChecked = name === checked;

        return (
          '<label class="lu-sched-option' + (isChecked ? ' is-checked' : '') + '">' +
            '<input type="checkbox" value="' + escapeHtml(name) + '"' + (isChecked ? ' checked' : '') + '>' +
            '<span>' + escapeHtml(name) + '</span>' +
          '</label>'
        );
      }).join('');

      this.optionHintEl.textContent = '여러 옵션을 선택할 수 있습니다. 선택하지 않으면 전체 옵션 일정으로 등록됩니다.';
    }

    /* ---------- 옵션별 입고일 ---------- */

    /** 체크 변경 → 옵션별 날짜 · 메모 보관 상태 동기화 (새로 체크한 옵션이 활성화) */
    _syncOptions() {
      this._saveActiveMemo();

      const previous = this.selectedNames;
      const names = Array.from(this.optionsEl.querySelectorAll('input:checked')).map(function (input) {
        return input.value;
      });

      const nextDates = { '': this.optionDates[''] || { start: '', end: '' } };
      const nextMemos = { '': this.optionMemos[''] || '' };
      names.forEach((name) => {
        nextDates[name] = this.optionDates[name] || { start: '', end: '' };
        nextMemos[name] = this.optionMemos[name] || '';
      });

      this.selectedNames = names;
      this.optionDates = nextDates;
      this.optionMemos = nextMemos;

      const added = names.filter(function (name) {
        return previous.indexOf(name) === -1;
      });

      if (added.length) {
        this.activeOption = added[0];
      } else if (this.activeOption !== '' && names.indexOf(this.activeOption) === -1) {
        this.activeOption = names[0] || '';
      }

      this._loadActiveDates();
      this._loadActiveMemo();
      this._renderTags();
    }

    /** 옵션 칩 클릭 → 해당 옵션의 저장된 날짜 · 메모를 화면에 표시 */
    _setActiveOption(name) {
      this._saveActiveMemo();
      this.activeOption = name;
      this._loadActiveDates();
      this._loadActiveMemo();
      this._renderTags();
    }

    /** 활성 대상(옵션 또는 전체)의 날짜를 캘린더 · 힌트에 반영 */
    _loadActiveDates() {
      const date = this.optionDates[this.activeOption] || { start: '', end: '' };

      this.arrivalDate = date.start || '';
      this.arrivalEndDate = date.end || '';

      if (this.arrivalDate) {
        this.datePicker.setValue(this.arrivalDate, this.arrivalEndDate);
      } else {
        this.datePicker.clear();
        this._updateDateHint();
      }
    }

    /** 입고일 위 옵션 태그칩 (클릭해서 해당 옵션 날짜 설정) */
    _renderTags() {
      const names = Array.from(this.optionsEl.querySelectorAll('input:checked')).map(function (input) {
        return input.value;
      });

      if (!names.length) {
        this.tagsEl.innerHTML = '';
        return;
      }

      const active = this.activeOption;
      const dates = this.optionDates;

      this.tagsEl.innerHTML = names.map(function (name) {
        const date = dates[name] || { start: '', end: '' };
        const label = date.start
          ? (date.end ? shortDate(date.start) + ' ~ ' + shortDate(date.end) : shortDate(date.start))
          : '날짜 선택';

        return (
          '<button type="button" class="lu-sched-tag' + (name === active ? ' is-active' : '') +
            '" data-option="' + escapeHtml(name) + '">' +
            '<span class="lu-sched-tag__name">' + escapeHtml(name) + '</span>' +
            '<span class="lu-sched-tag__date">' + escapeHtml(label) + '</span>' +
          '</button>'
        );
      }).join('');
    }

    /** 상품 변경 시 옵션별 날짜 · 메모 · 태그 초기화 */
    _resetOptionDates() {
      this.selectedNames = [];
      this.activeOption = '';
      this.optionDates = { '': { start: '', end: '' } };
      this.optionMemos = { '': '' };
      this.arrivalDate = '';
      this.arrivalEndDate = '';

      if (this.datePicker) this.datePicker.clear();

      this.memoEl.value = '';
      this._loadActiveMemo();
      this._renderTags();
      this._updateDateHint();
    }

    /* ---------- 입고일 ---------- */

    _setDate(startKey, endKey) {
      this.arrivalDate = startKey;
      this.arrivalEndDate = endKey || '';
      this.optionDates[this.activeOption] = { start: startKey, end: this.arrivalEndDate };

      this._updateDateHint();
      this._renderTags();
    }

    _updateDateHint() {
      const DateUtil = window.LuviniAdmin.DateUtil;

      if (!this.arrivalDate) {
        this.dateTextEl.textContent = this.activeOption
          ? this.activeOption + ' 옵션의 입고일을 선택하세요. (두 번 선택하면 기간)'
          : '날짜를 선택하세요. (두 번 선택하면 입고 기간으로 등록됩니다)';
        this.dateTextEl.classList.remove('is-set');
        return;
      }

      const range = this.arrivalEndDate
        ? DateUtil.formatArrival(this.arrivalDate) + ' ~ ' + DateUtil.formatArrival(this.arrivalEndDate)
        : DateUtil.formatArrival(this.arrivalDate);

      this.dateTextEl.textContent = (this.activeOption ? this.activeOption + ' · ' : '') + range;
      this.dateTextEl.classList.add('is-set');
    }

    /* ---------- 메모 ---------- */

    /** 입력 중인 메모를 활성 대상(옵션 또는 전체)에 저장 */
    _saveActiveMemo() {
      this.optionMemos[this.activeOption] = this.memoEl.value;
    }

    /** 활성 대상의 메모를 입력창에 표시 */
    _loadActiveMemo() {
      this.memoEl.value = this.optionMemos[this.activeOption] || '';
      this.memoEl.placeholder = this.activeOption ? this.activeOption + ' 옵션 메모' : '전체 옵션 메모';

      if (this.memoHintEl) {
        this.memoHintEl.textContent = this.activeOption
          ? this.activeOption + ' 옵션의 메모입니다.'
          : '옵션을 선택하면 해당 옵션 메모를 입력합니다. (선택하지 않으면 전체 옵션 메모)';
      }
    }

    /* ---------- 등록 ---------- */

    /** 옵션별 등록 데이터 (선택 없음 = 전체 옵션 1건) */
    _collectSchedules() {
      this._saveActiveMemo();

      const names = Array.from(this.optionsEl.querySelectorAll('input:checked')).map(function (input) {
        return input.value;
      });

      const dates = this.optionDates;
      const memos = this.optionMemos;

      if (!names.length) {
        const date = dates[''] || { start: '', end: '' };
        return [{
          optionName: '',
          arrivalDate: date.start || '',
          arrivalEndDate: date.end || '',
          memo: (memos[''] || '').trim()
        }];
      }

      return names.map(function (name) {
        const date = dates[name] || { start: '', end: '' };
        return {
          optionName: name,
          arrivalDate: date.start || '',
          arrivalEndDate: date.end || '',
          memo: (memos[name] || '').trim()
        };
      });
    }

    _submit() {
      const values = {
        productCode: this.selectedProduct ? this.selectedProduct.code : '',
        productName: this.selectedProduct ? this.selectedProduct.name : '',
        schedules: this._collectSchedules()
      };

      if (!values.productCode) {
        this._showError('상품을 선택하세요.');
        return;
      }

      const missing = values.schedules.filter(function (schedule) {
        return !schedule.arrivalDate;
      });

      if (missing.length) {
        this._showError((missing[0].optionName || '전체 옵션') + '의 입고일을 선택하세요.');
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

  window.LuviniAdmin.AdminScheduleModal = AdminScheduleModal;
})();
