/* ============================================================
   러비니 어드민 — 데이터 패널 컴포넌트
   목록 화면의 툴바(검색) + 콘텐츠 영역 뼈대.
   추후 테이블 · 필터 · 페이지네이션을 이 영역에 추가합니다.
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

  window.LuviniAdmin.AdminDataPanel = {
    /** @param {{searchPlaceholder?: string, count?: number, message?: string, body?: string, toolbar?: string}} options */
    render(options) {
      const o = options || {};

      return (
        '<div class="lu-panel">' +
          '<div class="lu-panel__toolbar">' +
            '<div class="lu-panel__search">' +
              '<i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>' +
              '<input type="text" placeholder="' +
                escapeHtml(o.searchPlaceholder || '검색') +
              '" aria-label="검색">' +
            '</div>' +
            (o.toolbar || '') +
            '<span class="lu-panel__count">총 ' + Number(o.count || 0) + '건</span>' +
          '</div>' +
          '<div class="lu-panel__body' + (o.body ? ' lu-panel__body--flush' : '') + '">' +
            (o.body ||
              ('<p class="lu-panel__empty">' +
                '<i class="fa-solid fa-table-cells" aria-hidden="true"></i>' +
                escapeHtml(o.message || '목록 영역입니다.') +
              '</p>')) +
          '</div>' +
        '</div>'
      );
    }
  };
})();
