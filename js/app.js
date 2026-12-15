/* ============================================================
   AI Image Maker — 앱 초기화 엔트리
   ============================================================ */
(function () {
  'use strict';

  window.App = window.App || {};

  /** 화면 전환: data-screen 값과 일치하는 화면만 활성화 */
  window.App.showScreen = function showScreen(name) {
    document.querySelectorAll('.screen').forEach(function (screen) {
      screen.classList.toggle('is-active', screen.dataset.screen === name);
    });
  };

  function init() {
    console.log('[AI Image Maker] 앱 초기화 완료');
  }

  document.addEventListener('DOMContentLoaded', init);
})();
