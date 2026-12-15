/* ============================================================
   러비니 어드민 — 전용 사이드바 컴포넌트
   그룹 레이블 + 메뉴 / 테마 전환 / AI Image Maker 복귀
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  /* 사이드바 메뉴 구성 (업무 성격별 그룹) */
  const MENU_GROUPS = [
    {
      label: '주문 관리',
      items: [
        { id: 'purchase-order', label: '발주서 생성', icon: 'fa-solid fa-file-invoice' }
      ]
    },
    {
      label: '상품 관리',
      items: [
        { id: 'product-info', label: '상품정보', icon: 'fa-solid fa-box' },
        { id: 'product-schedule', label: '상품별 일정', icon: 'fa-solid fa-calendar-days' },
        { id: 'product-issue', label: '상품별 이슈', icon: 'fa-solid fa-triangle-exclamation' }
      ]
    },
    {
      label: '물류 관리',
      items: [
        { id: 'inventory', label: '재고', icon: 'fa-solid fa-warehouse' },
        { id: 'returns', label: '반품', icon: 'fa-solid fa-rotate-left' },
        { id: 'exchange', label: '교환', icon: 'fa-solid fa-right-left' }
      ]
    },
    {
      label: '재무 관리',
      items: [
        { id: 'settlement', label: '정산', icon: 'fa-solid fa-won-sign' }
      ]
    }
  ];

  class AdminSidebar {
    /**
     * @param {HTMLElement} mountEl
     * @param {{onNavigate: Function, onExit: Function, onSettings: Function}} options
     */
    constructor(mountEl, options) {
      this.mountEl = mountEl;
      this.onNavigate = options.onNavigate;
      this.onExit = options.onExit;
      this.onSettings = options.onSettings;

      this.mountEl.innerHTML = this._template();
      this.itemEls = Array.from(this.mountEl.querySelectorAll('.lu-sidebar__item'));
      this.themeBtn = this.mountEl.querySelector('#lu-theme-toggle');
      this.modeEl = this.mountEl.querySelector('#lu-mode');

      this._bindEvents();
      this._updateThemeButton();
      this.refreshMode();
    }

    _template() {
      const groups = MENU_GROUPS.map(function (group) {
        const items = group.items.map(function (item) {
          return (
            '<li>' +
              '<button type="button" class="lu-sidebar__item" data-route="' + item.id + '">' +
                '<i class="' + item.icon + '" aria-hidden="true"></i>' +
                '<span class="lu-sidebar__item-label">' + item.label + '</span>' +
              '</button>' +
            '</li>'
          );
        }).join('');

        return (
          '<div class="lu-sidebar__group">' +
            '<p class="lu-sidebar__group-label">' + group.label + '</p>' +
            '<ul class="lu-sidebar__menu">' + items + '</ul>' +
          '</div>'
        );
      }).join('');

      return (
        '<header class="lu-sidebar__header">' +
          '<div class="lu-sidebar__logo">' +
            '<i class="fa-solid fa-chart-line lu-sidebar__logo-icon" aria-hidden="true"></i>' +
            '<span class="lu-sidebar__title">러비니 어드민</span>' +
          '</div>' +
        '</header>' +
        '<nav class="lu-sidebar__nav">' + groups + '</nav>' +
        '<footer class="lu-sidebar__footer">' +
          '<p class="lu-sidebar__mode" id="lu-mode"></p>' +
          '<button type="button" id="lu-settings" class="lu-sidebar__action">' +
            '<i class="fa-solid fa-gear" aria-hidden="true"></i>' +
            '<span>설정</span>' +
          '</button>' +
          '<button type="button" id="lu-theme-toggle" class="lu-sidebar__action">' +
            '<i class="fa-solid fa-sun" aria-hidden="true"></i>' +
            '<span>라이트 모드</span>' +
          '</button>' +
          '<button type="button" id="lu-exit" class="lu-sidebar__action">' +
            '<i class="fa-solid fa-arrow-left" aria-hidden="true"></i>' +
            '<span>AI Image Maker</span>' +
          '</button>' +
        '</footer>'
      );
    }

    _bindEvents() {
      this.itemEls.forEach((item) => {
        item.addEventListener('click', () => this.onNavigate(item.dataset.route));
      });

      this.mountEl.querySelector('#lu-exit').addEventListener('click', () => this.onExit());

      this.mountEl.querySelector('#lu-settings').addEventListener('click', () => this.onSettings());

      this.themeBtn.addEventListener('click', () => this._toggleTheme());
    }

    /** 현재 데이터 모드 표시 (D1 연결 / mock) */
    refreshMode() {
      if (!this.modeEl) return;

      const connected = !!(window.LuviniAdmin.AdminApi && window.LuviniAdmin.AdminApi.isConfigured());

      this.modeEl.textContent = connected ? 'D1 연결됨' : 'Mock 데이터';
      this.modeEl.classList.toggle('is-connected', connected);
    }

    /** 선택된 메뉴 하이라이트 */
    setActive(routeId) {
      this.itemEls.forEach((item) => {
        item.classList.toggle('is-active', item.dataset.route === routeId);
      });
    }

    /** 기존 테마 시스템(ThemeManager)을 그대로 사용해 전환 */
    _toggleTheme() {
      if (window.App && window.App.ThemeManager) {
        window.App.ThemeManager.toggle();
      }
      this._updateThemeButton();
    }

    _updateThemeButton() {
      const isLight = document.documentElement.getAttribute('data-theme') === 'light';
      const icon = this.themeBtn.querySelector('i');
      const label = this.themeBtn.querySelector('span');

      icon.className = isLight ? 'fa-solid fa-moon' : 'fa-solid fa-sun';
      label.textContent = isLight ? '다크 모드' : '라이트 모드';
    }
  }

  window.LuviniAdmin.AdminSidebar = AdminSidebar;
})();
