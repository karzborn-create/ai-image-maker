/* ============================================================
   AI Image Maker — ConfirmModal 컴포넌트
   테마가 적용된 확인 팝업 (Electron 기본 confirm 창 대체)
   - ConfirmModal.confirm({...}) → Promise<boolean>
   - cancelText 를 생략하면 확인 버튼만 표시 (알림 용도)
   ============================================================ */
(function () {
  'use strict';

  window.App = window.App || {};

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  class ConfirmModal {
    constructor() {
      this.rootEl = null;
      this.closer = null;
      this.onKeyDown = (e) => {
        if (e.key === 'Escape') this._close(false);
      };
    }

    /**
     * 확인 팝업 열기
     * @param {Object} opts
     *   title, message, note — 문자열 (줄바꿈 \n 지원)
     *   summary — [{ label, value }] 요약 칩
     *   list — [문자열] 목록, listMore — 목록 뒤 추가 문구
     *   confirmText, cancelText(없으면 단일 버튼), tone: 'danger'
     * @returns {Promise<boolean>}
     */
    confirm(opts) {
      this._build(opts || {});
      this.rootEl.hidden = false;
      document.addEventListener('keydown', this.onKeyDown);
      setTimeout(() => this.okBtn.focus(), 0);

      return new Promise((resolve) => {
        this.closer = resolve;
      });
    }

    /* ---------- 내부 ---------- */

    _create() {
      this.rootEl = document.createElement('div');
      this.rootEl.className = 'cm-modal';
      this.rootEl.hidden = true;
      this.rootEl.innerHTML =
        '<div class="cm-modal__dialog" role="dialog" aria-modal="true">' +
          '<header class="cm-modal__header">' +
            '<h2><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>' +
              '<span class="cm-title"></span></h2>' +
          '</header>' +
          '<div class="cm-modal__body">' +
            '<p class="cm-message"></p>' +
            '<div class="cm-summary"></div>' +
            '<ul class="cm-list"></ul>' +
            '<p class="cm-note"></p>' +
          '</div>' +
          '<footer class="cm-modal__footer">' +
            '<button type="button" class="cm-btn cm-cancel" hidden></button>' +
            '<button type="button" class="cm-btn cm-btn--primary cm-ok"></button>' +
          '</footer>' +
        '</div>';
      document.body.appendChild(this.rootEl);

      this.titleEl = this.rootEl.querySelector('.cm-title');
      this.messageEl = this.rootEl.querySelector('.cm-message');
      this.summaryEl = this.rootEl.querySelector('.cm-summary');
      this.listEl = this.rootEl.querySelector('.cm-list');
      this.noteEl = this.rootEl.querySelector('.cm-note');
      this.cancelBtn = this.rootEl.querySelector('.cm-cancel');
      this.okBtn = this.rootEl.querySelector('.cm-ok');

      this.cancelBtn.addEventListener('click', () => this._close(false));
      this.okBtn.addEventListener('click', () => this._close(true));
      this.rootEl.addEventListener('click', (e) => {
        if (e.target === this.rootEl) this._close(false);
      });
    }

    _build(o) {
      if (!this.rootEl) this._create();

      this.titleEl.textContent = o.title || '확인';

      this.messageEl.innerHTML = escapeHtml(o.message || '').replace(/\n/g, '<br>');
      this.messageEl.hidden = !o.message;

      const summary = Array.isArray(o.summary) ? o.summary : [];
      this.summaryEl.innerHTML = summary
        .map((s) =>
          '<div class="cm-summary__item">' +
            '<span class="cm-summary__label">' + escapeHtml(s.label) + '</span>' +
            '<strong class="cm-summary__value">' + escapeHtml(s.value) + '</strong>' +
          '</div>'
        )
        .join('');
      this.summaryEl.hidden = summary.length === 0;

      const list = Array.isArray(o.list) ? o.list : [];
      let listHtml = list.map((t) => '<li>' + escapeHtml(t) + '</li>').join('');
      if (o.listMore) listHtml += '<li class="cm-list__more">' + escapeHtml(o.listMore) + '</li>';
      this.listEl.innerHTML = listHtml;
      this.listEl.hidden = list.length === 0;

      this.noteEl.innerHTML = escapeHtml(o.note || '').replace(/\n/g, '<br>');
      this.noteEl.hidden = !o.note;

      this.okBtn.textContent = o.confirmText || '확인';
      this.okBtn.classList.toggle('is-danger', o.tone === 'danger');

      const hasCancel = o.cancelText !== null && o.cancelText !== undefined && o.cancelText !== '';
      this.cancelBtn.textContent = hasCancel ? o.cancelText : '';
      this.cancelBtn.hidden = !hasCancel;
    }

    _close(result) {
      if (!this.rootEl || this.rootEl.hidden) return;
      this.rootEl.hidden = true;
      document.removeEventListener('keydown', this.onKeyDown);

      const resolve = this.closer;
      this.closer = null;
      if (resolve) resolve(result);
    }
  }

  window.App.ConfirmModal = new ConfirmModal();
})();
