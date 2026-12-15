/* ============================================================
   AI Image Maker — WorkspaceManager 컴포넌트
   작업영역(폴더) 목록 · 생성 · 검색 · 진입 관리
   ============================================================ */
(function () {
  'use strict';

  const WS_KEY = 'ai-image-maker-workspaces';
  const STATE_KEY_PREFIX = 'ai-image-maker-state:';
  const SIDEBAR_PAGE = 20;  // 사이드바 작업영역 표시·추가 로드 단위
  const GRID_PAGE = 20;     // 목록 화면 작업영역 표시·추가 로드 단위
  const SAVE_DIR_KEY = 'ai-image-maker-save-dir'; // 저장 폴더(FileSystemDirectoryHandle)

  /* 설정 백업(내보내기/가져오기) — 자격증명·API 키만 대상, 작업영역(IndexedDB)은 제외 */
  const BACKUP_VERSION = 1;
  const BACKUP_KEYS = [
    'ai-image-maker-fal-key',
    'ai-image-maker-replicate-token',
    'ai-image-maker-replicate-url',
    'ai-image-maker-img-provider',
    'ai-image-maker-schema-defaults:fal',
    'ai-image-maker-schema-defaults:replicate',
    'ai-image-maker-usd-krw',
    'ai-image-maker-manage-thumb-size',
    'ai-image-maker-theme',
    'ai-image-maker-prompt-batch-system',
    'ai-image-maker-prompt-batch-user',
    'ai-image-maker-prompt-concurrency',
    'ai-image-maker-prompt-schema:openai/gpt-5.6-sol',
    'luvini-admin-api-url',
    'luvini-admin-api-token',
    'luvini-admin-purchase-order-settings',
    'luvini-admin-purchase-order-col-widths'
  ];

  /** 백업 파일명 (ai-image-maker-settings-YYYYMMDD.json) */
  function backupFileName() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return 'ai-image-maker-settings-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '.json';
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  class WorkspaceManager {
    constructor() {
      this.workspaces = [];
      this.activeWsId = null;
      this.searchTerm = '';
      this.sidebarLimit = SIDEBAR_PAGE; // 사이드바에 표시 중인 작업영역 수
      this.gridLimit = GRID_PAGE;       // 목록 화면에 표시 중인 작업영역 수
      this.activeMaker = null;
      this.makerInstances = new Map(); // 작업영역별 ImageMaker 캐시

      // 사이드바 리스트
      this.sidebarListEl = document.getElementById('sidebar-workspace-list');
      this.sidebarNavEl = this.sidebarListEl.closest('.sidebar__nav'); // 스크롤 컨테이너
      this.searchInput = document.getElementById('workspace-search');

      // 목록 화면
      this.listSearchInput = document.getElementById('ws-list-search');
      this.listGridEl = document.getElementById('ws-list-grid');
      this.listEmptyEl = document.getElementById('ws-list-empty');
      this.createBtn = document.getElementById('ws-list-create');

      // 생성/이름 변경 모달
      this.modalEl = document.getElementById('ws-modal');
      this.modalNameEl = document.getElementById('ws-modal-name');
      this.modalTitleEl = document.getElementById('ws-modal-title');
      this.modalCancelBtn = document.getElementById('ws-modal-cancel');
      this.modalCreateBtn = document.getElementById('ws-modal-create');
      this._modalMode = 'create'; // 'create' | 'rename'
      this._renameWsId = null;

      // 이미지 제작 상세 화면
      this.makerMountEl = document.getElementById('im-maker-mount');
      this.makerTitleEl = document.getElementById('im-ws-title');
      this.makerRenameBtn = document.getElementById('im-ws-rename');
      this.makerDeleteBtn = document.getElementById('im-ws-delete');
      this.backBtn = document.getElementById('im-back');

      // 저장 폴더 (작업영역 헤더)
      this.folderBtn = document.getElementById('im-folder');
      this.folderClearBtn = document.getElementById('im-folder-clear');

      // R2 설정 모달
      this.settingsBtn = document.getElementById('im-settings');
      this.settingsModal = document.getElementById('settings-modal');
      this.r2Account = document.getElementById('r2-account');
      this.r2Access = document.getElementById('r2-access');
      this.r2Secret = document.getElementById('r2-secret');
      this.r2Bucket = document.getElementById('r2-bucket');
      this.r2WorkerUrl = document.getElementById('r2-worker-url');
      this.r2ImageKey = document.getElementById('r2-image-key');
      this.r2TestBtn = document.getElementById('r2-test');
      this.r2CancelBtn = document.getElementById('r2-cancel');
      this.r2SaveBtn = document.getElementById('r2-save');
      this.r2TestResult = document.getElementById('r2-test-result');
      this.r2ExportBtn = document.getElementById('r2-export');
      this.r2ImportBtn = document.getElementById('r2-import');
      this.r2ImportFile = document.getElementById('r2-import-file');

      this._bindEvents();
      this._init();
    }

    /** 저장된 작업영역 목록 로드 (IndexedDB + 레거시 localStorage 마이그레이션) */
    async _init() {
      let saved = await window.App.Storage.stateGet(WS_KEY);
      if (!Array.isArray(saved)) {
        // 이전 localStorage 데이터 이전
        const legacy = window.App.Storage.get(WS_KEY, null);
        if (Array.isArray(legacy)) {
          saved = legacy;
          await window.App.Storage.statePut(WS_KEY, saved);
          window.App.Storage.remove(WS_KEY);
        }
      }
      this.workspaces = saved || [];
      this._renderSidebarList();
      this._renderListScreen();
      this._restoreSaveFolder();

      // 오래된 작업영역(생성 후 15일 경과)의 첨부 이미지 자동 정리 — 앱 시작 시 하루 1회
      if (window.App.AttachmentCleanup) {
        window.App.AttachmentCleanup.run().catch(() => {});
      }
    }

    _bindEvents() {
      this.searchInput.addEventListener('input', () => this._handleSearch(this.searchInput));
      this.listSearchInput.addEventListener('input', () => this._handleSearch(this.listSearchInput));

      this.createBtn.addEventListener('click', () => this._openModal());
      this.modalCancelBtn.addEventListener('click', () => this._closeModal());
      this.modalCreateBtn.addEventListener('click', () => this._submitModal());
      this.modalNameEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') this._submitModal();
        else if (e.key === 'Escape') this._closeModal();
      });
      this.modalEl.addEventListener('click', (e) => {
        if (e.target === this.modalEl) this._closeModal();
      });

      this.backBtn.addEventListener('click', () => this._leaveMaker());

      // 작업영역 이름 변경 / 삭제 (제작 화면 헤더)
      this.makerRenameBtn.addEventListener('click', () => {
        if (this.activeWsId) this._openRenameModal(this.activeWsId);
      });
      this.makerDeleteBtn.addEventListener('click', () => {
        if (this.activeWsId) this._deleteWorkspace(this.activeWsId);
      });

      // 저장 폴더
      this.folderBtn.addEventListener('click', () => this._pickSaveFolder());
      this.folderClearBtn.addEventListener('click', () => this._clearSaveFolder());

      // R2 설정 모달
      this.settingsBtn.addEventListener('click', () => this._openSettings());
      this.r2CancelBtn.addEventListener('click', () => this._closeSettings());
      this.r2SaveBtn.addEventListener('click', () => this._saveSettings());
      this.r2TestBtn.addEventListener('click', () => this._testR2());
      this.settingsModal.addEventListener('click', (e) => {
        if (e.target === this.settingsModal) this._closeSettings();
      });

      // 설정 백업 (내보내기 / 가져오기)
      this.r2ExportBtn.addEventListener('click', () => this._exportSettings());
      this.r2ImportBtn.addEventListener('click', () => {
        this.r2ImportFile.value = '';
        this.r2ImportFile.click();
      });
      this.r2ImportFile.addEventListener('change', () => {
        this._importSettings(this.r2ImportFile.files[0]);
      });

      // 웹 모드에서는 R2 설정 버튼 숨김 (Electron 전용 기능)
      if (!window.AppBridge || !window.AppBridge.isElectron) {
        this.settingsBtn.style.display = 'none';
      }
    }

    /* ---------- 저장 폴더 ---------- */

    /** 저장된 저장 폴더 핸들 복원 (IndexedDB) */
    async _restoreSaveFolder() {
      const handle = await window.App.Storage.idbGet(SAVE_DIR_KEY);
      this._updateFolderButton(
        handle && typeof handle.getDirectoryHandle === 'function' ? handle : null
      );
    }

    /** 폴더 선택 → IndexedDB에 핸들 저장 (브라우저 File System Access API) */
    async _pickSaveFolder() {
      if (!window.showDirectoryPicker) {
        alert('이 브라우저는 폴더 선택(File System Access API)을 지원하지 않습니다.\nChrome/Edge 브라우저를 사용해주세요.');
        return;
      }
      try {
        const handle = await window.showDirectoryPicker();
        await window.App.Storage.idbPut(SAVE_DIR_KEY, handle);
        this._updateFolderButton(handle);
      } catch (e) {
        // 사용자가 선택을 취소한 경우(AbortError) 무시
      }
    }

    /** 저장 폴더 해제 */
    async _clearSaveFolder() {
      await window.App.Storage.idbDelete(SAVE_DIR_KEY);
      this._updateFolderButton(null);
    }

    /** 헤더 버튼 표시 갱신 */
    _updateFolderButton(handle) {
      const nameEl = this.folderBtn.querySelector('span');
      nameEl.textContent = handle ? handle.name : '저장 폴더';
      this.folderBtn.title = handle
        ? '저장 폴더: ' + handle.name + ' (클릭하여 변경)'
        : '저장 폴더 설정';
      this.folderClearBtn.hidden = !handle;
    }

    /* ---------- R2 설정 ---------- */

    async _openSettings() {
      const cfg = await window.AppBridge.getConfig();
      const r2 = (cfg && cfg.r2) || {};
      this.r2Account.value = r2.accountId || '';
      this.r2Access.value = r2.accessKeyId || '';
      this.r2Secret.value = r2.secretAccessKey || '';
      this.r2Bucket.value = r2.bucket || '';
      this.r2WorkerUrl.value = r2.workerUrl || '';
      this.r2ImageKey.value = r2.imageKey || '';
      this._setR2Result('', false);
      this.settingsModal.hidden = false;
    }

    _closeSettings() {
      this.settingsModal.hidden = true;
    }

    _collectR2() {
      const workerUrl = this.r2WorkerUrl.value.trim();
      return {
        accountId: this.r2Account.value.trim(),
        accessKeyId: this.r2Access.value.trim(),
        secretAccessKey: this.r2Secret.value.trim(),
        bucket: this.r2Bucket.value.trim(),
        workerUrl: workerUrl ? (/^https?:\/\//i.test(workerUrl) ? workerUrl : 'https://' + workerUrl) : '',
        imageKey: this.r2ImageKey.value.trim()
      };
    }

    async _testR2() {
      const r2 = this._collectR2();
      if (!r2.accountId || !r2.accessKeyId || !r2.secretAccessKey || !r2.bucket) {
        this._setR2Result('모든 항목을 입력해주세요.', true);
        return;
      }
      this._setR2Result('연결 테스트 중...', false);
      const result = await window.AppBridge.testR2(r2);
      if (result.ok) {
        this._setR2Result('R2 연결 성공! 버킷에 접근할 수 있습니다.', false);
      } else {
        this._setR2Result('연결 실패: ' + (result.error || '알 수 없는 오류'), true);
      }
    }

    async _saveSettings() {
      const r2 = this._collectR2();
      await window.AppBridge.setConfig({ r2 });
      this._setR2Result('설정이 저장되었습니다.', false);
      setTimeout(() => this._closeSettings(), 800);
    }

    /* ---------- 설정 백업 (다른 PC로 이전) ---------- */

    /** R2 설정 + API 키/토큰을 JSON 파일로 내보내기 (작업영역은 제외) */
    async _exportSettings() {
      try {
        const cfg = await window.AppBridge.getConfig();
        const storage = {};
        BACKUP_KEYS.forEach((key) => {
          const raw = localStorage.getItem(key);
          if (raw !== null) storage[key] = raw;
        });

        const data = {
          version: BACKUP_VERSION,
          exportedAt: new Date().toISOString(),
          r2: (cfg && cfg.r2) || {},
          storage: storage
        };

        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = backupFileName();
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);

        this._setR2Result('설정을 내보냈습니다. (' + a.download + ')', false);
      } catch (e) {
        this._setR2Result('내보내기 실패: ' + (e && e.message ? e.message : String(e)), true);
      }
    }

    /** 백업 JSON 파일 → R2 설정(config.json) + localStorage 복원 */
    async _importSettings(file) {
      if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        if (!data || data.version !== BACKUP_VERSION || !data.r2) {
          throw new Error('지원하지 않는 백업 파일입니다.');
        }

        await window.AppBridge.setConfig({ r2: data.r2 });
        Object.entries(data.storage || {}).forEach(([key, raw]) => {
          if (typeof raw === 'string') localStorage.setItem(key, raw);
        });

        await this._openSettings();
        this._setR2Result('설정을 가져왔습니다. 앱을 재시작하면 모든 화면에 적용됩니다.', false);
      } catch (e) {
        this._setR2Result('가져오기 실패: ' + (e && e.message ? e.message : String(e)), true);
      }
    }

    _setR2Result(message, isError) {
      this.r2TestResult.textContent = message;
      this.r2TestResult.hidden = !message;
      this.r2TestResult.classList.toggle('is-error', Boolean(isError));
      this.r2TestResult.classList.toggle('is-ok', !isError && Boolean(message));
    }

    /** 검색어 동기화 + 리스트 렌더 (표시 개수 초기화) */
    _handleSearch(source) {
      this.searchTerm = source.value.trim();
      this.searchInput.value = this.searchTerm;
      this.listSearchInput.value = this.searchTerm;
      this.sidebarLimit = SIDEBAR_PAGE;
      this.gridLimit = GRID_PAGE;
      this._renderSidebarList();
      this._renderListScreen();
    }

    /** 검색 필터 + 최신순 정렬 (원본 배열은 변경하지 않음) */
    _filtered() {
      const q = this.searchTerm.toLowerCase();
      const list = q
        ? this.workspaces.filter((ws) => ws.name.toLowerCase().includes(q))
        : this.workspaces.slice();
      return list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    }

    /** 사이드바 작업영역 리스트 렌더링 (최근 N개 + 더보기) */
    _renderSidebarList() {
      const filtered = this._filtered();
      const searching = this.searchTerm !== '';
      const limit = searching ? filtered.length : this.sidebarLimit;
      const visible = filtered.slice(0, limit);

      this.sidebarListEl.innerHTML = visible
        .map((ws) => {
          return (
            '<li class="sidebar__ws-item' + (ws.id === this.activeWsId ? ' is-active' : '') + '"' +
              ' data-ws-id="' + ws.id + '" title="' + escapeHtml(ws.name) + '">' +
              '<i class="fa-solid fa-folder" aria-hidden="true"></i>' +
              '<span class="sidebar__ws-name">' + escapeHtml(ws.name) + '</span>' +
              '<button type="button" class="sidebar__ws-del" title="작업영역 삭제" aria-label="작업영역 삭제">' +
                '<i class="fa-solid fa-trash-can" aria-hidden="true"></i>' +
              '</button>' +
            '</li>'
          );
        })
        .join('');

      if (searching && filtered.length === 0) {
        const empty = document.createElement('li');
        empty.className = 'sidebar__ws-empty';
        empty.textContent = '검색 결과 없음';
        this.sidebarListEl.appendChild(empty);
      }

      if (filtered.length > limit) {
        const more = document.createElement('li');
        more.className = 'sidebar__ws-more';
        more.innerHTML =
          '<i class="fa-solid fa-plus" aria-hidden="true"></i>추가 로드 (남은 ' + (filtered.length - limit) + '개)';
        more.addEventListener('click', () => {
          const scrollTop = this.sidebarNavEl ? this.sidebarNavEl.scrollTop : 0;
          this.sidebarLimit += SIDEBAR_PAGE; // 20개씩 추가 표시
          this._renderSidebarList();
          if (this.sidebarNavEl) this.sidebarNavEl.scrollTop = scrollTop;
        });
        this.sidebarListEl.appendChild(more);
      }

      this.sidebarListEl.querySelectorAll('.sidebar__ws-item').forEach((el) => {
        el.addEventListener('click', () => this._openWorkspace(el.dataset.wsId));
        const delBtn = el.querySelector('.sidebar__ws-del');
        if (delBtn) {
          delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this._deleteWorkspace(el.dataset.wsId);
          });
        }
      });
    }

    /** 작업영역 목록 화면 렌더링 (최근 N개 + 더보기) */
    _renderListScreen() {
      const filtered = this._filtered();
      const searching = this.searchTerm !== '';
      const limit = searching ? filtered.length : this.gridLimit;
      const visible = filtered.slice(0, limit);

      this.listGridEl.innerHTML =
        '<div class="ws-table">' +
          '<div class="ws-table__head">' +
            '<span>작업영역</span>' +
            '<span class="ws-table__date-col">생성일</span>' +
            '<span class="ws-table__arrow-col" aria-hidden="true"></span>' +
            '<span class="ws-card__action-col" aria-hidden="true"></span>' +
          '</div>' +
          visible
            .map((ws) => {
              const d = new Date(ws.createdAt);
              const date = isNaN(d.getTime())
                ? '—'
                : d.toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' });
              return (
                '<div class="ws-card" role="button" tabindex="0" data-ws-id="' + ws.id + '">' +
                  '<span class="ws-card__name-col">' +
                    '<i class="fa-solid fa-folder ws-card__icon" aria-hidden="true"></i>' +
                    '<span class="ws-card__name">' + escapeHtml(ws.name) + '</span>' +
                  '</span>' +
                  '<span class="ws-card__date-col">' + date + '</span>' +
                  '<span class="ws-card__arrow-col" aria-hidden="true">' +
                    '<i class="fa-solid fa-chevron-right"></i>' +
                  '</span>' +
                  '<span class="ws-card__action-col">' +
                    '<button type="button" class="ws-card__rename" title="이름 변경" aria-label="이름 변경">' +
                      '<i class="fa-solid fa-pen" aria-hidden="true"></i>' +
                    '</button>' +
                    '<button type="button" class="ws-card__delete" title="작업영역 삭제" aria-label="작업영역 삭제">' +
                      '<i class="fa-solid fa-trash-can" aria-hidden="true"></i>' +
                    '</button>' +
                  '</span>' +
                '</div>'
              );
            })
            .join('') +
        '</div>';

      if (filtered.length > limit) {
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'ws-more';
        more.innerHTML =
          '<i class="fa-solid fa-plus" aria-hidden="true"></i>추가 로드 (남은 ' + (filtered.length - limit) + '개)';
        more.addEventListener('click', () => {
          const scroller = this.listGridEl.closest('.ws-list');
          const scrollTop = scroller ? scroller.scrollTop : 0;
          this.gridLimit += GRID_PAGE; // 20개씩 추가 표시
          this._renderListScreen();
          if (scroller) scroller.scrollTop = scrollTop;
        });
        this.listGridEl.appendChild(more);
      }

      this.listGridEl.querySelectorAll('.ws-card').forEach((el) => {
        const wsId = el.dataset.wsId;
        el.addEventListener('click', () => this._openWorkspace(wsId));
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            this._openWorkspace(wsId);
          }
        });
        const renameBtn = el.querySelector('.ws-card__rename');
        if (renameBtn) {
          renameBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this._openRenameModal(wsId);
          });
        }
        const delBtn = el.querySelector('.ws-card__delete');
        if (delBtn) {
          delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this._deleteWorkspace(wsId);
          });
        }
      });

      const empty = filtered.length === 0;
      this.listEmptyEl.hidden = !empty;
      this.listGridEl.hidden = empty;
      if (empty) {
        this.listEmptyEl.innerHTML = searching
          ? '검색 결과가 없습니다.'
          : '작업영역이 없습니다.<br>[새 작업영역] 버튼으로 첫 작업영역을 만들어보세요.';
      }
    }

    /* ---------- 생성 ---------- */

    /** 생성 모달 열기 */
    _openModal() {
      this._modalMode = 'create';
      this._renameWsId = null;
      this.modalTitleEl.textContent = '새 작업영역';
      this.modalCreateBtn.textContent = '생성';
      this.modalNameEl.value = '';
      this.modalEl.hidden = false;
      setTimeout(() => this.modalNameEl.focus(), 0);
    }

    /** 이름 변경 모달 열기 (현재 이름을 채워서 표시) */
    _openRenameModal(wsId) {
      const ws = this.workspaces.find((w) => w.id === wsId);
      if (!ws) return;
      this._modalMode = 'rename';
      this._renameWsId = wsId;
      this.modalTitleEl.textContent = '작업영역 이름 변경';
      this.modalCreateBtn.textContent = '저장';
      this.modalNameEl.value = ws.name;
      this.modalEl.hidden = false;
      setTimeout(() => {
        this.modalNameEl.focus();
        this.modalNameEl.select();
      }, 0);
    }

    _closeModal() {
      this.modalEl.hidden = true;
    }

    /** 모달 확정 — 모드에 따라 생성 또는 이름 변경 */
    _submitModal() {
      const name = this.modalNameEl.value.trim();
      if (!name) return;
      if (this._modalMode === 'rename') this._renameWorkspace(this._renameWsId, name);
      else this._createWorkspace(name);
    }

    _createWorkspace(name) {
      const ws = { id: 'ws-' + Date.now(), name, createdAt: new Date().toISOString() };
      this.workspaces.push(ws);
      this._save();
      this._closeModal();
      this._renderSidebarList();
      this._renderListScreen();
      this._openWorkspace(ws.id);
    }

    /** 작업영역 이름 변경 (열려 있으면 헤더 제목·R2 저장 폴더명도 새 이름으로 갱신) */
    _renameWorkspace(wsId, name) {
      const ws = this.workspaces.find((w) => w.id === wsId);
      if (!ws) return;
      ws.name = name;
      this._save();
      this._closeModal();
      this._renderSidebarList();
      this._renderListScreen();

      if (this.activeWsId === wsId) {
        this.makerTitleEl.textContent = name;
        const maker = this.makerInstances.get(wsId);
        if (maker) maker.workspaceName = name;
      }
    }

    /* ---------- 삭제 ---------- */

    /** 작업영역 삭제 (첨부 이미지·상태 제거 · R2 생성 이미지는 유지) */
    async _deleteWorkspace(wsId) {
      const ws = this.workspaces.find((w) => w.id === wsId);
      if (!ws) return;

      const info = await window.App.AttachmentCleanup.summaryOfWorkspace(wsId);
      const ok = await window.App.ConfirmModal.confirm({
        title: '작업영역 삭제',
        message: '"' + ws.name + '" 작업영역을 삭제할까요?',
        summary: [
          { label: '첨부 이미지', value: info.count + '개' },
          { label: '회수 용량', value: (info.bytes / 1048576).toFixed(1) + ' MB' }
        ],
        note: '· 입력값·설정·생성 이미지 목록이 함께 삭제됩니다.\n'
          + '· AI 생성 이미지(R2)·프롬프트·에셋은 삭제되지 않습니다.\n'
          + '· 삭제 후 되돌릴 수 없습니다.',
        confirmText: '삭제',
        cancelText: '취소',
        tone: 'danger'
      });
      if (!ok) return;

      // 열려 있던 작업영역이면 먼저 화면 정리 (hide/destroy가 상태를 저장하므로 삭제 전에 실행)
      if (this.activeWsId === wsId) this._leaveMaker();
      const maker = this.makerInstances.get(wsId);
      if (maker) {
        maker.destroy();
        this.makerInstances.delete(wsId);
      }

      // 첨부 이미지 파일 + 작업영역 상태 삭제
      await window.App.AttachmentCleanup.removeWorkspaceAttachments(wsId);
      await window.App.Storage.stateDelete(STATE_KEY_PREFIX + wsId);

      this.workspaces = this.workspaces.filter((w) => w.id !== wsId);
      this._save();
      this._renderSidebarList();
      this._renderListScreen();
    }

    /* ---------- 진입 / 이탈 ---------- */

    _openWorkspace(wsId) {
      const ws = this.workspaces.find((w) => w.id === wsId);
      if (!ws) return;
      if (this.activeWsId === wsId) return; // 이미 열린 작업영역

      // 이전 작업영역 숨기기 (상태 저장 + 이벤트 해제, DOM 유지)
      if (this.activeMaker) this.activeMaker.hide();

      this.activeWsId = wsId;
      this._save();
      this._renderSidebarList();

      // 캐싱된 인스턴스 재사용 → 전환 시 재구축 없이 빠르게 표시
      let maker = this.makerInstances.get(wsId);
      if (!maker) {
        maker = new window.App.ImageMaker(this.makerMountEl, wsId, ws.name);
        this.makerInstances.set(wsId, maker);

        // 메모리 보호: 최근 N개만 캐시 유지 (가장 오래된 인스턴스 정리)
        if (this.makerInstances.size > 6) {
          const oldestId = this.makerInstances.keys().next().value;
          const oldest = this.makerInstances.get(oldestId);
          if (oldest && oldest !== maker) {
            this.makerInstances.delete(oldestId);
            oldest.destroy();
          }
        }
      }
      maker.show();
      this.activeMaker = maker;
      this.makerTitleEl.textContent = ws.name;
      window.App.showScreen('image-maker');
    }

    _leaveMaker() {
      if (this.activeMaker) {
        this.activeMaker.hide();
        this.activeMaker = null;
      }
      this.activeWsId = null;
      this._renderSidebarList();
      window.App.showScreen('workspaces');
    }

    /** 공개 API: 제작 화면 이탈 (사이드바 메뉴 클릭 등) */
    leaveWorkspace() {
      this._leaveMaker();
    }

    _save() {
      window.App.Storage.statePut(WS_KEY, this.workspaces);
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    window.App = window.App || {};
    window.App.WorkspaceManager = new WorkspaceManager();
  });
})();
