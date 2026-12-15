/* ============================================================
   러비니 어드민 — 정산 페이지
   전체주문내역 · 정산세부내역 엑셀 대조 → 순마진 계산
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};
  window.LuviniAdmin.pages = window.LuviniAdmin.pages || {};

  const Service = window.LuviniAdmin.SettlementService;

  /* 정산 표 열 — width 는 colgroup 기준(px) */
  const COLUMNS = [
    { key: 'no', label: 'No', width: 48, className: 'lu-table__no' },
    { key: 'productOrderNo', label: '상품주문번호', width: 140, className: '' },
    { key: 'orderNo', label: '주문번호', width: 120, className: '' },
    { key: 'productNo', label: '상품번호', width: 110, className: '' },
    { key: 'productName', label: '상품명', width: 240, className: '' },
    { key: 'paymentAmount', label: '결제금액', width: 100, className: 'lu-table__num' },
    { key: 'shippingFee', label: '배송비', width: 90, className: 'lu-table__num' },
    { key: 'paymentFee', label: '결제수수료', width: 100, className: 'lu-table__num' },
    { key: 'promotion', label: '프로모션 지원금', width: 110, className: 'lu-table__num' },
    { key: 'platformFee', label: '플랫폼 수수료', width: 105, className: 'lu-table__num' },
    { key: 'settlementAmount', label: '정산금', width: 100, className: 'lu-table__num' },
    { key: 'cost', label: '원가', width: 95, className: 'lu-table__num' },
    { key: 'costVat', label: '원가 10%', width: 90, className: 'lu-table__num' },
    { key: 'fulfillment', label: '풀필먼트', width: 90, className: 'lu-table__num' },
    { key: 'depositCost', label: '입금 비용', width: 100, className: 'lu-table__num' },
    { key: 'netMargin', label: '순마진', width: 100, className: 'lu-table__num' },
    { key: 'marginRate', label: '마진률', width: 80, className: 'lu-table__num' },
    { key: 'status', label: '상태', width: 86, className: 'lu-po-table__status' }
  ];

  /* 원 단위 표시 열 */
  const MONEY_KEYS = [
    'paymentAmount', 'shippingFee', 'paymentFee', 'promotion', 'platformFee',
    'settlementAmount', 'cost', 'costVat', 'fulfillment', 'depositCost', 'netMargin'
  ];

  /* 반품건에서 계산하지 않는 열 (표시: —) */
  const EXCLUDED_KEYS = ['cost', 'costVat', 'fulfillment'];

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

  /** 순마진 강조 (흑자 = 라임 / 적자 = 주의색) */
  function profitTemplate(value) {
    const className = Number(value) < 0 ? 'is-loss' : 'is-profit';

    return '<span class="lu-profit ' + className + '">' + formatWon(value) + '</span>';
  }

  function rateTemplate(value) {
    const className = Number(value) < 0 ? 'is-loss' : 'is-profit';

    return '<span class="lu-profit ' + className + '">' + Number(value || 0).toFixed(1) + '%</span>';
  }

  /** 상태 배지 (반품 제외 > 미매칭 > 합배송 > 정상) */
  function statusTemplate(row) {
    if (row.returned) return '<span class="lu-po-badge is-return">반품 제외</span>';
    if (!row.matched) return '<span class="lu-po-badge is-miss">미매칭</span>';
    if (row.merged) return '<span class="lu-po-badge is-merge">합배송</span>';
    return '<span class="lu-po-badge is-ok">정상</span>';
  }

  class SettlementPage {
    constructor() {
      this.id = 'settlement';
      this.title = '정산';
      this.description = '에이블리 전체주문내역 · 정산세부내역(엑셀 · CSV)을 대조해 순마진을 계산합니다.';
      this.orderFile = null;
      this.settlementFile = null;
      this.rows = [];
      this.summary = null;
      this.keyword = '';
      this.mountEl = null;
    }

    /* 파일 업로드 후 [정산금 계산]으로 실행 — 진입 시 조회할 데이터 없음 */
    fetch() {
      return {};
    }

    render() {
      return (
        window.LuviniAdmin.AdminPageHeader.render({
          title: this.title,
          description: this.description
        }) +
        '<div class="lu-po-row">' +
          this._uploadBar('orders', '에이블리 전체주문내역 파일') +
          this._uploadBar('settlement', '정산세부내역 파일') +
        '</div>' +
        '<div class="lu-po-setup__actions">' +
          '<p class="lu-po-notice" id="lu-st-notice" hidden></p>' +
          '<button type="button" class="lu-btn lu-btn--primary" id="lu-st-calc">' +
            '<i class="fa-solid fa-calculator" aria-hidden="true"></i>정산금 계산</button>' +
        '</div>' +
        '<div class="lu-st-summary" id="lu-st-summary" hidden>' +
          '<div class="lu-kpi-row" id="lu-st-kpi"></div>' +
          '<p class="lu-st-note" id="lu-st-note"></p>' +
        '</div>' +
        this._resultPanel() +
        '<input type="file" id="lu-st-orders-input" accept=".xlsx,.xls,.csv" hidden>' +
        '<input type="file" id="lu-st-settlement-input" accept=".xlsx,.xls,.csv" hidden>'
      );
    }

    /* ---------- 업로드 바 ---------- */

    _uploadBar(id, label) {
      return (
        '<div class="lu-po-uploadbar">' +
          '<i class="fa-solid fa-file-arrow-up lu-po-uploadbar__icon" aria-hidden="true"></i>' +
          '<div class="lu-po-uploadbar__text">' +
            '<span class="lu-po-uploadbar__label">' + label + '</span>' +
            '<span class="lu-po-uploadbar__file" id="lu-st-' + id + '-status">선택된 파일 없음</span>' +
          '</div>' +
          '<button type="button" class="lu-btn" id="lu-st-' + id + '-pick">' +
            '<i class="fa-solid fa-upload" aria-hidden="true"></i>파일 선택</button>' +
        '</div>'
      );
    }

    _resultPanel() {
      return (
        '<div class="lu-panel lu-po-result">' +
          '<div class="lu-panel__toolbar">' +
            '<div class="lu-panel__search">' +
              '<i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>' +
              '<input type="text" id="lu-st-search" placeholder="상품명 · 주문번호 · 상품번호 검색" aria-label="검색">' +
            '</div>' +
            '<div class="lu-po-stats">' +
              '<span class="lu-po-stat is-ok">정산 <b id="lu-st-stat-normal">0</b>건</span>' +
              '<span class="lu-po-stat is-merge">합배송 <b id="lu-st-stat-merge">0</b>건</span>' +
              '<span class="lu-po-stat">반품 제외 <b id="lu-st-stat-return">0</b>건</span>' +
              '<span class="lu-po-stat is-miss">미매칭 <b id="lu-st-stat-miss">0</b>건</span>' +
            '</div>' +
            '<span class="lu-panel__count" id="lu-st-count">총 0건</span>' +
          '</div>' +
          '<div class="lu-panel__body">' +
            '<p class="lu-panel__empty" id="lu-st-empty">' +
              '<i class="fa-solid fa-table-cells" aria-hidden="true"></i>' +
              '두 파일을 선택하고 [정산금 계산]을 누르면 정산 결과가 여기에 표시됩니다.</p>' +
            '<div class="lu-po-table-wrap" id="lu-st-table-wrap" hidden></div>' +
          '</div>' +
        '</div>'
      );
    }


    /* ---------- 바인딩 ---------- */

    bind(mountEl) {
      this.mountEl = mountEl;

      this.orderInput = mountEl.querySelector('#lu-st-orders-input');
      this.settlementInput = mountEl.querySelector('#lu-st-settlement-input');
      this.orderStatusEl = mountEl.querySelector('#lu-st-orders-status');
      this.settlementStatusEl = mountEl.querySelector('#lu-st-settlement-status');
      this.noticeEl = mountEl.querySelector('#lu-st-notice');
      this.calcBtn = mountEl.querySelector('#lu-st-calc');
      this.summaryEl = mountEl.querySelector('#lu-st-summary');
      this.kpiEl = mountEl.querySelector('#lu-st-kpi');
      this.noteEl = mountEl.querySelector('#lu-st-note');
      this.tableWrapEl = mountEl.querySelector('#lu-st-table-wrap');
      this.emptyEl = mountEl.querySelector('#lu-st-empty');
      this.countEl = mountEl.querySelector('#lu-st-count');
      this.searchEl = mountEl.querySelector('#lu-st-search');
      this.statNormalEl = mountEl.querySelector('#lu-st-stat-normal');
      this.statMergeEl = mountEl.querySelector('#lu-st-stat-merge');
      this.statReturnEl = mountEl.querySelector('#lu-st-stat-return');
      this.statMissEl = mountEl.querySelector('#lu-st-stat-miss');

      mountEl.querySelector('#lu-st-orders-pick')
        .addEventListener('click', () => this.orderInput.click());
      mountEl.querySelector('#lu-st-settlement-pick')
        .addEventListener('click', () => this.settlementInput.click());

      this.orderInput.addEventListener('change', () => this._onFilePicked('orders'));
      this.settlementInput.addEventListener('change', () => this._onFilePicked('settlement'));

      this.calcBtn.addEventListener('click', () => this._calculate());

      this.searchEl.addEventListener('input', () => {
        this.keyword = this.searchEl.value.trim();
        this._applyFilter();
      });

      /* 다른 탭으로 이동했다 돌아와도 파일 · 계산 결과를 그대로 복원 */
      if (this.orderFile) this.orderStatusEl.textContent = this.orderFile.name;
      if (this.settlementFile) this.settlementStatusEl.textContent = this.settlementFile.name;
      this.searchEl.value = this.keyword;

      if (this.rows.length) {
        this._renderSummary();
        this._renderRows();
      }
    }

    /* ---------- 파일 선택 ---------- */

    _onFilePicked(kind) {
      const input = kind === 'orders' ? this.orderInput : this.settlementInput;
      const file = input.files[0];

      if (!file) return;

      if (kind === 'orders') {
        this.orderFile = file;
        this.orderStatusEl.textContent = file.name;
      } else {
        this.settlementFile = file;
        this.settlementStatusEl.textContent = file.name;
      }

      input.value = '';        /* 같은 파일을 다시 선택해도 change 이벤트가 발생하도록 */
      this._resetResult();
    }

    /* ---------- 안내 문구 ---------- */

    _notice(message) {
      if (!this.noticeEl) return;
      this.noticeEl.textContent = message;
      this.noticeEl.hidden = false;
    }

    _clearNotice() {
      if (!this.noticeEl) return;
      this.noticeEl.textContent = '';
      this.noticeEl.hidden = true;
    }

    _resetResult() {
      this.rows = [];
      this.summary = null;
      this.keyword = '';

      if (this.searchEl) this.searchEl.value = '';
      if (this.countEl) this.countEl.textContent = '총 0건';
      if (this.tableWrapEl) {
        this.tableWrapEl.innerHTML = '';
        this.tableWrapEl.hidden = true;
      }
      if (this.emptyEl) this.emptyEl.hidden = false;
      if (this.summaryEl) this.summaryEl.hidden = true;
      if (this.statNormalEl) this.statNormalEl.textContent = '0';
      if (this.statMergeEl) this.statMergeEl.textContent = '0';
      if (this.statReturnEl) this.statReturnEl.textContent = '0';
      if (this.statMissEl) this.statMissEl.textContent = '0';
    }

    /* ---------- 정산 계산 ---------- */

    async _calculate() {
      if (!this.orderFile) {
        this._notice('에이블리 전체주문내역 파일을 선택하세요.');
        return;
      }

      if (!this.settlementFile) {
        this._notice('정산세부내역 파일을 선택하세요.');
        return;
      }

      const label = this.calcBtn.innerHTML;
      this.calcBtn.disabled = true;
      this.calcBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>계산 중…';

      try {
        const [orderBuffer, settlementBuffer, productData] = await Promise.all([
          this.orderFile.arrayBuffer(),
          this.settlementFile.arrayBuffer(),
          window.LuviniAdmin.AdminRepository.getProductInfo()
        ]);

        const orders = Service.parseOrderHistory(orderBuffer);
        const details = Service.parseSettlementDetail(settlementBuffer);

        if (!orders.length) throw new Error('전체주문내역 파일에서 주문 데이터를 찾지 못했습니다.');
        if (!details.length) throw new Error('정산세부내역 파일에서 정산 데이터를 찾지 못했습니다.');

        this.rows = Service.buildRows(orders, details, productData.rows || []);
        this.summary = Service.summarize(this.rows);
        this.keyword = '';
        this.searchEl.value = '';

        this._renderSummary();
        this._renderRows();
        this._clearNotice();
      } catch (error) {
        this._notice('정산 계산에 실패했습니다: ' + ((error && error.message) || ''));
      } finally {
        this.calcBtn.disabled = false;
        this.calcBtn.innerHTML = label;
      }
    }


    /* ---------- 요약 (KPI) ---------- */

    _renderSummary() {
      const totals = this.summary.totals;
      const counts = this.summary.counts;

      const stats = [
        { label: '총 결제금액', value: formatWon(totals.paymentAmount), icon: 'fa-solid fa-cart-shopping', plain: true },
        { label: '총 결제수수료', value: formatWon(totals.paymentFee), icon: 'fa-solid fa-credit-card', plain: true },
        { label: '총 프로모션 지원금', value: formatWon(totals.promotion), icon: 'fa-solid fa-gift', plain: true },
        { label: '총 플랫폼 수수료', value: formatWon(totals.platformFee), icon: 'fa-solid fa-store', plain: true },
        { label: '총 정산금', value: formatWon(totals.settlementAmount), icon: 'fa-solid fa-won-sign', plain: true },
        { label: '총 입금 비용', value: formatWon(totals.depositCost), icon: 'fa-solid fa-boxes-packing', plain: true },
        { label: '총 순수익', value: formatWon(totals.netMargin), icon: 'fa-solid fa-chart-line' },
        { label: '평균 마진률', value: Number(this.summary.marginRate).toFixed(1) + '%', icon: 'fa-solid fa-percent' }
      ];

      this.kpiEl.innerHTML = window.LuviniAdmin.AdminStatCard.renderRow(stats);

      this.noteEl.textContent = counts.returned
        ? '반품 ' + counts.returned + '건의 정산금 ' + formatWon(totals.returnAmount) +
          '은 순수익에서 제외되고 총 입금 비용에 포함됩니다.'
        : '';

      this.summaryEl.hidden = false;
    }

    /* ---------- 결과 표 ---------- */

    _renderRows() {
      const hasRows = this.rows.length > 0;

      this.emptyEl.hidden = hasRows;
      this.tableWrapEl.hidden = !hasRows;

      if (hasRows) {
        this.tableWrapEl.innerHTML = this._tableTemplate(this.rows);
      } else {
        this.tableWrapEl.innerHTML = '';
      }

      this.statNormalEl.textContent = this.summary.counts.normal;
      this.statMergeEl.textContent = this.summary.counts.merged;
      this.statReturnEl.textContent = this.summary.counts.returned;
      this.statMissEl.textContent = this.summary.counts.unmatched;

      this._applyFilter();
    }

    _tableTemplate(rows) {
      const total = COLUMNS.reduce(function (sum, col) { return sum + col.width; }, 0);

      const colgroup = '<colgroup>' +
        COLUMNS.map(function (col) {
          return '<col style="width:' + col.width + 'px">';
        }).join('') +
      '</colgroup>';

      const head = '<tr>' +
        COLUMNS.map(function (col) {
          return '<th' + (col.className ? ' class="' + col.className + '"' : '') + '>' +
            escapeHtml(col.label) + '</th>';
        }).join('') +
      '</tr>';

      /* 같은 주문번호(합배송) 블록끼리 배경을 번갈아 표시 */
      let blockKey = null;
      let blockIndex = -1;

      const body = rows.map(function (row, index) {
        const key = row.orderNo || row.productOrderNo || ('row-' + index);

        if (key !== blockKey) {
          blockIndex += 1;
          blockKey = key;
        }

        const classes = [];

        if (row.returned) classes.push('is-return');
        else if (!row.matched) classes.push('is-miss');
        if (blockIndex % 2 === 1) classes.push('is-stripe');

        const cells = COLUMNS.map(function (col) {
          if (col.key === 'status') {
            return '<td class="lu-po-table__status">' + statusTemplate(row) + '</td>';
          }

          if (col.key === 'no') return '<td class="lu-table__no">' + (index + 1) + '</td>';

          if (col.key === 'productName') {
            return '<td class="lu-st-name" title="' + escapeHtml(row.productName) + '">' +
              escapeHtml(row.productName) + '</td>';
          }

          if (col.key === 'netMargin') {
            return '<td class="lu-table__num">' + (row.returned ? '—' : profitTemplate(row.netMargin)) + '</td>';
          }

          if (col.key === 'marginRate') {
            return '<td class="lu-table__num">' + (row.returned ? '—' : rateTemplate(row.marginRate)) + '</td>';
          }

          if (row.returned && EXCLUDED_KEYS.indexOf(col.key) !== -1) {
            return '<td class="lu-table__num">—</td>';
          }

          if (MONEY_KEYS.indexOf(col.key) !== -1) {
            return '<td class="lu-table__num">' + formatWon(row[col.key]) + '</td>';
          }

          return '<td>' + escapeHtml(row[col.key] || '') + '</td>';
        }).join('');

        return '<tr data-index="' + index + '"' +
          ' data-order="' + escapeHtml(row.orderNo) + '"' +
          ' data-product-order="' + escapeHtml(row.productOrderNo) + '"' +
          ' data-product-no="' + escapeHtml(row.productNo) + '"' +
          ' data-name="' + escapeHtml(row.productName) + '"' +
          (classes.length ? ' class="' + classes.join(' ') + '"' : '') + '>' + cells + '</tr>';
      }).join('');

      return (
        '<table class="lu-table lu-table--po" style="width:' + total + 'px">' +
          colgroup +
          '<thead>' + head + '</thead>' +
          '<tbody>' + body + '</tbody>' +
        '</table>'
      );
    }

    /** 검색어로 행 필터링 (상품명 · 주문번호 · 상품번호 · 상품주문번호) */
    _applyFilter() {
      const keyword = (this.keyword || '').toLowerCase();
      let visible = 0;

      this.tableWrapEl.querySelectorAll('tbody tr').forEach(function (tr) {
        let match = true;

        if (keyword) {
          const text = [
            tr.dataset.order, tr.dataset.productOrder, tr.dataset.productNo, tr.dataset.name
          ].join(' ').toLowerCase();

          match = text.indexOf(keyword) !== -1;
        }

        tr.classList.toggle('is-hidden', !match);
        if (match) visible += 1;
      });

      const total = this.rows.length;

      this.countEl.textContent = this.keyword
        ? '검색 ' + visible + '건 / 전체 ' + total + '건'
        : '총 ' + total + '건';
    }
  }

  window.LuviniAdmin.pages['settlement'] = new SettlementPage();
})();

