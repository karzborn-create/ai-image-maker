/* ============================================================
   AI Image Maker — Sidebar 컴포넌트
   사이드바 펼침/접힘 토글 · 메뉴 선택 처리
   ============================================================ */
(function () {
  'use strict';

  class Sidebar {
    constructor() {
      this.sidebar = document.getElementById('sidebar');
      this.toggleBtn = document.getElementById('sidebar-toggle');
      this.menuItems = Array.from(
        this.sidebar.querySelectorAll('.sidebar__menu-item')
      );

      this._bindEvents();
    }

    _bindEvents() {
      this.toggleBtn.addEventListener('click', () => this.toggle());

      this.menuItems.forEach((item) => {
        item.addEventListener('click', (event) =>
          this._handleMenuClick(event, item)
        );
      });
    }

    /** 사이드바 펼침/접힘 토글 */
    toggle() {
      const collapsed = this.sidebar.classList.toggle('is-collapsed');
      document.body.classList.toggle('sidebar-collapsed', collapsed);
      this._updateToggleButton(collapsed);
    }

    /** 메뉴 클릭 — 선택 상태 하이라이트 및 메뉴에 맞는 화면 표시 */
    _handleMenuClick(event, item) {
      event.preventDefault();
      this._setActive(item);
      const menu = item.dataset.menu;

      // 열려 있는 제작 화면 정리 (작업영역 목록 화면으로)
      if (window.App.WorkspaceManager && typeof window.App.WorkspaceManager.leaveWorkspace === 'function') {
        window.App.WorkspaceManager.leaveWorkspace();
      }

      // 메뉴별 화면 전환
      if (menu === 'image-manage' && window.App.ImageManage) {
        window.App.ImageManage.show();
      } else if (menu === 'prompt-manage' && window.App.PromptManage) {
        window.App.PromptManage.show();
      } else if (menu === 'prompt-batch' && window.App.PromptBatch) {
        window.App.PromptBatch.show();
      } else if (menu === 'assets' && window.App.AssetManager) {
        window.App.AssetManager.show();
      } else {
        window.App.showScreen('workspaces');
      }
    }

    _setActive(item) {
      this.menuItems.forEach((menuItem) => {
        menuItem.classList.toggle('is-active', menuItem === item);
      });
    }

    _updateToggleButton(collapsed) {
      const icon = this.toggleBtn.querySelector('i');

      if (collapsed) {
        icon.className = 'fa-solid fa-bars';
        this.toggleBtn.setAttribute('aria-label', '사이드바 펼치기');
      } else {
        icon.className = 'fa-solid fa-xmark';
        this.toggleBtn.setAttribute('aria-label', '사이드바 접기');
      }
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    window.App = window.App || {};
    window.App.Sidebar = new Sidebar();
  });
})();
