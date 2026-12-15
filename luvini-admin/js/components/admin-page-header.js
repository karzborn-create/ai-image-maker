/* ============================================================
   러비니 어드민 — 페이지 헤더 컴포넌트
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

  window.LuviniAdmin.AdminPageHeader = {
    /** @param {{title: string, description?: string, actions?: Array}} options */
    render(options) {
      const o = options || {};

      const actions = (o.actions || []).map(function (action) {
        return (
          '<button type="button" id="' + escapeHtml(action.id) + '" class="lu-btn' +
            (action.variant === 'primary' ? ' lu-btn--primary' : '') + '">' +
            (action.icon ? '<i class="' + action.icon + '" aria-hidden="true"></i>' : '') +
            escapeHtml(action.label) +
          '</button>'
        );
      }).join('');

      return (
        '<header class="lu-page__header">' +
          '<div class="lu-page__heading">' +
            '<h1 class="lu-page__title">' + escapeHtml(o.title) + '</h1>' +
            (o.description
              ? '<p class="lu-page__desc">' + escapeHtml(o.description) + '</p>'
              : '') +
          '</div>' +
          (actions ? '<div class="lu-page__actions">' + actions + '</div>' : '') +
        '</header>'
      );
    }
  };
})();
