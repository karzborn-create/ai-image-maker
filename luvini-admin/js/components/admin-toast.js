/* ============================================================
   러비니 어드민 — 토스트 메시지 (화면 하단 자동 사라짐 알림)
   AdminToast.show(message, { container, detail, duration })
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  let activeToast = null;
  let hideTimer = null;
  let removeTimer = null;

  function clearTimers() {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    if (removeTimer) {
      clearTimeout(removeTimer);
      removeTimer = null;
    }
  }

  /**
   * @param {string} message 본문 메시지
   * @param {{container?: HTMLElement, detail?: string, duration?: number}} [options]
   */
  function show(message, options) {
    const o = options || {};
    const container = o.container || document.querySelector('.lu-admin') || document.body;
    const duration = typeof o.duration === 'number' ? o.duration : 3200;

    clearTimers();

    if (activeToast) {
      activeToast.remove();
      activeToast = null;
    }

    const el = document.createElement('div');
    el.className = 'lu-toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');

    const icon = document.createElement('i');
    icon.className = 'fa-solid fa-circle-check lu-toast__icon';
    icon.setAttribute('aria-hidden', 'true');
    el.appendChild(icon);

    const body = document.createElement('div');
    body.className = 'lu-toast__body';

    const text = document.createElement('span');
    text.className = 'lu-toast__message';
    text.textContent = message;
    body.appendChild(text);

    if (o.detail) {
      const detail = document.createElement('span');
      detail.className = 'lu-toast__detail';
      detail.textContent = o.detail;
      body.appendChild(detail);
    }

    el.appendChild(body);
    container.appendChild(el);
    activeToast = el;

    hideTimer = setTimeout(function () {
      hideTimer = null;
      el.classList.add('is-leaving');
      removeTimer = setTimeout(function () {
        removeTimer = null;
        el.remove();
        if (activeToast === el) activeToast = null;
      }, 200);
    }, duration);
  }

  window.LuviniAdmin.AdminToast = { show: show };
})();
