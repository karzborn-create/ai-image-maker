/* ============================================================
   러비니 어드민 — 교환 상태 유틸
   접수 / 교환대기중 / 교환완료 상태값과 배지 마크업을 관리합니다.
   (배지 색상은 기존 lu-status 토큰을 그대로 사용)
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  const STATUSES = [
    { value: 'received', label: '접수', className: 'is-open' },
    { value: 'waiting', label: '교환대기중', className: 'is-progress' },
    { value: 'done', label: '교환완료', className: 'is-done' }
  ];

  function find(value) {
    return STATUSES.filter(function (status) {
      return status.value === value;
    })[0] || STATUSES[0];
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  window.LuviniAdmin.ExchangeStatus = {
    ALL: STATUSES,
    find: find,
    label: function (value) {
      return find(value).label;
    },

    /** 상태 배지 + 클릭 시 상태 변경 메뉴 (표에서 바로 변경) */
    menuTemplate: function (exchange) {
      const current = find(exchange.status);

      const items = STATUSES.map(function (status) {
        return (
          '<button type="button" class="lu-menu__item' +
            (status.value === exchange.status ? ' is-active' : '') +
            '" data-action="set-status" data-id="' + escapeHtml(exchange.id) +
            '" data-status="' + status.value + '">' +
            '<span class="lu-status lu-status--' + status.className + '">' +
              status.label +
            '</span>' +
          '</button>'
        );
      }).join('');

      return (
        '<div class="lu-status-cell">' +
          '<button type="button" class="lu-status lu-status--' + current.className +
            '" data-action="status-menu" data-id="' + escapeHtml(exchange.id) + '">' +
            current.label +
            '<i class="fa-solid fa-chevron-down" aria-hidden="true"></i>' +
          '</button>' +
          '<div class="lu-menu" data-menu-for="' + escapeHtml(exchange.id) + '">' + items + '</div>' +
        '</div>'
      );
    }
  };
})();
