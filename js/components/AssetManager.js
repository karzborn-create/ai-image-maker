/* ============================================================
   AI Image Maker — AssetManager 컴포넌트 ([에셋] 화면)
   - 주기적으로 사용되는 참고(레퍼런스) 이미지를 폴더 단위로 관리하는 화면
   - 폴더 안에 폴더 생성 가능 (parentId 기반 트리)
   - 에셋 추가/수정(이미지 업로드 + 이름) · 즐겨찾기 · 폴더/에셋 삭제
   - 이미지 Blob은 IndexedDB(files)에, 메타데이터는 localStorage에 저장
   - 추후 이미지 제작 화면의 참고 이미지 첨부에 사용할 수 있도록
     기존 첨부 이미지(PromptManage 썸네일)와 동일한 저장 패턴 사용
   ============================================================ */
(function () {
  'use strict';

  const DATA_KEY = 'ai-image-maker-assets';
  const DEFAULT_NAME = '새 폴더';

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function fileKey(assetId) {
    return 'asset-file:' + assetId;
  }

  function isImageFile(file) {
    return file && /^image\//.test(file.type);
  }

  class AssetManager {
    constructor(mountEl) {
      this.mountEl = mountEl;

      const data = window.App.Storage.get(DATA_KEY, null) || {};
      this.folders = Array.isArray(data.folders) ? data.folders : [];
      this.assets = Array.isArray(data.assets) ? data.assets : [];

      // 폴더 트리 네비게이션 상태 (null = 최상위)
      this.currentFolderId = null;
      this.favOnly = false;
      this.searchTerm = '';

      // 에셋 추가/수정 모달 상태
      this.editingAssetId = null;
      this.pendingFile = null;
      this.modalThumbUrl = null;

      this.rootEl = document.createElement('div');
      this.rootEl.className = 'as-root';
      this.rootEl.innerHTML = this._shellTemplate();
      this.mountEl.appendChild(this.rootEl);

      this.backBtn = this.rootEl.querySelector('.as-back');
      this.titleIconEl = this.rootEl.querySelector('.as-title__icon');
      this.titleTextEl = this.rootEl.querySelector('.as-title__text');
      this.countEl = this.rootEl.querySelector('.as-count');
      this.favBtn = this.rootEl.querySelector('.as-fav');
      this.favIconEl = this.favBtn.querySelector('.as-fav-icon');
      this.createBtn = this.rootEl.querySelector('.as-create');
      this.uploadBtn = this.rootEl.querySelector('.as-upload');
      this.emptyEl = this.rootEl.querySelector('.as-empty');
      this.gridEl = this.rootEl.querySelector('.as-grid');
      this.searchInput = this.rootEl.querySelector('.as-searchbar__input');

      this.modalEl = this.rootEl.querySelector('.as-modal');
      this.modalTitleEl = this.modalEl.querySelector('.as-modal__title');
      this.modalFileInput = this.modalEl.querySelector('.as-modal__file');
      this.modalSelectBtn = this.modalEl.querySelector('.as-modal__select');
      this.modalEmptyEl = this.modalEl.querySelector('.as-modal__empty');
      this.modalImgEl = this.modalEl.querySelector('.as-modal__img');
      this.nameInput = this.modalEl.querySelector('.as-modal__name');
      this.modalCancelBtn = this.modalEl.querySelector('.as-modal__cancel');
      this.modalSaveBtn = this.modalEl.querySelector('.as-modal__save');

      this._bindEvents();
      this._render();
    }

    _shellTemplate() {
      return (
        '<header class="as-header">' +
          '<button type="button" class="as-back" hidden title="상위 폴더로">' +
            '<i class="fa-solid fa-chevron-left" aria-hidden="true"></i> 뒤로' +
          '</button>' +
          '<h2 class="as-title">' +
            '<i class="fa-solid fa-folder-tree as-title__icon" aria-hidden="true"></i>' +
            '<span class="as-title__text">에셋</span>' +
          '</h2>' +
          '<span class="as-count">0개</span>' +
          '<div class="as-tools">' +
            '<button type="button" class="as-btn as-fav" title="즐겨찾기 보기">' +
              '<i class="fa-regular fa-star as-fav-icon" aria-hidden="true"></i>' +
            '</button>' +
            '<button type="button" class="as-btn as-create" title="이 폴더 안에 새 폴더 만들기">' +
              '<i class="fa-solid fa-folder-plus" aria-hidden="true"></i> 폴더 생성' +
            '</button>' +
            '<button type="button" class="as-btn as-btn--primary as-upload" title="이 폴더에 참고 이미지 추가">' +
              '<i class="fa-solid fa-upload" aria-hidden="true"></i> 에셋 추가' +
            '</button>' +
          '</div>' +
        '</header>' +
        '<div class="as-searchbar">' +
          '<i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>' +
          '<input type="text" class="as-searchbar__input" placeholder="에셋 이름 검색" maxlength="50">' +
        '</div>' +
        '<p class="as-empty" hidden></p>' +
        '<ul class="as-grid" hidden></ul>' +

        // 에셋 추가/수정 모달
        '<div class="as-modal" hidden>' +
          '<div class="as-modal__dialog" role="dialog" aria-modal="true" aria-label="에셋 추가/수정">' +
            '<h2 class="as-modal__title">에셋 추가</h2>' +
            '<div class="as-modal__body">' +
              '<div class="as-modal__thumb">' +
                '<div class="as-modal__thumb-box">' +
                  '<div class="as-modal__empty">' +
                    '<i class="fa-regular fa-image" aria-hidden="true"></i>' +
                    '<span>참고 이미지 선택</span>' +
                  '</div>' +
                  '<img class="as-modal__img" alt="이미지 미리보기" hidden>' +
                '</div>' +
                '<input type="file" class="as-modal__file" accept="image/*" hidden>' +
              '</div>' +
              '<div class="as-modal__fields">' +
                '<label class="as-modal__field">' +
                  '<span class="as-modal__field-label">이름</span>' +
                  '<input type="text" class="as-modal__name" placeholder="에셋 이름 (예: 검은 후드티 정면)" maxlength="30">' +
                '</label>' +
                '<p class="as-modal__hint">' +
                  '업로드한 이미지는 내 PC의 앱 저장소에 보관됩니다.<br>' +
                  '추후 이미지 제작 화면의 참고 이미지로 사용할 수 있습니다.' +
                '</p>' +
              '</div>' +
            '</div>' +
            '<div class="as-modal__footer">' +
              '<button type="button" class="as-modal__select">' +
                '<i class="fa-solid fa-upload" aria-hidden="true"></i> 이미지 선택' +
              '</button>' +
              '<div class="as-modal__actions">' +
                '<button type="button" class="as-modal__cancel">취소</button>' +
                '<button type="button" class="as-modal__save">저장</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }

    _bindEvents() {
      this.backBtn.addEventListener('click', () => this._goBack());
      this.favBtn.addEventListener('click', () => this._toggleFavView());
      this.createBtn.addEventListener('click', () => this.createFolder());
      this.uploadBtn.addEventListener('click', () => this._openAssetModal());

      // 검색 — 이름 기준 실시간 필터 (전역/즐겨찾기 안에서)
      this.searchInput.addEventListener('input', () => {
        this.searchTerm = this.searchInput.value.trim();
        this._render();
      });
      this.searchInput.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') this._clearSearch();
      });

      this.gridEl.addEventListener('click', (event) => this._handleGridClick(event));

      // 모달
      this.modalEl.addEventListener('click', (event) => {
        if (event.target === this.modalEl) this._closeAssetModal();
      });
      this.modalSelectBtn.addEventListener('click', () => this.modalFileInput.click());
      this.modalFileInput.addEventListener('change', (event) => this._handleModalFile(event));
      this.modalCancelBtn.addEventListener('click', () => this._closeAssetModal());
      this.modalSaveBtn.addEventListener('click', () => this._handleModalSave());
    }

    /** 화면 표시 (사이드바 메뉴 클릭 시 호출) */
    show() {
      window.App.showScreen('assets');
      this._render();
    }

    // ---------- 렌더링 ----------

    _render() {
      const searchTerm = this.searchTerm.toLowerCase();
      const searchActive = searchTerm !== '';
      const inFolder = !!this.currentFolderId;
      const currentFolder = inFolder
        ? this.folders.find((f) => f.id === this.currentFolderId)
        : null;

      // 헤더 상태 갱신 (검색 중에는 뒤로 가기 숨김 — 전체 기준 결과)
      this.backBtn.hidden = !inFolder || searchActive;
      if (searchActive) {
        this.titleIconEl.className = 'fa-solid fa-magnifying-glass as-title__icon';
        this.titleTextEl.textContent = '검색 결과';
      } else if (this.favOnly) {
        this.titleIconEl.className = 'fa-solid fa-star as-title__icon';
        this.titleTextEl.textContent = '즐겨찾기';
      } else if (currentFolder) {
        this.titleIconEl.className = 'fa-solid fa-folder as-title__icon';
        this.titleTextEl.textContent = currentFolder.name;
      } else {
        this.titleIconEl.className = 'fa-solid fa-folder-tree as-title__icon';
        this.titleTextEl.textContent = '에셋';
      }

      // 즐겨찾기/검색 중에는 폴더·에셋 추가 버튼 숨김
      this.favBtn.classList.toggle('is-on', this.favOnly);
      this.favIconEl.className = (this.favOnly ? 'fa-solid' : 'fa-regular') + ' fa-star as-fav-icon';
      this.createBtn.hidden = this.favOnly || searchActive;
      this.uploadBtn.hidden = this.favOnly || searchActive;

      // 현재 화면에 표시할 폴더/에셋
      let folders = [];
      let assets = [];
      if (searchActive) {
        const pool = this.favOnly ? this.assets.filter((a) => a.fav) : this.assets;
        assets = pool.filter((a) => (a.name || '').toLowerCase().indexOf(searchTerm) !== -1);
        if (!this.favOnly) {
          folders = this.folders.filter(
            (f) => (f.name || '').toLowerCase().indexOf(searchTerm) !== -1
          );
        }
      } else if (this.favOnly) {
        assets = this.assets.filter((a) => a.fav);
      } else {
        const pid = this.currentFolderId;
        folders = this.folders.filter((f) => f.parentId === pid);
        assets = this.assets.filter((a) => a.folderId === pid);
      }
      folders = folders.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      assets = assets.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

      this.countEl.textContent = (folders.length + assets.length) + '개';

      const isEmpty = folders.length === 0 && assets.length === 0;
      this.emptyEl.hidden = !isEmpty;
      this.gridEl.hidden = isEmpty;
      this._clearGrid();
      if (isEmpty) {
        this.emptyEl.innerHTML = this._emptyMessage(currentFolder);
        return;
      }

      this.gridEl.innerHTML =
        folders.map((f) => this._folderTemplate(f)).join('') +
        assets.map((a) => this._assetTemplate(a)).join('');
      this._loadAssetThumbs(assets);
    }

    _emptyMessage(currentFolder) {
      if (this.searchTerm) {
        return '"' + escapeHtml(this.searchTerm) + '"' + ' 검색 결과가 없습니다.<br>이름을 확인하거나 다른 키워드로 검색해보세요.';
      }
      if (this.favOnly) {
        return '즐겨찾기한 에셋이 없습니다.<br>에셋 이미지의 별 아이콘을 눌러 즐겨찾기에 추가해보세요.';
      }
      if (currentFolder) {
        return '이 폴더는 비어 있습니다.<br>[폴더 생성]으로 하위 폴더를 만들거나 [에셋 추가]로 참고 이미지를 등록해보세요.';
      }
      return '아직 에셋이 없습니다.<br>[폴더 생성]으로 폴더를 만들거나 [에셋 추가]로 참고 이미지를 등록해보세요.';
    }

    /** 검색 초기화 (rerender=false면 화면 갱신은 호출 측에서 처리) */
    _clearSearch(rerender) {
      const hadTerm = this.searchTerm !== '' || this.searchInput.value !== '';
      this.searchTerm = '';
      this.searchInput.value = '';
      if (hadTerm && rerender !== false) this._render();
    }

    /** 이전에 만든 썸네일 objectURL 정리 후 그리드 비우기 */
    _clearGrid() {
      this.gridEl.querySelectorAll('.as-asset__img[data-url]').forEach((img) => {
        URL.revokeObjectURL(img.dataset.url);
        delete img.dataset.url;
      });
      this.gridEl.innerHTML = '';
    }

    _folderTemplate(folder) {
      const childCount =
        this.folders.filter((f) => f.parentId === folder.id).length +
        this.assets.filter((a) => a.folderId === folder.id).length;
      return (
        '<li class="as-folder" data-folder-id="' + folder.id + '">' +
          '<div class="as-folder__hover">' +
            '<button type="button" class="as-folder__btn as-folder__edit" title="이름 바꾸기">' +
              '<i class="fa-solid fa-pen" aria-hidden="true"></i>' +
            '</button>' +
            '<button type="button" class="as-folder__btn as-folder__delete" title="폴더 삭제">' +
              '<i class="fa-solid fa-trash-can" aria-hidden="true"></i>' +
            '</button>' +
          '</div>' +
          '<i class="fa-solid fa-folder as-folder__icon" aria-hidden="true"></i>' +
          '<span class="as-folder__name">' + escapeHtml(folder.name || DEFAULT_NAME) + '</span>' +
          '<input type="text" class="as-folder__input" placeholder="폴더 이름" maxlength="30" hidden>' +
          (childCount > 0 ? '<span class="as-folder__count">' + childCount + '개</span>' : '') +
        '</li>'
      );
    }

    _assetTemplate(asset) {
      const favIcon = asset.fav ? 'fa-solid' : 'fa-regular';
      return (
        '<li class="as-asset" data-asset-id="' + asset.id + '">' +
          '<div class="as-asset__thumb">' +
            '<img class="as-asset__img" alt="">' +
            '<button type="button" class="as-asset__fav' + (asset.fav ? ' is-on' : '') + '" title="' + (asset.fav ? '즐겨찾기 해제' : '즐겨찾기') + '">' +
              '<i class="' + favIcon + ' fa-star" aria-hidden="true"></i>' +
            '</button>' +
            '<div class="as-asset__actions">' +
              '<button type="button" class="as-asset__btn as-asset__edit" title="이름/이미지 수정">' +
                '<i class="fa-solid fa-pen" aria-hidden="true"></i>' +
              '</button>' +
              '<button type="button" class="as-asset__btn as-asset__delete" title="에셋 삭제">' +
                '<i class="fa-solid fa-trash-can" aria-hidden="true"></i>' +
              '</button>' +
            '</div>' +
          '</div>' +
          '<div class="as-asset__meta">' +
            '<span class="as-asset__name" title="' + escapeHtml(asset.name) + '">' + escapeHtml(asset.name) + '</span>' +
            (this.favOnly || this.searchTerm ? '<span class="as-asset__path">' + escapeHtml(this._folderPathText(asset.folderId)) + '</span>' : '') +
          '</div>' +
        '</li>'
      );
    }

    /** 저장된 Blob을 읽어 카드 썸네일 로드 */
    _loadAssetThumbs(assets) {
      assets.forEach((asset) => {
        const img = this.gridEl.querySelector('.as-asset[data-asset-id="' + asset.id + '"] .as-asset__img');
        if (!img) return;
        window.App.Storage.idbGet(fileKey(asset.id)).then((blob) => {
          if (!blob) return;
          if (!this.gridEl.contains(img)) return; // 렌더 도중 다시 그려진 경우 무시
          img.dataset.url = URL.createObjectURL(blob);
          img.src = img.dataset.url;
        });
      });
    }

    /** 폴더 경로 문자열 (즐겨찾기 보기에서 위치 표시용) */
    _folderPathText(folderId) {
      if (!folderId) return '최상위';
      const parts = [];
      let cur = this.folders.find((f) => f.id === folderId);
      let guard = 0;
      while (cur && guard++ < 100) {
        parts.unshift(cur.name || DEFAULT_NAME);
        cur = cur.parentId ? this.folders.find((f) => f.id === cur.parentId) : null;
      }
      return parts.join(' / ');
    }

    // ---------- 그리드 이벤트 ----------

    _handleGridClick(event) {
      const folderCard = event.target.closest('.as-folder');
      if (folderCard) {
        if (folderCard.classList.contains('is-editing')) return;
        if (event.target.closest('.as-folder__edit')) {
          this._startInlineEdit(folderCard.dataset.folderId);
          return;
        }
        if (event.target.closest('.as-folder__delete')) {
          this._deleteFolder(folderCard.dataset.folderId);
          return;
        }
        this._enterFolder(folderCard.dataset.folderId);
        return;
      }

      const assetCard = event.target.closest('.as-asset');
      if (!assetCard) return;
      const assetId = assetCard.dataset.assetId;
      if (event.target.closest('.as-asset__fav')) {
        this._toggleFav(assetId);
      } else if (event.target.closest('.as-asset__edit')) {
        this._openAssetModal(assetId);
      } else if (event.target.closest('.as-asset__delete')) {
        this._deleteAsset(assetId);
      }
    }

    // ---------- 폴더 이동 ----------

    _enterFolder(folderId) {
      this.favOnly = false;
      this._clearSearch(false);
      this.currentFolderId = folderId;
      this._render();
    }

    _goBack() {
      if (this.favOnly) {
        this.favOnly = false;
        this._render();
        return;
      }
      const current = this.folders.find((f) => f.id === this.currentFolderId);
      this.currentFolderId = current ? current.parentId : null;
      this._render();
    }

    _toggleFavView() {
      this.favOnly = !this.favOnly;
      if (this.favOnly) this.currentFolderId = null; // 즐겨찾기 보기는 전체 기준
      this._render();
    }

    // ---------- 폴더 생성 / 이름 편집 / 삭제 ----------

    createFolder() {
      const folder = {
        id: uid(),
        name: '',
        parentId: this.currentFolderId,
        createdAt: Date.now()
      };
      this.folders.unshift(folder);
      this._save();
      this._render();
      this._startInlineEdit(folder.id);
    }

    /** 폴더 이름 인라인 편집 (새 폴더 생성 / 이름 변경 공용) */
    _startInlineEdit(folderId) {
      const card = this.gridEl.querySelector('.as-folder[data-folder-id="' + folderId + '"]');
      if (!card) return;
      const folder = this.folders.find((f) => f.id === folderId);
      if (!folder) return;

      const nameEl = card.querySelector('.as-folder__name');
      const input = card.querySelector('.as-folder__input');
      card.classList.add('is-editing');
      nameEl.hidden = true;
      input.hidden = false;
      input.value = folder.name || '';
      input.focus();
      input.select();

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

    /** 재귀적으로 하위 폴더 id 수집 (본인 포함) */
    _collectFolderTree(rootId) {
      const ids = [rootId];
      const queue = [rootId];
      while (queue.length) {
        const pid = queue.shift();
        this.folders.forEach((f) => {
          if (f.parentId === pid) {
            ids.push(f.id);
            queue.push(f.id);
          }
        });
      }
      return ids;
    }

    _deleteFolder(folderId) {
      const folder = this.folders.find((f) => f.id === folderId);
      if (!folder) return;

      const folderIds = this._collectFolderTree(folderId);
      const assetCount = this.assets.filter((a) => folderIds.indexOf(a.folderId) !== -1).length;
      const subFolderCount = folderIds.length - 1;

      const message =
        '"' + (folder.name || DEFAULT_NAME) + '"' +
        (subFolderCount > 0 || assetCount > 0
          ? ' 폴더와 안의 내용(하위 폴더 ' + subFolderCount + '개, 이미지 ' + assetCount + '개)을 삭제할까요?'
          : ' 폴더를 삭제할까요?');
      if (!confirm(message)) return;

      // 하위 에셋 이미지 Blob 삭제
      this.assets.forEach((a) => {
        if (folderIds.indexOf(a.folderId) !== -1) {
          window.App.Storage.idbDelete(fileKey(a.id));
        }
      });
      this.assets = this.assets.filter((a) => folderIds.indexOf(a.folderId) === -1);
      this.folders = this.folders.filter((f) => folderIds.indexOf(f.id) === -1);

      // 삭제된 폴더 안에 있었다면 최상위로 이동
      if (this.currentFolderId && folderIds.indexOf(this.currentFolderId) !== -1) {
        this.currentFolderId = null;
      }
      this._save();
      this._render();
    }

    // ---------- 에셋 즐겨찾기 / 삭제 ----------

    _toggleFav(assetId) {
      const asset = this.assets.find((a) => a.id === assetId);
      if (!asset) return;
      asset.fav = !asset.fav;
      this._save();
      this._render();
    }

    _deleteAsset(assetId) {
      const asset = this.assets.find((a) => a.id === assetId);
      if (!asset) return;
      if (!confirm('"' + asset.name + '" 에셋을 삭제할까요?')) return;
      window.App.Storage.idbDelete(fileKey(assetId));
      this.assets = this.assets.filter((a) => a.id !== assetId);
      this._save();
      this._render();
    }

    // ---------- 에셋 추가/수정 모달 ----------

    _openAssetModal(assetId) {
      this.editingAssetId = assetId || null;
      this.pendingFile = null;
      this.modalFileInput.value = '';
      this.nameInput.value = '';

      if (this.modalThumbUrl) {
        URL.revokeObjectURL(this.modalThumbUrl);
        this.modalThumbUrl = null;
      }
      this.modalImgEl.removeAttribute('src');
      this.modalImgEl.hidden = true;
      this.modalEmptyEl.hidden = false;

      const editing = this.editingAssetId
        ? this.assets.find((a) => a.id === this.editingAssetId)
        : null;

      if (editing) {
        this.modalTitleEl.textContent = '에셋 수정';
        this.nameInput.value = editing.name;
        this._loadModalThumb(editing.id);
      } else {
        this.modalTitleEl.textContent = '에셋 추가';
      }

      this.modalEl.hidden = false;
      this.nameInput.focus();
    }

    /** 수정 모드 — 기존 저장 이미지를 모달에 표시 */
    _loadModalThumb(assetId) {
      window.App.Storage.idbGet(fileKey(assetId)).then((blob) => {
        if (!blob) return;
        this.modalThumbUrl = URL.createObjectURL(blob);
        this.modalEmptyEl.hidden = true;
        this.modalImgEl.src = this.modalThumbUrl;
        this.modalImgEl.hidden = false;
      });
    }

    /** 모달 내 파일 선택 — 미리보기 표시 + 이름 미입력 시 파일명 자동 채움 */
    _handleModalFile(event) {
      const file = event.target.files && event.target.files[0];
      this.modalFileInput.value = '';
      if (!isImageFile(file)) return;

      const reader = new FileReader();
      reader.onload = () => {
        if (this.modalThumbUrl) {
          URL.revokeObjectURL(this.modalThumbUrl);
          this.modalThumbUrl = null;
        }
        this.pendingFile = { blob: file, dataUrl: reader.result };
        this.modalEmptyEl.hidden = true;
        this.modalImgEl.src = reader.result;
        this.modalImgEl.hidden = false;

        if (!this.nameInput.value.trim() && file.name) {
          this.nameInput.value = file.name.replace(/\.[^.]+$/, '').slice(0, 30);
        }
      };
      reader.readAsDataURL(file);
    }

    _closeAssetModal() {
      this.editingAssetId = null;
      this.pendingFile = null;
      if (this.modalThumbUrl) {
        URL.revokeObjectURL(this.modalThumbUrl);
        this.modalThumbUrl = null;
      }
      this.modalEl.hidden = true;
    }

    async _handleModalSave() {
      const name = this.nameInput.value.trim();
      if (!name) {
        this.nameInput.focus();
        return;
      }

      const editing = this.editingAssetId
        ? this.assets.find((a) => a.id === this.editingAssetId)
        : null;

      // 수정 모드 — 이름/이미지 갱신 (이미지는 새로 선택한 경우에만 교체)
      if (editing) {
        editing.name = name;
        if (this.pendingFile) {
          await window.App.Storage.idbPut(fileKey(editing.id), this.pendingFile.blob);
        }
        this._save();
        this._closeAssetModal();
        this._render();
        return;
      }

      // 생성 모드 — 이미지 필수
      if (!this.pendingFile) {
        this.modalSelectBtn.focus();
        return;
      }

      const assetId = uid();
      const asset = {
        id: assetId,
        folderId: this.currentFolderId,
        name: name,
        fileKey: fileKey(assetId),
        fav: false,
        createdAt: Date.now()
      };
      await window.App.Storage.idbPut(asset.fileKey, this.pendingFile.blob);
      this.assets.push(asset);
      this._save();
      this._closeAssetModal();
      this._render();
    }

    // ---------- 저장 ----------

    _save() {
      window.App.Storage.set(DATA_KEY, { folders: this.folders, assets: this.assets });
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    window.App = window.App || {};
    window.App.AssetManager = new AssetManager(document.getElementById('as-mount'));
  });
})();





