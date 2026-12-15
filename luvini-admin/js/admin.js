/* ============================================================
   러비니 어드민 — 앱 루트 (진입/이탈 · 페이지 라우팅)
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  const DEFAULT_ROUTE = 'product-info';

  /* 데이터 조회 중 표시 (탭 전환은 캐시라 즉시 지나갑니다) */
  const LOADING_HTML =
    '<div class="lu-loading">' +
      '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>' +
      '<span>불러오는 중…</span>' +
    '</div>';

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  class AdminApp {
    constructor() {
      this.rootEl = document.getElementById('luvini-admin');
      this.entryBtn = document.getElementById('luvini-admin-entry');
      this.currentRoute = null;

      this._buildShell();
      this._bindEvents();
    }

    /** 어드민 전용 뼈대(사이드바 + 페이지 마운트) 생성 */
    _buildShell() {
      this.rootEl.innerHTML =
        '<aside id="lu-sidebar-mount" class="lu-sidebar" aria-label="러비니 어드민 메뉴"></aside>' +
        '<main id="lu-main" class="lu-main">' +
          '<div id="lu-page-mount"></div>' +
        '</main>';

      this.mainEl = this.rootEl.querySelector('#lu-main');
      this.pageMountEl = this.rootEl.querySelector('#lu-page-mount');

      this.settingsModal = new window.LuviniAdmin.AdminSettingsModal();

      this.sidebar = new window.LuviniAdmin.AdminSidebar(
        this.rootEl.querySelector('#lu-sidebar-mount'),
        {
          onNavigate: (routeId) => this.navigate(routeId),
          onExit: () => this.exit(),
          onSettings: () => this._openSettings()
        }
      );
    }

    _bindEvents() {
      this.entryBtn.addEventListener('click', () => this.enter());
    }

    /** AI Image Maker → 러비니 어드민 진입 */
    enter() {
      this.rootEl.hidden = false;
      document.body.classList.add('lu-admin-mode');
      this._start(this.currentRoute || DEFAULT_ROUTE);
    }

    /** 진입 · 설정 변경 시: 데이터 1회 일괄 로드 후 첫 화면 표시 */
    async _start(routeId) {
      this.pageMountEl.innerHTML = LOADING_HTML;

      try {
        await window.LuviniAdmin.AdminRepository.bootstrap();
      } catch (error) {
        this._renderError(error);
        return;
      }

      this.navigate(routeId);
    }

    /** 러비니 어드민 → AI Image Maker 복귀 */
    exit() {
      this.rootEl.hidden = true;
      document.body.classList.remove('lu-admin-mode');
    }

    /** 페이지 전환 */
    async navigate(routeId) {
      const page = window.LuviniAdmin.pages[routeId];
      if (!page) return;

      this.currentRoute = routeId;
      this.sidebar.setActive(routeId);

      this.pageMountEl.innerHTML = LOADING_HTML;
      this.mainEl.scrollTop = 0;

      let data;

      try {
        data = await page.fetch();
      } catch (error) {
        this._renderError(error);
        return;
      }

      this.pageMountEl.innerHTML = page.render(data);

      if (typeof page.bind === 'function') {
        page.bind(this.pageMountEl);
      }
    }

    /** 데이터 조회 실패 화면 (API 미설정 · 연결 실패 등) */
    _renderError(error) {
      const message = (error && error.message) || '데이터를 불러오지 못했습니다.';

      this.pageMountEl.innerHTML =
        '<div class="lu-error">' +
          '<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>' +
          '<h2 class="lu-error__title">데이터를 불러오지 못했습니다</h2>' +
          '<p class="lu-error__message">' + escapeHtml(message) + '</p>' +
          '<div class="lu-error__actions">' +
            '<button type="button" class="lu-btn lu-btn--primary" data-action="retry">다시 시도</button>' +
            '<button type="button" class="lu-btn" data-action="settings">API 설정</button>' +
          '</div>' +
        '</div>';

      this.pageMountEl.querySelector('[data-action="retry"]')
        .addEventListener('click', () => this._start(this.currentRoute || DEFAULT_ROUTE));

      this.pageMountEl.querySelector('[data-action="settings"]')
        .addEventListener('click', () => this._openSettings());
    }

    /** API 설정 모달 (저장하면 캐시를 비우고 전체를 다시 불러옵니다) */
    _openSettings() {
      this.settingsModal.open(this.rootEl, () => {
        window.LuviniAdmin.AdminRepository.resetCache();
        this.sidebar.refreshMode();
        this._start(this.currentRoute || DEFAULT_ROUTE);
      });
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    window.LuviniAdmin.App = new AdminApp();
  });
})();
