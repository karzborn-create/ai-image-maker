/* ============================================================
   러비니 어드민 — 상품별 이슈 페이지
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};
  window.LuviniAdmin.pages = window.LuviniAdmin.pages || {};

  /* 표 컬럼 수 (빈 상태 colspan) */
  const COLUMN_COUNT = 9;

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** 표에서는 요약만 표시 (전체 내용은 상세보기에서 확인) */
  function truncate(text, limit) {
    const value = String(text == null ? '' : text);
    return value.length > limit ? value.slice(0, limit) + '…' : value;
  }

  class ProductIssuePage {
    constructor() {
      this.id = 'product-issue';
      this.title = '상품별 이슈';
      this.description = '고객 CS · 배송 · 상품 · 거래처 이슈를 등록하고 처리 상태를 추적합니다.';
      this.modal = new window.LuviniAdmin.AdminIssueModal();
      this.drawer = new window.LuviniAdmin.AdminIssueDrawer();
      this.rows = [];
      this.products = [];
      this.keyword = '';
      this.statusFilter = 'all';
      this.detailId = null;
      this.mountEl = null;
      this.statsEl = null;
      this.tbodyEl = null;
      this.countEl = null;
      this.searchEl = null;
      this.statusFilterEl = null;
    }

    async fetch() {
      const [data, products] = await Promise.all([
        window.LuviniAdmin.AdminRepository.getProductIssues(),
        window.LuviniAdmin.AdminRepository.getProductOptions()
      ]);

      this.products = products;
      return data;
    }

    render(data) {
      this.rows = data.rows;

      return (
        window.LuviniAdmin.AdminPageHeader.render({
          title: this.title,
          description: this.description,
          actions: [
            { id: 'lu-issue-add', label: '이슈 등록', icon: 'fa-solid fa-plus', variant: 'primary' }
          ]
        }) +
        '<div id="lu-issue-stats">' +
          window.LuviniAdmin.AdminStatCard.renderRow(data.stats) +
        '</div>' +
        window.LuviniAdmin.AdminDataPanel.render({
          searchPlaceholder: '상품명 · 도매상품명 · 고객명 · 운송장 · 이슈 내용 · 메모 검색',
          count: this._filteredRows().length,
          toolbar: this._statusFilterTemplate(),
          body: this._tableTemplate(this._filteredRows())
        })
      );
    }

    /** 화면 렌더 후 동작이 필요한 요소 바인딩 */
    bind(mountEl) {
      this.mountEl = mountEl;
      this.statsEl = mountEl.querySelector('#lu-issue-stats');
      this.tbodyEl = mountEl.querySelector('#lu-issue-tbody');
      this.countEl = mountEl.querySelector('.lu-panel__count');
      this.searchEl = mountEl.querySelector('.lu-panel__search input');
      this.statusFilterEl = mountEl.querySelector('#lu-issue-status');

      this.statusFilterEl.value = this.statusFilter;

      mountEl.querySelector('#lu-issue-add')
        .addEventListener('click', () => this._openModal());

      this.searchEl.addEventListener('input', () => {
        this.keyword = this.searchEl.value.trim();
        this._renderTable();
      });

      this.statusFilterEl.addEventListener('change', () => {
        this.statusFilter = this.statusFilterEl.value;
        this._renderTable();
      });

      /* 상태 변경 · 상세보기 (이벤트 위임) */
      this.tbodyEl.addEventListener('click', (event) => this._handleAction(event));
    }

    /* ---------- 엑셀형 이슈 표 ---------- */

    _statusFilterTemplate() {
      const options = [{ value: 'all', label: '전체 상태' }].concat(
        window.LuviniAdmin.IssueStatus.ALL.map(function (status) {
          return { value: status.value, label: status.label };
        })
      );

      return (
        '<select class="lu-select" id="lu-issue-status" aria-label="상태 필터">' +
          options.map(function (option) {
            return '<option value="' + option.value + '">' + option.label + '</option>';
          }).join('') +
        '</select>'
      );
    }

    _tableTemplate(rows) {
      return (
        '<table class="lu-table">' +
          '<thead><tr>' + this._headTemplate() + '</tr></thead>' +
          '<tbody id="lu-issue-tbody">' + this._rowsTemplate(rows) + '</tbody>' +
        '</table>'
      );
    }

    _headTemplate() {
      const columns = [
        { label: 'No', className: 'lu-table__no' },
        { label: '상품', className: '' },
        { label: '고객명', className: '' },
        { label: '운송장', className: 'lu-table__code' },
        { label: '이슈 내용', className: '' },
        { label: '상태', className: '' },
        { label: '메모', className: '' },
        { label: '등록일', className: 'lu-table__code' },
        { label: '상세', className: 'lu-table__actions' }
      ];

      return columns.map(function (column) {
        return '<th' + (column.className ? ' class="' + column.className + '"' : '') + '>' +
          column.label + '</th>';
      }).join('');
    }

    _rowsTemplate(rows) {
      if (!rows.length) {
        const filtered = this.keyword || this.statusFilter !== 'all';

        return (
          '<tr><td class="lu-table__empty" colspan="' + COLUMN_COUNT + '">' +
            (filtered ? '조건에 맞는 이슈가 없습니다.' : '등록된 이슈가 없습니다.') +
          '</td></tr>'
        );
      }

      return rows.map((issue, index) => (
        '<tr>' +
          '<td class="lu-table__no">' + (index + 1) + '</td>' +
          '<td>' + escapeHtml(issue.productName) + '</td>' +
          '<td>' + (issue.customerName ? escapeHtml(issue.customerName) : '-') + '</td>' +
          '<td class="lu-table__code">' + (issue.invoice ? escapeHtml(issue.invoice) : '-') + '</td>' +
          '<td class="lu-table__clamp">' + escapeHtml(truncate(issue.content, 42)) + '</td>' +
          '<td>' + window.LuviniAdmin.IssueStatus.badgeTemplate(issue) + '</td>' +
          '<td class="lu-table__clamp lu-table__muted">' +
            (issue.memo ? escapeHtml(truncate(issue.memo, 26)) : '-') +
          '</td>' +
          '<td class="lu-table__code">' + escapeHtml(issue.createdAt) + '</td>' +
          '<td class="lu-table__actions">' +
            '<button type="button" class="lu-icon-btn" data-action="detail" data-id="' +
              escapeHtml(issue.id) + '" title="상세보기">' +
              '<i class="fa-solid fa-eye" aria-hidden="true"></i></button>' +
          '</td>' +
        '</tr>'
      )).join('');
    }
    /* ---------- 검색 · 필터 ---------- */

    _filteredRows() {
      const lower = this.keyword.toLowerCase();
      const status = this.statusFilter;

      return this.rows.filter(function (issue) {
        if (status !== 'all' && issue.status !== status) return false;
        if (!lower) return true;

        const haystack = [
          issue.productName, issue.wholesaleName, issue.productCode, issue.customerName,
          issue.invoice, issue.content, issue.memo
        ].join(' ').toLowerCase();

        return haystack.indexOf(lower) !== -1;
      });
    }

    _renderTable() {
      const rows = this._filteredRows();
      this.tbodyEl.innerHTML = this._rowsTemplate(rows);
      this.countEl.textContent = '총 ' + rows.length + '건';
    }

    /* ---------- 상태 변경 ---------- */

    _handleAction(event) {
      const btn = event.target.closest('[data-action]');
      if (!btn) return;

      const action = btn.dataset.action;
      const id = btn.dataset.id;

      if (action === 'detail') this._openDrawer(id);
      if (action === 'status-menu') this._toggleStatusMenu(id);
      if (action === 'set-status') this._setStatus(id, btn.dataset.status);
    }

    /** 상태 선택 메뉴 열기/닫기 (테이블) */
    _toggleStatusMenu(id) {
      const menu = this.tbodyEl.querySelector('[data-menu-for="' + id + '"]');
      if (!menu) return;

      const willOpen = !menu.classList.contains('is-open');

      this.tbodyEl.querySelectorAll('.lu-menu').forEach(function (item) {
        item.classList.remove('is-open');
      });

      if (willOpen) menu.classList.add('is-open');
    }

    async _setStatus(id, status) {
      await window.LuviniAdmin.AdminRepository.updateIssue(id, { status: status });
      await this._reload();
    }

    async _saveMemo(id, memo) {
      await window.LuviniAdmin.AdminRepository.updateIssue(id, { memo: memo });
      await this._reload();
    }

    async _addTask(id, text) {
      await window.LuviniAdmin.AdminRepository.addIssueTask(id, text);
      await this._reload();
    }

    async _toggleTask(id, taskId) {
      await window.LuviniAdmin.AdminRepository.toggleIssueTask(id, taskId);
      await this._reload();
    }

    /* ---------- 상세보기 · 등록 ---------- */

    _openDrawer(id) {
      const issue = this.rows.filter(function (row) {
        return row.id === id;
      })[0];

      if (!issue) return;

      this.detailId = id;
      this.drawer.open(this.mountEl.closest('.lu-admin'), issue, {
        onStatus: (issueId, status) => this._setStatus(issueId, status),
        onMemo: (issueId, memo) => this._saveMemo(issueId, memo),
        onAddTask: (issueId, text) => this._addTask(issueId, text),
        onToggleTask: (issueId, taskId) => this._toggleTask(issueId, taskId)
      });
    }

    _openModal() {
      this.modal.open(this.mountEl.closest('.lu-admin'), this.products, (issue) => this._addIssue(issue));
    }

    async _addIssue(issue) {
      await window.LuviniAdmin.AdminRepository.addIssue(issue);
      await this._reload();
    }

    /** 데이터 재조회 후 목록 · 통계 · 열린 상세 갱신 (검색/필터 유지) */
    async _reload() {
      const data = await window.LuviniAdmin.AdminRepository.getProductIssues();
      this.rows = data.rows;

      this.statsEl.innerHTML = window.LuviniAdmin.AdminStatCard.renderRow(data.stats);
      this._renderTable();

      if (this.detailId) {
        const issue = this.rows.filter((row) => row.id === this.detailId)[0];

        if (issue) this.drawer.update(issue);
        else { this.drawer.close(); this.detailId = null; }
      }
    }
  }

  window.LuviniAdmin.pages['product-issue'] = new ProductIssuePage();
})();
