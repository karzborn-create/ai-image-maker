/* ============================================================
   AI Image Maker — PromptManage 컴포넌트 ([프롬프트 관리] 화면)
   - 폴더 단위로 자주 쓰는 프롬프트를 관리하는 화면
   - 폴더 생성 · 폴더 상세(4:6 분할) · 프롬프트 생성 모달 · 카드 선택 미리보기
   - 썸네일 Blob은 IndexedDB(files)에, 메타데이터는 localStorage에 저장
   ============================================================ */
(function () {
  'use strict';

  const FOLDERS_KEY = 'ai-image-maker-prompt-folders';
  const DEFAULT_NAME = '새 폴더';

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function thumbKey(folderId, promptId) {
    return 'prompt-thumb:' + folderId + ':' + promptId;
  }

  class PromptManage {
    constructor(mountEl) {
      this.mountEl = mountEl;
      this.folders = window.App.Storage.get(FOLDERS_KEY, []);
      this.currentFolderId = null;
      this.selectedPromptId = null;
      this.pendingThumb = null;
      this.previewUrl = null;
      this.editingPromptId = null;
      this.modalThumbUrl = null;

      this.rootEl = document.createElement('div');
      this.rootEl.className = 'pm-root';
      this.rootEl.innerHTML = this._shellTemplate();
      this.mountEl.appendChild(this.rootEl);

      // 목록 뷰
      this.listViewEl = this.rootEl.querySelector('.pm-list-view');
      this.listEl = this.listViewEl.querySelector('.pm-list');
      this.emptyEl = this.listViewEl.querySelector('.pm-empty');
      this.createBtn = this.listViewEl.querySelector('.pm-create');

      // 상세 뷰
      this.detailViewEl = this.rootEl.querySelector('.pm-detail-view');
      this.backBtn = this.detailViewEl.querySelector('.pm-back');
      this.folderTitleEl = this.detailViewEl.querySelector('.pm-detail-title');
      this.createPromptBtn = this.detailViewEl.querySelector('.pm-create-prompt');
      this.promptListEl = this.detailViewEl.querySelector('.pm-prompts');
      this.promptEmptyEl = this.detailViewEl.querySelector('.pm-prompts-empty');
      this.previewEl = this.detailViewEl.querySelector('.pm-preview');
      this.previewPlaceholderEl = this.previewEl.querySelector('.pm-preview__placeholder');
      this.previewContentEl = this.previewEl.querySelector('.pm-preview__content');
      this.previewImgEl = this.previewContentEl.querySelector('.pm-preview__img');
      this.previewTitleEl = this.previewContentEl.querySelector('.pm-preview__title');
      this.previewTextEl = this.previewContentEl.querySelector('.pm-preview__text');

      // 프롬프트 생성 모달
      this.modalEl = this.rootEl.querySelector('.pm-modal');
      this.modalTitleEl = this.modalEl.querySelector('.pm-modal__dialog h2');
      this.thumbInput = this.modalEl.querySelector('.pm-modal__thumb-input');
      this.thumbSelectBtn = this.modalEl.querySelector('.pm-modal__thumb-select');
      this.thumbEmptyEl = this.modalEl.querySelector('.pm-modal__thumb-empty');
      this.thumbPreviewEl = this.modalEl.querySelector('.pm-modal__thumb-img');
      this.titleInput = this.modalEl.querySelector('.pm-modal__title');
      this.promptInput = this.modalEl.querySelector('.pm-modal__prompt');
      this.saveBtn = this.modalEl.querySelector('.pm-modal__save');
      this.cancelBtn = this.modalEl.querySelector('.pm-modal__cancel');

      this._bindEvents();
      this._render();
    }

    _shellTemplate() {
      return (
        // 목록 뷰
        '<div class="pm-list-view">' +
          '<header class="pm-header">' +
            '<h2 class="pm-title"><i class="fa-solid fa-folder-tree"></i> 프롬프트 관리</h2>' +
            '<button type="button" class="pm-create" title="새 폴더 만들기">' +
              '<i class="fa-solid fa-plus" aria-hidden="true"></i> 폴더 생성' +
            '</button>' +
          '</header>' +
          '<p class="pm-empty" hidden>아직 폴더가 없습니다.<br>폴더 생성 버튼으로 자주 쓰는 프롬프트를 정리해보세요.</p>' +
          '<ul class="pm-list" hidden></ul>' +
        '</div>' +

        // 상세 뷰
        '<div class="pm-detail-view" hidden>' +
          '<header class="pm-detail-header">' +
            '<button type="button" class="pm-back" title="폴더 목록으로">' +
              '<i class="fa-solid fa-chevron-left" aria-hidden="true"></i> 뒤로' +
            '</button>' +
            '<h2 class="pm-detail-title"></h2>' +
            '<button type="button" class="pm-create-prompt" title="새 프롬프트 만들기">' +
              '<i class="fa-solid fa-plus" aria-hidden="true"></i> 프롬프트 생성' +
            '</button>' +
          '</header>' +
          '<div class="pm-detail">' +
            '<div class="pm-preview">' +
              '<p class="pm-preview__placeholder">오른쪽에서 프롬프트 카드를 선택하면<br>썸네일과 프롬프트가 여기에 표시됩니다.</p>' +
              '<div class="pm-preview__content" hidden>' +
                '<img class="pm-preview__img" alt="썸네일">' +
                '<h3 class="pm-preview__title"></h3>' +
                '<p class="pm-preview__text"></p>' +
              '</div>' +
            '</div>' +
            '<div class="pm-prompts-wrap">' +
              '<p class="pm-prompts-empty" hidden>아직 프롬프트가 없습니다.<br>프롬프트 생성 버튼으로 첫 프롬프트를 만들어보세요.</p>' +
              '<ul class="pm-prompts" hidden></ul>' +
            '</div>' +
          '</div>' +
        '</div>' +

        // 프롬프트 생성 모달
        '<div class="pm-modal" hidden>' +
          '<div class="pm-modal__dialog" role="dialog" aria-modal="true" aria-label="프롬프트 생성">' +
            '<h2 id="pm-modal-title">프롬프트 생성</h2>' +
            '<div class="pm-modal__body">' +
              '<div class="pm-modal__thumb">' +
                '<div class="pm-modal__thumb-box">' +
                  '<div class="pm-modal__thumb-empty">' +
                    '<i class="fa-regular fa-image" aria-hidden="true"></i>' +
                    '<span>썸네일 이미지 (3:4 · 선택)</span>' +
                  '</div>' +
                  '<img class="pm-modal__thumb-img" alt="썸네일 미리보기" hidden>' +
                '</div>' +
                '<input type="file" class="pm-modal__thumb-input" accept="image/*" hidden>' +
              '</div>' +
              '<div class="pm-modal__fields">' +
                '<input type="text" class="pm-modal__title" placeholder="프롬프트명" maxlength="30">' +
                '<textarea class="pm-modal__prompt" placeholder="프롬프트 내용을 입력하세요"></textarea>' +
              '</div>' +
            '</div>' +
            '<div class="pm-modal__footer">' +
              '<button type="button" class="pm-modal__thumb-select">' +
                '<i class="fa-solid fa-upload" aria-hidden="true"></i> 이미지 선택' +
              '</button>' +
              '<div class="pm-modal__actions">' +
                '<button type="button" class="pm-modal__cancel">취소</button>' +
                '<button type="button" class="pm-modal__save">저장</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }

    _bindEvents() {
      // 목록 뷰
      this.createBtn.addEventListener('click', () => this.createFolder());
      this.listEl.addEventListener('click', (event) => {
        const card = event.target.closest('.pm-folder');
        if (!card || card.classList.contains('is-editing')) return;
        this._openFolder(card.dataset.folderId);
      });

      // 상세 뷰
      this.backBtn.addEventListener('click', () => this._closeFolder());
      this.createPromptBtn.addEventListener('click', () => this._openModal());
      this.promptListEl.addEventListener('click', (event) => {
        const card = event.target.closest('.pm-prompt-card');
        if (!card) return;
        const promptId = card.dataset.promptId;
        if (event.target.closest('.pm-prompt-card__edit')) {
          this._openModal(promptId);
        } else if (event.target.closest('.pm-prompt-card__delete')) {
          this._deletePrompt(promptId);
        } else {
          this._showPrompt(promptId);
        }
      });

      // 프롬프트 생성 모달
      this.modalEl.addEventListener('click', (event) => {
        if (event.target === this.modalEl) this._closeModal();
      });
      this.thumbSelectBtn.addEventListener('click', () => this.thumbInput.click());
      this.thumbInput.addEventListener('change', (event) => this._handleThumbSelect(event));
      this.cancelBtn.addEventListener('click', () => this._closeModal());
      this.saveBtn.addEventListener('click', () => this._handleSave());
    }

    /** 화면 표시 (사이드바 메뉴 클릭 시 호출) */
    show() {
      window.App.showScreen('prompt-manage');
      this._render();
    }

    /** 빈 폴더 생성 후 인라인 이름 편집 시작 */
    createFolder() {
      const folder = { id: uid(), name: '' };
      this.folders.unshift(folder);
      this._save();
      this._render();
      this._startInlineEdit(folder.id);
    }

    /** 폴더 이름 인라인 편집 (Enter/blur 확정, Esc 취소) */
    _startInlineEdit(folderId) {
      const card = this.listEl.querySelector('.pm-folder[data-folder-id="' + folderId + '"]');
      if (!card) return;

      const nameEl = card.querySelector('.pm-folder__name');
      const input = card.querySelector('.pm-folder__input');
      card.classList.add('is-editing');
      nameEl.hidden = true;
      input.hidden = false;
      input.value = '';
      input.focus();

      // 한 번만 확정 처리 (Escape → blur 순서 충돌 방지)
      const finish = () => {
        if (input.dataset.done) return;
        input.dataset.done = '1';
        if (input.dataset.cancelled) {
          this._cancelEdit(folderId);
        } else {
          this._confirmEdit(folderId, input);
        }
      };

      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          finish();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          input.dataset.cancelled = '1';
          input.blur();
        }
      });
      input.addEventListener('blur', finish);
    }

    /** 이름 확정 (빈 이름이면 기본 이름) */
    _confirmEdit(folderId, input) {
      const folder = this.folders.find((f) => f.id === folderId);
      if (!folder) return;
      folder.name = input.value.trim() || DEFAULT_NAME;
      this._save();
      this._render();
    }

    /** 이름 확정 전 취소 — 이름 없는 새 폴더는 제거 */
    _cancelEdit(folderId) {
      const index = this.folders.findIndex((f) => f.id === folderId);
      if (index === -1) return;
      if (!this.folders[index].name) this.folders.splice(index, 1);
      this._save();
      this._render();
    }

    _save() {
      window.App.Storage.set(FOLDERS_KEY, this.folders);
    }

    _render() {
      const isEmpty = this.folders.length === 0;
      this.emptyEl.hidden = !isEmpty;
      this.listEl.hidden = isEmpty;
      this.listEl.innerHTML = this.folders
        .map((folder) => this._folderTemplate(folder))
        .join('');
    }

    _folderTemplate(folder) {
      return (
        '<li class="pm-folder" data-folder-id="' + folder.id + '">' +
          '<i class="fa-solid fa-folder pm-folder__icon" aria-hidden="true"></i>' +
          '<span class="pm-folder__name">' + escapeHtml(folder.name || DEFAULT_NAME) + '</span>' +
          '<input type="text" class="pm-folder__input" placeholder="폴더 이름" maxlength="30" hidden>' +
        '</li>'
      );
    }

    // ---------- 폴더 상세 뷰 ----------

    _openFolder(folderId) {
      this.currentFolderId = folderId;
      this.selectedPromptId = null;
      this.listViewEl.hidden = true;
      this.detailViewEl.hidden = false;
      this._renderDetail();
    }

    _closeFolder() {
      this.currentFolderId = null;
      this.selectedPromptId = null;
      this.detailViewEl.hidden = true;
      this.listViewEl.hidden = false;
      this._render();
    }

    _renderDetail() {
      const folder = this.folders.find((f) => f.id === this.currentFolderId);
      if (!folder) return;
      this.folderTitleEl.textContent = folder.name;

      const prompts = folder.prompts || [];
      this.promptEmptyEl.hidden = prompts.length > 0;
      this.promptListEl.hidden = prompts.length === 0;

      this._revokeCardThumbUrls();
      this.promptListEl.innerHTML = prompts.map((p) => this._promptCardTemplate(p)).join('');
      this._loadCardThumbs(prompts);

      const selected = prompts.find((p) => p.id === this.selectedPromptId);
      if (selected) {
        this._showPrompt(selected.id);
      } else {
        this.previewPlaceholderEl.hidden = false;
        this.previewContentEl.hidden = true;
        this._revokePreviewUrl();
      }
    }

    _promptCardTemplate(prompt) {
      const thumbHtml = prompt.thumbKey
        ? '<span class="pm-prompt-card__thumb-ph" data-thumb-key="' + prompt.thumbKey + '"></span>'
        : '<span class="pm-prompt-card__thumb-none">공용</span>';
      return (
        '<li class="pm-prompt-card" data-prompt-id="' + prompt.id + '">' +
          '<div class="pm-prompt-card__thumb">' +
            thumbHtml +
            '<div class="pm-prompt-card__actions">' +
              '<button type="button" class="pm-prompt-card__btn pm-prompt-card__edit" title="수정">' +
                '<i class="fa-solid fa-pen" aria-hidden="true"></i>' +
              '</button>' +
              '<button type="button" class="pm-prompt-card__btn pm-prompt-card__delete" title="삭제">' +
                '<i class="fa-solid fa-trash-can" aria-hidden="true"></i>' +
              '</button>' +
            '</div>' +
          '</div>' +
          '<span class="pm-prompt-card__title">' + escapeHtml(prompt.title) + '</span>' +
        '</li>'
      );
    }

    _revokeCardThumbUrls() {
      this.promptListEl.querySelectorAll('.pm-prompt-card__thumb-ph').forEach((ph) => {
        if (ph.dataset.url) {
          URL.revokeObjectURL(ph.dataset.url);
          delete ph.dataset.url;
        }
      });
    }

    _loadCardThumbs(prompts) {
      prompts.forEach((prompt) => {
        if (!prompt.thumbKey) return;
        window.App.Storage.idbGet(prompt.thumbKey).then((blob) => {
          if (!blob) return;
          const ph = this.promptListEl.querySelector(
            '.pm-prompt-card__thumb-ph[data-thumb-key="' + prompt.thumbKey + '"]'
          );
          if (!ph || ph.dataset.url) return;
          ph.dataset.url = URL.createObjectURL(blob);
          ph.style.backgroundImage = 'url("' + ph.dataset.url + '")';
        });
      });
    }

    _showPrompt(promptId) {
      const folder = this.folders.find((f) => f.id === this.currentFolderId);
      if (!folder) return;
      const prompt = (folder.prompts || []).find((p) => p.id === promptId);
      if (!prompt) return;

      this.selectedPromptId = promptId;
      this.previewPlaceholderEl.hidden = true;
      this.previewContentEl.hidden = false;
      this.previewTitleEl.textContent = prompt.title;
      this.previewTextEl.textContent = prompt.prompt;

      this._revokePreviewUrl();
      if (prompt.thumbKey) {
        this.previewImgEl.hidden = false;
        window.App.Storage.idbGet(prompt.thumbKey).then((blob) => {
          if (!blob) {
            this.previewImgEl.hidden = true;
            return;
          }
          this.previewUrl = URL.createObjectURL(blob);
          this.previewImgEl.src = this.previewUrl;
        });
      } else {
        this.previewImgEl.hidden = true;
      }

      this.promptListEl.querySelectorAll('.pm-prompt-card').forEach((card) => {
        card.classList.toggle('is-active', card.dataset.promptId === promptId);
      });
    }

    _revokePreviewUrl() {
      if (this.previewUrl) {
        URL.revokeObjectURL(this.previewUrl);
        this.previewUrl = null;
      }
      this.previewImgEl.removeAttribute('src');
    }

    // ---------- 프롬프트 생성 모달 ----------

    _openModal(promptId) {
      this.editingPromptId = promptId || null;
      this.pendingThumb = null;
      this.thumbInput.value = '';
      this.thumbEmptyEl.hidden = false;
      this.thumbPreviewEl.hidden = true;
      this.thumbPreviewEl.removeAttribute('src');

      const folder = this.folders.find((f) => f.id === this.currentFolderId);
      const editing = this.editingPromptId && folder
        ? (folder.prompts || []).find((p) => p.id === this.editingPromptId)
        : null;

      if (editing) {
        this.modalTitleEl.textContent = '프롬프트 수정';
        this.titleInput.value = editing.title;
        this.promptInput.value = editing.prompt;
        this._loadModalThumb(editing.thumbKey);
      } else {
        this.modalTitleEl.textContent = '프롬프트 생성';
        this.titleInput.value = '';
        this.promptInput.value = '';
      }

      this.modalEl.hidden = false;
      this.titleInput.focus();
    }

    _loadModalThumb(key) {
      if (!key) return;
      window.App.Storage.idbGet(key).then((blob) => {
        if (!blob) return;
        this.thumbEmptyEl.hidden = true;
        this.modalThumbUrl = URL.createObjectURL(blob);
        this.thumbPreviewEl.src = this.modalThumbUrl;
        this.thumbPreviewEl.hidden = false;
      });
    }

    _closeModal() {
      this.editingPromptId = null;
      if (this.modalThumbUrl) {
        URL.revokeObjectURL(this.modalThumbUrl);
        this.modalThumbUrl = null;
      }
      this.modalEl.hidden = true;
    }

    _handleThumbSelect(event) {
      const file = event.target.files && event.target.files[0];
      if (!file || !file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = () => {
        this.pendingThumb = { blob: file, dataUrl: reader.result };
        this.thumbEmptyEl.hidden = true;
        this.thumbPreviewEl.src = reader.result;
        this.thumbPreviewEl.hidden = false;
      };
      reader.readAsDataURL(file);
    }

    async _handleSave() {
      const folder = this.folders.find((f) => f.id === this.currentFolderId);
      if (!folder) return;

      const title = this.titleInput.value.trim();
      const prompt = this.promptInput.value.trim();
      if (!title) { this.titleInput.focus(); return; }
      if (!prompt) { this.promptInput.focus(); return; }

      const editing = this.editingPromptId
        ? (folder.prompts || []).find((p) => p.id === this.editingPromptId)
        : null;

      if (editing) {
        // 수정 모드 — 기존 프롬프트 데이터 갱신
        editing.title = title;
        editing.prompt = prompt;
        if (this.pendingThumb) {
          if (!editing.thumbKey) editing.thumbKey = thumbKey(folder.id, editing.id);
          await window.App.Storage.idbPut(editing.thumbKey, this.pendingThumb.blob);
        }
        this._save();
        this._closeModal();
        this._renderDetail();
        this._showPrompt(editing.id);
        return;
      }

      // 생성 모드
      const promptId = uid();
      const newPrompt = {
        id: promptId,
        title: title,
        prompt: prompt,
        thumbKey: this.pendingThumb ? thumbKey(folder.id, promptId) : null
      };
      folder.prompts = folder.prompts || [];
      folder.prompts.push(newPrompt);

      if (this.pendingThumb) {
        await window.App.Storage.idbPut(newPrompt.thumbKey, this.pendingThumb.blob);
      }
      this._save();
      this._closeModal();
      this._renderDetail();
      this._showPrompt(promptId);
    }

    _deletePrompt(promptId) {
      const folder = this.folders.find((f) => f.id === this.currentFolderId);
      if (!folder) return;
      const prompt = (folder.prompts || []).find((p) => p.id === promptId);
      if (!prompt) return;
      if (!confirm('"' + prompt.title + '" 프롬프트를 삭제할까요?')) return;

      folder.prompts = folder.prompts.filter((p) => p.id !== promptId);
      this._save();
      if (prompt.thumbKey) window.App.Storage.idbDelete(prompt.thumbKey);

      if (this.selectedPromptId === promptId) {
        this.selectedPromptId = null;
      }
      this._renderDetail();
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    window.App = window.App || {};
    window.App.PromptManage = new PromptManage(document.getElementById('pm-mount'));
  });
})();
