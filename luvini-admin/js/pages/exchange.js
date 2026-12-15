/* ============================================================
   러비니 어드민 — 교환 페이지
   [상품정보] 데이터를 기반으로 교환건(상품 · 옵션/컬러 · 수량 · 교환 가는날 · 픽업날 · 상태 · 메모)을 기록합니다.
   * 날짜 표시: 11/3 화밤 (월/일 + 요일 + 밤)
   * 상태: 접수 / 교환대기중 / 교환완료
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};
  window.LuviniAdmin.pages = window.LuviniAdmin.pages || {};

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** 목록 카드에서는 요약만 표시 (전체 메모는 수정 모달에서 확인) */
  function truncate(text, limit) {
    const value = String(text == null ? '' : text);
    return value.length > limit ? value.slice(0, limit) + '…' : value;
  }

  class ExchangePage {
    constructor() {
      this.id = 'exchange';
      this.title = '교환';
      this.description = '교환건을 날짜별로 확인하고, 교환 가는날 · 픽업날 · 진행 상태를 관리합니다.';
      this.modal = new window.LuviniAdmin.AdminExchangeModal();
      this.confirm = new window.LuviniAdmin.AdminConfirmModal();
      this.rows = [];
      this.stats = [];
      this.products = [];
      this.keyword = '';
      this.statusFilter = 'all';
      this.selectedDate = '';
      this.showAll = false;
      this.calendar = null;
      this.mountEl = null;
      this.statsEl = null;
      this.todayEl = null;
      this.calendarEl = null;
      this.listEl = null;
      this.undatedEl = null;
      this.dayDateEl = null;
      this.daySummaryEl = null;
      this.countEl = null;
      this.searchEl = null;
      this.filtersEl = null;
      this.viewEl = null;
      this.onScrollClose = null;
    }

    async fetch() {
      const [data, products] = await Promise.all([
        window.LuviniAdmin.AdminRepository.getExchange(),
        window.LuviniAdmin.AdminRepository.getProductOptions()
      ]);

      this.products = products;
      return data;
    }

    render(data) {
      this.rows = data.rows;
      this.stats = data.stats;

      if (!this.selectedDate) {
        this.selectedDate = window.LuviniAdmin.DateUtil.toKey(new Date());
      }

      return (
        window.LuviniAdmin.AdminPageHeader.render({
          title: this.title,
          description: this.description,
          actions: [
            { id: 'lu-exchange-add', label: '교환건 추가', icon: 'fa-solid fa-plus', variant: 'primary' }
          ]
        }) +
        '<div id="lu-exchange-stats">' +
          window.LuviniAdmin.AdminStatCard.renderRow(this.stats) +
        '</div>' +
        '<div id="lu-exchange-today"></div>' +
        '<div class="lu-exchange-layout">' +
          '<section class="lu-panel lu-exchange-calendar">' +
            '<div class="lu-panel__toolbar lu-exchange-calendar__toolbar">' +
              '<span class="lu-exchange-calendar__title">' +
                '<i class="fa-solid fa-calendar-days" aria-hidden="true"></i> 교환 일정' +
              '</span>' +
              '<button type="button" class="lu-btn lu-exchange-today-btn" id="lu-exchange-today-btn">오늘</button>' +
            '</div>' +
            '<div class="lu-exchange-calendar__body">' +
              '<div id="lu-exchange-calendar"></div>' +
              '<p class="lu-exchange-legend">' +
                '<span class="lu-exchange-legend__item is-going"><i aria-hidden="true"></i>교환 가는날</span>' +
                '<span class="lu-exchange-legend__item is-pickup"><i aria-hidden="true"></i>픽업날</span>' +
              '</p>' +
            '</div>' +
          '</section>' +
          '<section class="lu-panel lu-exchange-day">' +
            '<div class="lu-exchange-day__head">' +
              '<div class="lu-exchange-day__info">' +
                '<p class="lu-exchange-day__date" id="lu-exchange-day-date"></p>' +
                '<p class="lu-exchange-day__summary" id="lu-exchange-day-summary"></p>' +
              '</div>' +
              '<div class="lu-exchange-day__tools">' +
                '<div class="lu-exchange-view" id="lu-exchange-view">' +
                  '<button type="button" class="lu-exchange-view__btn" data-view="day">날짜별</button>' +
                  '<button type="button" class="lu-exchange-view__btn" data-view="all">전체</button>' +
                '</div>' +
                '<span class="lu-panel__count" id="lu-exchange-count"></span>' +
              '</div>' +
            '</div>' +
            '<div class="lu-panel__toolbar">' +
              '<div class="lu-panel__search">' +
                '<i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>' +
                '<input type="text" id="lu-exchange-search" ' +
                  'placeholder="상품명 · 거래처명 · 옵션 · 메모 검색" aria-label="교환 검색">' +
              '</div>' +
              '<div class="lu-exchange-filters" id="lu-exchange-filters">' +
                this._statusFilterTemplate() +
              '</div>' +
            '</div>' +
            '<div class="lu-panel__body lu-panel__body--flush" id="lu-exchange-list"></div>' +
          '</section>' +
        '</div>' +
        '<div id="lu-exchange-undated"></div>'
      );
    }

    /** 화면 렌더 후 동작이 필요한 요소 바인딩 */
    bind(mountEl) {
      this.mountEl = mountEl;
      this.statsEl = mountEl.querySelector('#lu-exchange-stats');
      this.todayEl = mountEl.querySelector('#lu-exchange-today');
      this.calendarEl = mountEl.querySelector('#lu-exchange-calendar');
      this.listEl = mountEl.querySelector('#lu-exchange-list');
      this.undatedEl = mountEl.querySelector('#lu-exchange-undated');
      this.dayDateEl = mountEl.querySelector('#lu-exchange-day-date');
      this.daySummaryEl = mountEl.querySelector('#lu-exchange-day-summary');
      this.countEl = mountEl.querySelector('#lu-exchange-count');
      this.searchEl = mountEl.querySelector('#lu-exchange-search');
      this.filtersEl = mountEl.querySelector('#lu-exchange-filters');
      this.viewEl = mountEl.querySelector('#lu-exchange-view');
      this.searchEl.value = this.keyword;

      this.calendar = new window.LuviniAdmin.AdminMonthCalendar({
        selected: this.selectedDate,
        markers: this._buildMarkers(),
        onSelect: (dateKey) => {
          this.selectedDate = dateKey;
          this.showAll = false;
          this._clearSearch();
          this._renderLists();
        }
      });
      this.calendar.mount(this.calendarEl);

      mountEl.querySelector('#lu-exchange-add')
        .addEventListener('click', () => this._openModal());

      mountEl.querySelector('#lu-exchange-today-btn')
        .addEventListener('click', () => this._goToday());

      this.searchEl.addEventListener('input', () => {
        this.keyword = this.searchEl.value.trim();
        this._renderLists();
      });

      this.filtersEl.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-status-filter]');
        if (!btn) return;

        this.statusFilter = btn.dataset.statusFilter;
        this._renderLists();
      });

      /* 날짜별 / 전체 교환건 보기 전환 */
      this.viewEl.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-view]');
        if (!btn) return;

        this.showAll = btn.dataset.view === 'all';
        this._clearSearch();
        this._renderLists();
      });

      /* 수정 · 삭제 · 상태 변경 (이벤트 위임) */
      this.todayEl.addEventListener('click', (event) => this._handleAction(event, this.todayEl));
      this.listEl.addEventListener('click', (event) => this._handleAction(event, this.listEl));
      this.undatedEl.addEventListener('click', (event) => this._handleAction(event, this.undatedEl));

      this._renderAll();
    }

    /* ---------- 상태 필터 · 오늘 픽업 ---------- */

    _statusFilterTemplate() {
      const current = this.statusFilter;

      const chips = [{ value: 'all', label: '전체' }].concat(
        window.LuviniAdmin.ExchangeStatus.ALL.map(function (status) {
          return { value: status.value, label: status.label };
        })
      );

      return chips.map(function (chip) {
        return (
          '<button type="button" class="lu-exchange-filter' +
            (chip.value === current ? ' is-active' : '') +
            '" data-status-filter="' + chip.value + '">' + chip.label + '</button>'
        );
      }).join('');
    }

    _todayTemplate() {
      const DateUtil = window.LuviniAdmin.DateUtil;
      const todayKey = DateUtil.toKey(new Date());
      const today = this._todayPickups();
      const overdue = this._overduePickups();
      const total = today.length + overdue.length;

      return (
        '<section class="lu-today">' +
          '<div class="lu-today__head">' +
            '<p class="lu-today__title">' +
              '<i class="fa-solid fa-box-open" aria-hidden="true"></i> 오늘 픽업' +
              '<span class="lu-today__date">' + escapeHtml(DateUtil.formatExchangeDay(todayKey)) + '</span>' +
            '</p>' +
            '<span class="lu-today__count">' +
              (total ? total + '건 · ' + this._pickupGroups().length + '상품' : '0건') +
            '</span>' +
          '</div>' +
          (total
            ? this._todayTableTemplate()
            : '<p class="lu-today__empty">' +
                '<i class="fa-solid fa-mug-hot" aria-hidden="true"></i>' +
                '오늘 픽업 예정인 교환건이 없습니다.' +
              '</p>') +
        '</section>'
      );
    }

    /** 오늘 픽업 대상 (오늘 + 지연) — 같은 상품은 한 행으로 묶습니다 */
    _pickupGroups() {
      return this._groupByProduct(this._todayPickups().concat(this._overduePickups()));
    }

    _todayTableTemplate() {
      const groups = this._pickupGroups();

      return (
        '<div class="lu-xtable">' +
          '<div class="lu-xtable__header">' +
            '<div class="lu-xtable__header-row lu-xtable__header-row--product">' +
              '<span>상품명</span><span>거래처</span><span>도매상품명</span>' +
            '</div>' +
          '</div>' +
          groups.map((group) => this._pickupGroupTemplate(group)).join('') +
        '</div>'
      );
    }

    /** 상품 1개 블록 — 상품 줄 + 옵션별 ㄴ 줄 (커스텀 그리드) */
    _pickupGroupTemplate(group) {
      const DateUtil = window.LuviniAdmin.DateUtil;
      const todayKey = DateUtil.toKey(new Date());
      const rows = group.options;

      const totalQuantity = rows.reduce(function (sum, row) {
        return sum + (Number(row.quantity) || 0);
      }, 0);

      const summary = rows.length > 1
        ? '옵션 ' + rows.length + '개 · 총 ' + totalQuantity + '개'
        : '총 ' + totalQuantity + '개';

      const dateText = function (key) {
        return key
          ? escapeHtml(DateUtil.formatExchangeDay(key))
          : '<span class="lu-table__muted">-</span>';
      };

      const options = rows.map((row) => {
        const delay = row.pickupDate && row.pickupDate < todayKey
          ? this._pickupDelayDays(row.pickupDate)
          : 0;

        return (
          '<div class="lu-xtable__option">' +
            '<div class="lu-xtable__opt">' +
              '<div class="lu-xtable__opt-line">' +
                '<span class="lu-xtable__branch" aria-hidden="true">ㄴ</span>' +
                '<span class="lu-xtable__opt-name">' + escapeHtml(row.option || '옵션 없음') + '</span>' +
              '</div>' +
              (row.memo
                ? '<p class="lu-xtable__memo">' + escapeHtml(truncate(row.memo, 60)) + '</p>'
                : '') +
            '</div>' +
            '<div class="lu-xtable__cell">' + dateText(row.exchangeDate) + '</div>' +
            '<div class="lu-xtable__cell">' + dateText(row.pickupDate) + '</div>' +
            '<div class="lu-xtable__cell lu-xtable__qty">' + (row.quantity || 0) + '개</div>' +
            '<div class="lu-xtable__cell">' +
              (delay
                ? '<span class="lu-today__late">' + delay + '일 지연</span>'
                : '<span class="lu-table__muted">-</span>') +
            '</div>' +
            '<div class="lu-xtable__actions">' +
              '<button type="button" class="lu-btn lu-exchange-done" ' +
                'data-action="pickup-done" data-id="' + escapeHtml(row.id) + '" title="이 옵션 완료 처리">' +
                '<i class="fa-solid fa-check" aria-hidden="true"></i>완료' +
              '</button>' +
              '<button type="button" class="lu-icon-btn" data-action="edit" data-id="' +
                escapeHtml(row.id) + '" title="수정">' +
                '<i class="fa-solid fa-pen" aria-hidden="true"></i>' +
              '</button>' +
            '</div>' +
          '</div>'
        );
      }).join('');

      return (
        '<div class="lu-xtable__group">' +
          '<div class="lu-xtable__product">' +
            '<div class="lu-xtable__name">' + escapeHtml(group.productName) +
              '<span class="lu-xtable__code">' + escapeHtml(group.productCode || '') + '</span>' +
              '<span class="lu-xtable__summary">' + summary + '</span>' +
            '</div>' +
            '<div class="lu-xtable__cell">' + escapeHtml(group.vendorName || '-') + '</div>' +
            '<div class="lu-xtable__cell">' + escapeHtml(group.wholesaleName || '-') + '</div>' +
          '</div>' +
          '<div class="lu-xtable__option-header">' +
            '<span>옵션</span><span>교환 가는날</span><span>픽업날</span>' +
            '<span>수량</span><span>비고</span><span>관리</span>' +
          '</div>' +
          '<div class="lu-xtable__options">' + options + '</div>' +
        '</div>'
      );
    }

    /* ---------- 상품별 그룹 카드 ---------- */

    _groupTemplate(group, dayDate) {
      const options = group.options
        .map((row) => this._optionRowTemplate(row, dayDate))
        .join('');

      return (
        '<article class="lu-exgroup">' +
          '<header class="lu-exgroup__head">' +
            '<div class="lu-exgroup__info">' +
              '<p class="lu-exgroup__name">' + escapeHtml(group.productName) +
                '<span class="lu-exgroup__code">' + escapeHtml(group.productCode || '') + '</span>' +
              '</p>' +
              '<p class="lu-exgroup__meta">' +
                escapeHtml(group.vendorName || '거래처 미등록') +
                (group.wholesaleName ? ' · ' + escapeHtml(group.wholesaleName) : '') +
              '</p>' +
            '</div>' +
            '<span class="lu-exgroup__count">옵션 ' + group.options.length + '개</span>' +
          '</header>' +
          '<div class="lu-exgroup__options">' + options + '</div>' +
        '</article>'
      );
    }

    _optionRowTemplate(row, dayDate) {
      const DateUtil = window.LuviniAdmin.DateUtil;
      const tags = [];
      let dates = '';

      if (dayDate) {
        if (row.exchangeDate === dayDate) tags.push('<span class="lu-extag is-going">가는날</span>');
        if (row.pickupDate === dayDate) tags.push('<span class="lu-extag is-pickup">픽업</span>');
      } else {
        const bits = [];

        if (row.exchangeDate) bits.push('가는 ' + DateUtil.formatExchangeDay(row.exchangeDate));
        if (row.pickupDate) bits.push('픽업 ' + DateUtil.formatExchangeDay(row.pickupDate));

        dates = '<span class="lu-exgroup__dates">' +
          escapeHtml(bits.length ? bits.join(' → ') : '날짜 미정') +
        '</span>';
      }

      return (
        '<div class="lu-exgroup__row">' +
          '<div class="lu-exgroup__option">' +
            '<p class="lu-exgroup__option-line">' +
              '<span class="lu-exgroup__option-name">' + escapeHtml(row.option || '옵션 없음') + '</span>' +
              '<span class="lu-exgroup__qty">' + (row.quantity || 0) + '개</span>' +
              (tags.length ? '<span class="lu-extags">' + tags.join('') + '</span>' : '') +
              dates +
            '</p>' +
            (row.memo
              ? '<p class="lu-exgroup__memo">' + escapeHtml(truncate(row.memo, 60)) + '</p>'
              : '') +
          '</div>' +
          '<div class="lu-exgroup__status">' +
            window.LuviniAdmin.ExchangeStatus.menuTemplate(row) +
          '</div>' +
          '<div class="lu-exgroup__actions">' +
            '<button type="button" class="lu-icon-btn" data-action="edit" data-id="' +
              escapeHtml(row.id) + '" title="수정">' +
              '<i class="fa-solid fa-pen" aria-hidden="true"></i>' +
            '</button>' +
            '<button type="button" class="lu-icon-btn lu-icon-btn--danger" data-action="delete" data-id="' +
              escapeHtml(row.id) + '" title="삭제">' +
              '<i class="fa-solid fa-trash" aria-hidden="true"></i>' +
            '</button>' +
          '</div>' +
        '</div>'
      );
    }

    /* ---------- 데이터 추출 · 필터 ---------- */

    _todayPickups() {
      const todayKey = window.LuviniAdmin.DateUtil.toKey(new Date());

      return this.rows.filter(function (row) {
        return row.pickupDate === todayKey && row.status !== 'done';
      });
    }

    _overduePickups() {
      const todayKey = window.LuviniAdmin.DateUtil.toKey(new Date());

      return this.rows.filter(function (row) {
        return row.pickupDate && row.pickupDate < todayKey && row.status !== 'done';
      });
    }

    _pickupDelayDays(key) {
      if (!key) return 0;

      const DateUtil = window.LuviniAdmin.DateUtil;
      const today = DateUtil.parse(DateUtil.toKey(new Date()));
      const target = DateUtil.parse(key);
      const diff = Math.floor((today - target) / 86400000);

      return diff > 0 ? diff : 0;
    }

    _dayRows() {
      const date = this.selectedDate;

      return this.rows.filter(function (row) {
        return row.exchangeDate === date || row.pickupDate === date;
      });
    }

    _undatedRows() {
      return this.rows.filter(function (row) {
        return !row.exchangeDate && !row.pickupDate;
      });
    }

    _filterRows(rows) {
      const lower = this.keyword.toLowerCase();
      const status = this.statusFilter;

      return rows.filter(function (row) {
        if (status !== 'all' && row.status !== status) return false;
        if (!lower) return true;

        const haystack = [row.productName, row.wholesaleName, row.vendorName, row.productCode, row.option, row.memo]
          .join(' ')
          .toLowerCase();

        return haystack.indexOf(lower) !== -1;
      });
    }

    _groupByProduct(rows) {
      const groups = [];
      const byCode = {};

      rows.forEach(function (row) {
        const key = row.productCode || row.productName;

        if (!byCode[key]) {
          byCode[key] = {
            productCode: row.productCode,
            productName: row.productName,
            vendorName: row.vendorName,
            wholesaleName: row.wholesaleName,
            options: []
          };
          groups.push(byCode[key]);
        }

        byCode[key].options.push(row);
      });

      return groups;
    }

    _clearSearch() {
      this.keyword = '';
      if (this.searchEl) this.searchEl.value = '';
    }

    /* ---------- 다시 그리기 ---------- */

    _goToday() {
      this.selectedDate = window.LuviniAdmin.DateUtil.toKey(new Date());
      this.showAll = false;
      this._clearSearch();

      if (this.calendar) this.calendar.setSelected(this.selectedDate);
      this._renderLists();
    }

    _renderAll() {
      this._closeStatusMenus();

      this.statsEl.innerHTML = window.LuviniAdmin.AdminStatCard.renderRow(this.stats);
      this.todayEl.innerHTML = this._todayTemplate();

      if (this.calendar) this.calendar.setMarkers(this._buildMarkers());

      this._renderLists();
    }

    /** 캘린더 마커 — 날짜별 교환 가는날 · 픽업날 건수 */
    _buildMarkers() {
      const markers = {};

      const add = function (key, className) {
        if (!key) return;

        const list = markers[key] || (markers[key] = []);
        const found = list.filter(function (mark) {
          return mark.className === className;
        })[0];

        if (found) found.count += 1;
        else list.push({ className: className, count: 1 });
      };

      this.rows.forEach(function (row) {
        add(row.exchangeDate, 'is-going');
        add(row.pickupDate, 'is-pickup');
      });

      return markers;
    }

    _renderLists() {
      this._closeStatusMenus();
      this._renderDay();
      this._renderUndated();
    }

    /** 선택 날짜(또는 전체 · 검색 결과) 패널 */
    _renderDay() {
      const DateUtil = window.LuviniAdmin.DateUtil;
      const searching = !!this.keyword;
      const showAll = searching || this.showAll;
      const dayRows = this._dayRows();
      const rows = this._filterRows(showAll ? this.rows : dayRows);
      const groups = this._groupByProduct(rows);

      this.filtersEl.innerHTML = this._statusFilterTemplate();
      this._syncViewButtons();

      this.dayDateEl.textContent = searching
        ? '검색 결과'
        : (this.showAll ? '전체 교환건' : DateUtil.formatExchangeDay(this.selectedDate));

      if (showAll) {
        this.daySummaryEl.textContent = '전체 기간 · ' + rows.length + '건';
      } else {
        const going = dayRows.filter((row) => row.exchangeDate === this.selectedDate).length;
        const pickup = dayRows.filter((row) => row.pickupDate === this.selectedDate).length;

        this.daySummaryEl.textContent = '교환 ' + going + '건 · 픽업 ' + pickup + '건';
      }

      this.countEl.textContent = '총 ' + rows.length + '건';

      this.listEl.innerHTML = groups.length
        ? groups.map((group) => this._groupTemplate(group, showAll ? null : this.selectedDate)).join('')
        : '<p class="lu-panel__empty lu-exchange-empty">' +
            (searching ? '검색 결과가 없습니다.'
              : (this.showAll ? '등록된 교환건이 없습니다.' : '이 날짜에 해당하는 교환건이 없습니다.')) +
          '</p>';
    }

    /** 날짜별 / 전체 보기 버튼 상태 */
    _syncViewButtons() {
      if (!this.viewEl) return;

      const showAll = this.showAll;

      this.viewEl.querySelectorAll('[data-view]').forEach(function (btn) {
        btn.classList.toggle('is-active', (btn.dataset.view === 'all') === showAll);
      });
    }

    /** 날짜가 없는 교환건 (접수만 된 건) */
    _renderUndated() {
      if (this.keyword || this.showAll) {
        this.undatedEl.hidden = true;
        this.undatedEl.innerHTML = '';
        return;
      }

      const rows = this._filterRows(this._undatedRows());
      const groups = this._groupByProduct(rows);

      this.undatedEl.hidden = groups.length === 0;

      if (!groups.length) {
        this.undatedEl.innerHTML = '';
        return;
      }

      this.undatedEl.innerHTML =
        '<section class="lu-panel lu-exchange-undated">' +
          '<div class="lu-panel__toolbar">' +
            '<span class="lu-exchange-undated__title">' +
              '<i class="fa-solid fa-circle-question" aria-hidden="true"></i> 날짜 미정 교환건' +
            '</span>' +
            '<span class="lu-panel__count">' + rows.length + '건</span>' +
          '</div>' +
          '<div class="lu-panel__body lu-panel__body--flush">' +
            groups.map((group) => this._groupTemplate(group, null)).join('') +
          '</div>' +
        '</section>';
    }

    /* ---------- 수정 · 삭제 ---------- */

    _handleAction(event, container) {
      const btn = event.target.closest('[data-action]');
      if (!btn || !container.contains(btn)) return;

      const action = btn.dataset.action;
      const id = btn.dataset.id;

      if (action === 'status-menu') {
        this._toggleStatusMenu(id, container);
        return;
      }

      const row = this.rows.filter(function (item) {
        return item.id === id;
      })[0];

      if (!row) return;

      if (action === 'set-status') this._setStatus(row, btn.dataset.status);
      if (action === 'pickup-done') this._setStatus(row, 'done');
      if (action === 'edit') this._openEditModal(row);
      if (action === 'delete') this._confirmDelete(row);
    }

    /** 상태 선택 메뉴 열기/닫기 (목록 · 오늘 픽업 패널 공통) */
    _toggleStatusMenu(id, container) {
      const menu = container.querySelector('[data-menu-for="' + id + '"]');
      if (!menu) return;

      const willOpen = !menu.classList.contains('is-open');

      this._closeStatusMenus();

      if (!willOpen) return;

      menu.classList.add('is-open');
      this._placeStatusMenu(menu);

      /* 화면 기준으로 띄운 메뉴이므로 스크롤하면 닫습니다 */
      this.onScrollClose = () => this._closeStatusMenus();
      document.addEventListener('scroll', this.onScrollClose, true);
    }

    /** 열려 있는 상태 메뉴 닫기 (고정 위치 스타일 · 스크롤 감지 해제) */
    _closeStatusMenus() {
      if (this.onScrollClose) {
        document.removeEventListener('scroll', this.onScrollClose, true);
        this.onScrollClose = null;
      }

      if (!this.mountEl) return;

      this.mountEl.querySelectorAll('.lu-menu').forEach(function (item) {
        item.classList.remove('is-open');
        item.removeAttribute('style');
      });
    }

    /**
     * 패널 영역(overflow)에 잘리지 않도록 화면 기준(fixed)으로 메뉴 배치
     * - 아래 공간이 부족하면 배지 위쪽으로 펼칩니다.
     */
    _placeStatusMenu(menu) {
      const badge = menu.previousElementSibling;
      const badgeRect = badge.getBoundingClientRect();
      const menuRect = menu.getBoundingClientRect();
      const gap = 4;

      const spaceBelow = window.innerHeight - badgeRect.bottom;
      const openUp = spaceBelow < menuRect.height + gap * 2;

      const top = openUp
        ? badgeRect.top - gap - menuRect.height
        : badgeRect.bottom + gap;

      const left = Math.min(badgeRect.left, window.innerWidth - menuRect.width - 8);

      menu.style.position = 'fixed';
      menu.style.top = Math.max(8, top) + 'px';
      menu.style.left = Math.max(8, left) + 'px';
    }

    /** 상태 변경 — 교환대기중은 교환 가는날이 필요하므로 수정 모달로 안내 */
    async _setStatus(row, status) {
      if (status === 'waiting' && !row.exchangeDate) {
        this._openEditModal(Object.assign({}, row, { status: status }));
        return;
      }

      await window.LuviniAdmin.AdminRepository.updateExchangeStatus(row.id, status);
      await this._reload();
    }

    /* ---------- 교환건 추가 · 수정 ---------- */

    _openModal() {
      this.modal.open(this.mountEl.closest('.lu-admin'), this.products, {
        onSubmit: (input) => this._addExchange(input),
        onGoProductInfo: () => window.LuviniAdmin.App.navigate('product-info')
      });
    }

    /** 체크된 옵션마다 교환건을 1건씩 등록 (옵션별 수량 유지) */
    async _addExchange(input) {
      const items = input.items || [];

      /* 목록에 옵션 순서대로 보이도록 역순 등록 (저장은 맨 위에 쌓임) */
      for (let index = items.length - 1; index >= 0; index -= 1) {
        await window.LuviniAdmin.AdminRepository.addExchange({
          product: input.product,
          option: items[index].option,
          quantity: items[index].quantity,
          exchangeDate: input.exchangeDate,
          pickupDate: input.pickupDate,
          status: input.status,
          memo: input.memo
        });
      }

      await this._reload();
    }

    /** 교환건 수정 — 기존 값을 채운 등록 모달 재사용 */
    _openEditModal(row) {
      this.modal.open(
        this.mountEl.closest('.lu-admin'),
        this.products,
        {
          onSubmit: (input) => this._updateExchange(row.id, input),
          onGoProductInfo: () => window.LuviniAdmin.App.navigate('product-info')
        },
        row
      );
    }

    _confirmDelete(row) {
      this.confirm.open(this.mountEl.closest('.lu-admin'), {
        title: '교환건 삭제',
        message: row.productName + ' / ' + (row.option || '옵션 없음') + ' 교환건을 삭제할까요?',
        confirmLabel: '삭제',
        onConfirm: () => this._deleteExchange(row.id)
      });
    }

    async _updateExchange(id, input) {
      const item = (input.items || [])[0];
      if (!item) return;

      await window.LuviniAdmin.AdminRepository.updateExchange(id, {
        product: input.product,
        option: item.option,
        quantity: item.quantity,
        exchangeDate: input.exchangeDate,
        pickupDate: input.pickupDate,
        status: input.status,
        memo: input.memo
      });

      await this._reload();
    }

    async _deleteExchange(id) {
      await window.LuviniAdmin.AdminRepository.deleteExchange(id);
      await this._reload();
    }

    /** 데이터 재조회 후 캘린더 · 오늘 픽업 · 목록 갱신 (검색어 · 상태 필터 유지) */
    async _reload() {
      const data = await window.LuviniAdmin.AdminRepository.getExchange();
      this.rows = data.rows;
      this.stats = data.stats;
      this._renderAll();
    }
  }

  window.LuviniAdmin.pages['exchange'] = new ExchangePage();
})();
