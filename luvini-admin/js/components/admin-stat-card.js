/* ============================================================
   러비니 어드민 — KPI 카드 컴포넌트
   핵심 수치는 라임 accent, 보조 수치는 무채색(plain)으로 표시합니다.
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

  function deltaTemplate(stat) {
    if (!stat.delta) return '';

    const down = stat.up === false;
    const icon = down ? 'fa-solid fa-arrow-down' : 'fa-solid fa-arrow-up';

    return (
      '<span class="lu-kpi__delta' + (down ? ' is-down' : '') + '">' +
        '<i class="' + icon + '" aria-hidden="true"></i>' +
        escapeHtml(stat.delta) +
      '</span>'
    );
  }

  window.LuviniAdmin.AdminStatCard = {
    /** @param {{label: string, value: string, delta?: string, up?: boolean, icon?: string, plain?: boolean}} stat */
    render(stat) {
      const s = stat || {};

      return (
        '<div class="lu-kpi">' +
          '<p class="lu-kpi__label">' +
            (s.icon ? '<i class="' + s.icon + '" aria-hidden="true"></i>' : '') +
            escapeHtml(s.label) +
          '</p>' +
          '<p class="lu-kpi__value' + (s.plain ? ' lu-kpi__value--plain' : '') + '">' +
            escapeHtml(s.value) +
          '</p>' +
          deltaTemplate(s) +
        '</div>'
      );
    },

    /** @param {Array} stats */
    renderRow(stats) {
      const list = stats || [];
      if (!list.length) return '';

      return (
        '<div class="lu-kpi-row">' +
          list.map(function (stat) {
            return window.LuviniAdmin.AdminStatCard.render(stat);
          }).join('') +
        '</div>'
      );
    }
  };
})();
