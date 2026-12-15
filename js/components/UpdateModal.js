/* ============================================================
   AI Image Maker — UpdateModal 컴포넌트
   강제 업데이트 팝업 — 새 버전이 있으면 업데이트 전까지 앱 사용 불가
   - 앱 시작 시 자동 확인 (main.js의 update:check)
   - 닫기 · ESC · 배경클릭 모두 무시
   ============================================================ */
(function () {
  'use strict';

  window.App = window.App || {};

  class UpdateModal {
    constructor() {
      this.rootEl = null;
      this.state = 'idle';
      this.locked = false; // 새 버전 확인됨 → 팝업을 닫을 수 없음
      this.currentVersion = '';
      this.targetVersion = '';
    }

    /** 앱 시작 시 자동 업데이트 확인 */
    start() {
      const bridge = window.AppBridge;
      if (!bridge || !bridge.checkForUpdates) return; // Electron이 아니면 동작하지 않음

      this._create();
      bridge.onUpdateStatus((status) => this._handleStatus(status || {}));

      Promise.resolve(bridge.getVersion())
        .then((v) => {
          this.currentVersion = String(v || '');
          this._renderVersions();
        })
        .catch(() => {});

      bridge
        .checkForUpdates()
        .then((res) => {
          if (res && res.dev) return; // 개발 실행(npm start)은 확인 생략
          if (res && res.ok === false) {
            this._handleStatus({
              state: 'error',
              message: res.error || '업데이트 확인에 실패했습니다.'
            });
          }
        })
        .catch((err) => {
          this._handleStatus({
            state: 'error',
            message: (err && err.message) || '업데이트 확인에 실패했습니다.'
          });
        });
    }

    /* ---------- 상태 처리 ---------- */

    _handleStatus(status) {
      const state = status.state;

      if (state === 'checking') return;
      if (state === 'latest') {
        this._hide();
        return;
      }

      if (state === 'available') {
        this.locked = true;
        this.targetVersion = String(status.version || '');
        this._renderVersions();
        this._setState('available');
        this._renderNotes(status.releaseNotes);
        this._show();
        return;
      }

      if (state === 'downloading') {
        this._setPercent(status.percent);
        if (this.state !== 'downloading') this._setState('downloading');
        this._show();
        return;
      }

      if (state === 'downloaded') {
        this._setState('downloaded');
        this._show();
        return;
      }

      if (state === 'error') {
        this._setState('error');
        this._renderError(status.message || '업데이트 중 오류가 발생했습니다.');
        this._show();
      }
    }

    _setState(state) {
      this.state = state;
      this.okBtn.disabled = false;

      if (state === 'available') {
        this.titleEl.textContent = '업데이트가 필요합니다';
        this.messageEl.textContent =
          '새 버전이 출시되었습니다. 업데이트를 설치해야 프로그램을 사용할 수 있습니다.';
        this.versionsEl.hidden = false;
        this.notesEl.hidden = true;
        this.progressEl.hidden = true;
        this.errorEl.hidden = true;
        this.okBtn.textContent = '업데이트';
        this.cancelBtn.hidden = true;
        return;
      }

      if (state === 'downloading') {
        this.titleEl.textContent = '업데이트 다운로드 중';
        this.messageEl.textContent =
          '잠시만 기다려 주세요. 다운로드가 완료되면 재시작하여 새 버전을 적용합니다.';
        this.versionsEl.hidden = false;
        this.progressEl.hidden = false;
        this.errorEl.hidden = true;
        this.okBtn.textContent = '다운로드 중…';
        this.okBtn.disabled = true;
        this.cancelBtn.hidden = true;
        return;
      }

      if (state === 'downloaded') {
        this.titleEl.textContent = '업데이트 준비 완료';
        this.messageEl.textContent =
          '다운로드가 완료되었습니다. 지금 재시작하여 새 버전을 적용하세요.';
        this.versionsEl.hidden = false;
        this.notesEl.hidden = true;
        this.progressEl.hidden = true;
        this.errorEl.hidden = true;
        this.okBtn.textContent = '지금 재시작';
        this.cancelBtn.hidden = true;
        return;
      }

      if (state === 'error') {
        this.titleEl.textContent = '업데이트 오류';
        this.messageEl.textContent = this.locked
          ? '업데이트를 진행할 수 없습니다. 다시 시도해 주세요.'
          : '업데이트를 확인할 수 없습니다. 네트워크 상태를 확인해 주세요.';
        this.notesEl.hidden = true;
        this.progressEl.hidden = true;
        this.errorEl.hidden = false;
        this.okBtn.textContent = '다시 시도';
        this.cancelBtn.hidden = this.locked; // 확인 단계 실패 시에만 닫기 허용
      }
    }

    /* ---------- 버튼 동작 ---------- */

    _onOk() {
      const bridge = window.AppBridge;
      if (!bridge) return;

      if (this.state === 'available') {
        this._startDownload();
        return;
      }

      if (this.state === 'downloaded') {
        this.okBtn.textContent = '재시작 중…';
        this.okBtn.disabled = true;
        bridge.installUpdate();
        return;
      }

      if (this.state === 'error') {
        if (this.locked) {
          this._startDownload();
        } else {
          // 확인 단계 실패 → 다시 확인
          this.okBtn.disabled = true;
          this.okBtn.textContent = '확인 중…';
          Promise.resolve(bridge.checkForUpdates())
            .then((res) => {
              if (res && res.ok === false) {
                this._handleStatus({ state: 'error', message: res.error });
              }
            })
            .catch((err) => {
              this._handleStatus({ state: 'error', message: (err && err.message) || '' });
            });
        }
      }
    }

    _startDownload() {
      const bridge = window.AppBridge;
      this._setPercent(0);
      this._setState('downloading');

      Promise.resolve(bridge.downloadUpdate())
        .then((res) => {
          if (res && res.ok === false) {
            this._handleStatus({ state: 'error', message: res.error });
          }
        })
        .catch((err) => {
          this._handleStatus({ state: 'error', message: (err && err.message) || '' });
        });
    }

    /* ---------- 렌더링 ---------- */

    _renderVersions() {
      this.currentEl.textContent = this.currentVersion ? 'v' + this.currentVersion : '-';
      this.nextEl.textContent = this.targetVersion ? 'v' + this.targetVersion : '-';
      this.versionsEl.hidden = !this.targetVersion;
    }

    _renderNotes(notes) {
      const text = String(notes || '').replace(/<[^>]*>/g, '').trim();
      this.notesEl.textContent = text;
      this.notesEl.hidden = !text;
    }

    _renderError(message) {
      this.errorEl.textContent = message;
    }

    _setPercent(value) {
      const p = Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
      this.progressFillEl.style.width = p + '%';
      this.percentEl.textContent = p + '%';
    }

    _show() {
      this.rootEl.hidden = false;
    }

    _hide() {
      if (this.rootEl) this.rootEl.hidden = true;
    }

    /* ---------- DOM ---------- */

    _create() {
      this.rootEl = document.createElement('div');
      this.rootEl.className = 'um-modal';
      this.rootEl.hidden = true;
      this.rootEl.innerHTML =
        '<div class="um-modal__dialog" role="dialog" aria-modal="true" aria-label="업데이트">' +
          '<header class="um-modal__header">' +
            '<i class="fa-solid fa-circle-arrow-up" aria-hidden="true"></i>' +
            '<h2 class="um-title"></h2>' +
          '</header>' +
          '<div class="um-modal__body">' +
            '<p class="um-message"></p>' +
            '<div class="um-versions" hidden>' +
              '<span class="um-versions__label">현재</span>' +
              '<strong class="um-version-current"></strong>' +
              '<i class="fa-solid fa-arrow-right um-versions__arrow" aria-hidden="true"></i>' +
              '<strong class="um-version-next"></strong>' +
            '</div>' +
            '<p class="um-notes" hidden></p>' +
            '<div class="um-progress" hidden>' +
              '<div class="um-progress__track"><div class="um-progress__fill"></div></div>' +
              '<span class="um-progress__percent">0%</span>' +
            '</div>' +
            '<p class="um-error" hidden></p>' +
          '</div>' +
          '<footer class="um-modal__footer">' +
            '<button type="button" class="um-btn um-cancel" hidden>닫고 계속 사용</button>' +
            '<button type="button" class="um-btn um-btn--primary um-ok"></button>' +
          '</footer>' +
        '</div>';
      document.body.appendChild(this.rootEl);

      this.titleEl = this.rootEl.querySelector('.um-title');
      this.messageEl = this.rootEl.querySelector('.um-message');
      this.versionsEl = this.rootEl.querySelector('.um-versions');
      this.currentEl = this.rootEl.querySelector('.um-version-current');
      this.nextEl = this.rootEl.querySelector('.um-version-next');
      this.notesEl = this.rootEl.querySelector('.um-notes');
      this.progressEl = this.rootEl.querySelector('.um-progress');
      this.progressFillEl = this.rootEl.querySelector('.um-progress__fill');
      this.percentEl = this.rootEl.querySelector('.um-progress__percent');
      this.errorEl = this.rootEl.querySelector('.um-error');
      this.okBtn = this.rootEl.querySelector('.um-ok');
      this.cancelBtn = this.rootEl.querySelector('.um-cancel');

      this.okBtn.addEventListener('click', () => this._onOk());
      this.cancelBtn.addEventListener('click', () => this._hide());

      // 강제 팝업: ESC로 닫히지 않도록 차단
      document.addEventListener(
        'keydown',
        (e) => {
          if (this.rootEl.hidden) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
          }
        },
        true
      );
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    window.App.UpdateModal = new UpdateModal();
    window.App.UpdateModal.start();
  });
})();

