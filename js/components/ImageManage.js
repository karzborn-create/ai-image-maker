/* ============================================================
   AI Image Maker — ImageManage 컴포넌트 ([이미지 관리] 화면)
   - R2에 보관된 전체 이미지를 최신순으로 표시 (작업영역/탭과 무관)
   - R2 미설정 환경에서는 작업영역 상태 기반 수집으로 폴백
   - 썸네일 크기 드래그바 (localStorage 저장)
   - 30장 단위 증분 로딩 ("더 보기")
   - 클릭 시 전체화면 라이트박스 (이전/다음 탐색 + 다운로드)
   ============================================================ */
(function () {
  'use strict';

  const WS_KEY = 'ai-image-maker-workspaces';
  const STATE_KEY_PREFIX = 'ai-image-maker-state:';
  const SAVE_DIR_KEY = 'ai-image-maker-save-dir';
  const THUMB_SIZE_KEY = 'ai-image-maker-manage-thumb-size';
  const R2_URL_KEY = 'ai-image-maker-replicate-url'; // Worker URL (R2 이미지 서빙) — localStorage
  const R2_DOWNLOADED_KEY = 'ai-image-maker-r2-downloaded'; // r2Key → 다운로드 완료 전역 레지스트리
  const R2_IMAGE_EXT = /\.(png|jpe?g|webp|gif|avif)$/i;
  const THUMB_SUFFIX = /_thumb\.jpg$/i; // 목록용 썸네일(원본과 함께 저장됨) — 목록에서는 원본만 표시
  const PAGE_SIZE = 30;        // 증분 로딩 단위
  const DEFAULT_THUMB_SIZE = 200;
  const LIGHTBOX_THUMB_RANGE = 12; // 라이트박스 "다른 이미지" 표시 범위 (현재 이미지 앞뒤 장수)

  /** 목록용 썸네일 객체 키 (`.../res-1.png` → `.../res-1_thumb.jpg`) */
  function thumbKeyOf(key) {
    return String(key).replace(/\.[^./]+$/, '') + '_thumb.jpg';
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function formatDate(d) {
    if (!d) return '';
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  class ImageManage {
    constructor(mountEl) {
      this.mountEl = mountEl;
      this.items = [];
      this.visibleCount = PAGE_SIZE;
      this.lightboxIndex = -1;

      this.rootEl = document.createElement('div');
      this.rootEl.className = 'im-manage-root';
      this.rootEl.innerHTML = this._shellTemplate();
      this.mountEl.appendChild(this.rootEl);

      this.gridEl = this.rootEl.querySelector('.im-manage-grid');
      this.emptyEl = this.rootEl.querySelector('.im-manage-empty');
      this.countEl = this.rootEl.querySelector('.im-manage-count');
      this.sizeInput = this.rootEl.querySelector('.im-manage-size');

      // R2 모드 진단용 힌트 (빈 화면일 때 원인 표시)
      this._r2Hint = '';
      this._r2Key = ''; // Worker에 설정한 이미지 접근 키(R2_IMAGE_KEY)

      this._createLightbox();
      this._bindEvents();
      this._applyThumbSize();
    }

    _shellTemplate() {
      return (
        '<header class="im-manage-header">' +
          '<h2 class="im-manage-title"><i class="fa-solid fa-images"></i> 이미지 관리</h2>' +
          '<span class="im-manage-count">0장</span>' +
          '<div class="im-manage-tools">' +
            '<i class="fa-solid fa-up-right-and-down-left-from-center" aria-hidden="true"></i>' +
            '<input type="range" class="im-manage-size" min="160" max="320" step="10" title="썸네일 크기 조절">' +
            '<button type="button" class="im-manage-storage" title="저장공간 점검·정리">' +
              '<i class="fa-solid fa-hard-drive" aria-hidden="true"></i>' +
            '</button>' +
          '</div>' +
        '</header>' +
        '<p class="im-manage-empty" hidden>아직 생성된 이미지가 없습니다.<br>이미지 제작 화면에서 이미지를 생성해보세요.</p>' +
        '<div class="im-manage-grid" hidden></div>'
      );
    }

    _bindEvents() {
      this.sizeInput.addEventListener('input', () => {
        window.App.Storage.set(THUMB_SIZE_KEY, Number(this.sizeInput.value));
        this._applyThumbSize();
      });

      // 저장공간 점검·정리 팝업 (StorageManage 컴포넌트)
      const storageBtn = this.rootEl.querySelector('.im-manage-storage');
      if (storageBtn) {
        storageBtn.addEventListener('click', () => {
          if (window.App.StorageManage) window.App.StorageManage.open();
        });
      }
    }

    _applyThumbSize() {
      let size = Number(window.App.Storage.get(THUMB_SIZE_KEY, DEFAULT_THUMB_SIZE));
      if (!size || size < 160) size = DEFAULT_THUMB_SIZE;
      this.thumbSize = Math.min(320, size);
      this.sizeInput.value = this.thumbSize;
      this.gridEl.style.setProperty('--thumb-size', this.thumbSize + 'px');
    }

    /** 화면 표시 (사이드바 메뉴 클릭 시 호출) */
    show() {
      window.App.showScreen('image-manage');
      this._loadAll();
    }

    async _loadAll() {
      this._r2Hint = '';
      this._r2Key = '';
      this.items = await this._collectImages();
      this.visibleCount = PAGE_SIZE;
      this._render();
    }

    /** 이미지 목록 수집 — R2가 설정된 Electron 환경에서는 R2 목록을 기본 소스로 사용 */
    async _collectImages() {
      const r2WorkerBase = await this._getR2WorkerBase();
      if (r2WorkerBase) {
        return this._collectR2(r2WorkerBase);
      }
      return this._collectFromWorkspaceStates();
    }

    /** R2 전용 목록 사용 가능 여부 확인 → 가능하면 Worker 베이스 URL 반환 */
    async _getR2WorkerBase() {
      if (!window.AppBridge || !window.AppBridge.isElectron || typeof window.AppBridge.listImages !== 'function') {
        this._r2Hint = 'Electron 앱이 아니어서 R2 목록을 사용할 수 없습니다. (웹 모드: 로컬 상태 기반)';
        return null;
      }
      try {
        const cfg = await window.AppBridge.getConfig();
        const r2 = (cfg && cfg.r2) || {};
        if (!r2.accountId || !r2.accessKeyId || !r2.secretAccessKey || !r2.bucket) {
          this._r2Hint = 'config.json에 R2 자격증명이 없습니다. (R2 설정 모달에서 저장했는지 확인)';
          return null;
        }

        // Worker URL: R2 설정(config.r2.workerUrl) 우선, 예전 값(로컬스토리지) 폴백
        // 프로토콜(https://)이 없으면 자동 보정
        const rawUrl = String(r2.workerUrl || window.App.Storage.get(R2_URL_KEY, '') || '').trim();
        const withScheme = rawUrl && !/^https?:\/\//i.test(rawUrl) ? 'https://' + rawUrl : rawUrl;
        const base = withScheme.replace(/\/+$/, '');
        const host = base ? String(base).replace(/^https?:\/\//i, '').split('/')[0].toLowerCase() : '';
        if (!base || host === 'api.replicate.com') {
          this._r2Hint = 'R2 설정 모달에 Worker URL(이미지 서빙)이 없습니다.\n'
            + '(Cloudflare Worker 배포 후 [R2 설정]에 https://xxx.workers.dev 주소를 입력하고 저장하세요.)';
          return null;
        }
        this._r2Key = String(r2.imageKey || '').trim();
        return base;
      } catch (e) {
        this._r2Hint = 'R2 설정 조회 중 오류: ' + (e && e.message ? e.message : String(e));
        return null;
      }
    }

    /** R2 버킷 목록 → 이미지 아이템 생성 (최신순, 탭/작업영역 상태와 무관) */
    async _collectR2(workerBase) {
      const res = await window.AppBridge.listImages().catch(() => null);
      if (!res || !res.ok || !Array.isArray(res.objects)) {
        this._r2Hint = 'R2 목록 조회 실패: ' + ((res && res.error) || '알 수 없는 오류') + '\n(Worker URL: ' + workerBase + ')';
        return [];
      }

      const downloadedKeys = await this._collectDownloadedKeys();
      const keyMeta = await this._collectKeyMeta();
      const keyQuery = this._r2Key ? '?k=' + encodeURIComponent(this._r2Key) : '';
      // 썸네일이 함께 저장된 이미지인지 버킷 목록에서 확인 (있으면 목록 표시에 사용)
      const allKeys = new Set(res.objects.map((o) => o && o.key).filter(Boolean));
      // 원본이 존재하는 썸네일(_thumb.jpg)은 목록에서 제외 → 목록에 원본만 1장씩 표시
      const derivedThumbs = new Set();
      allKeys.forEach((key) => {
        if (THUMB_SUFFIX.test(key) || !R2_IMAGE_EXT.test(key)) return;
        derivedThumbs.add(thumbKeyOf(key));
      });
      const items = res.objects
        .filter((o) => o && o.key && R2_IMAGE_EXT.test(o.key) && !derivedThumbs.has(o.key))
        .map((o) => {
          const seg = o.key.split('/');
          const fileName = seg[seg.length - 1] || o.key;
          const time = o.lastModified
            ? new Date(o.lastModified)
            : this._dateFromKeySeg(seg);
          // 슬래시는 유지하고 폴더/파일명만 인코딩 (%2F 경로 차단 문제 예방)
          const encKey = o.key.split('/').map(encodeURIComponent).join('/');
          const meta = keyMeta.get(o.key);
          const tk = allKeys.has(thumbKeyOf(o.key)) ? thumbKeyOf(o.key) : null;
          return {
            id: 'r2:' + o.key,
            wsId: null,
            resId: null,
            tabId: null,
            wsName: seg.length > 1 ? seg[0] : '',
            tabTitle: '',
            url: workerBase + '/img/' + encKey + keyQuery,
            r2Key: o.key,
            thumbKey: tk,
            thumbUrl: null,
            // 목록용 썸네일 서빙 URL (서명 없이 Worker가 작은 썸네일 제공) — 원본 로드 방지
            thumbServeUrl: tk ? workerBase + '/img/' + tk.split('/').map(encodeURIComponent).join('/') + keyQuery : null,
            fileName: fileName,
            time: time,
            downloaded: downloadedKeys.has(o.key),
            prompt: meta ? meta.prompt : '',
            model: meta ? meta.model : '',
            provider: meta ? (meta.provider || 'fal') : 'fal',
            schema: meta ? meta.schema : null,
            index: 0
          };
        });

      if (items.length === 0) {
        this._r2Hint = 'R2 목록 조회는 성공했지만 버킷에 이미지가 0장입니다.\n(전체 객체 ' + res.objects.length + '개 — 이 중 이미지 확장자와 일치하는 파일 없음)\nWorker URL: ' + workerBase;
      }

      // 최신순 정렬 (같은 시각이면 키 역순)
      items.sort((a, b) => {
        const t = (b.time ? b.time.getTime() : 0) - (a.time ? a.time.getTime() : 0);
        return t || (b.r2Key < a.r2Key ? -1 : b.r2Key > a.r2Key ? 1 : 0);
      });
      return items;
    }

    /** 다운로드 완료 전역 레지스트리 + 살아있는 탭 상태를 합쳐 r2Key Set 구성 */
    async _collectDownloadedKeys() {
      const keys = new Set();
      const reg = (await window.App.Storage.stateGet(R2_DOWNLOADED_KEY)) || {};
      Object.keys(reg).forEach((k) => { if (reg[k]) keys.add(k); });

      const wsList = (await window.App.Storage.stateGet(WS_KEY)) || [];
      for (const ws of wsList) {
        const state = await window.App.Storage.stateGet(STATE_KEY_PREFIX + ws.id);
        if (!state || !state.workspaces) continue;
        Object.keys(state.workspaces).forEach((tabId) => {
          const ts = state.workspaces[tabId];
          if (!ts || !Array.isArray(ts.results)) return;
          ts.results.forEach((r) => {
            if (r && r.downloaded && r.r2Key) keys.add(r.r2Key);
          });
        });
      }
      return keys;
    }

    /** IndexedDB 작업영역 상태에서 r2Key → { prompt, model, schema } 메타데이터 맵 구성 */
    async _collectKeyMeta() {
      const map = new Map();
      const wsList = (await window.App.Storage.stateGet(WS_KEY)) || [];
      for (const ws of wsList) {
        const state = await window.App.Storage.stateGet(STATE_KEY_PREFIX + ws.id);
        if (!state || !state.workspaces) continue;
        Object.keys(state.workspaces).forEach((tabId) => {
          const ts = state.workspaces[tabId];
          if (!ts || !Array.isArray(ts.results)) return;
          ts.results.forEach((r) => {
            if (!r || !r.r2Key) return;
            map.set(r.r2Key, { prompt: r.prompt || '', model: r.model || '', provider: r.provider || 'fal', schema: r.schema || null });
          });
        });
      }
      return map;
    }

    /** R2 키의 날짜 폴더(YYYY-MM-DD) 추출 (LastModified가 없을 때 폴백) */
    _dateFromKeySeg(seg) {
      const m = seg.length > 1 ? String(seg[1]).match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
      if (!m) return null;
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      return isNaN(d.getTime()) ? null : d;
    }

    /** IndexedDB에서 모든 작업영역/탭의 이미지 메타데이터 수집 (R2 미설정 환경 폴백) */
    async _collectFromWorkspaceStates() {
      const wsList = (await window.App.Storage.stateGet(WS_KEY)) || [];
      const items = [];

      for (const ws of wsList) {
        const state = await window.App.Storage.stateGet(STATE_KEY_PREFIX + ws.id);
        if (!state || !state.workspaces) continue;

        Object.keys(state.workspaces).forEach((tabId) => {
          const tabState = state.workspaces[tabId];
          if (!tabState || !Array.isArray(tabState.results)) return;
          const tab = (state.tabs || []).find((t) => t.id === tabId);
          const tabTitle = tab ? tab.title : tabId;

          tabState.results.forEach((r, i) => {
            if (!r || !r.url) return;
            items.push({
              id: ws.id + ':' + tabId + ':' + r.id,
              wsId: ws.id,
              resId: r.id,
              tabId: tabId,
              wsName: ws.name,
              tabTitle: tabTitle,
              url: r.url,
              r2Key: r.r2Key || null,
              thumbKey: r.thumbKey || null,
              thumbUrl: null,
              time: r.time ? new Date(r.time) : null,
              downloaded: Boolean(r.downloaded),
              prompt: r.prompt || '',
              model: r.model || '',
              provider: r.provider || 'fal',
              schema: r.schema || null,
              index: i
            });
          });
        });
      }

      // 최신순 정렬
      items.sort((a, b) => (b.time ? b.time.getTime() : 0) - (a.time ? a.time.getTime() : 0));
      return items;
    }

    /** R2 객체 키 → 직결 서명 URL 캐시 (UTC 날짜가 바뀌면 자동으로 비워 재발급) */
    _signedUrls() {
      const today = new Date().toISOString().slice(0, 10); // 서명 기준과 동일하게 UTC 날짜 사용
      if (!this._signedMap || this._signedDay !== today) {
        this._signedMap = new Map();
        this._signedDay = today;
      }
      return this._signedMap;
    }

    /** 캐시된 서명 URL을 항목(url·thumbUrl)에 반영 */
    _applySignedUrls() {
      const cache = this._signedUrls();
      this.items.forEach((it) => {
        const direct = it.r2Key ? cache.get(it.r2Key) : '';
        if (direct) it.url = direct;
        const thumb = it.thumbKey ? cache.get(it.thumbKey) : '';
        if (thumb) it.thumbUrl = thumb;
      });
    }

    /** 화면에 보이는 항목의 서명 URL을 발급받아 반영 (실패 시 기존 URL 유지) */
    _signVisibleUrls() {
      if (!window.AppBridge || typeof window.AppBridge.presignImages !== 'function') return;

      const cache = this._signedUrls();
      const need = [];
      this.items.slice(0, this.visibleCount).forEach((it) => {
        [it.r2Key, it.thumbKey].forEach((k) => {
          if (k && !cache.has(k)) need.push(k);
        });
      });

      if (need.length === 0) {
        this._applySignedUrls();
        return;
      }

      need.forEach((k) => cache.set(k, null)); // 중복 요청 방지
      window.AppBridge.presignImages(need)
        .then((res) => {
          const urls = (res && res.urls) || {};
          const fallbacks = (res && res.fallbacks) || {};
          // 직결 서명 URL 우선, 발급 실패 시 Worker 서빙 URL(만료 없음)로 대체
          need.forEach((k) => cache.set(k, urls[k] || fallbacks[k] || null));
          this._applySignedUrls();
          this._render();
        })
        .catch(() => {});
    }

    _render() {
      this._signVisibleUrls();
      const shown = this.items.slice(0, this.visibleCount);

      const cardsHtml = shown
        .map((item) => {
          const date = item.time ? formatDate(item.time) : '';
          const meta = [item.wsName, item.tabTitle].filter(Boolean).map(escapeHtml).join(' · ');
          return (
            '<figure class="im-manage-card" data-id="' + item.id + '" title="클릭하여 크게 보기">' +
              '<img src="' + (item.thumbUrl || item.url) + '" alt="' + escapeHtml(item.prompt) + '" class="im-manage-card__img" loading="lazy" decoding="async">' +
              (item.downloaded
                ? '<span class="im-manage-card__downloaded" title="다운로드됨"><i class="fa-solid fa-circle-check"></i> 다운로드됨</span>'
                : '') +
              '<figcaption class="im-manage-card__meta">' +
                (meta ? '<span class="im-manage-card__ws">' + meta + '</span>' : '') +
                (date ? '<span class="im-manage-card__date">' + date + '</span>' : '') +
              '</figcaption>' +
            '</figure>'
          );
        })
        .join('');

      const hasMore = this.items.length > this.visibleCount;
      const moreHtml = hasMore
        ? '<button type="button" class="im-manage-more"><i class="fa-solid fa-chevron-down"></i><span>더 보기 (' + (this.items.length - this.visibleCount) + '장)</span></button>'
        : '';

      this.gridEl.innerHTML = cardsHtml + moreHtml;
      this.countEl.textContent = this.items.length + '장';
      this.emptyEl.hidden = this.items.length > 0;
      this.gridEl.hidden = this.items.length === 0;
      if (!this.emptyEl.hidden) {
        if (this._r2Hint) {
          this.emptyEl.innerHTML = this._r2Hint.replace(/\n/g, '<br>');
        } else {
          this.emptyEl.innerHTML = '아직 생성된 이미지가 없습니다.<br>이미지 제작 화면에서 이미지를 생성해보세요.';
        }
      }

      // 카드 클릭 → 라이트박스
      this.gridEl.querySelectorAll('.im-manage-card').forEach((el) => {
        el.addEventListener('click', () => this._openLightbox(el.dataset.id));
      });

      // 더 보기 → 30장씩 증분 로딩 (스크롤 위치 유지)
      const moreBtn = this.gridEl.querySelector('.im-manage-more');
      if (moreBtn) {
        moreBtn.addEventListener('click', () => {
          const scrollTop = this.gridEl.scrollTop;
          this.visibleCount += PAGE_SIZE;
          this._render();
          this.gridEl.scrollTop = scrollTop;
        });
      }
    }

    /* ---------- 라이트박스 (전체화면 보기) ---------- */

    _createLightbox() {
      this.lightboxEl = document.createElement('div');
      this.lightboxEl.className = 'im-lightbox';
      this.lightboxEl.hidden = true;
      this.lightboxEl.innerHTML =
        '<div class="im-lightbox__body">' +
          '<div class="im-lightbox__stage"><img class="im-lightbox__img" alt=""></div>' +
          '<div class="im-lightbox__side">' +
            '<div class="im-lightbox__prompt-box">' +
              '<p class="im-lightbox__prompt"></p>' +
            '</div>' +
            '<div class="im-lightbox__model-box">' +
              '<p class="im-lightbox__model"></p>' +
              '<div class="im-lightbox__schema"></div>' +
              '<p class="im-lightbox__meta"></p>' +
            '</div>' +
          '</div>' +
          '<div class="im-lightbox__thumbs-wrap">' +
            '<p class="im-lightbox__thumbs-label">다른 이미지</p>' +
            '<div class="im-lightbox__thumbs"></div>' +
          '</div>' +
        '</div>' +
        '<div class="im-lightbox__actions">' +
          '<button type="button" class="im-lightbox__download" title="다운로드"><i class="fa-solid fa-download"></i><span>다운로드</span></button>' +
          '<button type="button" class="im-lightbox__close" title="닫기"><i class="fa-solid fa-xmark"></i></button>' +
        '</div>';

      document.body.appendChild(this.lightboxEl);

      this.lightboxEl.querySelector('.im-lightbox__close').addEventListener('click', () => this._closeLightbox());
      this.lightboxEl.querySelector('.im-lightbox__download').addEventListener('click', () => this._downloadCurrent());
      this.lightboxEl.addEventListener('click', (e) => {
        if (!e.target.closest('.im-lightbox__body')) this._closeLightbox();
      });
      // 키보드 탐색 (Esc 닫기, 좌우 이동)
      document.addEventListener('keydown', (e) => {
        if (this.lightboxEl.hidden) return;
        if (e.key === 'Escape') this._closeLightbox();
        else if (e.key === 'ArrowLeft') this._moveLightbox(-1);
        else if (e.key === 'ArrowRight') this._moveLightbox(1);
      });
    }

    _openLightbox(id) {
      const idx = this.items.findIndex((it) => it.id === id);
      if (idx === -1) return;
      this.lightboxIndex = idx;

      // "다른 이미지" 표시 범위를 열 때 1회 확정 (클릭 시 재계산하지 않아 순서 고정)
      const size = LIGHTBOX_THUMB_RANGE * 2 + 1;
      const start = Math.max(0, Math.min(idx - LIGHTBOX_THUMB_RANGE, Math.max(0, this.items.length - size)));
      this._thumbWin = { start: start, end: Math.min(this.items.length, start + size) };
      this._thumbWinKey = null;

      this._renderLightbox();
      this.lightboxEl.hidden = false;
    }

    _closeLightbox() {
      this.lightboxEl.hidden = true;
    }

    _moveLightbox(dir) {
      if (this.items.length === 0) return;
      this.lightboxIndex = (this.lightboxIndex + dir + this.items.length) % this.items.length;
      this._renderLightbox();
    }

    _renderLightbox() {
      const item = this.items[this.lightboxIndex];
      if (!item) return;

      const img = this.lightboxEl.querySelector('.im-lightbox__img');
      img.src = item.url;
      img.alt = item.prompt || '';

      // 프롬프트 (줄바꿈 유지)
      const promptEl = this.lightboxEl.querySelector('.im-lightbox__prompt');
      promptEl.textContent = item.prompt ? '프롬프트: ' + item.prompt : '프롬프트 없음';

      // 모델명 + 스키마 설정값
      const modelEl = this.lightboxEl.querySelector('.im-lightbox__model');
      const schemaEl = this.lightboxEl.querySelector('.im-lightbox__schema');
      const schemaName = window.App.SCHEMAS[item.model] && window.App.SCHEMAS[item.model].name;
      modelEl.textContent = '모델: ' + (schemaName || item.model || '알 수 없음');

      const spec = window.App.schemaFor ? window.App.schemaFor(item.model, item.provider || 'fal') : null;
      const fields = (spec && spec.fields) || (window.App.SCHEMAS[item.model] && window.App.SCHEMAS[item.model].fields) || [];
      const rows = fields
        .filter((f) => f.key !== 'prompt' && f.key !== (spec && spec.imageInputKey) && f.key !== 'image_input' && f.key !== 'input_images' && f.key !== 'image_urls' && f.key !== 'openai_api_key')
        .map((f) => {
          const val = item.schema && item.schema[f.key];
          if (val === undefined || val === null || val === '') return '';
          return (
            '<span class="im-lightbox__schema-row"><b>' + escapeHtml(f.label) + '</b>' +
              '<span>' + escapeHtml(String(val)) + '</span></span>'
          );
        })
        .filter(Boolean)
        .join('');
      schemaEl.innerHTML = rows ? rows : '<span class="im-lightbox__schema-empty">스키마 설정값 없음</span>';

      // 작업영역 · 탭 · 날짜
      const metaEl = this.lightboxEl.querySelector('.im-lightbox__meta');
      const metaParts = [item.wsName, item.tabTitle].filter(Boolean);
      if (item.time) metaParts.push(formatDate(item.time));
      metaEl.textContent = metaParts.join(' · ') || '이미지';

      // "다른 이미지" — 현재 이미지 앞뒤 N장만 렌더 (윈도우 고정, 썸네일만·lazy 로드)
      const thumbs = this.lightboxEl.querySelector('.im-lightbox__thumbs');
      const size = LIGHTBOX_THUMB_RANGE * 2 + 1;
      const len = this.items.length;
      const win = this._thumbWin;
      if (win) {
        if (this.lightboxIndex < win.start || this.lightboxIndex >= win.end) {
          // 윈도우 밖으로 이동한 경우에만 최소한으로 슬라이드
          if (this.lightboxIndex < win.start) {
            const delta = win.start - this.lightboxIndex;
            win.start -= delta;
            win.end -= delta;
          } else {
            const delta = this.lightboxIndex - win.end + 1;
            win.start += delta;
            win.end += delta;
          }
          if (win.start < 0) { win.start = 0; win.end = Math.min(len, size); }
          if (win.end > len) { win.end = len; win.start = Math.max(0, len - size); }
        }

        const winKey = win.start + ':' + win.end;
        if (this._thumbWinKey !== winKey) {
          const prevScrollTop = thumbs.scrollTop;
          let thumbsHtml = '';
          for (let i = win.start; i < win.end; i++) {
            const it = this.items[i];
            // 썸네일(작은 이미지)만 사용 — 원본(it.url) 로드 방지
            const src = it.thumbUrl || it.thumbServeUrl || it.url;
            thumbsHtml +=
              '<img class="im-lightbox__thumb' + (i === this.lightboxIndex ? ' is-active' : '') + '"' +
                ' src="' + src + '" alt="" loading="lazy" data-index="' + i + '">';
          }
          thumbs.innerHTML = thumbsHtml;
          thumbs.scrollTop = prevScrollTop;
          this._thumbWinKey = winKey;

          thumbs.querySelectorAll('.im-lightbox__thumb').forEach((el) => {
            el.addEventListener('click', (e) => {
              e.stopPropagation();
              this.lightboxIndex = Number(el.dataset.index);
              this._renderLightbox();
            });
          });
        } else {
          // 같은 윈도우 → 하이라이트만 갱신 (순서·스크롤·요청 변화 없음)
          thumbs.querySelectorAll('.im-lightbox__thumb').forEach((el) => {
            el.classList.toggle('is-active', Number(el.dataset.index) === this.lightboxIndex);
          });
        }
      }

      // 다운로드 버튼 상태 (다운로드 여부 반영)
      const dlBtn = this.lightboxEl.querySelector('.im-lightbox__download');
      const dlIcon = dlBtn.querySelector('i');
      const dlLabel = dlBtn.querySelector('span');
      if (item.downloaded) {
        dlBtn.classList.add('is-downloaded');
        dlBtn.disabled = true;
        dlBtn.title = '다운로드됨';
        dlIcon.className = 'fa-solid fa-circle-check';
        dlLabel.textContent = '다운로드됨';
      } else {
        dlBtn.classList.remove('is-downloaded');
        dlBtn.disabled = false;
        dlBtn.title = '다운로드';
        dlIcon.className = 'fa-solid fa-download';
        dlLabel.textContent = '다운로드';
      }
    }

    /* ---------- 다운로드 ---------- */

    async _downloadCurrent() {
      const item = this.items[this.lightboxIndex];
      if (!item) return;

      const ok = await this._downloadImage(item);
      if (ok) {
        await this._markDownloaded(item);
        this._renderLightbox();
        this._showLightboxSaved();
        this._render(); // 그리드의 "다운로드됨" 배지 즉시 반영
      }
    }

    _sanitizeName(name) {
      return String(name || 'image').replace(/[\\/:*?"<>|]/g, '_').trim() || 'image';
    }

    _extFromUrl(url) {
      const m = String(url).split('?')[0].match(/\.([a-zA-Z0-9]{2,5})$/);
      return m ? '.' + m[1].toLowerCase() : '.png';
    }

    async _fetchBlob(url) {
      const res = await fetch(url);
      if (!res.ok) throw new Error('이미지 다운로드 실패 (' + res.status + ')');
      return res.blob();
    }

    /** 저장 폴더 핸들 조회 (권한 확인 후 사용 가능할 때만 반환) */
    async _getSaveDir() {
      const handle = await window.App.Storage.idbGet(SAVE_DIR_KEY);
      if (!handle || typeof handle.getDirectoryHandle !== 'function') return null;
      try {
        if (handle.queryPermission && (await handle.queryPermission({ mode: 'readwrite' })) === 'granted') return handle;
        if (handle.requestPermission && (await handle.requestPermission({ mode: 'readwrite' })) === 'granted') return handle;
      } catch (e) {
        // 권한 확인 실패 시 null 반환
      }
      return null;
    }

    /**
     * 이미지 1개 다운로드.
     * 저장 폴더가 설정되어 있으면 {저장폴더}/{작업영역명}/탭이름-N.ext 로 저장하고,
     * 없으면 브라우저 기본 다운로드(탭이름-N.ext)를 사용한다.
     */
    async _downloadImage(item) {
      const filename = item.fileName || (this._sanitizeName(item.tabTitle) + '-' + (item.index + 1) + this._extFromUrl(item.url));

      let blob;
      try {
        blob = await this._fetchBlob(item.url);
      } catch (err) {
        alert('다운로드 실패: ' + err.message);
        return false;
      }

      const dir = await this._getSaveDir();
      if (dir) {
        try {
          const wsDir = await dir.getDirectoryHandle(this._sanitizeName(item.wsName), { create: true });
          const fileHandle = await wsDir.getFileHandle(filename, { create: true });
          const writable = await fileHandle.createWritable();
          await writable.write(blob);
          await writable.close();
          return true;
        } catch (err) {
          alert('저장 실패: ' + err.message);
          return false;
        }
      }

      // 저장 폴더 미설정: 브라우저 기본 다운로드
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
      return true;
    }

    /** 다운로드 상태 반영 (이미지 제작 화면과 일관성 유지) */
    async _markDownloaded(item) {
      // R2 이미지는 전역 레지스트리에 기록 (탭/작업영역 삭제 후에도 배지 유지)
      if (item.r2Key) {
        const reg = (await window.App.Storage.stateGet(R2_DOWNLOADED_KEY)) || {};
        if (!reg[item.r2Key]) {
          reg[item.r2Key] = true;
          await window.App.Storage.statePut(R2_DOWNLOADED_KEY, reg);
        }
      }

      // 살아있는 작업영역/탭 상태에도 반영 (이미지 제작 화면 배지와 동기화)
      const wsList = (await window.App.Storage.stateGet(WS_KEY)) || [];
      for (const ws of wsList) {
        const state = await window.App.Storage.stateGet(STATE_KEY_PREFIX + ws.id);
        if (!state || !state.workspaces) continue;
        let changed = false;
        Object.keys(state.workspaces).forEach((tabId) => {
          const tabState = state.workspaces[tabId];
          if (!tabState || !Array.isArray(tabState.results)) return;
          tabState.results.forEach((r) => {
            if (!r || r.downloaded) return;
            const match = item.r2Key
              ? r.r2Key === item.r2Key
              : item.wsId === ws.id && item.tabId === tabId && r.id === item.resId;
            if (match) {
              r.downloaded = true;
              changed = true;
            }
          });
        });
        if (changed) await window.App.Storage.statePut(STATE_KEY_PREFIX + ws.id, state);
      }

      item.downloaded = true;
    }

    /** 라이트박스 이미지 위에 "저장완료" 임시 배지 표시 */
    _showLightboxSaved() {
      const stage = this.lightboxEl.querySelector('.im-lightbox__stage');
      const existing = stage.querySelector('.im-lightbox__saved');
      if (existing) existing.remove();
      const badge = document.createElement('span');
      badge.className = 'im-lightbox__saved';
      badge.textContent = '저장완료';
      stage.appendChild(badge);
      setTimeout(() => {
        if (badge.parentNode) badge.remove();
      }, 2000);
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    window.App = window.App || {};
    window.App.ImageManage = new ImageManage(document.getElementById('im-manage-mount'));
  });
})();