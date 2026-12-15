/* ============================================================
   러비니 어드민 — 월간 캘린더 (일정 개요)
   날짜별 마커(건수 · 색상)를 표시하고 날짜를 선택합니다.
   교환 · 장끼 화면에서 공용으로 사용합니다.
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  class AdminMonthCalendar {
    /**
     * @param {{selected?: string, markers?: Object, onSelect?: Function}} options
     * markers: { 'YYYY-MM-DD': [{ count: number, className: string }] }
     */
    constructor(options) {
      const o = options || {};

      this.onSelect = o.onSelect || function () {};
      this.markers = o.markers || {};
      this.selected = o.selected || '';
      this.rootEl = null;

      const base = this.selected
        ? window.LuviniAdmin.DateUtil.parse(this.selected)
        : new Date();

      this.viewYear = base.getFullYear();
      this.viewMonth = base.getMonth();
    }

    /** @param {HTMLElement} container */
    mount(container) {
      this.rootEl = document.createElement('div');
      this.rootEl.className = 'lu-mcal';
      this.rootEl.addEventListener('click', (event) => this._handleClick(event));
      container.appendChild(this.rootEl);

      this._render();
    }

    /** 마커 교체 (데이터 변경 시 · 보고 있던 월 유지) */
    setMarkers(markers) {
      this.markers = markers || {};
      this._render();
    }

    /** 선택 날짜 지정 (해당 월로 이동) */
    setSelected(dateKey) {
      if (!dateKey) return;

      this.selected = dateKey;

      const date = window.LuviniAdmin.DateUtil.parse(dateKey);
      this.viewYear = date.getFullYear();
      this.viewMonth = date.getMonth();

      this._render();
    }

    _handleClick(event) {
      const navBtn = event.target.closest('[data-nav]');
      if (navBtn) {
        const moved = new Date(this.viewYear, this.viewMonth + Number(navBtn.dataset.nav), 1);
        this.viewYear = moved.getFullYear();
        this.viewMonth = moved.getMonth();
        this._render();
        return;
      }

      const dayBtn = event.target.closest('[data-date]');
      if (dayBtn) {
        this.selected = dayBtn.dataset.date;
        this._render();
        this.onSelect(this.selected);
      }
    }

    _render() {
      if (!this.rootEl) return;

      const DateUtil = window.LuviniAdmin.DateUtil;
      const todayKey = DateUtil.toKey(new Date());
      const firstWeekday = new Date(this.viewYear, this.viewMonth, 1).getDay();
      const lastDate = new Date(this.viewYear, this.viewMonth + 1, 0).getDate();

      let days = '';

      for (let blank = 0; blank < firstWeekday; blank += 1) {
        days += '<span class="lu-mcal__day is-empty"></span>';
      }

      for (let day = 1; day <= lastDate; day += 1) {
        const key = DateUtil.toKey(new Date(this.viewYear, this.viewMonth, day));
        const marks = this.markers[key] || [];
        const classes = ['lu-mcal__day'];

        if (key === this.selected) classes.push('is-selected');
        if (key === todayKey) classes.push('is-today');
        if (marks.length) classes.push('has-marks');

        const marksHtml = marks.map(function (mark) {
          return (
            '<span class="lu-mcal__mark ' + escapeHtml(mark.className || '') + '">' +
              '<i aria-hidden="true"></i>' + Number(mark.count || 0) +
            '</span>'
          );
        }).join('');

        days +=
          '<button type="button" class="' + classes.join(' ') + '" data-date="' + key + '">' +
            '<span class="lu-mcal__num">' + day + '</span>' +
            (marksHtml ? '<span class="lu-mcal__marks">' + marksHtml + '</span>' : '') +
          '</button>';
      }

      this.rootEl.innerHTML =
        '<div class="lu-mcal__head">' +
          '<button type="button" class="lu-mcal__nav" data-nav="-1" aria-label="이전 달">' +
            '<i class="fa-solid fa-chevron-left" aria-hidden="true"></i>' +
          '</button>' +
          '<span class="lu-mcal__title">' + this.viewYear + '년 ' + (this.viewMonth + 1) + '월</span>' +
          '<button type="button" class="lu-mcal__nav" data-nav="1" aria-label="다음 달">' +
            '<i class="fa-solid fa-chevron-right" aria-hidden="true"></i>' +
          '</button>' +
        '</div>' +
        '<div class="lu-mcal__grid">' +
          WEEKDAYS.map(function (weekday) {
            return '<span class="lu-mcal__weekday">' + weekday + '</span>';
          }).join('') +
          days +
        '</div>';
    }
  }

  window.LuviniAdmin.AdminMonthCalendar = AdminMonthCalendar;
})();
