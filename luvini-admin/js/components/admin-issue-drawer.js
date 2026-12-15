/* ============================================================
   러비니 어드민 — 이슈 상세 Drawer 컴포넌트
   이슈 전체 내용 · 상태 변경 · 메모 수정 · 추가 처리 사항 관리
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

  class AdminIssueDrawer {
    constructor() {
      this.rootEl = null;
      this.issue = null;
      this.handlers = {};
    }

    /**
     * @param {HTMLElement} container 드로어를 붙일 어드민 루트
     * @param {Object} issue 이슈 데이터
     * @param {Object} handlers { onStatus, onMemo, onAddTask, onToggleTask }
     */
    open(container, issue, handlers) {
      this.issue = issue;
      this.handlers = handlers || {};

      if (!this.rootEl) {
        this.rootEl = document.createElement('div');
        this.rootEl.className = 'lu-drawer';
        container.appendChild(this.rootEl);
        this._bindEvents();
      }

      this._render();
    }

    /** 최신 이슈 데이터로 다시 그리기 */
    update(issue) {
      this.issue = issue;
      if (this.rootEl) this._render();
    }

    close() {
      if (!this.rootEl) return;
      this.rootEl.remove();
      this.rootEl = null;
    }

    _render() {
      const issue = this.issue;
      const Status = window.LuviniAdmin.IssueStatus;
      const tasks = issue.tasks || [];

      const taskItems = tasks.length
        ? tasks.map(function (task) {
          return (
            '<li class="lu-task">' +
              '<button type="button" class="lu-task__check' + (task.done ? ' is-done' : '') +
                '" data-action="toggle-task" data-task-id="' + escapeHtml(task.id) + '">' +
                '<i class="fa-solid ' + (task.done ? 'fa-check' : 'fa-circle-check') + '" aria-hidden="true"></i>' +
              '</button>' +
              '<span class="lu-task__text' + (task.done ? ' is-done' : '') + '">' +
                escapeHtml(task.text) +
              '</span>' +
            '</li>'
          );
        }).join('')
        : '<li class="lu-task__empty">등록된 추가 처리 사항이 없습니다.</li>';

      this.rootEl.innerHTML =
        '<div class="lu-drawer__panel" role="dialog" aria-modal="true" aria-label="이슈 상세">' +
          '<header class="lu-drawer__head">' +
            '<div class="lu-drawer__heading">' +
              '<p class="lu-drawer__eyebrow">이슈 상세</p>' +
              '<h2 class="lu-drawer__title">' + escapeHtml(issue.productName) + '</h2>' +
            '</div>' +
            '<button type="button" class="lu-drawer__close" data-action="close" aria-label="닫기">' +
              '<i class="fa-solid fa-xmark" aria-hidden="true"></i>' +
            '</button>' +
          '</header>' +

          '<div class="lu-drawer__body">' +
            '<dl class="lu-detail">' +
              '<div class="lu-detail__row">' +
                '<dt>상품코드</dt><dd>' + escapeHtml(issue.productCode) + '</dd>' +
              '</div>' +
              '<div class="lu-detail__row">' +
                '<dt>고객명</dt><dd>' + (issue.customerName ? escapeHtml(issue.customerName) : '-') + '</dd>' +
              '</div>' +
              '<div class="lu-detail__row">' +
                '<dt>등록일</dt><dd>' + escapeHtml(issue.createdAt) + '</dd>' +
              '</div>' +
              '<div class="lu-detail__row">' +
                '<dt>상태</dt><dd>' + Status.badgeTemplate(issue) + '</dd>' +
              '</div>' +
            '</dl>' +

            '<section class="lu-drawer__section">' +
              '<p class="lu-drawer__section-title">운송장 번호</p>' +
              '<div class="lu-invoice">' +
                '<span class="lu-invoice__value">' +
                  (issue.invoice ? escapeHtml(issue.invoice) : '-') +
                '</span>' +
                (issue.invoice
                  ? '<button type="button" class="lu-icon-btn" data-action="copy-invoice" title="복사">' +
                      '<i class="fa-solid fa-copy" aria-hidden="true"></i></button>' +
                    '<span class="lu-invoice__flash" hidden>복사 완료</span>'
                  : '') +
              '</div>' +
              '<p class="lu-drawer__hint">최초 발송 · 교환 재발송 · 반품 회수 운송장 등록용 (추후 택배사 연동 예정)</p>' +
            '</section>' +

            '<section class="lu-drawer__section">' +
              '<p class="lu-drawer__section-title">이슈 내용</p>' +
              '<p class="lu-drawer__text">' + escapeHtml(issue.content) + '</p>' +
            '</section>' +

            '<section class="lu-drawer__section">' +
              '<p class="lu-drawer__section-title">메모</p>' +
              '<textarea id="lu-drawer-memo" class="lu-form__textarea" rows="3" ' +
                'placeholder="처리 과정 · 확인 사항을 기록하세요">' + escapeHtml(issue.memo) + '</textarea>' +
              '<div class="lu-drawer__actions">' +
                '<button type="button" class="lu-btn lu-btn--primary" data-action="save-memo">메모 저장</button>' +
              '</div>' +
            '</section>' +

            '<section class="lu-drawer__section">' +
              '<p class="lu-drawer__section-title">추가 처리 사항 (' + tasks.length + ')</p>' +
              '<ul class="lu-task-list">' + taskItems + '</ul>' +
              '<div class="lu-task-add">' +
                '<input type="text" id="lu-drawer-task" class="lu-form__input" ' +
                  'placeholder="예: 고객 사진 요청" autocomplete="off">' +
                '<button type="button" class="lu-btn" data-action="add-task">추가</button>' +
              '</div>' +
            '</section>' +
          '</div>' +
        '</div>';
    }

    _bindEvents() {
      /* 닫기 · 오버레이 */
      this.rootEl.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-action]');
        if (!btn) return;

        const action = btn.dataset.action;

        if (action === 'close') this.close();
        if (action === 'status-menu') this._toggleStatusMenu(btn.dataset.id);
        if (action === 'set-status') this._run(this.handlers.onStatus(btn.dataset.id, btn.dataset.status));
        if (action === 'copy-invoice') this._copyInvoice();
        if (action === 'save-memo') this._run(this.handlers.onMemo(this.issue.id, this._memoValue()));
        if (action === 'add-task') this._addTask();
        if (action === 'toggle-task') this._run(this.handlers.onToggleTask(this.issue.id, btn.dataset.taskId));
      });

      this.rootEl.addEventListener('mousedown', (event) => {
        if (event.target === this.rootEl) this.close();
      });
    }

    /** 이슈 저장 처리 — 실패하면 메시지를 표시합니다 (D1 저장 오류 등) */
    _run(promise) {
      Promise.resolve(promise).catch((error) => {
        this._flash((error && error.message) || '저장하지 못했습니다.');
      });
    }

    /** 상태 선택 메뉴 열기/닫기 */
    _toggleStatusMenu(issueId) {
      const menu = this.rootEl.querySelector('[data-menu-for="' + issueId + '"]');
      if (!menu) return;

      const willOpen = !menu.classList.contains('is-open');

      this.rootEl.querySelectorAll('.lu-menu').forEach(function (item) {
        item.classList.remove('is-open');
      });

      if (willOpen) menu.classList.add('is-open');
    }

    _memoValue() {
      const memoEl = this.rootEl.querySelector('#lu-drawer-memo');
      return memoEl ? memoEl.value.trim() : '';
    }

    _addTask() {
      const input = this.rootEl.querySelector('#lu-drawer-task');
      const value = input.value.trim();
      if (!value) return;

      input.value = '';
      this._run(this.handlers.onAddTask(this.issue.id, value));
    }

    /** 운송장 번호 복사 (클립보드 API → 미지원 시 폴백) */
    _copyInvoice() {
      const value = this.issue.invoice;
      if (!value) return;

      const done = () => this._flash('복사 완료');
      const failed = () => this._flash('복사 실패');

      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(value).then(done).catch(failed);
        return;
      }

      const temp = document.createElement('input');
      temp.value = value;
      document.body.appendChild(temp);
      temp.select();

      try {
        document.execCommand('copy');
        done();
      } catch (error) {
        failed();
      }

      temp.remove();
    }

    _flash(message) {
      const flashEl = this.rootEl.querySelector('.lu-invoice__flash');
      if (!flashEl) return;

      flashEl.textContent = message;
      flashEl.hidden = false;

      setTimeout(() => {
        if (flashEl) flashEl.hidden = true;
      }, 1500);
    }
  }

  window.LuviniAdmin.AdminIssueDrawer = AdminIssueDrawer;
})();
