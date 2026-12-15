/* ============================================================
   러비니 어드민 — 상품별 일정 페이지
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

  const DAY_MS = 24 * 60 * 60 * 1000;

  /** 'YYYY-MM-DD' → 'MM-DD' */
  function dateMain(key) {
    if (!key) return '';

    const date = window.LuviniAdmin.DateUtil.parse(key);
    return (date.getMonth() + 1) + '-' + String(date.getDate()).padStart(2, '0');
  }

  /** 'YYYY-MM-DD' → 요일 ('수') */
  function weekdayOf(key) {
    if (!key) return '';

    return window.LuviniAdmin.DateUtil.WEEKDAYS[window.LuviniAdmin.DateUtil.parse(key).getDay()];
  }

  /** 'YYYY-MM-DD' → 'YYYY-MM-DD' 기준 일수 차이 */
  function diffDays(key, baseKey) {
    return Math.round(
      (window.LuviniAdmin.DateUtil.parse(key) - window.LuviniAdmin.DateUtil.parse(baseKey)) / DAY_MS
    );
  }

  /** 입고일 D-day 배지 (오늘 · 입고 중 · 내일 · 7일 내 · 예정 · 지남) — 종료일이 있으면 기간 기준 */
  function ddayMeta(startKey, endKey, todayKey) {
    if (!startKey) return { label: '', cls: '' };

    const startDiff = diffDays(startKey, todayKey);
    const endDiff = diffDays(endKey || startKey, todayKey);

    if (startDiff <= 0 && endDiff >= 0) {
      return startDiff === 0 && endDiff === 0
        ? { label: '오늘', cls: 'is-today' }
        : { label: '입고 중', cls: 'is-today' };
    }

    if (endDiff < 0) return { label: '지남', cls: 'is-past' };
    if (startDiff === 1) return { label: '내일', cls: 'is-soon' };
    if (startDiff <= 7) return { label: 'D-' + startDiff, cls: 'is-soon' };

    return { label: 'D-' + startDiff, cls: 'is-future' };
  }

  /** 일정의 마지막 입고일 (기간이면 종료일) */
  function endKeyOf(schedule) {
    return schedule.arrivalEndDate || schedule.arrivalDate;
  }

  /** 일정 id → 등록 순번 (D1 숫자 id · mock 'SCH-12' 모두 지원 · 클수록 최근 등록) */
  function scheduleSeq(id) {
    const digits = String(id == null ? '' : id).replace(/[^0-9]/g, '');
    return digits ? Number(digits) : 0;
  }

  /** 삭제 확인용 입고일 문구 (기간이면 '시작 ~ 종료') */
  function arrivalRangeLabel(schedule) {
    const DateUtil = window.LuviniAdmin.DateUtil;
    const start = DateUtil.formatArrival(schedule.arrivalDate);
    const end = schedule.arrivalEndDate ? DateUtil.formatArrival(schedule.arrivalEndDate) : '';

    return end ? start + ' ~ ' + end : start;
  }

  class ProductSchedulePage {
    constructor() {
      this.id = 'product-schedule';
      this.title = '상품별 일정';
      this.description = '상품별 입고 예정일과 메모를 확인 · 등록합니다.';
      this.modal = new window.LuviniAdmin.AdminScheduleModal();
      this.confirm = new window.LuviniAdmin.AdminConfirmModal();
      this.products = [];
      this.groups = [];
      this.keyword = '';
      this.tab = 'upcoming';
      this.mountEl = null;
      this.statsEl = null;
      this.tabsEl = null;
      this.tbodyEl = null;
      this.countEl = null;
      this.searchEl = null;
    }

    async fetch() {
      const [data, products] = await Promise.all([
        window.LuviniAdmin.AdminRepository.getProductSchedules(),
        window.LuviniAdmin.AdminRepository.getProductOptions()
      ]);

      this.products = products;
      return data;
    }

    render(data) {
      this.groups = data.groups;
      const groups = this._displayGroups();

      return (
        window.LuviniAdmin.AdminPageHeader.render({
          title: this.title,
          description: this.description,
          actions: [
            { id: 'lu-schedule-add', label: '일정 등록', icon: 'fa-solid fa-plus', variant: 'primary' }
          ]
        }) +
        '<div id="lu-schedule-stats">' +
          window.LuviniAdmin.AdminStatCard.renderRow(data.stats) +
        '</div>' +
        '<div id="lu-schedule-tabs" class="lu-sched-tabs">' + this._tabsTemplate() + '</div>' +
        window.LuviniAdmin.AdminDataPanel.render({
          searchPlaceholder: '상품명 · 거래처명 · 도매상품명 · 옵션 · 메모 검색',
          count: this._scheduleCount(groups),
          body: this._tableTemplate(groups)
        })
      );
    }

    /** 화면 렌더 후 동작이 필요한 요소 바인딩 */
    bind(mountEl) {
      this.mountEl = mountEl;
      this.statsEl = mountEl.querySelector('#lu-schedule-stats');
      this.tabsEl = mountEl.querySelector('#lu-schedule-tabs');
      this.tbodyEl = mountEl.querySelector('#lu-schedule-tbody');
      this.countEl = mountEl.querySelector('.lu-panel__count');
      this.searchEl = mountEl.querySelector('.lu-panel__search input');

      mountEl.querySelector('#lu-schedule-add')
        .addEventListener('click', () => this._openModal());

      /* 예정 · 지난 일정 탭 전환 */
      this.tabsEl.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-tab]');
        if (!btn || btn.dataset.tab === this.tab) return;

        this.tab = btn.dataset.tab;
        this._renderTable();
      });

      this.searchEl.addEventListener('input', () => {
        this.keyword = this.searchEl.value.trim();
        this._renderTable();
      });

      /* 수정 · 삭제 버튼 (이벤트 위임) */
      this.tbodyEl.addEventListener('click', (event) => this._handleAction(event));
    }

    /* ---------- 일정 표 (상품 묶음형) ---------- */

    _tableTemplate(groups) {
      return (
        '<table class="lu-table lu-table--sched">' +
          '<colgroup>' +
            '<col class="lu-sched-col--product">' +
            '<col class="lu-sched-col--wholesale">' +
            '<col class="lu-sched-col--date">' +
            '<col class="lu-sched-col--option">' +
            '<col>' +
            '<col class="lu-sched-col--actions">' +
          '</colgroup>' +
          '<thead><tr>' +
            '<th>상품명</th>' +
            '<th>도매상품명</th>' +
            '<th>입고일</th>' +
            '<th>옵션</th>' +
            '<th>메모</th>' +
            '<th class="lu-table__actions">관리</th>' +
          '</tr></thead>' +
          '<tbody id="lu-schedule-tbody">' + this._rowsTemplate(groups) + '</tbody>' +
        '</table>'
      );
    }

    _rowsTemplate(groups) {
      if (!groups.length) {
        return (
          '<tr><td class="lu-table__empty" colspan="6">' +
            (this.keyword
              ? '검색 결과가 없습니다.'
              : (this.tab === 'past'
                ? '지난 일정이 없습니다.'
                : '등록된 예정 일정이 없습니다. [일정 등록] 버튼으로 첫 입고 일정을 추가해보세요.')) +
          '</td></tr>'
        );
      }

      const todayKey = window.LuviniAdmin.DateUtil.toKey(new Date());

      return groups.map((group) => {
        const span = group.schedules.length;
        const productCell =
          '<td class="lu-sched__product" rowspan="' + span + '">' +
            '<p class="lu-sched__name">' + escapeHtml(group.productName) +
              '<span class="lu-sched__count">' + span + '건</span></p>' +
            '<p class="lu-sched__meta">' + escapeHtml(group.productCode) +
              (group.vendorName ? ' · ' + escapeHtml(group.vendorName) : '') + '</p>' +
          '</td>';
        const wholesaleCell =
          '<td class="lu-sched__wholesale" rowspan="' + span + '">' +
            escapeHtml(group.wholesaleName || '—') +
          '</td>';

        return group.schedules.map((schedule, index) => {
          const endKey = schedule.arrivalEndDate && schedule.arrivalEndDate !== schedule.arrivalDate
            ? schedule.arrivalEndDate
            : '';
          const dday = ddayMeta(schedule.arrivalDate, endKey, todayKey);
          const rowClass = 'lu-sched-row' +
            (index === 0 ? ' is-group-start' : '') +
            (dday.cls === 'is-today' ? ' is-today' : '') +
            (dday.cls === 'is-past' ? ' is-past' : '');

          return (
            '<tr class="' + rowClass + '">' +
              (index === 0 ? productCell + wholesaleCell : '') +
              '<td class="lu-sched__date">' +
                '<span class="lu-sched__date-line">' +
                  '<span class="lu-sched__date-main">' + escapeHtml(dateMain(schedule.arrivalDate)) +
                    '<span class="lu-sched__weekday">(' + escapeHtml(weekdayOf(schedule.arrivalDate)) + ')</span>' +
                  '</span>' +
                  (endKey
                    ? '<span class="lu-sched__date-range">~ ' + escapeHtml(dateMain(endKey)) +
                        '<span class="lu-sched__weekday">(' + escapeHtml(weekdayOf(endKey)) + ')</span></span>'
                    : '') +
                  (dday.label ? '<span class="lu-dday ' + dday.cls + '">' + dday.label + '</span>' : '') +
                '</span>' +
              '</td>' +
              '<td class="lu-sched__option">' +
                (schedule.optionName
                  ? '<span class="lu-sched__option-name">' + escapeHtml(schedule.optionName) + '</span>'
                  : '<span class="lu-sched__option-all">전체</span>') +
              '</td>' +
              '<td class="lu-sched__memo">' + escapeHtml(schedule.memo || '—') + '</td>' +
              '<td class="lu-table__actions">' +
                '<button type="button" class="lu-icon-btn" data-action="edit" data-id="' +
                  escapeHtml(schedule.id) + '" title="수정">' +
                  '<i class="fa-solid fa-pen" aria-hidden="true"></i></button>' +
                '<button type="button" class="lu-icon-btn lu-icon-btn--danger" data-action="delete" data-id="' +
                  escapeHtml(schedule.id) + '" title="삭제">' +
                  '<i class="fa-solid fa-trash" aria-hidden="true"></i></button>' +
              '</td>' +
            '</tr>'
          );
        }).join('');
      }).join('');
    }

    /* ---------- 예정 · 지난 일정 탭 (엑셀 시트) ---------- */

    _tabsTemplate() {
      const counts = this._tabCounts();
      const tabs = [
        { id: 'upcoming', label: '예정 일정', icon: 'fa-solid fa-calendar-check', count: counts.upcoming },
        { id: 'past', label: '지난 일정', icon: 'fa-solid fa-clock-rotate-left', count: counts.past }
      ];

      const active = this.tab;

      return tabs.map(function (tab) {
        return (
          '<button type="button" class="lu-sched-tab' + (tab.id === active ? ' is-active' : '') + '" ' +
            'data-tab="' + tab.id + '">' +
            '<i class="' + tab.icon + '" aria-hidden="true"></i>' +
            tab.label +
            '<span class="lu-sched-tab__count">' + tab.count + '</span>' +
          '</button>'
        );
      }).join('');
    }

    /** 탭별 일정 건수 (검색어와 무관한 전체 기준) */
    _tabCounts() {
      const todayKey = window.LuviniAdmin.DateUtil.toKey(new Date());
      const counts = { upcoming: 0, past: 0 };

      this.groups.forEach(function (group) {
        group.schedules.forEach(function (schedule) {
          if (endKeyOf(schedule) < todayKey) counts.past += 1;
          else counts.upcoming += 1;
        });
      });

      return counts;
    }

    /** 현재 탭에 해당하는 일정만 남긴 상품 그룹 */
    _tabGroups() {
      const todayKey = window.LuviniAdmin.DateUtil.toKey(new Date());
      const showPast = this.tab === 'past';

      return this.groups.map(function (group) {
        const schedules = group.schedules.filter(function (schedule) {
          return showPast
            ? endKeyOf(schedule) < todayKey
            : endKeyOf(schedule) >= todayKey;
        });

        return Object.assign({}, group, { schedules: schedules });
      }).filter(function (group) {
        return group.schedules.length > 0;
      });
    }

    /* ---------- 검색 ---------- */

    _filteredGroups() {
      const groups = this._tabGroups();
      const lower = this.keyword.toLowerCase();
      if (!lower) return groups;

      return groups.filter(function (group) {
        const haystack = [group.productName, group.vendorName, group.wholesaleName, group.productCode]
          .concat(group.schedules.map(function (schedule) {
            return (schedule.optionName || '') + ' ' + (schedule.memo || '');
          }))
          .join(' ')
          .toLowerCase();

        return haystack.indexOf(lower) !== -1;
      });
    }

    _scheduleCount(groups) {
      return groups.reduce(function (sum, group) {
        return sum + group.schedules.length;
      }, 0);
    }

    /** 표 순서 — 최근 등록순 (새로 추가한 일정이 표 맨 위, 상품 그룹도 그 상품의 최신 일정 기준) */
    _displayGroups() {
      const groups = this._filteredGroups();

      /* 그룹 안 일정: 최근 등록이 위 */
      groups.forEach(function (group) {
        group.schedules.sort(function (a, b) {
          return scheduleSeq(b.id) - scheduleSeq(a.id);
        });
      });

      /* 상품 그룹: 그 상품의 가장 최근 일정이 위 */
      return groups.slice().sort(function (a, b) {
        return scheduleSeq(b.schedules[0].id) - scheduleSeq(a.schedules[0].id);
      });
    }

    _renderTable() {
      const groups = this._displayGroups();
      this.tbodyEl.innerHTML = this._rowsTemplate(groups);
      this.countEl.textContent = '총 ' + this._scheduleCount(groups) + '건';
      this.tabsEl.innerHTML = this._tabsTemplate();
    }

    /* ---------- 등록 · 수정 · 삭제 ---------- */

    _findSchedule(id) {
      let found = null;

      this.groups.forEach(function (group) {
        group.schedules.forEach(function (schedule) {
          if (schedule.id === id) found = { group: group, schedule: schedule };
        });
      });

      return found;
    }

    _handleAction(event) {
      const btn = event.target.closest('[data-action]');
      if (!btn) return;

      const found = this._findSchedule(btn.dataset.id);
      if (!found) return;

      if (btn.dataset.action === 'edit') this._openEditModal(found);
      if (btn.dataset.action === 'delete') this._confirmDelete(found);
    }

    _openModal() {
      this.modal.open(this.mountEl.closest('.lu-admin'), this.products, (values) =>
        this._addSchedules(values)
      );
    }

    _openEditModal(found) {
      this.modal.open(
        this.mountEl.closest('.lu-admin'),
        this.products,
        (values) => this._saveEditedSchedule(found.schedule, values),
        /* 일정 행에는 상품 정보가 없으므로 그룹 정보를 합쳐서 전달 (상품·옵션 자동 채움) */
        Object.assign({}, found.schedule, {
          productCode: found.group.productCode,
          productName: found.group.productName
        })
      );
    }

    _confirmDelete(found) {
      this.confirm.open(this.mountEl.closest('.lu-admin'), {
        title: '일정 삭제',
        message: found.group.productName +
          (found.schedule.optionName ? ' · ' + found.schedule.optionName : '') + ' · ' +
          arrivalRangeLabel(found.schedule) + ' 일정을 삭제할까요?',
        confirmLabel: '삭제',
        onConfirm: () => this._deleteSchedule(found.schedule.id)
      });
    }

    /** 등록 — 옵션별 일정을 각자의 입고일로 추가 (선택 없음 = 전체 옵션 1건) */
    async _addSchedules(values) {
      const entries = values.schedules && values.schedules.length
        ? values.schedules
        : [{ optionName: '', arrivalDate: values.arrivalDate, arrivalEndDate: values.arrivalEndDate }];

      for (const entry of entries) {
        await window.LuviniAdmin.AdminRepository.addSchedule(Object.assign({}, values, entry));
      }

      await this._reload();
    }

    /** 수정 — 첫 항목은 기존 일정 수정, 나머지 옵션은 새 일정으로 등록 */
    async _saveEditedSchedule(schedule, values) {
      const entries = values.schedules && values.schedules.length
        ? values.schedules
        : [{ optionName: '', arrivalDate: values.arrivalDate, arrivalEndDate: values.arrivalEndDate }];

      await window.LuviniAdmin.AdminRepository.updateSchedule(
        schedule.id,
        Object.assign({}, values, entries[0])
      );

      for (const entry of entries.slice(1)) {
        await window.LuviniAdmin.AdminRepository.addSchedule(Object.assign({}, values, entry));
      }

      await this._reload();
    }

    async _deleteSchedule(id) {
      await window.LuviniAdmin.AdminRepository.deleteSchedule(id);
      await this._reload();
    }

    /** 데이터 재조회 후 목록 갱신 (검색어 유지) */
    async _reload() {
      const data = await window.LuviniAdmin.AdminRepository.getProductSchedules();
      this.groups = data.groups;
      this.statsEl.innerHTML = window.LuviniAdmin.AdminStatCard.renderRow(data.stats);
      this._renderTable();
    }
  }

  window.LuviniAdmin.pages['product-schedule'] = new ProductSchedulePage();
})();
