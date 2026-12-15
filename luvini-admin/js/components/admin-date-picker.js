/* ============================================================
   러비니 어드민 — 캘린더(Date Picker) 컴포넌트
   입고일 선택 등 날짜 선택이 필요한 곳에서 재사용합니다.
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

  class AdminDatePicker {
    /** @param {{onSelect?: Function, range?: boolean}} options */
    constructor(options) {
      const o = options || {};

      this.onSelect = o.onSelect || function () {};
      this.range = !!o.range;
      this.value = '';
      this.endValue = '';
      this.rootEl = null;

      const today = new Date();
      this.viewYear = today.getFullYear();
      this.viewMonth = today.getMonth();
    }

    /** @param {HTMLElement} container */
    mount(container) {
      this.rootEl = document.createElement('div');
      this.rootEl.className = 'lu-cal';
      this.rootEl.addEventListener('click', (event) => this._handleClick(event));
      container.appendChild(this.rootEl);

      this._render();
    }

    /**
     * 선택된 날짜 지정
     * - 단일 모드: setValue('YYYY-MM-DD')
     * - 범위 모드: setValue('YYYY-MM-DD', 'YYYY-MM-DD') — 종료일 생략 시 하루
     */
    setValue(dateKey, endKey) {
      if (!dateKey) return;

      this.value = dateKey;
      this.endValue = this.range ? String(endKey || '') : '';

      const date = window.LuviniAdmin.DateUtil.parse(dateKey);
      this.viewYear = date.getFullYear();
      this.viewMonth = date.getMonth();

      this._render();
      this.onSelect(this.value, this.endValue);
    }

    /** 선택 해제 (화면만 초기화) */
    clear() {
      this.value = '';
      this.endValue = '';
      this._render();
    }

    _handleClick(event) {
      const navBtn = event.target.closest('[data-nav]');
      if (navBtn) {
        this._moveMonth(Number(navBtn.dataset.nav));
        return;
      }

      const dayBtn = event.target.closest('[data-date]');
      if (dayBtn) this._selectDay(dayBtn.dataset.date);
    }

    /** 날짜 클릭 — 범위 모드: 첫 클릭=시작일, 두 번째 클릭=종료일, 세 번째 클릭=새 시작일 */
    _selectDay(dateKey) {
      if (!this.range) {
        this.setValue(dateKey);
        return;
      }

      if (!this.value || this.endValue) {
        this.setValue(dateKey, '');
        return;
      }

      if (dateKey < this.value) {
        this.setValue(dateKey, this.value);
        return;
      }

      this.setValue(this.value, dateKey === this.value ? '' : dateKey);
    }

    _moveMonth(step) {
      const moved = new Date(this.viewYear, this.viewMonth + step, 1);
      this.viewYear = moved.getFullYear();
      this.viewMonth = moved.getMonth();
      this._render();
    }

    _render() {
      const DateUtil = window.LuviniAdmin.DateUtil;
      const todayKey = DateUtil.toKey(new Date());
      const firstWeekday = new Date(this.viewYear, this.viewMonth, 1).getDay();
      const lastDate = new Date(this.viewYear, this.viewMonth + 1, 0).getDate();

      let days = '';

      for (let blank = 0; blank < firstWeekday; blank += 1) {
        days += '<span class="lu-cal__day is-empty"></span>';
      }

      for (let day = 1; day <= lastDate; day += 1) {
        const key = DateUtil.toKey(new Date(this.viewYear, this.viewMonth, day));
        const classes = ['lu-cal__day'];

        if (key === this.value || key === this.endValue) classes.push('is-selected');
        if (this.range && this.endValue && key > this.value && key < this.endValue) classes.push('is-range');
        if (key === todayKey) classes.push('is-today');

        days += '<button type="button" class="' + classes.join(' ') +
          '" data-date="' + key + '">' + day + '</button>';
      }

      this.rootEl.innerHTML =
        '<div class="lu-cal__head">' +
          '<button type="button" class="lu-cal__nav" data-nav="-1" aria-label="이전 달">' +
            '<i class="fa-solid fa-chevron-left" aria-hidden="true"></i>' +
          '</button>' +
          '<span class="lu-cal__title">' + this.viewYear + '년 ' + (this.viewMonth + 1) + '월</span>' +
          '<button type="button" class="lu-cal__nav" data-nav="1" aria-label="다음 달">' +
            '<i class="fa-solid fa-chevron-right" aria-hidden="true"></i>' +
          '</button>' +
        '</div>' +
        '<div class="lu-cal__grid">' +
          WEEKDAYS.map(function (weekday) {
            return '<span class="lu-cal__weekday">' + weekday + '</span>';
          }).join('') +
          days +
        '</div>';
    }
  }

  window.LuviniAdmin.AdminDatePicker = AdminDatePicker;
})();
