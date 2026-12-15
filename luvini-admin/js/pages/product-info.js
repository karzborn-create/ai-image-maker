/* ============================================================
   러비니 어드민 — 상품정보 페이지
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};
  window.LuviniAdmin.pages = window.LuviniAdmin.pages || {};

  /* 엑셀형 목록 컬럼 */
  const COLUMNS = [
    { key: 'no', label: 'No', className: 'lu-table__no' },
    { key: 'thumbnail', label: '썸네일', className: 'lu-table__thumb' },
    { key: 'sellerCode', label: '판매자 상품코드', className: 'lu-table__code' },
    { key: 'name', label: '상품명', className: '' },
    { key: 'options', label: '옵션', className: '' },
    { key: 'vendorName', label: '거래처명', className: '' },
    { key: 'contact', label: '연락처', className: '' },
    { key: 'kakao', label: '카카오톡', className: '' },
    { key: 'wholesaleName', label: '도매상품명', className: '' },
    { key: 'price', label: '판매가', className: 'lu-table__num' },
    { key: 'cost', label: '원가', className: 'lu-table__num' },
    { key: 'netProfit', label: '순수익', className: 'lu-table__num' },
    { key: 'marginRate', label: '마진률', className: 'lu-table__num' },
    { key: 'actions', label: '관리', className: 'lu-table__actions' }
  ];

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** 금액 표시 (예: 19,900원) */
  function formatWon(value) {
    return Number(value || 0).toLocaleString('ko-KR') + '원';
  }

  /** 재고정리 상품 — 옵션별 금액의 범위 표시 (같으면 단일 값, 없으면 '-') */
  function optionRange(meta, key) {
    const values = (meta || []).map(function (item) {
      return Number(item[key]) || 0;
    }).filter(function (value) {
      return value > 0;
    });

    if (!values.length) return '-';

    const min = Math.min.apply(null, values);
    const max = Math.max.apply(null, values);

    return min === max ? formatWon(min) : formatWon(min) + ' ~ ' + formatWon(max);
  }

  /** 순수익 · 마진률 강조 (흑자 = 라임 / 적자 = 주의색) */
  function profitTemplate(value) {
    const className = Number(value) < 0 ? 'is-loss' : 'is-profit';

    return '<span class="lu-profit ' + className + '">' + formatWon(value) + '</span>';
  }

  function rateTemplate(value) {
    const className = Number(value) < 0 ? 'is-loss' : 'is-profit';

    return '<span class="lu-profit ' + className + '">' + Number(value || 0).toFixed(1) + '%</span>';
  }

  class ProductInfoPage {
    constructor() {
      this.id = 'product-info';
      this.title = '상품정보';
      this.description = '판매 상품의 기본 정보를 등록 · 수정 · 삭제합니다.';
      this.modal = new window.LuviniAdmin.AdminProductModal();
      this.confirm = new window.LuviniAdmin.AdminConfirmModal();
      this.rows = [];
      this.stockGroups = [];
      this.keyword = '';
      this.mountEl = null;
      this.tbodyEl = null;
      this.countEl = null;
      this.searchEl = null;
    }

    async fetch() {
      const [data, inventory] = await Promise.all([
        window.LuviniAdmin.AdminRepository.getProductInfo(),
        window.LuviniAdmin.AdminRepository.getInventory()
      ]);

      this.stockGroups = inventory.groups || [];
      return data;
    }

    render(data) {
      this.rows = data.rows;

      return (
        window.LuviniAdmin.AdminPageHeader.render({
          title: this.title,
          description: this.description,
          actions: [
            { id: 'lu-product-add', label: '상품 등록', icon: 'fa-solid fa-plus', variant: 'primary' }
          ]
        }) +
        window.LuviniAdmin.AdminStatCard.renderRow(data.stats) +
        window.LuviniAdmin.AdminDataPanel.render({
          searchPlaceholder: '상품명 · 상품코드 · 거래처명 · 도매상품명 검색',
          count: data.rows.length,
          body: this._tableTemplate(this._filteredRows())
        })
      );
    }

    /** 화면 렌더 후 동작이 필요한 요소 바인딩 */
    bind(mountEl) {
      this.mountEl = mountEl;
      this.tbodyEl = mountEl.querySelector('#lu-product-tbody');
      this.countEl = mountEl.querySelector('.lu-panel__count');
      this.searchEl = mountEl.querySelector('.lu-panel__search input');

      mountEl.querySelector('#lu-product-add')
        .addEventListener('click', () => this._openModal());

      this.searchEl.addEventListener('input', () => {
        this.keyword = this.searchEl.value.trim();
        this._renderRows();
      });

      /* 수정 · 삭제 버튼 (이벤트 위임) */
      this.tbodyEl.addEventListener('click', (event) => this._handleAction(event));
    }

    /* ---------- 엑셀형 상품 목록 표 ---------- */

    _tableTemplate(rows) {
      const head = COLUMNS.map(function (col) {
        return '<th' + (col.className ? ' class="' + col.className + '"' : '') + '>' +
          col.label + '</th>';
      }).join('');

      return (
        '<table class="lu-table">' +
          '<thead><tr>' + head + '</tr></thead>' +
          '<tbody id="lu-product-tbody">' + this._rowsTemplate(rows) + '</tbody>' +
        '</table>'
      );
    }

    _rowsTemplate(rows) {
      if (!rows.length) {
        return (
          '<tr><td class="lu-table__empty" colspan="' + COLUMNS.length + '">' +
            (this.keyword ? '검색 결과가 없습니다.' : '등록된 상품이 없습니다.') +
          '</td></tr>'
        );
      }

      return rows.map((row, index) => {
        const thumb = row.thumbnail
          ? '<img src="' + escapeHtml(row.thumbnail) + '" alt="">'
          : '';
        const isClearance = row.productType === 'clearance';

        return (
          '<tr>' +
            '<td class="lu-table__no">' + (index + 1) + '</td>' +
            '<td class="lu-table__thumb">' + thumb + '</td>' +
            '<td class="lu-table__code">' + escapeHtml(row.sellerCode) + '</td>' +
            '<td>' + escapeHtml(row.name) +
              (isClearance ? ' <span class="lu-badge is-clearance">재고정리</span>' : '') + '</td>' +
            '<td>' + this._optionsCellTemplate(row) + '</td>' +
            '<td>' + escapeHtml(isClearance ? '옵션별' : row.vendorName) + '</td>' +
            '<td>' + escapeHtml(row.contact) + '</td>' +
            '<td>' + escapeHtml(row.kakao) + '</td>' +
            '<td>' + escapeHtml(isClearance ? '옵션별' : row.wholesaleName) + '</td>' +
            '<td class="lu-table__num">' +
              (isClearance ? optionRange(row.optionMeta, 'price') : formatWon(row.price)) + '</td>' +
            '<td class="lu-table__num">' +
              (isClearance ? optionRange(row.optionMeta, 'cost') : formatWon(row.cost)) + '</td>' +
            '<td class="lu-table__num">' +
              (isClearance ? '-' : profitTemplate(row.netProfit)) + '</td>' +
            '<td class="lu-table__num">' +
              (isClearance ? '-' : rateTemplate(row.marginRate)) + '</td>' +
            '<td class="lu-table__actions">' +
              '<button type="button" class="lu-icon-btn" data-action="edit" data-code="' +
                escapeHtml(row.sellerCode) + '" title="수정">' +
                '<i class="fa-solid fa-pen" aria-hidden="true"></i></button>' +
              '<button type="button" class="lu-icon-btn lu-icon-btn--danger" data-action="delete" data-code="' +
                escapeHtml(row.sellerCode) + '" title="삭제">' +
                '<i class="fa-solid fa-trash" aria-hidden="true"></i></button>' +
            '</td>' +
          '</tr>'
        );
      }).join('');
    }

    /** 옵션 표시 — 재고정리 상품은 옵션별 도매상품명 · 도매거래처를 함께 보여줌 */
    _optionsCellTemplate(row) {
      const options = row.options || [];

      if (row.productType !== 'clearance') return escapeHtml(options.join(', '));

      const meta = row.optionMeta || [];

      return (
        '<div class="lu-opt-meta">' +
          options.map(function (name, index) {
            const info = meta[index] || {};
            const detail = [
              info.wholesaleName,
              info.vendorName,
              info.price ? formatWon(info.price) : ''
            ].filter(Boolean).join(' · ');

            return (
              '<span class="lu-opt-meta__item">' +
                '<span class="lu-opt-meta__name">' + escapeHtml(name) + '</span>' +
                (detail
                  ? '<span class="lu-opt-meta__detail">' + escapeHtml(detail) + '</span>'
                  : '') +
              '</span>'
            );
          }).join('') +
        '</div>'
      );
    }

    /* ---------- 검색 ---------- */

    _filteredRows() {
      const lower = this.keyword.toLowerCase();
      if (!lower) return this.rows;

      return this.rows.filter(function (row) {
        const haystack = [
          row.sellerCode, row.name, (row.options || []).join(' '), row.vendorName,
          row.contact, row.kakao, row.wholesaleName
        ].concat((row.optionMeta || []).map(function (item) {
          return [item.name, item.vendorName, item.wholesaleName].join(' ');
        })).join(' ').toLowerCase();

        return haystack.indexOf(lower) !== -1;
      });
    }

    _renderRows() {
      const rows = this._filteredRows();
      this.tbodyEl.innerHTML = this._rowsTemplate(rows);
      this.countEl.textContent = '총 ' + rows.length + '건';
    }

    /* ---------- 등록 · 수정 · 삭제 ---------- */

    _handleAction(event) {
      const btn = event.target.closest('[data-action]');
      if (!btn) return;

      const code = btn.dataset.code;
      const row = this.rows.filter(function (item) {
        return item.sellerCode === code;
      })[0];

      if (!row) return;

      if (btn.dataset.action === 'edit') this._openEditModal(row);
      if (btn.dataset.action === 'delete') this._confirmDelete(row);
    }

    _openModal() {
      this.modal.open(
        this.mountEl.closest('.lu-admin'),
        (product) => this._addProduct(product),
        null,
        { products: this.rows, stockGroups: this.stockGroups }
      );
    }

    _openEditModal(row) {
      this.modal.open(
        this.mountEl.closest('.lu-admin'),
        (product) => this._updateProduct(row.sellerCode, product),
        row,
        { products: this.rows, stockGroups: this.stockGroups }
      );
    }

    _confirmDelete(row) {
      this.confirm.open(this.mountEl.closest('.lu-admin'), {
        title: '상품 삭제',
        message: "'" + row.name + "' 상품을 삭제할까요?",
        confirmLabel: '삭제',
        onConfirm: () => this._deleteProduct(row.sellerCode)
      });
    }

    async _addProduct(product) {
      await window.LuviniAdmin.AdminRepository.addProduct(product);
      await this._reload();
    }

    async _updateProduct(originalCode, product) {
      await window.LuviniAdmin.AdminRepository.updateProduct(originalCode, product);
      await this._reload();
    }

    async _deleteProduct(sellerCode) {
      await window.LuviniAdmin.AdminRepository.deleteProduct(sellerCode);
      await this._reload();
    }

    /** 데이터 재조회 후 표 갱신 (검색어 유지 · 재고정리 연동 수량도 함께 갱신) */
    async _reload() {
      const [data, inventory] = await Promise.all([
        window.LuviniAdmin.AdminRepository.getProductInfo(),
        window.LuviniAdmin.AdminRepository.getInventory()
      ]);

      this.rows = data.rows;
      this.stockGroups = inventory.groups || [];
      this._renderRows();
    }
  }

  window.LuviniAdmin.pages['product-info'] = new ProductInfoPage();
})();
