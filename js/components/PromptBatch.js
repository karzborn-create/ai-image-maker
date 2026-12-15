/* ============================================================
   AI Image Maker — PromptBatch 컴포넌트 ([프롬프트 대량요청] 화면)
   - 이미지 다중 첨부 → 이미지 1장당 1회 Replicate GPT 요청
   - 시스템/유저 프롬프트를 직접 수정해 요청
   - 결과(JSON의 prompt 단일 필드)를 썸네일과 함께 표시
   - 완료 항목은 R2의 prompts/pose-prompts.json에 누적 저장
   ============================================================ */
(function () {
  'use strict';

  const MODEL_SLUG = 'openai/gpt-5.6-sol';
  const SYSTEM_PROMPT_KEY = 'ai-image-maker-prompt-batch-system';
  const USER_PROMPT_KEY = 'ai-image-maker-prompt-batch-user';
  const SCHEMA_KEY = 'ai-image-maker-prompt-schema:openai/gpt-5.6-sol';
  const DEFAULT_SYSTEM_PROMPT = [
    'You are a fashion e-commerce photography director.',
    'Analyze the uploaded clothing photo and write one reusable English prompt that describes the camera framing/composition and the model pose.',
    'Return valid JSON only — no markdown, no commentary.',
    'Schema: {"prompt": string}',
    'Do not describe the garment itself.'
  ].join('\n');
  const DEFAULT_USER_PROMPT = [
    'Analyze the uploaded clothing photo.',
    'Return a single English prompt that combines the camera framing/composition and the model pose, so the same shot can be recreated for other clothing images.',
    'Return JSON only: {"prompt": "..."}'
  ].join('\n');

  const DEFAULT_CONCURRENCY = 10;
  const CONCURRENCY_KEY = 'ai-image-maker-prompt-concurrency';
  const CONCURRENCY_OPTIONS = [1, 2, 3, 5, 10];
  const MAX_EDGE = 1024;
  const JPEG_QUALITY = 0.85;
  const THUMB_EDGE = 160;
  const THUMB_QUALITY = 0.65;
  const MANAGE_PAGE_SIZE = 50;
  const STATUS_LABEL = { idle: '대기', running: '요청중', done: '완료', error: '실패' };

  function escapeHtml(str) {
    return String(str === null || str === undefined ? '' : str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function uid(prefix) {
    return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function formatDate(value) {
    if (!value) return '';
    const date = new Date(value);
    if (isNaN(date.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }

  class PromptBatch {
    constructor(mountEl) {
      this.mountEl = mountEl;
      this.items = [];
      this.running = false;
      this.stopRequested = false;
      this.batchId = null;
      this.currentView = 'batch';
      this.manageItems = [];
      this.manageKeyword = '';
      this.manageVisible = MANAGE_PAGE_SIZE;
      this.manageLoaded = false;
      this.editingId = null;
      this._manageSeq = 0;

      this.rootEl = document.createElement('div');
      this.rootEl.className = 'pb-root';
      this.rootEl.innerHTML = this._shellTemplate();
      this.mountEl.appendChild(this.rootEl);

      this.systemPromptEl = this.rootEl.querySelector('.pb-system-prompt');
      this.userPromptEl = this.rootEl.querySelector('.pb-user-prompt');
      this.schemaEl = this.rootEl.querySelector('.pb-schema');
      this.concurrencyEl = this.rootEl.querySelector('.pb-concurrency');
      this.dropEl = this.rootEl.querySelector('.pb-drop');
      this.fileInput = this.rootEl.querySelector('.pb-file-input');
      this.listEl = this.rootEl.querySelector('.pb-attachments');
      this.clearBtn = this.rootEl.querySelector('.pb-clear');
      this.attCountEl = this.rootEl.querySelector('.pb-att-count');
      this.startBtn = this.rootEl.querySelector('.pb-start');
      this.stopBtn = this.rootEl.querySelector('.pb-stop');
      this.statusEl = this.rootEl.querySelector('.pb-status');
      this.progressTextEl = this.rootEl.querySelector('.pb-progress__text');
      this.progressBarEl = this.rootEl.querySelector('.pb-progress__bar span');
      this.resultsCountEl = this.rootEl.querySelector('.pb-results__count');
      this.cardsEl = this.rootEl.querySelector('.pb-cards');
      this.emptyEl = this.rootEl.querySelector('.pb-results__empty');
      this.saveBtn = this.rootEl.querySelector('.pb-save');
      this.storeEl = this.rootEl.querySelector('.pb-store');

      // 저장된 프롬프트 관리 탭
      this.tabBtns = Array.from(this.rootEl.querySelectorAll('.pb-tab'));
      this.batchViewEl = this.rootEl.querySelector('.pb-body');
      this.manageViewEl = this.rootEl.querySelector('.pb-manage');
      this.manageSearchEl = this.rootEl.querySelector('.pb-manage-search');
      this.manageCountEl = this.rootEl.querySelector('.pb-manage__count');
      this.manageStatusEl = this.rootEl.querySelector('.pb-manage__status');
      this.manageReloadBtn = this.rootEl.querySelector('.pb-manage__reload');
      this.commonPromptEl = this.rootEl.querySelector('.pb-common__input');
      this.commonSaveBtn = this.rootEl.querySelector('.pb-common__save');
      this.commonStatusEl = this.rootEl.querySelector('.pb-common__status');
      this.manageListEl = this.rootEl.querySelector('.pb-manage__list');
      this.manageEmptyEl = this.rootEl.querySelector('.pb-manage__empty');
      this.manageMoreBtn = this.rootEl.querySelector('.pb-manage__more');
      this.editModalEl = this.rootEl.querySelector('.pb-edit-modal');
      this.editFileEl = this.rootEl.querySelector('.pb-edit-modal__file');
      this.editInputEl = this.rootEl.querySelector('.pb-edit-modal__input');
      this.editStatusEl = this.rootEl.querySelector('.pb-edit-modal__status');
      this.editSaveBtn = this.rootEl.querySelector('.pb-edit-modal__save');
      this.editCancelBtn = this.rootEl.querySelector('.pb-edit-modal__cancel');

      this.systemPromptEl.value =
        window.App.Storage.get(SYSTEM_PROMPT_KEY, DEFAULT_SYSTEM_PROMPT) || DEFAULT_SYSTEM_PROMPT;
      this.userPromptEl.value =
        window.App.Storage.get(USER_PROMPT_KEY, DEFAULT_USER_PROMPT) || DEFAULT_USER_PROMPT;

      const savedConcurrency = Number(window.App.Storage.get(CONCURRENCY_KEY, DEFAULT_CONCURRENCY));
      this.concurrencyEl.value = String(
        CONCURRENCY_OPTIONS.includes(savedConcurrency) ? savedConcurrency : DEFAULT_CONCURRENCY
      );

      this._renderSchema();

      this._bindEvents();
      this._renderAttachments();
      this._renderResults();
      this._updateProgress();
      this._updateControls();
    }

    _shellTemplate() {
      const concurrencyOptions = CONCURRENCY_OPTIONS.map(function (value) {
        return '<option value="' + value + '">' + value + '</option>';
      }).join('');

      return (
        '<header class="pb-header">' +
          '<div class="pb-title">' +
            '<i class="fa-solid fa-list-check" aria-hidden="true"></i>' +
            '<h1>프롬프트 대량요청</h1>' +
          '</div>' +
          '<div class="pb-progress">' +
            '<span class="pb-progress__text">0 / 0</span>' +
            '<div class="pb-progress__bar"><span></span></div>' +
          '</div>' +
        '</header>' +

        '<nav class="pb-tabs">' +
          '<button type="button" class="pb-tab is-active" data-view="batch">대량 요청</button>' +
          '<button type="button" class="pb-tab" data-view="manage">저장된 프롬프트</button>' +
        '</nav>' +

        '<div class="pb-body">' +
          '<aside class="pb-panel">' +
            '<section class="pb-section">' +
              '<h2 class="pb-section__title">GPT 설정</h2>' +
              '<div class="pb-model">' +
                '<span class="pb-model__name"><i class="fa-solid fa-robot" aria-hidden="true"></i> GPT-5.6 Sol</span>' +
                '<span class="pb-model__slug">openai/gpt-5.6-sol</span>' +
              '</div>' +
              '<label class="pb-field">' +
                '<span>동시 요청 수</span>' +
                '<select class="pb-concurrency">' + concurrencyOptions + '</select>' +
                '<small class="pb-field__desc">Replicate 한도: 예측 생성 600/분 · 조회 3000/분. 80% 안전 한도로 자동 제한되며, 429 발생 시 동시 요청 수를 낮추세요.</small>' +
              '</label>' +
              '<details class="pb-schema-box">' +
                '<summary>스키마 설정</summary>' +
                '<div class="pb-schema"></div>' +
              '</details>' +
              '<p class="pb-hint">Worker 주소 · Replicate API 키는 [이미지 제작] 화면의 <b>API 연결 설정</b> 값을 그대로 사용합니다.</p>' +
            '</section>' +

            '<section class="pb-section">' +
              '<div class="pb-section__head">' +
                '<h2 class="pb-section__title">이미지 첨부</h2>' +
                '<span class="pb-att-count">0장</span>' +
                '<button type="button" class="pb-clear">전체 삭제</button>' +
              '</div>' +
              '<div class="pb-drop" tabindex="0" role="button" aria-label="이미지 첨부">' +
                '<i class="fa-regular fa-images" aria-hidden="true"></i>' +
                '<p>이미지를 끌어다 놓거나 클릭해서 선택하세요<br><span>여러 장 동시 선택 가능</span></p>' +
                '<input type="file" class="pb-file-input" accept="image/*" multiple hidden>' +
              '</div>' +
              '<ul class="pb-attachments"></ul>' +
            '</section>' +

            '<section class="pb-section pb-section--grow">' +
              '<div class="pb-section__head">' +
                '<h2 class="pb-section__title">프롬프트</h2>' +
              '</div>' +
              '<label class="pb-field pb-field--prompt">' +
                '<span>시스템 프롬프트</span>' +
                '<textarea class="pb-instruction pb-system-prompt" spellcheck="false"></textarea>' +
              '</label>' +
              '<label class="pb-field pb-field--prompt">' +
                '<span>유저 프롬프트</span>' +
                '<textarea class="pb-instruction pb-user-prompt" spellcheck="false"></textarea>' +
              '</label>' +
            '</section>' +

            '<div class="pb-actions">' +
              '<button type="button" class="pb-start">' +
                '<i class="fa-solid fa-play" aria-hidden="true"></i> 요청 시작' +
              '</button>' +
              '<button type="button" class="pb-stop" disabled>중지</button>' +
            '</div>' +
            '<p class="pb-status" hidden></p>' +
          '</aside>' +

          '<section class="pb-results">' +
            '<header class="pb-results__head">' +
              '<h2>결과 <span class="pb-results__count">0</span></h2>' +
              '<div class="pb-results__actions">' +
                '<span class="pb-store">저장된 항목 -</span>' +
                '<button type="button" class="pb-save">' +
                  '<i class="fa-solid fa-cloud-arrow-up" aria-hidden="true"></i> JSON 저장' +
                '</button>' +
              '</div>' +
            '</header>' +
            '<p class="pb-results__empty">첨부한 이미지의 카메라 구도와 자세 프롬프트가 이곳에 표시됩니다.</p>' +
            '<ul class="pb-cards"></ul>' +
          '</section>' +
        '</div>' +

        '<section class="pb-manage" hidden>' +
          '<div class="pb-manage__toolbar">' +
            '<div class="pb-manage__search-box">' +
              '<i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>' +
              '<input type="text" class="pb-manage-search" placeholder="프롬프트 / 파일명 검색" aria-label="저장된 프롬프트 검색">' +
            '</div>' +
            '<span class="pb-manage__count">0개</span>' +
            '<button type="button" class="pb-manage__reload" title="R2 JSON 새로고침">' +
              '<i class="fa-solid fa-rotate" aria-hidden="true"></i> 새로고침' +
            '</button>' +
          '</div>' +
          '<p class="pb-manage__status" hidden></p>' +

          '<section class="pb-common">' +
            '<div class="pb-common__head">' +
              '<h2>공통 프롬프트</h2>' +
              '<span class="pb-common__status"></span>' +
            '</div>' +
            '<textarea class="pb-common__input" spellcheck="false" placeholder="랜덤 프롬프트 위에 항상 붙을 공통 프롬프트를 입력하세요."></textarea>' +
            '<div class="pb-common__actions">' +
              '<button type="button" class="pb-common__save">공통 프롬프트 저장</button>' +
            '</div>' +
          '</section>' +

          '<div class="pb-manage__list-wrap">' +
            '<p class="pb-manage__empty" hidden>저장된 프롬프트가 없습니다.</p>' +
            '<ul class="pb-manage__list"></ul>' +
            '<button type="button" class="pb-manage__more" hidden>더 보기</button>' +
          '</div>' +

          '<div class="pb-edit-modal" hidden>' +
            '<div class="pb-edit-modal__dialog" role="dialog" aria-modal="true" aria-label="프롬프트 수정">' +
              '<h2>프롬프트 수정</h2>' +
              '<p class="pb-edit-modal__file"></p>' +
              '<textarea class="pb-edit-modal__input" spellcheck="false"></textarea>' +
              '<p class="pb-edit-modal__status" hidden></p>' +
              '<div class="pb-edit-modal__actions">' +
                '<button type="button" class="pb-edit-modal__cancel">취소</button>' +
                '<button type="button" class="pb-edit-modal__save">저장</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>'
      );
    }

    _bindEvents() {
      this.dropEl.addEventListener('click', () => {
        if (!this.running) this.fileInput.click();
      });
      this.dropEl.addEventListener('keydown', (event) => {
        if ((event.key === 'Enter' || event.key === ' ') && !this.running) {
          event.preventDefault();
          this.fileInput.click();
        }
      });
      this.fileInput.addEventListener('change', () => {
        this._addFiles(this.fileInput.files);
        this.fileInput.value = '';
      });

      ['dragenter', 'dragover'].forEach((type) => {
        this.dropEl.addEventListener(type, (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!this.running) this.dropEl.classList.add('is-over');
        });
      });
      ['dragleave', 'dragend'].forEach((type) => {
        this.dropEl.addEventListener(type, (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.dropEl.classList.remove('is-over');
        });
      });
      this.dropEl.addEventListener('drop', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.dropEl.classList.remove('is-over');
        if (this.running) return;
        if (event.dataTransfer && event.dataTransfer.files) this._addFiles(event.dataTransfer.files);
      });

      this.listEl.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-remove]');
        if (btn) this._removeItem(btn.dataset.remove);
      });

      this.cardsEl.addEventListener('click', (event) => {
        const copyBtn = event.target.closest('[data-copy]');
        if (copyBtn) {
          this._copy(copyBtn.dataset.copy);
          return;
        }
        const retryBtn = event.target.closest('[data-retry]');
        if (retryBtn) this._retry(retryBtn.dataset.retry);
      });

      this.clearBtn.addEventListener('click', () => this._clearAll());
      this.startBtn.addEventListener('click', () => this._start());
      this.stopBtn.addEventListener('click', () => this._stop());
      this.saveBtn.addEventListener('click', () => this._saveJson());
      this.schemaEl.addEventListener('change', () => this._saveSettings());
      this.concurrencyEl.addEventListener('change', () => this._saveSettings());
      this.systemPromptEl.addEventListener('change', () => this._saveSettings());
      this.userPromptEl.addEventListener('change', () => this._saveSettings());

      // 대량 요청 / 저장된 프롬프트 탭
      this.tabBtns.forEach((btn) => {
        btn.addEventListener('click', () => this._switchView(btn.dataset.view));
      });
      this.manageSearchEl.addEventListener('input', () => {
        this.manageKeyword = this.manageSearchEl.value;
        this.manageVisible = MANAGE_PAGE_SIZE;
        this._renderManageList();
      });
      this.manageReloadBtn.addEventListener('click', () => this._loadManage(true));
      this.commonSaveBtn.addEventListener('click', () => this._saveCommonPrompt());
      this.manageMoreBtn.addEventListener('click', () => {
        this.manageVisible += MANAGE_PAGE_SIZE;
        this._renderManageList();
      });
      this.manageListEl.addEventListener('click', (event) => {
        const editBtn = event.target.closest('[data-edit]');
        if (editBtn) {
          this._openEditModal(editBtn.dataset.edit);
          return;
        }
        const deleteBtn = event.target.closest('[data-delete]');
        if (deleteBtn) this._deleteItem(deleteBtn.dataset.delete);
      });
      this.editCancelBtn.addEventListener('click', () => this._closeEditModal());
      this.editSaveBtn.addEventListener('click', () => this._saveEdit());
      this.editModalEl.addEventListener('click', (event) => {
        if (event.target === this.editModalEl) this._closeEditModal();
      });
      document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && this.editModalEl && !this.editModalEl.hidden) {
          this._closeEditModal();
        }
      });
    }

    /** 화면 표시 (사이드바 메뉴 클릭 시 호출) */
    show() {
      window.App.showScreen('prompt-batch');
      this._updateControls();
      this._loadStoreInfo();
      if (this.currentView === 'manage') this._loadManage(false);
    }

    _saveSettings() {
      window.App.Storage.set(SYSTEM_PROMPT_KEY, this.systemPromptEl.value);
      window.App.Storage.set(USER_PROMPT_KEY, this.userPromptEl.value);
      window.App.Storage.set(CONCURRENCY_KEY, Number(this.concurrencyEl.value) || DEFAULT_CONCURRENCY);
      if (this.schemaEl) window.App.Storage.set(SCHEMA_KEY, this._collectSchema());
    }

    /* ---------- 모델 스키마 설정 ---------- */

    _renderSchema() {
      const model = window.App.PROMPT_SCHEMAS && window.App.PROMPT_SCHEMAS[MODEL_SLUG];
      if (!model || !this.schemaEl) return;

      const saved = window.App.Storage.get(SCHEMA_KEY, {}) || {};
      this.schemaEl.innerHTML = model.fields
        .map((field) => this._schemaFieldTemplate(field, saved[field.key]))
        .join('');
    }

    _schemaFieldTemplate(field, savedValue) {
      const value = savedValue === undefined || savedValue === null ? field.default : savedValue;
      const tip = field.description ? ' title="' + escapeHtml(field.description) + '"' : '';
      let control = '';

      if (field.type === 'select') {
        const options = (field.options || [])
          .map((option) => {
            return '<option value="' + escapeHtml(option) + '"' +
              (String(option) === String(value) ? ' selected' : '') + '>' +
              escapeHtml(option) + '</option>';
          })
          .join('');
        control = '<select data-key="' + escapeHtml(field.key) + '">' + options + '</select>';
      } else if (field.type === 'number') {
        control = '<input type="number" data-key="' + escapeHtml(field.key) + '" value="' + escapeHtml(value) + '"' +
          (field.min !== undefined ? ' min="' + field.min + '"' : '') +
          (field.max !== undefined ? ' max="' + field.max + '"' : '') +
          ' step="' + (field.step || 1) + '">';
      } else {
        control = '<input type="text" data-key="' + escapeHtml(field.key) + '" value="' + escapeHtml(value) + '">';
      }

      return (
        '<label class="pb-field pb-field--schema"' + tip + '>' +
          '<span>' + escapeHtml(field.label) + '</span>' +
          control +
          (field.description ? '<small class="pb-field__desc">' + escapeHtml(field.description) + '</small>' : '') +
        '</label>'
      );
    }

    _collectSchema() {
      const values = {};
      if (!this.schemaEl) return values;

      this.schemaEl.querySelectorAll('[data-key]').forEach((control) => {
        if (control.type === 'number') {
          values[control.dataset.key] = control.value === '' ? null : Number(control.value);
        } else {
          values[control.dataset.key] = control.value;
        }
      });
      return values;
    }

    /* ---------- 저장된 프롬프트 관리 ---------- */

    _switchView(view) {
      if (view !== 'batch' && view !== 'manage') return;

      this.currentView = view;
      this.tabBtns.forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.view === view);
      });
      this.batchViewEl.hidden = view !== 'batch';
      this.manageViewEl.hidden = view !== 'manage';
      this.rootEl.classList.toggle('is-manage', view === 'manage');

      if (view === 'manage') this._loadManage(false);
    }

    async _loadManage(force) {
      if (this._manageLoading) return;
      if (!force && this.manageLoaded) return;
      if (!window.App.PosePrompts) {
        this.commonStatusEl.textContent = '저장된 프롬프트 서비스를 사용할 수 없습니다.';
        this.commonStatusEl.classList.add('is-error');
        return;
      }

      this._manageLoading = true;
      this.manageLoaded = false;
      this.manageVisible = MANAGE_PAGE_SIZE;
      this.manageCountEl.textContent = '불러오는 중…';

      try {
        const res = force
          ? await window.App.PosePrompts.reload()
          : await window.App.PosePrompts.load();

        if (!res || !res.ok) {
          this.manageItems = [];
          this.commonPromptEl.value = '';
          this.commonStatusEl.textContent = (res && res.error) || 'JSON을 불러오지 못했습니다.';
          this.commonStatusEl.classList.add('is-error');
          this._renderManageList();
          return;
        }

        this.manageItems = Array.isArray(res.allItems) ? res.allItems : res.items || [];
        this.commonPromptEl.value = res.commonPrompt || '';
        this.commonStatusEl.textContent = '';
        this.commonStatusEl.classList.remove('is-error');
        this.manageLoaded = true;
        this._renderManageList();
        this._loadStoreInfo();
      } catch (err) {
        this.manageItems = [];
        this.commonStatusEl.textContent = 'JSON을 불러오지 못했습니다.';
        this.commonStatusEl.classList.add('is-error');
        this._renderManageList();
      } finally {
        this._manageLoading = false;
      }
    }

    _renderManageList() {
      const keyword = String(this.manageKeyword || '').trim().toLowerCase();
      const filtered = keyword
        ? this.manageItems.filter((item) => {
            const name = String(item.imageName || '').toLowerCase();
            const prompt = String(item.prompt || '').toLowerCase();
            return name.indexOf(keyword) !== -1 || prompt.indexOf(keyword) !== -1;
          })
        : this.manageItems;

      const visible = filtered.slice(0, this.manageVisible);
      this.manageCountEl.textContent =
        filtered.length + '개' + (filtered.length !== this.manageItems.length ? ' / ' + this.manageItems.length : '');

      this.manageEmptyEl.hidden = filtered.length !== 0;
      this.manageEmptyEl.textContent = this.manageItems.length
        ? '검색 결과가 없습니다.'
        : '저장된 프롬프트가 없습니다. [대량 요청]에서 작업 후 JSON을 저장하세요.';

      this.manageListEl.hidden = filtered.length === 0;
      this.manageListEl.innerHTML = visible.map((item) => this._manageItemTemplate(item)).join('');

      const remaining = filtered.length - visible.length;
      this.manageMoreBtn.hidden = remaining <= 0;
      this.manageMoreBtn.textContent = '더 보기 (' + remaining + ')';

      this._manageSeq += 1;
      this._loadManageThumbs(visible, this._manageSeq);
    }

    _manageItemTemplate(item) {
      const thumbKey = item.thumbKey || '';
      return (
        '<li class="pb-item" data-id="' + escapeHtml(item.id) + '">' +
          '<span class="pb-item__thumb" data-thumb-key="' + escapeHtml(thumbKey) + '">' +
            '<img class="pb-item__thumb-img" alt="" hidden>' +
            '<i class="fa-regular fa-image pb-item__thumb-ph" aria-hidden="true"></i>' +
          '</span>' +
          '<div class="pb-item__body">' +
            '<div class="pb-item__meta">' +
              '<strong class="pb-item__name">' + escapeHtml(item.imageName || '이미지') + '</strong>' +
              '<span class="pb-item__date">' + escapeHtml(formatDate(item.updatedAt || item.createdAt)) + '</span>' +
            '</div>' +
            '<p class="pb-item__prompt">' + escapeHtml(item.prompt || '(프롬프트 없음)') + '</p>' +
          '</div>' +
          '<div class="pb-item__actions">' +
            '<button type="button" data-edit="' + escapeHtml(item.id) + '" title="수정" aria-label="프롬프트 수정">' +
              '<i class="fa-solid fa-pen" aria-hidden="true"></i>' +
            '</button>' +
            '<button type="button" data-delete="' + escapeHtml(item.id) + '" class="is-danger" title="삭제" aria-label="프롬프트 삭제">' +
              '<i class="fa-solid fa-trash-can" aria-hidden="true"></i>' +
            '</button>' +
          '</div>' +
        '</li>'
      );
    }

    async _loadManageThumbs(items, seq) {
      if (!window.App.PosePrompts) return;
      const keys = items.map((item) => item.thumbKey).filter(Boolean);
      if (!keys.length) return;

      const urls = await window.App.PosePrompts.getThumbUrls(keys);
      if (seq !== this._manageSeq) return;

      this.manageListEl.querySelectorAll('.pb-item__thumb[data-thumb-key]').forEach((box) => {
        const url = urls[box.dataset.thumbKey];
        if (!url) return;

        const img = box.querySelector('.pb-item__thumb-img');
        const icon = box.querySelector('.pb-item__thumb-ph');
        if (img) {
          img.onload = () => {
            img.hidden = false;
            if (icon) icon.hidden = true;
          };
          img.onerror = () => {
            img.hidden = true;
            if (icon) icon.hidden = false;
          };
          img.src = url;
        }
      });
    }

    async _saveCommonPrompt() {
      if (!window.App.PosePrompts) return;

      this.commonSaveBtn.disabled = true;
      this.commonStatusEl.textContent = '저장 중…';
      this.commonStatusEl.classList.remove('is-error');

      const res = await window.App.PosePrompts.setCommonPrompt(this.commonPromptEl.value);

      if (res && res.ok) {
        this.commonStatusEl.textContent = '저장되었습니다.';
        this._loadStoreInfo();
      } else {
        this.commonStatusEl.textContent = '저장 실패 — ' + ((res && res.error) || '알 수 없는 오류');
        this.commonStatusEl.classList.add('is-error');
      }

      this.commonSaveBtn.disabled = false;
    }

    _setManageStatus(message, isError) {
      this.manageStatusEl.textContent = message || '';
      this.manageStatusEl.hidden = !message;
      this.manageStatusEl.classList.toggle('is-error', Boolean(isError));
    }

    _openEditModal(id) {
      const item = this.manageItems.find((it) => it.id === id);
      if (!item) return;

      this.editingId = id;
      this.editFileEl.textContent = item.imageName || '이미지';
      this.editInputEl.value = item.prompt || '';
      this.editStatusEl.hidden = true;
      this.editStatusEl.textContent = '';
      this.editStatusEl.classList.remove('is-error');
      this.editModalEl.hidden = false;
      this.editInputEl.focus();
    }

    _closeEditModal() {
      this.editModalEl.hidden = true;
      this.editingId = null;
      this.editSaveBtn.disabled = false;
    }

    async _saveEdit() {
      const item = this.manageItems.find((it) => it.id === this.editingId);
      if (!item || !window.App.PosePrompts) return;

      const prompt = this.editInputEl.value.trim();
      if (!prompt) {
        this.editStatusEl.textContent = '프롬프트 내용을 입력하세요.';
        this.editStatusEl.hidden = false;
        this.editStatusEl.classList.add('is-error');
        return;
      }

      this.editSaveBtn.disabled = true;
      this.editStatusEl.textContent = '저장 중…';
      this.editStatusEl.hidden = false;
      this.editStatusEl.classList.remove('is-error');

      const res = await window.App.PosePrompts.updateItem(item.id, prompt);
      if (res && res.ok) {
        item.prompt = prompt;
        item.updatedAt = (res.item && res.item.updatedAt) || new Date().toISOString();
        this._closeEditModal();
        this._renderManageList();
        this._loadStoreInfo();
        this._setManageStatus('프롬프트를 수정했습니다.', false);
      } else {
        this.editStatusEl.textContent = '저장 실패 — ' + ((res && res.error) || '알 수 없는 오류');
        this.editStatusEl.classList.add('is-error');
        this.editSaveBtn.disabled = false;
      }
    }

    async _deleteItem(id) {
      const item = this.manageItems.find((it) => it.id === id);
      if (!item || !window.App.PosePrompts) return;

      const message =
        '"' + (item.imageName || '이미지') + '" 항목을 삭제할까요?\nR2에 저장된 썸네일도 함께 삭제됩니다.';
      const confirmed = window.App.ConfirmModal
        ? await window.App.ConfirmModal.confirm({
            title: '프롬프트 삭제',
            message: message,
            confirmText: '삭제',
            cancelText: '취소',
            tone: 'danger'
          })
        : window.confirm(message);
      if (!confirmed) return;

      this._setManageStatus('삭제 중…', false);
      const res = await window.App.PosePrompts.deleteItems([id]);

      if (res && res.ok) {
        this.manageItems = this.manageItems.filter((it) => it.id !== id);
        if (this.editingId === id) this._closeEditModal();
        this._renderManageList();
        this._loadStoreInfo();
        this._setManageStatus(
          res.deleted ? '프롬프트를 삭제했습니다.' : '이미 삭제된 항목입니다.',
          false
        );
      } else {
        this._setManageStatus('삭제 실패 — ' + ((res && res.error) || '알 수 없는 오류'), true);
      }
    }

    /* ---------- 첨부 ---------- */

    _addFiles(fileList) {
      if (this.running) return;
      const files = Array.from(fileList || []).filter((file) => /^image\//.test(file.type));
      if (!files.length) {
        this._setStatus('이미지 파일만 첨부할 수 있습니다.', true);
        return;
      }

      files.forEach((file) => {
        this.items.push({
          id: uid('pp-'),
          file: file,
          url: URL.createObjectURL(file),
          status: 'idle',
          error: '',
          data: null
        });
      });

      this._setStatus(files.length + '장을 추가했습니다.', false);
      this._renderAttachments();
      this._renderResults();
      this._updateProgress();
      this._updateControls();
    }

    _removeItem(id) {
      if (this.running) return;
      const index = this.items.findIndex((item) => item.id === id);
      if (index < 0) return;

      URL.revokeObjectURL(this.items[index].url);
      this.items.splice(index, 1);
      this._renderAttachments();
      this._renderResults();
      this._updateProgress();
      this._updateControls();
    }

    _clearAll() {
      if (this.running) return;
      this.items.forEach((item) => URL.revokeObjectURL(item.url));
      this.items = [];
      this._renderAttachments();
      this._renderResults();
      this._updateProgress();
      this._updateControls();
      this._setStatus('첨부를 모두 삭제했습니다.', false);
    }

    _copy(id) {
      const item = this.items.find((it) => it.id === id);
      if (!item || !item.data) return;

      if (!navigator.clipboard || !navigator.clipboard.writeText) {
        this._setStatus('클립보드를 사용할 수 없습니다.', true);
        return;
      }

      navigator.clipboard
        .writeText(item.data.prompt)
        .then(() => this._setStatus('프롬프트를 복사했습니다.', false))
        .catch(() => this._setStatus('복사에 실패했습니다.', true));
    }

    /* ---------- 렌더링 ---------- */

    _attachmentTemplate(item) {
      return (
        '<li class="pb-att is-' + item.status + '" data-id="' + item.id + '">' +
          '<img class="pb-att__thumb" src="' + item.url + '" alt="">' +
          '<div class="pb-att__info">' +
            '<span class="pb-att__name" title="' + escapeHtml(item.file.name) + '">' + escapeHtml(item.file.name) + '</span>' +
            '<span class="pb-att__status">' + STATUS_LABEL[item.status] + '</span>' +
          '</div>' +
          '<button type="button" class="pb-att__remove" data-remove="' + item.id + '" title="삭제"' +
            (this.running ? ' disabled' : '') + '>' +
            '<i class="fa-solid fa-xmark" aria-hidden="true"></i>' +
          '</button>' +
        '</li>'
      );
    }

    _renderAttachments() {
      this.attCountEl.textContent = this.items.length + '장';
      this.listEl.innerHTML = this.items.map((item) => this._attachmentTemplate(item)).join('');
    }

    _cardTemplate(item) {
      const done = item.status === 'done' && item.data;
      let body = '';

      if (item.status === 'error') {
        body =
          '<p class="pb-card__error">' +
            '<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> ' +
            escapeHtml(item.error || '요청에 실패했습니다.') +
          '</p>' +
          '<button type="button" class="pb-card__retry" data-retry="' + item.id + '">' +
            '<i class="fa-solid fa-rotate-right" aria-hidden="true"></i> 재시도' +
          '</button>';
      } else if (done) {
        body =
          '<div class="pb-card__row pb-card__row--prompt">' +
            '<span class="pb-card__label">Prompt</span>' +
            '<p class="pb-card__text">' + escapeHtml(item.data.prompt) + '</p>' +
          '</div>';
      } else {
        body = '<p class="pb-card__wait">' +
          (item.status === 'running' ? 'GPT가 이미지를 분석하고 있습니다…' : '요청을 기다리는 중입니다.') +
          '</p>';
      }

      return (
        '<li class="pb-card is-' + item.status + '" data-id="' + item.id + '">' +
          '<div class="pb-card__top">' +
            '<img class="pb-card__thumb" src="' + item.url + '" alt="">' +
            '<div class="pb-card__meta">' +
              '<strong class="pb-card__name" title="' + escapeHtml(item.file.name) + '">' + escapeHtml(item.file.name) + '</strong>' +
              '<span class="pb-card__status">' +
                (item.status === 'running' ? '<i class="fa-solid fa-circle-notch fa-spin" aria-hidden="true"></i> ' : '') +
                STATUS_LABEL[item.status] +
              '</span>' +
            '</div>' +
            '<button type="button" class="pb-card__copy" data-copy="' + item.id + '" title="프롬프트 복사"' +
              (done ? '' : ' disabled') + '>' +
              '<i class="fa-regular fa-copy" aria-hidden="true"></i>' +
            '</button>' +
          '</div>' +
          '<div class="pb-card__body">' + body + '</div>' +
        '</li>'
      );
    }

    _renderResults() {
      this.emptyEl.hidden = this.items.length > 0;
      this.cardsEl.innerHTML = this.items.map((item) => this._cardTemplate(item)).join('');
    }

    /** 상태 변경 시 해당 카드/첨부 항목만 갱신 */
    _patchItem(id) {
      const item = this.items.find((it) => it.id === id);
      if (!item) return;

      const card = this.cardsEl.querySelector('.pb-card[data-id="' + id + '"]');
      if (card) card.outerHTML = this._cardTemplate(item);

      const att = this.listEl.querySelector('.pb-att[data-id="' + id + '"]');
      if (att) att.outerHTML = this._attachmentTemplate(item);
    }

    /* ---------- 진행률 · 버튼 ---------- */

    _updateProgress() {
      const total = this.items.length;
      const done = this.items.filter((item) => item.status === 'done').length;
      const running = this.items.filter((item) => item.status === 'running').length;

      this.progressTextEl.textContent = done + ' / ' + total + (running ? ' · ' + running + ' 진행중' : '');
      const pct = total ? Math.round((done / total) * 100) : 0;
      this.progressBarEl.style.width = pct + '%';
      this.resultsCountEl.textContent = done + '개';
    }

    _updateControls() {
      const hasItems = this.items.length > 0;
      const hasPending = this.items.some((item) => item.status !== 'done');
      const hasDone = this.items.some((item) => item.status === 'done');

      this.startBtn.disabled = this.running || !hasPending;
      this.stopBtn.disabled = !this.running;
      this.clearBtn.disabled = this.running || !hasItems;
      this.saveBtn.disabled = this.running || !hasDone;
      this.fileInput.disabled = this.running;
      this.dropEl.classList.toggle('is-disabled', this.running);
      if (this.concurrencyEl) this.concurrencyEl.disabled = this.running;
      if (this.schemaEl) {
        this.schemaEl.querySelectorAll('input, select').forEach((control) => {
          control.disabled = this.running;
        });
      }

      this.listEl.querySelectorAll('.pb-att__remove').forEach((btn) => {
        btn.disabled = this.running;
      });
    }

    _setStatus(message, isError) {
      this.statusEl.textContent = message || '';
      this.statusEl.hidden = !message;
      this.statusEl.classList.toggle('is-error', Boolean(isError));
    }

    /* ---------- 이미지 축소 ---------- */

    _readScaledDataUrl(file) {
      return this._createScaledDataUrl(file, MAX_EDGE, JPEG_QUALITY);
    }

    _makeThumbDataUrl(file) {
      return this._createScaledDataUrl(file, THUMB_EDGE, THUMB_QUALITY);
    }

    _createScaledDataUrl(file, maxEdge, quality) {
      return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();

        img.onload = () => {
          try {
            const maxSide = Math.max(img.naturalWidth, img.naturalHeight);
            const scale = maxSide > maxEdge ? maxEdge / maxSide : 1;
            const width = Math.max(1, Math.round(img.naturalWidth * scale));
            const height = Math.max(1, Math.round(img.naturalHeight * scale));

            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            canvas.getContext('2d').drawImage(img, 0, 0, width, height);
            resolve(canvas.toDataURL('image/jpeg', quality));
          } catch (err) {
            reject(new Error('이미지를 변환하지 못했습니다: ' + file.name));
          } finally {
            URL.revokeObjectURL(url);
          }
        };

        img.onerror = () => {
          URL.revokeObjectURL(url);
          reject(new Error('이미지를 읽지 못했습니다: ' + file.name));
        };

        img.src = url;
      });
    }

    /** R2 설정이 있을 때만 완료 항목의 160px 썸네일을 생성·업로드 */
    async _uploadMissingThumbs(doneItems) {
      const bridge = window.AppBridge;
      if (!bridge || !bridge.isElectron || typeof bridge.uploadPromptThumb !== 'function') return 0;

      let config = null;
      try {
        config = await bridge.getConfig();
      } catch (err) {
        config = null;
      }

      const r2 = config && config.r2;
      if (!r2 || !r2.accountId || !r2.bucket || !r2.accessKeyId || !r2.secretAccessKey) return 0;

      const pending = doneItems.filter((item) => item.data && !item.data.thumbKey);
      if (!pending.length) return 0;

      let cursor = 0;
      let uploaded = 0;
      const worker = async () => {
        while (cursor < pending.length) {
          const item = pending[cursor];
          cursor += 1;
          try {
            const dataUrl = await this._makeThumbDataUrl(item.file);
            const res = await bridge.uploadPromptThumb(item.id, dataUrl);
            if (res && res.ok && res.key) {
              item.data.thumbKey = res.key;
              uploaded += 1;
            }
          } catch (err) {
            // 썸네일 실패는 JSON 저장을 막지 않음
          }
        }
      };

      await Promise.all([worker(), worker(), worker()]);
      return uploaded;
    }

    /* ---------- 요청 실행 ---------- */

    async _processItem(item, systemPrompt, userPrompt, schema) {
      item.status = 'running';
      item.error = '';
      this._patchItem(item.id);
      this._updateProgress();

      try {
        const dataUri = await this._readScaledDataUrl(item.file);
        const result = await window.App.GptPrompt.request({
          imageDataUri: dataUri,
          systemPrompt: systemPrompt,
          userPrompt: userPrompt,
          model: MODEL_SLUG,
          schema: schema
        });

        item.status = 'done';
        item.data = {
          id: item.id,
          batchId: this.batchId || uid('pb-'),
          imageName: item.file.name,
          createdAt: new Date().toISOString(),
          model: MODEL_SLUG,
          prompt: result.prompt
        };
      } catch (err) {
        item.status = 'error';
        item.error = (err && err.message) || String(err);
      }

      this._patchItem(item.id);
      this._updateProgress();
    }

    async _start() {
      if (this.running) return;

      if (!this.items.length) {
        this._setStatus('이미지를 먼저 첨부하세요.', true);
        return;
      }

      const systemPrompt = this.systemPromptEl.value.trim();
      const userPrompt = this.userPromptEl.value.trim();
      if (!userPrompt) {
        this.userPromptEl.focus();
        this._setStatus('유저 프롬프트를 입력하세요.', true);
        return;
      }

      const schema = this._collectSchema();
      if (!window.App.GptPrompt || !window.App.GptPrompt.isConfigured()) {
        this._setStatus('API 연결 설정(Worker 주소/Replicate 키)이 없습니다. [이미지 제작] 화면에서 먼저 입력하세요.', true);
        return;
      }

      const queue = this.items.filter((item) => item.status !== 'done');
      if (!queue.length) {
        this._setStatus('모든 이미지의 프롬프트가 완료되었습니다. [JSON 저장]을 눌러주세요.', false);
        return;
      }

      this._saveSettings();
      this.running = true;
      this.stopRequested = false;
      this.batchId = uid('pb-');
      const concurrency = Math.min(10, Math.max(1, Number(this.concurrencyEl.value) || DEFAULT_CONCURRENCY));
      this._setStatus('요청을 시작합니다. (0 / ' + queue.length + ' · 동시 ' + concurrency + '개)', false);
      this._updateControls();

      let cursor = 0;
      const worker = async () => {
        while (!this.stopRequested) {
          const index = cursor;
          cursor += 1;
          if (index >= queue.length) return;
          await this._processItem(queue[index], systemPrompt, userPrompt, schema);
        }
      };

      const workers = [];
      const workerCount = Math.min(concurrency, queue.length);
      for (let i = 0; i < workerCount; i++) workers.push(worker());
      await Promise.all(workers);

      this.running = false;
      this._updateControls();

      const done = this.items.filter((item) => item.status === 'done').length;
      if (this.stopRequested) {
        this._setStatus('중지되었습니다. 완료 ' + done + ' / 전체 ' + this.items.length, false);
      } else {
        this._setStatus(
          '요청 완료 — ' + done + ' / ' + this.items.length + ' 완료. [JSON 저장]을 누르면 R2 JSON에 누적됩니다.',
          false
        );
      }
    }

    _stop() {
      if (!this.running) return;
      this.stopRequested = true;
      this._setStatus('중지 중… 진행 중인 요청이 끝나면 멈춥니다.', false);
    }

    async _retry(id) {
      if (this.running) return;

      const item = this.items.find((it) => it.id === id);
      if (!item) return;

      const systemPrompt = this.systemPromptEl.value.trim();
      const userPrompt = this.userPromptEl.value.trim();
      if (!userPrompt) {
        this.userPromptEl.focus();
        this._setStatus('유저 프롬프트를 입력하세요.', true);
        return;
      }

      const schema = this._collectSchema();
      if (!window.App.GptPrompt || !window.App.GptPrompt.isConfigured()) {
        this._setStatus('API 연결 설정(Worker 주소/Replicate 키)이 없습니다. [이미지 제작] 화면에서 먼저 입력하세요.', true);
        return;
      }

      this.running = true;
      this.stopRequested = false;
      this.batchId = uid('pb-');
      this._updateControls();
      this._setStatus('재시도 중 — ' + item.file.name, false);

      await this._processItem(item, systemPrompt, userPrompt, schema);

      this.running = false;
      this._updateControls();
      this._setStatus(
        item.status === 'done' ? '재시도 완료 — ' + item.file.name : '재시도 실패 — ' + (item.error || ''),
        item.status !== 'done'
      );
    }

    /* ---------- JSON 저장 ---------- */

    async _saveJson() {
      const doneItems = this.items.filter((item) => item.status === 'done' && item.data);
      if (!doneItems.length) {
        this._setStatus('저장할 완료 항목이 없습니다.', true);
        return;
      }

      const bridge = window.AppBridge;
      if (!bridge || !bridge.isElectron || typeof bridge.appendPromptJson !== 'function') {
        this._setStatus('JSON 저장은 Electron 앱에서만 사용할 수 있습니다.', true);
        return;
      }

      this._saveSettings();
      this.saveBtn.disabled = true;
      this._setStatus('썸네일 준비 중…', false);

      try {
        const uploaded = await this._uploadMissingThumbs(doneItems);
        this._setStatus('JSON 저장 중…', false);

        const res = await bridge.appendPromptJson(doneItems.map((item) => item.data));
        if (res && res.ok) {
          const where = res.source === 'r2' ? 'R2' : '로컬';
          if (window.App.PosePrompts) window.App.PosePrompts.invalidate();
          this.manageLoaded = false;
          this._setStatus(
            '저장 완료 — ' + where + ' ' + res.key + ' · 추가 ' + res.added + '개 / 총 ' + res.total + '개' +
              (uploaded ? ' · 썸네일 ' + uploaded + '개' : ''),
            false
          );
          this._loadStoreInfo();
        } else {
          this._setStatus('저장 실패 — ' + ((res && res.error) || '알 수 없는 오류'), true);
        }
      } catch (err) {
        this._setStatus('저장 실패 — ' + ((err && err.message) || String(err)), true);
      }

      this._updateControls();
    }

    async _loadStoreInfo() {
      const bridge = window.AppBridge;
      if (!bridge || !bridge.isElectron || typeof bridge.loadPromptJson !== 'function') {
        this.storeEl.textContent = '저장: Electron 앱에서 사용 가능';
        return;
      }

      try {
        const res = await bridge.loadPromptJson();
        if (res && res.ok && res.data && Array.isArray(res.data.items)) {
          const where = res.source === 'r2' ? 'R2' : '로컬';
          this.storeEl.textContent = where + ' 저장됨 ' + res.data.items.length + '개';
        } else {
          this.storeEl.textContent = '저장소 확인 실패';
        }
      } catch (err) {
        this.storeEl.textContent = '저장소 확인 실패';
      }
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    window.App = window.App || {};
    const mount = document.getElementById('pb-mount');
    if (mount) window.App.PromptBatch = new PromptBatch(mount);
  });
})();
