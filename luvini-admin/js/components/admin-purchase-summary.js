/* ============================================================
   러비니 어드민 — 발주정보 팝업 (거래처별 발주 수량 정리 + 복사하기)
   거래처 → 도매상품명 → 컬러별 총 주문 수량 형태로 표시합니다.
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

  /** 클립보드 복사 (보안 컨텍스트가 아니면 textarea 방식으로 대체) */
  function copyText(text) {
    const fallback = function () {
      return new Promise(function (resolve, reject) {
        const area = document.createElement('textarea');

        area.value = text;
        area.style.position = 'fixed';
        area.style.top = '-1000px';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();

        try {
          document.execCommand('copy') ? resolve() : reject(new Error('copy failed'));
        } catch (error) {
          reject(error);
        } finally {
          area.remove();
        }
      });
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(fallback);
    }

    return fallback();
  }

  /** 컬러 한 줄 — 오늘 픽업 · 교환대기중 교환건이 있으면 수량 옆에 함께 표시 */
  function colorMarkup(color) {
    const name = '<span>' + escapeHtml(color.color) + '</span>';
    const pickupQty = color.pickupQty || 0;
    const waitQty = color.waitQty || 0;

    if (!pickupQty && !waitQty) return name + '<b>' + color.qty + '장</b>';

    if (!color.orderQty) {
      return name + '<b>' + color.qty + '장</b>' +
        '<em class="lu-summary__pickup">' + (waitQty ? '교환대기중이라 제외' : '교환 픽업') + '</em>';
    }

    const marks = [];
    if (pickupQty) marks.push('+ 교환 ' + pickupQty + '장픽업');
    if (waitQty) marks.push('+ 교환대기중 ' + waitQty + '장 제외');

    return name + '<b>' + color.orderQty + '장</b>' +
      '<em class="lu-summary__pickup">' + marks.join(' ') + '</em>';
  }

  /** 목록에서는 요약만 표시 (전체 메모는 교환 탭에서 확인) */
  function truncate(text, limit) {
    const value = String(text == null ? '' : text);
    return value.length > limit ? value.slice(0, limit) + '…' : value;
  }

  /** 오늘 픽업 목록 → 상품별 그룹 (교환 탭과 동일한 키: 상품코드 → 상품명) */
  function groupPickups(rows) {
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

  /** 픽업 지연 일수 (오늘 − 픽업날) */
  function pickupDelayDays(key, todayKey) {
    const DateUtil = window.LuviniAdmin.DateUtil;

    return Math.floor((DateUtil.parse(todayKey) - DateUtil.parse(key)) / 86400000);
  }

  /** 상품 1개 블록 — 상품 · 거래처 · 도매상품명 + 옵션별 줄 (수량 · 지연/교환일 · 메모) */
  function pickupGroupMarkup(group, todayKey, waiting) {
    const DateUtil = window.LuviniAdmin.DateUtil;
    const totalQuantity = group.options.reduce(function (sum, row) {
      return sum + (Number(row.quantity) || 0);
    }, 0);

    const options = group.options.map(function (row) {
      const delay = row.pickupDate && row.pickupDate < todayKey
        ? pickupDelayDays(row.pickupDate, todayKey)
        : 0;

      /* 교환대기중 섹션은 픽업 지연 대신 교환 가는날을 표시 */
      const badge = waiting
        ? (row.exchangeDate
          ? '<span class="lu-pickup-panel__date">' + escapeHtml(DateUtil.formatExchangeDay(row.exchangeDate)) + '</span>'
          : '')
        : (delay ? '<span class="lu-today__late">' + delay + '일 지연</span>' : '');

      return (
        '<li class="lu-pickup-panel__option">' +
          '<p class="lu-pickup-panel__option-line">' +
            '<span class="lu-pickup-panel__branch" aria-hidden="true">ㄴ</span>' +
            '<span class="lu-pickup-panel__opt">' + escapeHtml(row.option || '옵션 없음') + '</span>' +
            '<span class="lu-pickup-panel__qty">' + (row.quantity || 0) + '개</span>' +
            badge +
          '</p>' +
          (row.memo
            ? '<p class="lu-pickup-panel__memo">' + escapeHtml(truncate(row.memo, 60)) + '</p>'
            : '') +
        '</li>'
      );
    }).join('');

    return (
      '<section class="lu-pickup-panel__group">' +
        '<p class="lu-pickup-panel__name">' + escapeHtml(group.productName) +
          '<span class="lu-pickup-panel__code">' + escapeHtml(group.productCode || '') + '</span>' +
          '<span class="lu-pickup-panel__summary">총 ' + totalQuantity + '개</span>' +
        '</p>' +
        '<p class="lu-pickup-panel__meta">' +
          escapeHtml(group.vendorName || '거래처 미등록') +
          (group.wholesaleName ? ' · ' + escapeHtml(group.wholesaleName) : '') +
        '</p>' +
        '<ul class="lu-pickup-panel__options">' + options + '</ul>' +
      '</section>'
    );
  }

  class AdminPurchaseSummaryModal {
    constructor() {
      this.rootEl = null;
      this.text = '';
    }

    /**
     * @param {HTMLElement} container 모달을 붙일 어드민 루트
     * @param {Array} rows 현재 주문 데이터 (values · color 포함)
     * @param {Array} exchanges 교환건 목록 (오늘 픽업 건을 발주정보에 반영)
     */
    open(container, rows, exchanges) {
      const Service = window.LuviniAdmin.PurchaseOrderService;
      const todayKey = window.LuviniAdmin.DateUtil.toKey(new Date());
      const pickupIndex = Service.buildPickupIndex(exchanges, todayKey);
      const waitingIndex = Service.buildWaitingIndex(exchanges, todayKey);
      const summary = Service.buildVendorSummary(rows, pickupIndex, waitingIndex);

      /* 오늘 발주 주문이 없는 교환 픽업건도 복사 텍스트에 표시 */
      Service.appendMissingPickups(summary, exchanges, todayKey);

      this.text = Service.vendorSummaryText(summary);

      this.rootEl = document.createElement('div');
      this.rootEl.className = 'lu-modal';
      this.rootEl.innerHTML = this._template(
        summary,
        Service.pickPickupRows(exchanges, todayKey),
        Service.pickWaitingRows(exchanges, todayKey)
      );
      container.appendChild(this.rootEl);

      this._bindEvents();
    }

    _template(summary, pickups, waitings) {
      const vendorCount = summary.length;
      const body = summary.length
        ? summary.map(function (vendor) {
            const products = vendor.products.map(function (product) {
              const colors = product.colors.map(function (color) {
                return '<li class="lu-summary__color">' + colorMarkup(color) + '</li>';
              }).join('');

              return '<div class="lu-summary__product"><h4>' + escapeHtml(product.name) +
                '</h4><ul>' + colors + '</ul></div>';
            }).join('');

            return '<section class="lu-summary__vendor"><h3>' + escapeHtml(vendor.vendor) +
              '</h3>' + products + '</section>';
          }).join('')
        : '<p class="lu-summary__empty">발주할 데이터가 없습니다.</p>';

      return (
        '<div class="lu-modal__dialog lu-summary-dialog" role="dialog" aria-modal="true" aria-label="발주정보 — 총 주문해야 할 거래처 ' + vendorCount + '곳">' +
          '<div class="lu-summary__head">' +
            '<h2 class="lu-modal__title">발주정보</h2>' +
            '<p class="lu-summary__vendor-count">' +
              '<i class="fa-solid fa-store" aria-hidden="true"></i>' +
              '총 주문해야 할 거래처 <b>' + vendorCount + '</b>곳' +
            '</p>' +
          '</div>' +
          '<p class="lu-modal__message">거래처별로 발주할 도매상품 · 컬러 · 총 수량입니다. ' +
            '재고로 처리되는 (킵) 건은 제외되며, 오늘 픽업 예정이거나 교환 가는날이 된 교환대기중 건은 ' +
            '수량에서 차감되어 수량 옆에 표시됩니다.</p>' +
          '<div class="lu-summary__layout">' +
            '<div class="lu-summary" id="lu-summary-body">' + body + '</div>' +
            this._pickupTemplate(pickups || [], waitings || []) +
          '</div>' +
          '<p class="lu-form__error" hidden></p>' +
          '<div class="lu-modal__actions">' +
            '<button type="button" class="lu-btn" data-action="close">닫기</button>' +
            '<button type="button" class="lu-btn lu-btn--primary" data-action="copy">' +
              '<i class="fa-solid fa-copy" aria-hidden="true"></i>복사하기</button>' +
          '</div>' +
        '</div>'
      );
    }

    /** 오른쪽 확인용 — 오늘 픽업 교환 일정 + 교환대기중(교환 가는날 도래) 교환 일정 */
    _pickupTemplate(pickups, waitings) {
      const DateUtil = window.LuviniAdmin.DateUtil;
      const todayKey = DateUtil.toKey(new Date());
      const groups = groupPickups(pickups);
      const waitingList = waitings || [];
      const waitGroups = groupPickups(waitingList);

      const body = groups.length
        ? groups.map(function (group) { return pickupGroupMarkup(group, todayKey); }).join('')
        : '<p class="lu-pickup-panel__empty">' +
            '<i class="fa-solid fa-mug-hot" aria-hidden="true"></i>' +
            '오늘 픽업 예정인 교환건이 없습니다.' +
          '</p>';

      const waitBody = waitGroups.length
        ? waitGroups.map(function (group) { return pickupGroupMarkup(group, todayKey, true); }).join('')
        : '<p class="lu-pickup-panel__empty">' +
            '<i class="fa-solid fa-rotate-right" aria-hidden="true"></i>' +
            '교환 가는날이 도래한 교환대기중 건이 없습니다.' +
          '</p>';

      return (
        '<aside class="lu-pickup-panel" aria-label="오늘 픽업 · 교환대기중 교환 일정">' +
          '<div class="lu-pickup-panel__head">' +
            '<p class="lu-pickup-panel__title">' +
              '<i class="fa-solid fa-box-open" aria-hidden="true"></i> 오늘 픽업' +
              '<span class="lu-pickup-panel__date">' +
                escapeHtml(DateUtil.formatExchangeDay(todayKey)) + '</span>' +
            '</p>' +
            '<span class="lu-pickup-panel__count">' +
              (pickups.length ? pickups.length + '건 · ' + groups.length + '상품' : '0건') +
            '</span>' +
          '</div>' +
          '<div class="lu-pickup-panel__groups">' + body + '</div>' +
          '<div class="lu-pickup-panel__head lu-pickup-panel__head--waiting">' +
            '<p class="lu-pickup-panel__title">' +
              '<i class="fa-solid fa-rotate-right" aria-hidden="true"></i> 교환대기중' +
              '<span class="lu-pickup-panel__date">교환 가는날 도래</span>' +
            '</p>' +
            '<span class="lu-pickup-panel__count">' +
              (waitingList.length ? waitingList.length + '건 · ' + waitGroups.length + '상품' : '0건') +
            '</span>' +
          '</div>' +
          '<div class="lu-pickup-panel__groups">' + waitBody + '</div>' +
        '</aside>'
      );
    }

    _bindEvents() {
      this.rootEl.querySelector('[data-action="close"]')
        .addEventListener('click', () => this.close());

      this.copyBtn = this.rootEl.querySelector('[data-action="copy"]');
      this.copyBtn.addEventListener('click', () => this._copy());

      this.rootEl.addEventListener('mousedown', (event) => {
        if (event.target === this.rootEl) this.close();
      });
    }

    async _copy() {
      const errorEl = this.rootEl.querySelector('.lu-form__error');
      const label = this.copyBtn.innerHTML;

      try {
        await copyText(this.text);
        this.copyBtn.innerHTML = '<i class="fa-solid fa-check" aria-hidden="true"></i>복사됨';
        setTimeout(() => { if (this.copyBtn) this.copyBtn.innerHTML = label; }, 1500);
      } catch (error) {
        errorEl.textContent = '클립보드 복사에 실패했습니다.';
        errorEl.hidden = false;
      }
    }

    close() {
      if (!this.rootEl) return;
      this.rootEl.remove();
      this.rootEl = null;
    }
  }

  window.LuviniAdmin.AdminPurchaseSummaryModal = AdminPurchaseSummaryModal;
})();
