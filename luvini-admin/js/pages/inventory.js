/* ============================================================
   러비니 어드민 — 재고 페이지
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};
  window.LuviniAdmin.pages = window.LuviniAdmin.pages || {};

  const COLUMN_COUNT = 9;

  /* 재고 상태 표시 (level 은 repository 계산값) */
  const LEVEL_META = {
    out: { label: '품절', qtyClass: 'is-out', badgeClass: 'lu-status--is-open' },
    low: { label: '부족', qtyClass: 'is-low', badgeClass: 'lu-status--is-progress' },
    enough: { label: '충분', qtyClass: 'is-enough', badgeClass: 'lu-status--is-done' }
  };

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function levelMeta(level) {
    return LEVEL_META[level] || LEVEL_META.enough;
  }

  class InventoryPage {
    constructor() {
      this.id = 'inventory';
      this.title = '재고';
      this.description = '상품정보에 등록된 옵션 기준으로 재고 수량을 관리합니다.';
      this.modal = new window.LuviniAdmin.AdminStockModal();
      this.confirm = new window.LuviniAdmin.AdminConfirmModal();
      this.groups = [];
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
        window.LuviniAdmin.AdminRepository.getInventory(),
        window.LuviniAdmin.AdminRepository.getProductOptions()
      ]);

      this.products = products.filter(function (product) {
        return product.productType !== 'clearance';   /* 재고정리 상품은 원본 재고를 참조하므로 재고 등록 대상에서 제외 */
      });
      return data;
    }

    render(data) {
      this.groups = data.groups;
      const groups = this._filteredGroups();

      return (
        window.LuviniAdmin.AdminPageHeader.render({
          title: this.title,
          description: this.description,
          actions: [
            { id: 'lu-stock-add', label: '재고 등록', icon: 'fa-solid fa-plus', variant: 'primary' }
          ]
        }) +
        '<div id="lu-stock-stats">' +
          window.LuviniAdmin.AdminStatCard.renderRow(data.stats) +
        '</div>' +
        window.LuviniAdmin.AdminDataPanel.render({
          searchPlaceholder: '상품명 · 도매상품명 · 옵션 검색',
          count: groups.length,
          body: this._tableTemplate(groups)
        })
      );
    }

    /** 화면 렌더 후 동작이 필요한 요소 바인딩 */
    bind(mountEl) {
      this.mountEl = mountEl;
      this.statsEl = mountEl.querySelector('#lu-stock-stats');
      this.tbodyEl = mountEl.querySelector('#lu-stock-tbody');
      this.countEl = mountEl.querySelector('.lu-panel__count');
      this.searchEl = mountEl.querySelector('.lu-panel__search input');

      mountEl.querySelector('#lu-stock-add')
        .addEventListener('click', () => this._openModal());

      this.searchEl.addEventListener('input', () => {
        this.keyword = this.searchEl.value.trim();
        this._renderTable();
      });

      /* 수정 · 삭제 버튼 (이벤트 위임) */
      this.tbodyEl.addEventListener('click', (event) => this._handleAction(event));
    }

    /* ---------- 엑셀형 재고 표 ---------- */

    _tableTemplate(groups) {
      return (
        '<table class="lu-table">' +
          '<thead><tr>' +
            '<th class="lu-table__no">No</th>' +
            '<th>상품명</th>' +
            '<th>도매상품명</th>' +
            '<th>일반 재고</th>' +
            '<th>반품 재고</th>' +
            '<th class="lu-table__num">총 재고</th>' +
            '<th>상태</th>' +
            '<th class="lu-table__code">최근 수정일</th>' +
            '<th class="lu-table__actions">관리</th>' +
          '</tr></thead>' +
          '<tbody id="lu-stock-tbody">' + this._rowsTemplate(groups) + '</tbody>' +
        '</table>'
      );
    }

    _rowsTemplate(groups) {
      if (!groups.length) {
        return (
          '<tr><td class="lu-table__empty" colspan="' + COLUMN_COUNT + '">' +
            (this.keyword ? '검색 결과가 없습니다.' : '등록된 재고가 없습니다.') +
          '</td></tr>'
        );
      }

      return groups.map((group, index) => {
        const meta = levelMeta(group.level);
        const isClearance = !!group.isClearance;

        return (
          '<tr>' +
            '<td class="lu-table__no">' + (index + 1) + '</td>' +
            '<td>' + escapeHtml(group.productName) +
              (isClearance ? ' <span class="lu-badge is-clearance">연동</span>' : '') + '</td>' +
            '<td>' + escapeHtml(group.wholesaleName) + '</td>' +
            '<td>' + this._optionsTemplate(group) + '</td>' +
            '<td>' + this._returnItemsTemplate(group) + '</td>' +
            '<td class="lu-table__num">' +
              '<span class="lu-stock-qty ' + meta.qtyClass + '">' + group.totalQuantity + '개</span>' +
            '</td>' +
            '<td><span class="lu-status ' + meta.badgeClass + '">' + meta.label + '</span></td>' +
            '<td class="lu-table__code">' + escapeHtml(group.updatedAt) + '</td>' +
            '<td class="lu-table__actions">' +
              (isClearance
                ? '<button type="button" class="lu-icon-btn" data-action="go-product" data-code="' +
                  escapeHtml(group.productCode) + '" title="원본 상품 재고에서 수정">' +
                  '<i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></button>'
                : '<button type="button" class="lu-icon-btn" data-action="edit" data-code="' +
                  escapeHtml(group.productCode) + '" title="수정">' +
                  '<i class="fa-solid fa-pen" aria-hidden="true"></i></button>' +
                  '<button type="button" class="lu-icon-btn lu-icon-btn--danger" data-action="delete" data-code="' +
                  escapeHtml(group.productCode) + '" title="삭제">' +
                  '<i class="fa-solid fa-trash" aria-hidden="true"></i></button>') +
            '</td>' +
          '</tr>'
        );
      }).join('');
    }

    /** 일반 재고를 한 칸에 합쳐 표시 (예: 블랙 3개 | 화이트 8개)
        재고정리 상품은 품절 옵션도 함께 보여줍니다. */
    _optionsTemplate(group) {
      const options = group.normalOptions.filter(function (item) {
        return group.isClearance || item.quantity > 0;
      });

      if (!options.length) return '-';

      return (
        '<div class="lu-stock-options">' +
          options.map(function (item) {
            return (
              '<span class="lu-stock-opt">' +
                '<span class="lu-stock-opt__name">' + escapeHtml(item.option || '옵션 없음') + '</span>' +
                '<span class="lu-stock-qty ' + levelMeta(item.level).qtyClass + '">' +
                  item.quantity + '개' +
                '</span>' +
              '</span>'
            );
          }).join('<span class="lu-stock-opt__divider">|</span>') +
        '</div>'
      );
    }

    /** 반품 재고를 고객별로 표시 (예: ㄴ 김민지 / 화이트 / 1개) */
    _returnItemsTemplate(group) {
      if (!group.returnItems.length) return '-';

      return (
        '<div class="lu-stock-returns">' +
          group.returnItems.map(function (item) {
            return (
              '<span class="lu-stock-return">' +
                '<span class="lu-stock-return__mark">ㄴ</span>' +
                '<span class="lu-stock-return__customer">' + escapeHtml(item.customerName || '고객 미상') + '</span>' +
                '<span class="lu-stock-return__sep">/</span>' +
                '<span class="lu-stock-return__option">' + escapeHtml(item.option || '옵션 없음') + '</span>' +
                '<span class="lu-stock-return__sep">/</span>' +
                '<span class="lu-stock-return__qty">' + item.quantity + '개</span>' +
              '</span>'
            );
          }).join('') +
        '</div>'
      );
    }

    /* ---------- 검색 ---------- */

    _filteredGroups() {
      const lower = this.keyword.toLowerCase();
      if (!lower) return this.groups;

      return this.groups.filter(function (group) {
        const haystack = [group.productName, group.wholesaleName, group.productCode,
          group.isClearance ? '연동 재고정리' : '', levelMeta(group.level).label]
          .concat(group.normalOptions.map(function (item) {
            return [item.option || '', item.sourceProductCode || '', item.sourceOptionName || ''].join(' ');
          }))
          .concat(group.returnItems.map(function (item) {
            return (item.customerName || '') + ' ' + (item.option || '');
          }))
          .join(' ')
          .toLowerCase();

        return haystack.indexOf(lower) !== -1;
      });
    }

    _renderTable() {
      const groups = this._filteredGroups();
      this.tbodyEl.innerHTML = this._rowsTemplate(groups);
      this.countEl.textContent = '총 ' + groups.length + '건';
    }

    /* ---------- 수정 · 삭제 ---------- */

    _handleAction(event) {
      const btn = event.target.closest('[data-action]');
      if (!btn || !this.tbodyEl.contains(btn)) return;

      const group = this.groups.filter(function (item) {
        return item.productCode === btn.dataset.code;
      })[0];

      if (!group) return;

      if (btn.dataset.action === 'go-product') {
        window.LuviniAdmin.App.navigate('product-info');
        return;
      }

      if (group.isClearance) return;   /* 재고정리 상품은 원본 재고에서만 수정 */

      if (btn.dataset.action === 'edit') this._openEditModal(group);
      if (btn.dataset.action === 'delete') this._confirmDelete(group);
    }

    /* ---------- 재고 등록 ---------- */

    _openModal() {
      this.modal.open(this.mountEl.closest('.lu-admin'), this.products, {
        onSubmit: (product, entries) => this._saveStock(product, entries),
        onGoProductInfo: () => window.LuviniAdmin.App.navigate('product-info')
      });
    }

    async _saveStock(product, entries) {
      await window.LuviniAdmin.AdminRepository.saveStock(product, entries);
      await this._reload();
    }

    /** 재고 수정 — 기존 옵션 수량을 채운 등록 모달 재사용 */
    _openEditModal(group) {
      const quantities = {};
      group.normalOptions.forEach(function (item) {
        quantities[item.option] = item.quantity;
      });

      this.modal.open(
        this.mountEl.closest('.lu-admin'),
        this.products,
        {
          onSubmit: (product, entries) => this._saveStock(product, entries),
          onGoProductInfo: () => window.LuviniAdmin.App.navigate('product-info')
        },
        { productCode: group.productCode, quantities: quantities }
      );
    }

    _confirmDelete(group) {
      this.confirm.open(this.mountEl.closest('.lu-admin'), {
        title: '재고 삭제',
        message: group.productName + ' 의 일반 재고를 삭제할까요? (반품 재고는 유지됩니다)',
        confirmLabel: '삭제',
        onConfirm: () => this._deleteStock(group.productCode)
      });
    }

    async _deleteStock(productCode) {
      await window.LuviniAdmin.AdminRepository.deleteStock(productCode);
      await this._reload();
    }

    /** 데이터 재조회 후 목록 · 통계 갱신 (검색어 유지) */
    async _reload() {
      const data = await window.LuviniAdmin.AdminRepository.getInventory();
      this.groups = data.groups;
      this.statsEl.innerHTML = window.LuviniAdmin.AdminStatCard.renderRow(data.stats);
      this._renderTable();
    }
  }

  window.LuviniAdmin.pages['inventory'] = new InventoryPage();
})();
