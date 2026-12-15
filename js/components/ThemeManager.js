/* ============================================================
   AI Image Maker — ThemeManager 컴포넌트
   다크/라이트 테마 전환 · 선택 상태 유지(localStorage)
   ============================================================ */
(function () {
  'use strict';

  const THEME_KEY = 'ai-image-maker-theme';

  class ThemeManager {
    constructor() {
      this.root = document.documentElement;
      this.toggleBtn = document.getElementById('theme-toggle');
      this.icon = this.toggleBtn.querySelector('i');
      this.label = this.toggleBtn.querySelector('.sidebar__theme-label');

      this._applySavedTheme();
      this._bindEvents();
    }

    _bindEvents() {
      this.toggleBtn.addEventListener('click', () => this.toggle());
    }

    _applySavedTheme() {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'light' || saved === 'dark') {
        this.root.setAttribute('data-theme', saved);
      }
      this._updateToggleButton();
    }

    /** 테마 전환 (다크 ⇄ 라이트) */
    toggle() {
      const isLight = this.root.getAttribute('data-theme') === 'light';
      this.root.setAttribute('data-theme', isLight ? 'dark' : 'light');
      localStorage.setItem(THEME_KEY, isLight ? 'dark' : 'light');
      this._updateToggleButton();
    }

    _updateToggleButton() {
      const isLight = this.root.getAttribute('data-theme') === 'light';

      // 전환할 대상 테마를 아이콘/라벨로 표시
      this.icon.className = isLight ? 'fa-solid fa-moon' : 'fa-solid fa-sun';
      this.label.textContent = isLight ? '다크 모드' : '라이트 모드';
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    window.App = window.App || {};
    window.App.ThemeManager = new ThemeManager();
  });
})();
