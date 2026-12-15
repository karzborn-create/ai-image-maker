/* ============================================================
   러비니 어드민 — 이슈 상태 유틸
   미해결 / 해결중 / 해결완료 상태값과 배지 마크업을 관리합니다.
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  const STATUSES = [
    { value: 'open', label: '미해결', className: 'is-open' },
    { value: 'progress', label: '해결중', className: 'is-progress' },
    { value: 'done', label: '해결완료', className: 'is-done' }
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

  window.LuviniAdmin.IssueStatus = {
    ALL: STATUSES,
    find: find,
    label: function (value) {
      return find(value).label;
    },

    /** 상태 배지 + 클릭 시 상태 선택 메뉴 */
    badgeTemplate: function (issue) {
      const current = find(issue.status);

      const items = STATUSES.map(function (status) {
        return (
          '<button type="button" class="lu-menu__item' +
            (status.value === issue.status ? ' is-active' : '') +
            '" data-action="set-status" data-id="' + escapeHtml(issue.id) +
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
            '" data-action="status-menu" data-id="' + escapeHtml(issue.id) + '">' +
            current.label +
            '<i class="fa-solid fa-chevron-down" aria-hidden="true"></i>' +
          '</button>' +
          '<div class="lu-menu" data-menu-for="' + escapeHtml(issue.id) + '">' + items + '</div>' +
        '</div>'
      );
    }
  };
})();
