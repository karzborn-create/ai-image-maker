/* ============================================================
   러비니 어드민 — 반품 페이지
   [재고] 화면 구조 재사용 + 고객명 · 옵션 · 수량 관리
   (반품건 = 고객 · 상품 · 옵션/컬러 · 수량 단위로 표시)
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};
  window.LuviniAdmin.pages = window.LuviniAdmin.pages || {};

  const COLUMN_COUNT = 8;

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  class ReturnsPage {
    constructor() {
      this.id = 'returns';
      this.title = '반품';
      this.description = '고객별 반품 상품 · 옵션 / 컬러 · 수량을 등록하고 관리합니다.';
      this.modal = new window.LuviniAdmin.AdminReturnModal();
      this.confirm = new window.LuviniAdmin.AdminConfirmModal();
      this.rows = [];
      this.products = [];
      this.keyword = '';
      this.mountEl = null;
      this.statsEl = null;
      this.tbodyEl = null;
      this.countEl = null;
      this.searchEl = null;
    }

    async fetch() {
      const [data, products] = await Promise.all([
        window.LuviniAdmin.AdminRepository.getReturns(),
        window.LuviniAdmin.AdminRepository.getProductOptions()
      ]);

      this.products = products;
      return data;
    }

    render(data) {
      this.rows = data.rows;
      const rows = this._filteredRows();

      return (
        window.LuviniAdmin.AdminPageHeader.render({
          title: this.title,
          description: this.description,
          actions: [
            { id: 'lu-return-add', label: '반품 상품 등록', icon: 'fa-solid fa-plus', variant: 'primary' }
          ]
        }) +
        '<div id="lu-return-stats">' +
          window.LuviniAdmin.AdminStatCard.renderRow(data.stats) +
        '</div>' +
        window.LuviniAdmin.AdminDataPanel.render({
          searchPlaceholder: '고객명 · 상품명 · 도매상품명 · 옵션 검색',
          count: rows.length,
          body: this._tableTemplate(rows)
        })
      );
    }

    /** 화면 렌더 후 동작이 필요한 요소 바인딩 */
    bind(mountEl) {
      this.mountEl = mountEl;
      this.statsEl = mountEl.querySelector('#lu-return-stats');
      this.tbodyEl = mountEl.querySelector('#lu-return-tbody');
      this.countEl = mountEl.querySelector('.lu-panel__count');
      this.searchEl = mountEl.querySelector('.lu-panel__search input');

      mountEl.querySelector('#lu-return-add')
        .addEventListener('click', () => this._openModal());

      this.searchEl.addEventListener('input', () => {
        this.keyword = this.searchEl.value.trim();
        this._renderTable();
      });

      /* 수정 · 삭제 버튼 (이벤트 위임) */
      this.tbodyEl.addEventListener('click', (event) => this._handleAction(event));
    }

    /* ---------- 반품 목록 표 ---------- */

    _tableTemplate(rows) {
      return (
        '<table class="lu-table">' +
          '<thead><tr>' +
            '<th class="lu-table__no">No</th>' +
            '<th>고객명</th>' +
            '<th>상품명</th>' +
            '<th>도매상품명</th>' +
            '<th>옵션 / 컬러</th>' +
            '<th class="lu-table__num">반품 수량</th>' +
            '<th class="lu-table__code">등록일</th>' +
            '<th class="lu-table__actions">관리</th>' +
          '</tr></thead>' +
          '<tbody id="lu-return-tbody">' + this._rowsTemplate(rows) + '</tbody>' +
        '</table>'
      );
    }

    _rowsTemplate(rows) {
      if (!rows.length) {
        return (
          '<tr><td class="lu-table__empty" colspan="' + COLUMN_COUNT + '">' +
            (this.keyword ? '검색 결과가 없습니다.' : '등록된 반품이 없습니다.') +
          '</td></tr>'
        );
      }

      return rows.map((row, index) =>
        '<tr>' +
          '<td class="lu-table__no">' + (index + 1) + '</td>' +
          '<td>' + escapeHtml(row.customerName) + '</td>' +
          '<td>' + escapeHtml(row.productName) + '</td>' +
          '<td>' + escapeHtml(row.wholesaleName || '-') + '</td>' +
          '<td>' + escapeHtml(row.option || '옵션 없음') + '</td>' +
          '<td class="lu-table__num">' +
            '<span class="lu-stock-qty is-enough">' + row.quantity + '개</span>' +
          '</td>' +
          '<td class="lu-table__code">' + escapeHtml(row.date) + '</td>' +
          '<td class="lu-table__actions">' +
            '<button type="button" class="lu-icon-btn" data-action="edit" data-id="' +
              escapeHtml(row.id) + '" title="수정">' +
              '<i class="fa-solid fa-pen" aria-hidden="true"></i></button>' +
            '<button type="button" class="lu-icon-btn lu-icon-btn--danger" data-action="delete" data-id="' +
              escapeHtml(row.id) + '" title="삭제">' +
              '<i class="fa-solid fa-trash" aria-hidden="true"></i></button>' +
          '</td>' +
        '</tr>'
      ).join('');
    }

    /* ---------- 검색 ---------- */

    _filteredRows() {
      const lower = this.keyword.toLowerCase();
      if (!lower) return this.rows;

      return this.rows.filter(function (row) {
        const haystack = [row.customerName, row.productName, row.wholesaleName, row.option, row.productCode]
          .join(' ')
          .toLowerCase();

        return haystack.indexOf(lower) !== -1;
      });
    }

    _renderTable() {
      const rows = this._filteredRows();
      this.tbodyEl.innerHTML = this._rowsTemplate(rows);
      this.countEl.textContent = '총 ' + rows.length + '건';
    }

    /* ---------- 수정 · 삭제 ---------- */

    _handleAction(event) {
      const btn = event.target.closest('[data-action]');
      if (!btn || !this.tbodyEl.contains(btn)) return;

      const row = this.rows.filter(function (item) {
        return item.id === btn.dataset.id;
      })[0];

      if (!row) return;

      if (btn.dataset.action === 'edit') this._openEditModal(row);
      if (btn.dataset.action === 'delete') this._confirmDelete(row);
    }

    /* ---------- 반품 등록 ---------- */

    _openModal() {
      this.modal.open(this.mountEl.closest('.lu-admin'), this.products, {
        onSubmit: (input) => this._addReturn(input),
        onGoProductInfo: () => window.LuviniAdmin.App.navigate('product-info')
      });
    }

    async _addReturn(input) {
      await window.LuviniAdmin.AdminRepository.addReturn(input);
      await this._reload();
    }

    /** 반품 수정 — 기존 값을 채운 등록 모달 재사용 */
    _openEditModal(row) {
      this.modal.open(
        this.mountEl.closest('.lu-admin'),
        this.products,
        {
          onSubmit: (input) => this._updateReturn(row.id, input),
          onGoProductInfo: () => window.LuviniAdmin.App.navigate('product-info')
        },
        row
      );
    }

    _confirmDelete(row) {
      this.confirm.open(this.mountEl.closest('.lu-admin'), {
        title: '반품 삭제',
        message: row.customerName + ' / ' + (row.option || '옵션 없음') + ' / ' + row.quantity + '개 반품건을 삭제할까요?',
        confirmLabel: '삭제',
        onConfirm: () => this._deleteReturn(row.id)
      });
    }

    async _updateReturn(id, input) {
      await window.LuviniAdmin.AdminRepository.updateReturn(id, input);
      await this._reload();
    }

    async _deleteReturn(id) {
      await window.LuviniAdmin.AdminRepository.deleteReturn(id);
      await this._reload();
    }

    /** 데이터 재조회 후 목록 · 통계 갱신 (검색어 유지) */
    async _reload() {
      const data = await window.LuviniAdmin.AdminRepository.getReturns();
      this.rows = data.rows;
      this.statsEl.innerHTML = window.LuviniAdmin.AdminStatCard.renderRow(data.stats);
      this._renderTable();
    }
  }

  window.LuviniAdmin.pages['returns'] = new ReturnsPage();
})();
