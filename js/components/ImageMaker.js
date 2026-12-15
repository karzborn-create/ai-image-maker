/* ============================================================
   AI Image Maker — ImageMaker 컴포넌트 ([이미지 제작] 화면)
   - 브라우저형 탭 (추가 / 우클릭 삭제 / 이름 변경)
   - 모델별 스키마 설정 (Nano Banana 3, GPT Image 2.6 Sunburst, Seedream 5.5)
   - 이미지 첨부 (SortableJS 순서 변경, 호버 미리보기)
   - fal.ai Queue API 연동 이미지 생성 + 결과 그리드
   ============================================================ */
(function () {
  'use strict';

  const MODEL_NAMES = {
    'nano-banana-3': 'Nano Banana 3',
    'gpt-image-2.6-sunburst': 'GPT Image 2.6 Sunburst',
    'seedream-5.5': 'Seedream 5.5'
  };

  /** 결과 카드 하단 모델 띠 배경색 클래스 (지정된 모델만 색상 적용) */
  const MODEL_BAND_CLASS = {
    'gpt-image-2.6-sunburst': 'is-gpt-image-2-6-sunburst'
  };

  /** 라이트박스 "다른 이미지" 표시 범위 (현재 이미지 앞뒤 장수) — 순서 고정·R2 요청 최소화 */
  const LIGHTBOX_THUMB_RANGE = 12;

  /* 첨부 이미지 API 전송 규격
     — 원본 그대로 base64 전송하면 요청 본문이 20MB 이상 → 업로드에 20초 이상 소요됩니다. */
  const ATTACH_MAX_EDGE = 1536;      // 긴 변 최대 px
  const ATTACH_MAX_BYTES = 1048576;  // 이 크기 이하 + 해상도 이하면 원본 유지
  const ATTACH_JPEG_QUALITY = 0.9;

  /* 대량생성 동시 요청 수 (기준이미지 + 참고이미지 페어 요청) */
  const BATCH_CONCURRENCY = 3;

  /* ============================================================
     모델별 이미지 1장 생성 가격 (USD) — fal.ai 공식 가격표 기준
     - t2i(텍스트→이미지) / edit(이미지 편집) 요율을 분리해 계산합니다.
     - gpt-image-2.6-sunburst: 토큰 과금이라 장당 고정 단가 없음 → 0 (합계에서 제외)
     - seedream-5.5: 출력 1장 1K·1.5K $0.03 / 2K $0.0405 (edit은 입력 1장당 $0.012 추가)
     - nano-banana-3: 토큰 과금 → fal 출력 이미지 토큰 단가($35.294/1M) × Google 공식
       해상도별 이미지 토큰 수(1K 1,120 / 2K 1,680 / 4K 3,780 / 8K 11,340)로 계산한
       이미지 1장 추정 단가 (추론·검색·입력 이미지 토큰 미포함 → 생성 직후
       fal billing-events의 실제 청구액으로 보정)
     ============================================================ */
  const UNIT_PRICE_USD = {
    'gpt-image-2.6-sunburst': { t2i: {}, edit: {} },
    'seedream-5.5': {
      t2i: { '1K': 0.03, '1.5K': 0.03, '2K': 0.0405 },
      edit: { '1K': 0.03, '1.5K': 0.03, '2K': 0.0405 } // 입력 이미지 1장당 $0.012 추가
    },
    'nano-banana-3': {
      t2i: { '1K': 0.039529, '2K': 0.059294, '4K': 0.133411, '8K': 0.400234 },
      edit: { '1K': 0.039529, '2K': 0.059294, '4K': 0.133411, '8K': 0.400234 }
    }
  };

  /* USD → KRW 환율: 저장 키 / 기본값 / 실시간 API */
  const FX_RATE_KEY = 'ai-image-maker-usd-krw';
  const KRW_FALLBACK = 1345; // 오프라인 등 API 실패 시 사용할 기준 환율

  /** 스키마 설정값 기준 이미지 1장의 USD 비용 계산
      - fal: UNIT_PRICE_USD (fal 공식 가격표·토큰 산식)
      - Replicate: 이미지 생성은 fal 전용 → 0 (단가표 없음)
      - seedream-5.5: custom은 면적 2,610,000px² 경계, edit은 입력 장수만큼 $0.012 가산
      - nano-banana-3: 해상도별 추정 단가 (생성 후 billing-events 실제 청구액으로 보정)
      - 표에 없는 티어는 0 (비용 미표시) */
  function unitCostUsd(model, schema, isEdit, apiName, inputCount) {
    if (!schema) return 0;

    // 이미지 생성은 fal만 사용 — Replicate 단가표 없음
    if (apiName === 'replicate') return 0;

    const table = UNIT_PRICE_USD[model];
    if (!table) return 0;
    const prices = isEdit ? table.edit : table.t2i;
    if (!prices) return 0;
    if (model === 'nano-banana-3') {
      return prices[schema.resolution] || prices['1K'] || 0;
    }
    if (model === 'seedream-5.5') {
      const size = schema.image_size;
      let base;
      if (size && typeof size === 'object') {
        const area = (Number(size.width) || 0) * (Number(size.height) || 0);
        base = area <= 2610000 ? 0.03 : 0.0405;
      } else {
        base = size === 'auto_2K' ? 0.0405 : 0.03;
      }
      return base + (isEdit ? (Number(inputCount) || 0) * 0.012 : 0);
    }

    return 0;
  }

  /** USD 금액 → 원화 표기 문자열 (예: ₩1,234) */
  function formatKrw(usd, rate) {
    const krw = Math.round((Number(usd) || 0) * rate);
    return '₩' + krw.toLocaleString('ko-KR');
  }

  /** USD → KRW 환율 로드 (6시간 캐시, 실패 시 이전 캐시/기본값) */
  async function loadUsdKrw() {
    const cached = window.App.Storage.get(FX_RATE_KEY, null);
    if (cached && cached.rate > 0 && Date.now() - (cached.at || 0) < 6 * 3600 * 1000) {
      return cached.rate;
    }
    try {
      const res = await fetch('https://open.er-api.com/v6/latest/USD');
      if (res.ok) {
        const data = await res.json();
        const rate = Number(data.rates && data.rates.KRW);
        if (rate > 0) {
          window.App.Storage.set(FX_RATE_KEY, { rate, at: Date.now() });
          return rate;
        }
      }
    } catch (e) {
      // 오프라인/네트워크 실패 → 캐시 또는 기본값 사용
    }
    return cached && cached.rate > 0 ? cached.rate : KRW_FALLBACK;
  }

  const GRADIENTS = [
    'linear-gradient(135deg, #3a3a3c, #1c1c1e)',
    'linear-gradient(135deg, #48484a, #2c2c2e)',
    'linear-gradient(135deg, #636366, #3a3a3c)',
    'linear-gradient(135deg, #8e8e93, #48484a)',
    'linear-gradient(135deg, #a5a5a9, #636366)',
    'linear-gradient(135deg, #6e6e73, #2c2c2e)',
    'linear-gradient(135deg, #4a4a4d, #232326)'
  ];

  /* 첨부 이미지 넘버링 색상 팔레트 (iOS 시스템 컬러) */
  const NUMBER_COLORS = [
    '#ff453a', // red
    '#ff9f0a', // orange
    '#ffd60a', // yellow
    '#30d158', // green
    '#0a84ff', // blue
    '#5e5ce6', // indigo
    '#bf5af2', // purple
    '#ff375f', // pink
    '#64d2ff', // cyan
    '#ac8e68'  // brown
  ];

  /* 고정 상품정보 탭 (삭제 불가 · 항상 첫 번째 위치) */
  const PRODUCT_TAB_ID = 'tab-product';

  /* 상태 저장 키 (작업영역별) — 클래스 내에서 this.stateKey로 사용 */
  const STATE_KEY_PREFIX = 'ai-image-maker-state:';

  /* Replicate API 토큰 저장 키 */
  const REPLICATE_TOKEN_KEY = 'ai-image-maker-replicate-token';

  /* Replicate API 주소 저장 키 (Cloudflare Worker 프록시 URL) */
  const REPLICATE_URL_KEY = 'ai-image-maker-replicate-url';

  /* R2 이미지 다운로드 완료 전역 레지스트리 (이미지 관리 화면과 공유) */
  const R2_DOWNLOADED_KEY = 'ai-image-maker-r2-downloaded';

  /* 편집본 미리보기(IndexedDB) 키 접두어 — 표시용 축소 이미지를 보관 */
  const EDITED_THUMB_PREFIX = 'edited-thumb:';

  /* 저장 폴더(FileSystemDirectoryHandle) 저장 키 — 작업영역 공통 */
  const SAVE_DIR_KEY = 'ai-image-maker-save-dir';

  /* 모델별 스키마 기본값 저장 키 접두어 — 작업영역 공통 (새 작업영역·새 탭에 자동 적용)
     API 프로바이더별로 필드 체계가 달라 키를 분리합니다. (fal / replicate) */
  const SCHEMA_DEFAULTS_PREFIX = 'ai-image-maker-schema-defaults:';

  /* 이미지 생성 API 선택 저장 키 — [API 연결 설정]에서 fal / replicate 선택 */
  const IMG_PROVIDER_KEY = 'ai-image-maker-img-provider';

  /** 현재 이미지 생성 API (fal | replicate) — Replicate 이미지 모델이 없으면 fal로 폴백 */
  function currentProvider() {
    if (window.App.Storage.get(IMG_PROVIDER_KEY, 'fal') !== 'replicate') return 'fal';
    const schemas = window.App.SCHEMAS || {};
    const hasReplicate = Object.keys(schemas).some((key) => Boolean(schemas[key].replicate));
    return hasReplicate ? 'replicate' : 'fal';
  }

  /** 프로바이더별 스키마 기본값 저장 키 */
  function defaultsKey(provider) {
    return SCHEMA_DEFAULTS_PREFIX + (provider === 'replicate' ? 'replicate' : 'fal');
  }

  /* 프롬프트 관리 — 폴더/프롬프트 데이터 저장 키 */
  const PROMPT_FOLDERS_KEY = 'ai-image-maker-prompt-folders';

  /* 배경 프롬프트 — 폴더/프롬프트 데이터 저장 키 (프롬프트 관리와 별도) */
  const BG_PROMPT_FOLDERS_KEY = 'ai-image-maker-background-prompt-folders';
  const BG_PROMPT_DEFAULT_NAME = '새 폴더';

  /* 에셋 관리 — 폴더/에셋 데이터 저장 키 (AssetManager와 동일한 키) */
  const ASSETS_KEY = 'ai-image-maker-assets';

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  /** 배경 프롬프트 고유 ID 생성 */
  function bgUid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  /** 배경 프롬프트 썸네일 Blob 저장 키 */
  function bgThumbKey(folderId, promptId) {
    return 'bg-prompt-thumb:' + folderId + ':' + promptId;
  }

  function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  /** MIME 타입에 맞는 이미지 확장자 반환 (모를 땐 .png) */
  function mimeToExt(mime) {
    const m = String(mime || '').toLowerCase();
    if (m.indexOf('jpeg') !== -1 || m.indexOf('jpg') !== -1) return '.jpg';
    if (m.indexOf('png') !== -1) return '.png';
    if (m.indexOf('webp') !== -1) return '.webp';
    if (m.indexOf('gif') !== -1) return '.gif';
    if (m.indexOf('avif') !== -1) return '.avif';
    return '.png';
  }

  /** 에셋 이미지 Blob 저장 키 (AssetManager와 동일한 규칙) */
  function assetFileKey(assetId) {
    return 'asset-file:' + assetId;
  }

  /** 에셋 메타데이터 로드 (폴더/에셋 트리) */
  function readAssetsData() {
    const data = window.App.Storage.get(ASSETS_KEY, null) || {};
    return {
      folders: Array.isArray(data.folders) ? data.folders : [],
      assets: Array.isArray(data.assets) ? data.assets : []
    };
  }

  /** "N번" 구문을 찾아 첨부 이미지 넘버링 색상으로 강조한 HTML 생성
   *  (표시용 오버레이일 뿐, 실제 프롬프트 값에는 아무 영향 없음) */
  function renderPromptHighlight(value, attachmentCount) {
    let html = '';
    let last = 0;
    const re = /(\d+)번/g;
    let m;

    while ((m = re.exec(value)) !== null) {
      html += escapeHtml(value.slice(last, m.index));
      const n = parseInt(m[0], 10);
      if (n >= 1 && n <= attachmentCount) {
        const color = NUMBER_COLORS[(n - 1) % NUMBER_COLORS.length];
        html += '<mark class="im-prompt-num" style="color:' + color + '">' + escapeHtml(m[0]) + '</mark>';
      } else {
        html += escapeHtml(m[0]);
      }
      last = m.index + m[0].length;
    }
    html += escapeHtml(value.slice(last));
    return html;
  }

  class ImageMaker {
    constructor(mountEl, workspaceId, workspaceName) {
      this.mountEl = mountEl;
      this.workspaceId = workspaceId;
      this.workspaceName = workspaceName || '';
      this.stateKey = STATE_KEY_PREFIX + workspaceId;

      // 작업영역별 루트 요소 (캐싱 시 숨김/표시 전환에 사용)
      this.rootEl = document.createElement('div');
      this.rootEl.className = 'im-maker-root';
      this.rootEl.innerHTML = this._shellTemplate();
      this.mountEl.appendChild(this.rootEl);

      this.tabsListEl = this.rootEl.querySelector('.im-tabs__list');
      this.addBtn = this.rootEl.querySelector('.im-tabs__add');
      this.contextMenu = this.rootEl.querySelector('.im-tabs__context');
      this.workspacesEl = this.rootEl.querySelector('.im-workspaces');

      // 고정 상품정보 탭 (삭제 불가 · 항상 첫 번째 위치)
      this.productTabEl = this.rootEl.querySelector('.im-tab--product');
      this.productWorkspaceEl = this.rootEl.querySelector('.im-workspace--product');
      this.productTabEl.addEventListener('click', () => this._activateTab(PRODUCT_TAB_ID));
      this.productTabEl.addEventListener('contextmenu', (e) => e.preventDefault());

      // 상품정보 탭 컴포넌트 (상품 이미지 선택 · 도매거래처명 · 프롬프트 · 상품명 생성)
      this.productInfo = new window.App.ProductInfo(this.productWorkspaceEl, {
        workspaceId: this.workspaceId,
        request: (url, method, body, token) => this._replicateRequest(url, method, body, token),
        onPickWorkspaceImage: (tabId) => this._openWsImagePicker(tabId),
        onSave: () => this._scheduleSave()
      });

      this.tabs = [];
      this.workspaces = new Map();
      this.activeTabId = null;
      this.tabSeq = 0;
      this._attSeq = 0;
      this._resSeq = 0;
      this._pendingSeq = 0;
      this.sharedResults = []; // 작업영역 공통 생성 이미지 (작업영역의 모든 탭에서 공유)
      this._contextTabId = null;
      this._saveTimer = null;
      this._bound = false;

      // 탭 드래그&드롭 (인스턴스당 1회 생성, 숨김/표시 시 재사용)
      this.tabSortable = Sortable.create(this.tabsListEl, {
        animation: 150,
        draggable: '.im-tab',
        filter: '.im-tab--product',
        ghostClass: 'is-dragging',
        onEnd: () => this._syncTabOrder()
      });

      // 첨부 이미지 호버 시 크게 보여주는 고정 미리보기
      this.flyPreview = document.createElement('img');
      this.flyPreview.className = 'im-attach__fly';
      this.flyPreview.alt = '';
      this.flyPreview.hidden = true;
      document.body.appendChild(this.flyPreview);

      // 전체화면 이미지 뷰어 (라이트박스)
      this.lightboxEl = this._createLightbox();
      document.body.appendChild(this.lightboxEl);

      // 이미지 편집 모달 (비파괴 보정 — 인스턴스당 1개)
      this.editor = new window.App.ImageEditor();

      // 프롬프트 불러오기 팝업 (인스턴스당 1개)
      this.pickerTargetTabId = null;
      this.pickerFolderId = null;
      this.pickerEl = document.createElement('div');
      this.pickerEl.className = 'pm-modal im-prompt-picker';
      this.pickerEl.hidden = true;
      this.pickerEl.innerHTML = this._pickerShellTemplate();
      this.rootEl.appendChild(this.pickerEl);
      this._bindPickerEvents();

      // 배경 프롬프트 팝업 (인스턴스당 1개 — 클립보드 복사 전용 + 등록/관리)
      this.bgFolderId = null;
      this.bgEditingId = null;
      this.bgPendingThumb = null;
      this.bgModalThumbUrl = null;
      this.bgPickerEl = document.createElement('div');
      this.bgPickerEl.className = 'pm-modal im-bg-picker';
      this.bgPickerEl.hidden = true;
      this.bgPickerEl.innerHTML = this._bgPickerShellTemplate();
      this.rootEl.appendChild(this.bgPickerEl);

      // 배경 프롬프트 생성/수정 모달 (팝업 위에 표시)
      this.bgModalEl = document.createElement('div');
      this.bgModalEl.className = 'pm-modal im-bg-picker-modal';
      this.bgModalEl.hidden = true;
      this.bgModalEl.innerHTML = this._bgModalShellTemplate();
      this.rootEl.appendChild(this.bgModalEl);

      this._bindBgPickerEvents();

      // 에셋 선택 팝업 (참고 이미지로 첨부 — 인스턴스당 1개)
      this.assetPickerTabId = null;
      this.assetPickerFolderId = null;
      this.assetPickerEl = document.createElement('div');
      this.assetPickerEl.className = 'pm-modal im-asset-picker';
      this.assetPickerEl.hidden = true;
      this.assetPickerEl.innerHTML = this._assetPickerShellTemplate();
      this.rootEl.appendChild(this.assetPickerEl);
      this._bindAssetPickerEvents();

      // 작업영역 이미지 팝업 (작업영역 전체 생성 이미지를 참고 이미지로 첨부 — 인스턴스당 1개)
      this.wsImageTargetTabId = null;
      this.wsImageSelected = new Set(); // 다중 선택 상태
      this.wsImageEl = document.createElement('div');
      this.wsImageEl.className = 'pm-modal im-wsimage-picker';
      this.wsImageEl.hidden = true;
      this.wsImageEl.innerHTML = this._wsImagePickerShellTemplate();
      this.rootEl.appendChild(this.wsImageEl);
      this._bindWsImagePickerEvents();

      // 환율 로드 (비용 표시용, USD → KRW 자동 환율)
      this._usdKrw = 1345; // 초기 기본값 — _loadFxRate()에서 캐시/실시간 값으로 갱신
      this._loadFxRate();

      this._restoreState();
    }

    /** 이미지 제작 셸 (탭 바 + 워크스페이스 컨테이너) HTML */
    _shellTemplate() {
      return (
        '<div class="im-tabs">' +
          '<div class="im-tabs__list">' +
            '<div class="im-tab im-tab--product" data-tab-id="tab-product" title="상품정보 (고정 탭)">' +
              '<i class="fa-solid fa-shirt" aria-hidden="true"></i>' +
              '<span class="im-tab__label">상품정보</span>' +
            '</div>' +
          '</div>' +
          '<button type="button" class="im-tabs__add" title="새 탭 추가" aria-label="새 탭 추가">' +
            '<i class="fa-solid fa-plus"></i>' +
          '</button>' +
          '<div class="im-tabs__meta" title="작업영역 전체 탭에서 생성한 이미지의 사용 비용 합계">' +
            '<i class="fa-solid fa-coins" aria-hidden="true"></i>' +
            '<span class="im-tabs__meta-total">총 ₩0</span>' +
          '</div>' +
          '<div class="im-tabs__context" hidden>' +
            '<button type="button" data-action="rename"><i class="fa-solid fa-pen"></i><span>이름 변경</span></button>' +
            '<button type="button" class="is-danger" data-action="close"><i class="fa-solid fa-trash-can"></i><span>탭 삭제</span></button>' +
          '</div>' +
        '</div>' +
        // 상품정보 탭 내용은 ProductInfo 컴포넌트가 채웁니다
        '<div class="im-workspaces">' +
          '<div class="im-workspace im-workspace--product" data-tab-id="tab-product"></div>' +
        '</div>'
      );
    }

    /** 프롬프트 불러오기 팝업 셸 HTML */
    _pickerShellTemplate() {
      return (
        '<div class="im-prompt-picker__dialog" role="dialog" aria-modal="true" aria-label="프롬프트 불러오기">' +
          '<header class="im-prompt-picker__header">' +
            '<h2><i class="fa-solid fa-bookmark" aria-hidden="true"></i> 프롬프트 불러오기</h2>' +
            '<button type="button" class="im-prompt-picker__close" title="닫기">' +
              '<i class="fa-solid fa-xmark" aria-hidden="true"></i>' +
            '</button>' +
          '</header>' +
          '<div class="im-prompt-picker__body">' +
            '<div class="im-prompt-picker__folders">' +
              '<p class="pm-empty" hidden>아직 폴더가 없습니다.<br>프롬프트 관리 화면에서 폴더와 프롬프트를 만들어보세요.</p>' +
              '<ul class="pm-list" hidden></ul>' +
            '</div>' +
            '<div class="im-prompt-picker__detail" hidden>' +
              '<div class="im-prompt-picker__detail-header">' +
                '<button type="button" class="im-prompt-picker__back" title="폴더 목록으로">' +
                  '<i class="fa-solid fa-chevron-left" aria-hidden="true"></i>' +
                '</button>' +
                '<span class="im-prompt-picker__title"></span>' +
              '</div>' +
              '<p class="pm-prompts-empty" hidden>아직 프롬프트가 없습니다.</p>' +
              '<ul class="pm-prompts" hidden></ul>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }

    /** 작업영역 표시 (캐싱된 인스턴스 재사용) */
    show() {
      if (!this._bound) {
        this._bindGlobalEvents();
        this._bound = true;
      }
      this.rootEl.classList.add('is-shown');
    }

    /** 작업영역 숨김 (상태 저장 + 이벤트 해제, DOM은 유지) */
    hide() {
      clearTimeout(this._saveTimer);
      this._saveState();
      this._hidePreview();
      this._closeLightbox();

      if (this._bound) {
        this._unbindGlobalEvents();
        this._bound = false;
      }
      this.rootEl.classList.remove('is-shown');
    }

    /** 인스턴스 완전 정리 (작업영역 삭제 시) */
    destroy() {
      clearTimeout(this._saveTimer);
      this._saveState();

      if (this._bound) {
        this._unbindGlobalEvents();
        this._bound = false;
      }

      this.workspaces.forEach((ws) => {
        if (ws.sortable) ws.sortable.destroy();
        ws.attachments.forEach((a) => URL.revokeObjectURL(a.url));
      });
      if (this.tabSortable) this.tabSortable.destroy();

      document.removeEventListener('keydown', this._lightboxKeyHandler);
      this.lightboxEl.remove();
      if (this.editor) { this.editor.close(); this.editor.el.remove(); }
      this.flyPreview.remove();
      this.rootEl.remove();
    }

    _bindGlobalEvents() {
      this._addTabHandler = () => this._addTab();
      this._renameTabHandler = () => {
        if (this._contextTabId) this._renameTab(this._contextTabId);
        this._closeContextMenu();
      };
      this._closeTabHandler = () => {
        if (this._contextTabId) this._closeTab(this._contextTabId);
        this._closeContextMenu();
      };
      this._docClickHandler = () => this._closeContextMenu();
      this._docContextMenuHandler = (e) => {
        if (!e.target.closest('.im-tab')) this._closeContextMenu();
      };
      this._resizeHandler = () => {
        this._closeContextMenu();
        this._hidePreview();
      };
      this._tabsScrollHandler = () => this._closeContextMenu();

      this.addBtn.addEventListener('click', this._addTabHandler);
      this.contextMenu.querySelector('[data-action="rename"]').addEventListener('click', this._renameTabHandler);
      this.contextMenu.querySelector('[data-action="close"]').addEventListener('click', this._closeTabHandler);
      document.addEventListener('click', this._docClickHandler);
      document.addEventListener('contextmenu', this._docContextMenuHandler);
      window.addEventListener('resize', this._resizeHandler);
      this.tabsListEl.addEventListener('scroll', this._tabsScrollHandler);
    }

    _unbindGlobalEvents() {
      this.addBtn.removeEventListener('click', this._addTabHandler);
      this.contextMenu.querySelector('[data-action="rename"]').removeEventListener('click', this._renameTabHandler);
      this.contextMenu.querySelector('[data-action="close"]').removeEventListener('click', this._closeTabHandler);
      document.removeEventListener('click', this._docClickHandler);
      document.removeEventListener('contextmenu', this._docContextMenuHandler);
      window.removeEventListener('resize', this._resizeHandler);
      this.tabsListEl.removeEventListener('scroll', this._tabsScrollHandler);
    }

    /* ---------- 탭 관리 ---------- */

    _addTab(options) {
      const opts = options || {};
      const restoring = Boolean(opts.id);

      if (restoring) {
        const n = parseInt(String(opts.id).replace('tab-', ''), 10);
        if (n > this.tabSeq) this.tabSeq = n;
      } else {
        this.tabSeq += 1;
      }

      const tabId = opts.id || 'tab-' + this.tabSeq;
      const title = opts.title || '작업 ' + this.tabSeq;

      const tabEl = document.createElement('div');
      tabEl.className = 'im-tab';
      tabEl.dataset.tabId = tabId;
      tabEl.innerHTML = '<span class="im-tab__label">' + escapeHtml(title) + '</span>' +
        '<span class="im-tab__cost"></span>';

      this.tabsListEl.appendChild(tabEl);
      tabEl.addEventListener('click', () => this._activateTab(tabId));
      tabEl.addEventListener('contextmenu', (e) => this._openContextMenu(e, tabId));

      const wsEl = document.createElement('div');
      wsEl.className = 'im-workspace';
      wsEl.dataset.tabId = tabId;
      wsEl.innerHTML = this._workspaceTemplate();
      this.workspacesEl.appendChild(wsEl);
      this._setupWorkspace(tabId, wsEl);

      this.tabs.push({ id: tabId, title, el: tabEl });

      // 저장된 상태 복원
      if (opts.wsState) {
        const ws = this.workspaces.get(tabId);

        if (opts.wsState.prompt) ws.promptEl.value = opts.wsState.prompt;
        if (opts.wsState.model) ws.el.querySelector('.im-generate__model').value = opts.wsState.model;
        this._applySchema(ws.el, opts.wsState.schema);

        const schemaBody = ws.el.querySelector('.im-schema__body');
        if (opts.wsState.schemaOpen) {
          schemaBody.hidden = false;
          ws.el.querySelector('.im-schema__toggle').setAttribute('aria-expanded', 'true');
          ws.el.querySelector('.im-schema__toggle').classList.add('is-open');
        }

        // Replicate 연결 설정 펼침/접힘 복원
        if (opts.wsState.connectOpen) {
          this._setConnectOpen(ws.el, true);
        }

        ws.results = (opts.wsState.results || []).map((r) => ({
          id: r.id,
          prompt: r.prompt,
          model: r.model,
          provider: r.provider || 'fal',
          gradient: r.gradient,
          url: r.url,
          r2Key: r.r2Key,
          thumbKey: r.thumbKey || null,
          thumbUrl: null,
          costUsd: Number(r.costUsd) || unitCostUsd(r.model, r.schema, false, r.provider || 'fal'), // 구버전 데이터는 스키마로 역산
          schema: r.schema,
          time: new Date(r.time),
          downloaded: Boolean(r.downloaded),
          edit: r.edit || null,
          editedThumbUrl: null,
          editedDownloaded: Boolean(r.editedDownloaded)
        }));
        ws.attachments = (opts.wsState.attachments || []).map((a) => ({
          id: a.id,
          name: a.name || 'image',
          size: a.size || 0,
          type: a.type || 'image/*',
          isBase: Boolean(a.isBase),
          file: null,
          url: ''
        }));

        // 썸네일 크기 복원
        if (opts.wsState.thumbSize) {
          const sizeInput = ws.el.querySelector('.im-results__size');
          const resultsGrid = ws.el.querySelector('.im-results__grid');
          sizeInput.value = opts.wsState.thumbSize;
          resultsGrid.style.setProperty('--thumb-size', opts.wsState.thumbSize + 'px');
        }

        this._renderResults(tabId);
        this._renderAttachments(tabId);
        this._updatePromptHighlight(tabId);

        // 마지막으로 적용한 랜덤 프롬프트의 참고 이미지 복원
        if (opts.wsState.lastRandomPrompt) {
          ws.lastRandomPrompt = opts.wsState.lastRandomPrompt;
          this._renderPromptSource(tabId);
        }
      } else {
        // 새 탭 — 전역으로 저장된 모델별 스키마 기본값 적용 (다른 작업영역과 동일한 기본 설정)
        this._applySchema(this.workspaces.get(tabId).el, window.App.Storage.get(defaultsKey(currentProvider()), null));
      }

      this._activateTab(tabId);
    }

    _activateTab(tabId) {
      this.activeTabId = tabId;
      const isProduct = tabId === PRODUCT_TAB_ID;
      this.productTabEl.classList.toggle('is-active', isProduct);
      this.productWorkspaceEl.classList.toggle('is-active', isProduct);
      this.tabs.forEach((t) => t.el.classList.toggle('is-active', t.id === tabId));
      this.workspaces.forEach((ws, id) => ws.el.classList.toggle('is-active', id === tabId));
      this._hidePreview();
      this._scheduleSave();
    }

    _closeTab(tabId) {
      const idx = this.tabs.findIndex((t) => t.id === tabId);
      if (idx === -1) return;

      const [tab] = this.tabs.splice(idx, 1);
      const ws = this.workspaces.get(tabId);

      ws.attachments.forEach((a) => {
        URL.revokeObjectURL(a.url);
        window.App.Storage.idbDelete('attachment:' + this.workspaceId + ':' + tabId + ':' + a.id);
      });
      if (ws.sortable) ws.sortable.destroy();

      tab.el.remove();
      ws.el.remove();
      this.workspaces.delete(tabId);

      if (this.tabs.length === 0) {
        this._addTab();
      } else if (this.activeTabId === tabId) {
        const next = this.tabs[Math.min(idx, this.tabs.length - 1)];
        this._activateTab(next.id);
      }
      this._scheduleSave();
    }

    /** 탭 이름 인라인 편집 (우클릭 메뉴 → 이름 변경) */
    _renameTab(tabId) {
      const tab = this.tabs.find((t) => t.id === tabId);
      if (!tab) return;

      const labelEl = tab.el.querySelector('.im-tab__label');
      const current = tab.title;

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'im-tab__input';
      input.value = current;
      input.maxLength = 30;

      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        tab.title = value;
        const newLabel = document.createElement('span');
        newLabel.className = 'im-tab__label';
        newLabel.textContent = value;
        input.replaceWith(newLabel);
        this._scheduleSave();
      };

      labelEl.replaceWith(input);
      input.focus();
      input.select();

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(input.value.trim() || current);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finish(current);
        }
      });
      input.addEventListener('blur', () => finish(input.value.trim() || current));
    }

    /** 드래그&드롭 후 탭 배열을 DOM 순서와 동기화 */
    _syncTabOrder() {
      const order = Array.from(this.tabsListEl.querySelectorAll('.im-tab')).map((el) => el.dataset.tabId);
      this.tabs.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      this._scheduleSave();
    }

    /* ---------- 탭 우클릭 컨텍스트 메뉴 ---------- */

    _openContextMenu(e, tabId) {
      e.preventDefault();
      e.stopPropagation();
      this._contextTabId = tabId;
      this.contextMenu.hidden = false;

      // 화면 밖으로 나가지 않도록 위치 조정
      const menuW = this.contextMenu.offsetWidth;
      const menuH = this.contextMenu.offsetHeight;
      let left = e.clientX;
      let top = e.clientY;
      if (left + menuW > window.innerWidth - 8) left = Math.max(8, window.innerWidth - menuW - 8);
      if (top + menuH > window.innerHeight - 8) top = Math.max(8, window.innerHeight - menuH - 8);
      this.contextMenu.style.left = left + 'px';
      this.contextMenu.style.top = top + 'px';
    }

    _closeContextMenu() {
      this.contextMenu.hidden = true;
      this._contextTabId = null;
    }

    /* ---------- 워크스페이스 템플릿 ---------- */

    /** 현재 이미지 생성 API에서 지원하는 모델 키 (Replicate 스키마가 없는 모델은 fal에서만 노출) */
    _supportedModels(provider) {
      return Object.keys(window.App.SCHEMAS).filter(
        (key) => provider === 'fal' || Boolean(window.App.SCHEMAS[key].replicate)
      );
    }

    /** Replicate 이미지 모델 보유 여부 (없으면 API 선택에서 Replicate 옵션을 숨긴다) */
    _hasReplicateModels() {
      return this._supportedModels('replicate').length > 0;
    }

    _workspaceTemplate() {
      const provider = currentProvider();
      const models = this._supportedModels(provider);
      const schemaPanels = models
        .map((key) => this._modelPanelTemplate(key, provider))
        .join('');

      const modelOptions = models
        .map((key) => '<option value="' + key + '">' + MODEL_NAMES[key] + '</option>')
        .join('');

      return (
        '<section class="im-schema">' +
          '<button type="button" class="im-schema__toggle" aria-expanded="false">' +
            '<i class="fa-solid fa-sliders"></i>' +
            '<span>모델별 스키마 설정</span>' +
            '<i class="fa-solid fa-chevron-down im-schema__chevron"></i>' +
          '</button>' +
          '<div class="im-schema__body" hidden>' + schemaPanels + '</div>' +
        '</section>' +

        '<div class="im-work">' +
          '<section class="im-attach">' +
            '<div class="im-attach__head">' +
              '<h2 class="im-attach__title"><i class="fa-solid fa-paperclip"></i> 참고 이미지</h2>' +
              '<div class="im-attach__actions">' +
                '<button type="button" class="im-attach__asset" title="등록된 에셋에서 참고 이미지 선택">' +
                  '<i class="fa-solid fa-layer-group"></i> 에셋' +
                '</button>' +
                '<button type="button" class="im-attach__asset im-attach__wsimage" title="이 작업영역에서 생성한 이미지를 참고 이미지로 첨부">' +
                  '<i class="fa-solid fa-images"></i> 작업영역' +
                '</button>' +
                '<button type="button" class="im-attach__add"><i class="fa-solid fa-image"></i> 이미지 첨부</button>' +
              '</div>' +
            '</div>' +
            '<input type="file" class="im-attach__input" accept="image/*" multiple hidden>' +
            '<div class="im-attach__drop">' +
              '<i class="fa-solid fa-cloud-arrow-up"></i>' +
              '<p>이미지를 클릭하거나 끌어서 놓으세요</p>' +
              '<span>여러 개를 첨부할 수 있고 드래그로 순서를 바꿀 수 있습니다</span>' +
            '</div>' +
            '<ul class="im-attach__list"></ul>' +
          '</section>' +

          '<section class="im-generate">' +
            '<div class="im-connect">' +
              '<button type="button" class="im-connect__toggle" aria-expanded="false">' +
                '<i class="fa-solid fa-plug" aria-hidden="true"></i>' +
                '<span>API 연결 설정</span>' +
                '<i class="fa-solid fa-chevron-down im-connect__chevron" aria-hidden="true"></i>' +
              '</button>' +
              '<div class="im-connect__body" hidden>' +
                '<label class="im-generate__field">' +
                  '<span class="im-generate__label">이미지 생성 API</span>' +
                  '<select class="im-generate__provider">' +
                    '<option value="fal"' + (provider === 'fal' ? ' selected' : '') + '>fal.ai</option>' +
                    (this._hasReplicateModels()
                      ? '<option value="replicate"' + (provider === 'replicate' ? ' selected' : '') + '>Replicate</option>'
                      : '') +
                  '</select>' +
                '</label>' +
                '<label class="im-generate__field">' +
                  '<span class="im-generate__label">Worker 주소 (CORS 프록시 · R2 이미지 서빙)</span>' +
                  '<input class="im-generate__apiurl" type="text" placeholder="https://내워커.xxx.workers.dev" autocomplete="off">' +
                '</label>' +
                '<label class="im-generate__field">' +
                  '<span class="im-generate__label">fal.ai API 키 (이미지 생성)</span>' +
                  '<input class="im-generate__falkey" type="password" placeholder="key_id:key_secret" autocomplete="off">' +
                '</label>' +
                '<label class="im-generate__field">' +
                  '<span class="im-generate__label">Replicate API 키 (상품명 · 프롬프트 생성)</span>' +
                  '<input class="im-generate__apikey" type="password" placeholder="r8_... 토큰 입력" autocomplete="off">' +
                '</label>' +
              '</div>' +
            '</div>' +
            '<label class="im-generate__field">' +
              '<span class="im-generate__label">모델 선택</span>' +
              '<select class="im-generate__model">' + modelOptions + '</select>' +
            '</label>' +
            '<label class="im-generate__field im-generate__field--grow">' +
              '<div class="im-generate__label-row">' +
                '<span class="im-generate__label">프롬프트</span>' +
                '<div class="im-generate__prompt-actions">' +
                  '<button type="button" class="im-generate__bg-list" title="배경 프롬프트 (클립보드 복사 전용)">' +
                    '<i class="fa-solid fa-mountain-sun" aria-hidden="true"></i> 배경' +
                  '</button>' +
                  '<button type="button" class="im-generate__prompt-list" title="저장된 프롬프트 불러오기">' +
                    '<i class="fa-solid fa-bookmark" aria-hidden="true"></i> 불러오기' +
                  '</button>' +
                  '<button type="button" class="im-generate__random-list" title="저장된 프롬프트 중 랜덤 적용">' +
                    '<i class="fa-solid fa-shuffle" aria-hidden="true"></i> 랜덤' +
                  '</button>' +
                '</div>' +
              '</div>' +
              '<div class="im-generate__prompt-wrap">' +
                '<div class="im-generate__highlight" aria-hidden="true"></div>' +
                '<textarea class="im-generate__prompt" rows="6" placeholder="첨부 이미지를 참조하려면 1번, 2번 처럼 번호를 언급해보세요..."></textarea>' +
              '</div>' +
            '</label>' +
            '<div class="im-generate__prompt-source" hidden>' +
              '<span class="im-generate__prompt-source-thumb">' +
                '<img class="im-generate__prompt-source-img" alt="" hidden>' +
                '<i class="fa-regular fa-image im-generate__prompt-source-ph" aria-hidden="true"></i>' +
              '</span>' +
              '<span class="im-generate__prompt-source-name"></span>' +
              '<span class="im-generate__prompt-source-preview" hidden>' +
                '<img class="im-generate__prompt-source-preview-img" alt="">' +
              '</span>' +
            '</div>' +
            '<button type="button" class="im-generate__btn">' +
              '<i class="fa-solid fa-wand-magic-sparkles"></i><span>이미지 생성</span>' +
            '</button>' +
            '<div class="im-generate__batch-row">' +
              '<button type="button" class="im-generate__batch" title="기준이미지 1장 + 참고이미지를 페어로 묶어 한 번에 여러 장 생성">' +
                '<i class="fa-solid fa-bolt"></i><span>대량생성</span>' +
              '</button>' +
              '<button type="button" class="im-generate__batch-stop" hidden>' +
                '<i class="fa-solid fa-circle-stop"></i><span>중지</span>' +
              '</button>' +
            '</div>' +
            '<p class="im-generate__status" hidden></p>' +
          '</section>' +
          '<section class="im-results">' +
          '<header class="im-section-title">' +
            '<h2><i class="fa-solid fa-images"></i> 생성된 이미지</h2>' +
            '<div class="im-results__tools">' +
              '<button type="button" class="im-results__select" title="이미지 선택"><i class="fa-solid fa-check-square"></i><span>이미지 선택</span></button>' +
              '<button type="button" class="im-results__download-all" hidden><i class="fa-solid fa-download"></i><span>다운로드 (0)</span></button>' +
              '<button type="button" class="im-results__edited-all" hidden><i class="fa-solid fa-file-export"></i><span>편집본 (0)</span></button>' +
              '<button type="button" class="im-results__edit-all" hidden><i class="fa-solid fa-sliders"></i><span>편집 (0)</span></button>' +
              '<input type="range" class="im-results__size" min="100" max="260" step="10" value="140" title="썸네일 크기 조절">' +
              '<span class="im-results__count">0장</span>' +
            '</div>' +
          '</header>' +
          '<p class="im-results__notice" hidden></p>' +
          '<p class="im-results__empty">아직 생성된 이미지가 없습니다.<br>프롬프트를 입력하고 [이미지 생성] 버튼을 눌러보세요.</p>' +
          '<div class="im-results__grid" hidden></div>' +
          '</section>' +
        '</div>'
      );
    }

    _modelPanelTemplate(key, provider) {
      const model = window.App.SCHEMAS[key];
      const spec = window.App.schemaFor(key, provider);
      const fields = spec.fields.map((f) => this._fieldTemplate(f)).join('');
      const slug = provider === 'replicate' ? (model.replicate || '') : model.slug;
      return (
        '<div class="im-schema__model" data-model="' + key + '">' +
          '<header class="im-schema__model-header">' +
            '<div class="im-schema__model-badge"><i class="' + model.icon + '"></i></div>' +
            '<div class="im-schema__model-meta">' +
              '<h3>' + model.name + '</h3>' +
              '<p>' + slug + '</p>' +
            '</div>' +
          '</header>' +
          '<div class="im-schema__fields">' + fields + '</div>' +
        '</div>'
      );
    }

    /** 스키마 패널 전체를 선택된 이미지 생성 API 기준으로 다시 그린다 (펼침 상태 유지) */
    _renderSchemaBody(el, provider) {
      const body = el.querySelector('.im-schema__body');
      const open = !body.hidden;
      body.innerHTML = this._supportedModels(provider)
        .map((key) => this._modelPanelTemplate(key, provider))
        .join('');
      body.hidden = !open;
    }

    /** 이미지 생성 API 변경 — 모든 탭의 스키마 패널을 다시 그리고 저장된 기본값 적용 */
    _applyProvider(provider) {
      const defaults = window.App.Storage.get(defaultsKey(provider), null);
      const models = this._supportedModels(provider);
      const modelOptions = models
        .map((key) => '<option value="' + key + '">' + MODEL_NAMES[key] + '</option>')
        .join('');

      this.workspaces.forEach((ws) => {
        const select = ws.el.querySelector('.im-generate__provider');
        if (select) select.value = provider;

        // 모델 목록도 현재 API 기준으로 재구성 (Replicate 미지원 모델 제외)
        const modelSelect = ws.el.querySelector('.im-generate__model');
        if (modelSelect) {
          const current = modelSelect.value;
          modelSelect.innerHTML = modelOptions;
          modelSelect.value = models.indexOf(current) !== -1 ? current : modelSelect.options[0].value;
        }

        this._renderSchemaBody(ws.el, provider);
        this._applySchema(ws.el, defaults);
      });
    }

    _fieldTemplate(f) {
      const tip = f.description ? ' title="' + escapeHtml(f.description) + '"' : '';

      if (f.type === 'select') {
        const opts = f.options
          .map((o) => {
            const text = (f.optionLabels && f.optionLabels[o]) || o;
            return '<option value="' + o + '"' + (o === f.default ? ' selected' : '') + '>' + escapeHtml(text) + '</option>';
          })
          .join('');
        return (
          '<label class="im-field"' + tip + '>' +
            '<span class="im-field__label">' + f.label + '</span>' +
            '<select class="im-field__control" data-key="' + f.key + '">' + opts + '</select>' +
          '</label>'
        );
      }

      if (f.type === 'checkbox') {
        return (
          '<label class="im-field im-field--check"' + tip + '>' +
            '<input class="im-field__control" type="checkbox" data-key="' + f.key + '"' + (f.default ? ' checked' : '') + '>' +
            '<span class="im-field__label">' + f.label + '</span>' +
          '</label>'
        );
      }

      if (f.type === 'password') {
        return (
          '<label class="im-field"' + tip + '>' +
            '<span class="im-field__label">' + f.label + '</span>' +
            '<input class="im-field__control" type="password" data-key="' + f.key + '" placeholder="' + (f.placeholder || '') + '" autocomplete="off">' +
          '</label>'
        );
      }

      if (f.type === 'text') {
        return (
          '<label class="im-field"' + tip + '>' +
            '<span class="im-field__label">' + f.label + '</span>' +
            '<input class="im-field__control" type="text" data-key="' + f.key + '" placeholder="' + escapeHtml(f.placeholder || '') + '" value="' + escapeHtml(f.default || '') + '" autocomplete="off">' +
          '</label>'
        );
      }

      return (
        '<label class="im-field"' + tip + '>' +
          '<span class="im-field__label">' + f.label + '</span>' +
          '<input class="im-field__control" type="number" data-key="' + f.key + '" value="' + f.default + '" min="' + (f.min ?? '') + '" max="' + (f.max ?? '') + '">' +
        '</label>'
      );
    }

    /* ---------- 워크스페이스 초기화 ---------- */

    _setupWorkspace(tabId, el) {
      const schemaToggle = el.querySelector('.im-schema__toggle');
      const schemaBody = el.querySelector('.im-schema__body');
      schemaToggle.addEventListener('click', () => {
        const open = schemaBody.hidden;
        schemaBody.hidden = !open;
        schemaToggle.setAttribute('aria-expanded', String(open));
        schemaToggle.classList.toggle('is-open', open);
        this._scheduleSave();
      });

      const input = el.querySelector('.im-attach__input');
      const assetBtn = el.querySelector('.im-attach__asset');
      const addBtn = el.querySelector('.im-attach__add');
      const drop = el.querySelector('.im-attach__drop');
      const listEl = el.querySelector('.im-attach__list');

      // 에셋 팝업 → 참고 이미지(첨부)로 불러오기
      assetBtn.addEventListener('click', () => this._openAssetPicker(tabId));

      // 작업영역 이미지 팝업 → 작업영역 전체 생성 이미지를 참고 이미지로 불러오기
      el.querySelector('.im-attach__wsimage').addEventListener('click', () => this._openWsImagePicker(tabId));

      addBtn.addEventListener('click', () => input.click());
      drop.addEventListener('click', () => input.click());
      input.addEventListener('change', () => {
        this._addFiles(tabId, Array.from(input.files));
        input.value = '';
      });

      // 드래그&드롭은 첨부 영역 전체에서 허용 (첨부가 있어 드롭존이 숨겨져도 동작)
      const attachEl = el.querySelector('.im-attach');
      ['dragenter', 'dragover'].forEach((ev) => {
        attachEl.addEventListener(ev, (e) => {
          e.preventDefault();
          if (e.dataTransfer && e.dataTransfer.types.includes('Files')) {
            attachEl.classList.add('is-dragover');
          }
        });
      });
      attachEl.addEventListener('dragleave', (e) => {
        if (attachEl.contains(e.relatedTarget)) return;
        attachEl.classList.remove('is-dragover');
      });
      attachEl.addEventListener('drop', (e) => {
        e.preventDefault();
        attachEl.classList.remove('is-dragover');
        // 실제 파일 드롭일 때만 첨부 추가 (내부 드래그 순서 변경은 SortableJS가 처리)
        if (!e.dataTransfer || !e.dataTransfer.types.includes('Files')) return;
        this._addFiles(tabId, Array.from(e.dataTransfer.files));
      });

      const sortable = Sortable.create(listEl, {
        animation: 150,
        handle: '.im-attach__handle',
        ghostClass: 'is-drag',
        onEnd: () => this._syncAttachmentOrder(tabId)
      });

      el.querySelector('.im-generate__btn').addEventListener('click', () => this._generate(tabId, el));
      el.querySelector('.im-generate__batch').addEventListener('click', () => this._generateBatch(tabId, el));
      el.querySelector('.im-generate__batch-stop').addEventListener('click', () => this._stopBatch(tabId));

      // 프롬프트 불러오기 버튼
      el.querySelector('.im-generate__prompt-list').addEventListener('click', () => this._openPromptPicker(tabId));

      // 랜덤 프롬프트 적용 버튼 (프롬프트 대량요청 JSON에서 1개 선택)
      el.querySelector('.im-generate__random-list').addEventListener('click', () => this._applyRandomPosePrompt(tabId, el));

      // 배경 프롬프트 팝업 버튼 (클립보드 복사 전용 — 프롬프트 내용창은 변경하지 않음)
      el.querySelector('.im-generate__bg-list').addEventListener('click', () => this._openBgPromptPicker());

      // 썸네일 크기 조절 슬라이더
      const sizeInput = el.querySelector('.im-results__size');
      const resultsGrid = el.querySelector('.im-results__grid');
      sizeInput.addEventListener('input', () => {
        resultsGrid.style.setProperty('--thumb-size', sizeInput.value + 'px');
        this._scheduleSave();
      });

      // 이미지 선택 / 일괄 다운로드
      el.querySelector('.im-results__select').addEventListener('click', () => {
        const ws = this.workspaces.get(tabId);
        ws.selectMode = !ws.selectMode;
        if (!ws.selectMode) ws.selected.clear();
        this._renderResults(tabId);
      });
      el.querySelector('.im-results__download-all').addEventListener('click', () => this._downloadSelected(tabId));
      el.querySelector('.im-results__edited-all').addEventListener('click', () => this._downloadEditedSelected(tabId));
      el.querySelector('.im-results__edit-all').addEventListener('click', () => this._openEditorForSelected(tabId));

      // 프롬프트 "N번" 강조 오버레이 연동
      const promptEl = el.querySelector('.im-generate__prompt');
      const highlightEl = el.querySelector('.im-generate__highlight');

      const syncHighlight = () => this._updatePromptHighlight(tabId);
      promptEl.addEventListener('input', () => {
        const ws = this.workspaces.get(tabId);
        if (ws && ws.lastRandomPrompt) this._clearPromptSource(tabId);
        syncHighlight();
        this._scheduleSave();
      });
      promptEl.addEventListener('scroll', () => {
        highlightEl.scrollTop = promptEl.scrollTop;
        highlightEl.scrollLeft = promptEl.scrollLeft;
      });
      if ('ResizeObserver' in window) {
        new ResizeObserver(syncHighlight).observe(promptEl);
      }

      // 모델/스키마 변경 시 저장 (스키마 값은 전역 기본값으로도 저장 → 새 작업영역에 적용)
      el.querySelector('.im-generate__model').addEventListener('change', () => this._scheduleSave());
      schemaBody.addEventListener('change', () => {
        this._saveSchemaDefaults(el);
        this._scheduleSave();
      });

      // 이미지 생성 API 선택 (fal · Replicate) — 전역 설정, 변경 시 모든 탭의 스키마 패널 재구성
      const providerEl = el.querySelector('.im-generate__provider');
      providerEl.value = currentProvider();
      providerEl.addEventListener('change', () => {
        window.App.Storage.set(IMG_PROVIDER_KEY, providerEl.value);
        this._applyProvider(providerEl.value);
        this._scheduleSave();
      });

      // Worker 주소 (전역 저장소와 동기화 — fal·Replicate 프록시 + R2 이미지 서빙 공용)
      const apiUrlEl = el.querySelector('.im-generate__apiurl');
      apiUrlEl.value = window.App.Storage.get(REPLICATE_URL_KEY, '') || '';
      apiUrlEl.addEventListener('change', () => {
        window.App.Storage.set(REPLICATE_URL_KEY, apiUrlEl.value.trim());
      });

      // fal.ai API 키 (이미지 생성용)
      const falKeyEl = el.querySelector('.im-generate__falkey');
      falKeyEl.value = window.App.Fal.apiKey();
      falKeyEl.addEventListener('change', () => window.App.Fal.setApiKey(falKeyEl.value));

      // Replicate API 키 (상품명·프롬프트 생성용)
      const apiKeyEl = el.querySelector('.im-generate__apikey');
      apiKeyEl.value = window.App.Storage.get(REPLICATE_TOKEN_KEY, '') || '';
      apiKeyEl.addEventListener('change', () => {
        window.App.Storage.set(REPLICATE_TOKEN_KEY, apiKeyEl.value.trim());
      });

      // API 연결 설정 토글 (Worker 주소·fal 키·Replicate 키 접기/펼치기)
      el.querySelector('.im-connect__toggle').addEventListener('click', () => {
        const open = el.querySelector('.im-connect__body').hidden;
        this._setConnectOpen(el, open);
        this._scheduleSave();
      });

      this.workspaces.set(tabId, {
        el, sortable, listEl, promptEl, highlightEl,
        attachments: [], results: [], pending: [], activeGens: 0,
        selectMode: false, selected: new Set(),
        visibleCount: 30, // 증분 로딩 단위 (처음에 30장만 렌더링)
        lastRandomPrompt: null,
        lastRandomThumbUrl: ''
      });
    }

    /** API 연결 설정(Worker 주소/fal 키/Replicate 키) 펼침/접힘 상태 적용 */
    _setConnectOpen(el, open) {
      const body = el.querySelector('.im-connect__body');
      const toggle = el.querySelector('.im-connect__toggle');
      body.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.classList.toggle('is-open', open);
    }

    /* ---------- 이미지 첨부 ---------- */

    _addFiles(tabId, files) {
      const ws = this.workspaces.get(tabId);
      files
        .filter((f) => f.type.startsWith('image/'))
        .forEach((file) => {
          this._attSeq += 1;
          ws.attachments.push({
            id: 'att-' + this._attSeq,
            file,
            name: file.name,
            size: file.size,
            type: file.type,
            url: URL.createObjectURL(file)
          });
        });
      this._renderAttachments(tabId);
    }

    _removeAttachment(tabId, attId) {
      const ws = this.workspaces.get(tabId);
      const att = ws.attachments.find((a) => a.id === attId);
      if (att) URL.revokeObjectURL(att.url);
      ws.attachments = ws.attachments.filter((a) => a.id !== attId);
      // 삭제된 첨부의 Blob도 함께 제거 (IndexedDB 쓰레기 누적 방지 — _closeTab과 동일)
      window.App.Storage.idbDelete('attachment:' + this.workspaceId + ':' + tabId + ':' + attId);
      // 삭제된 항목 위에 마우스가 있어도 mouseleave가 발생하지 않으므로 미리보기 즉시 닫기
      this._hidePreview();
      this._renderAttachments(tabId);
    }

    /** 기준 이미지 지정/해제 (대량생성용 — 1장만 지정 가능) */
    _setBaseAttachment(tabId, attId) {
      const ws = this.workspaces.get(tabId);
      const target = ws.attachments.find((a) => a.id === attId);
      if (!target) return;
      const next = !target.isBase;
      ws.attachments.forEach((a) => { a.isBase = false; });
      target.isBase = next;
      this._renderAttachments(tabId);
    }

    _syncAttachmentOrder(tabId) {
      const ws = this.workspaces.get(tabId);
      const order = Array.from(ws.listEl.querySelectorAll('.im-attach__item')).map((li) => li.dataset.attId);
      ws.attachments.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      this._renderAttachments(tabId);
    }

    _renderAttachments(tabId) {
      const ws = this.workspaces.get(tabId);
      ws.listEl.innerHTML = ws.attachments
        .map((a, i) => {
          const numColor = NUMBER_COLORS[i % NUMBER_COLORS.length];
          const thumb = a.url
            ? '<img src="' + a.url + '" alt="' + escapeHtml(a.name) + '" class="im-attach__thumb">'
            : '<span class="im-attach__thumb im-attach__thumb--empty"><i class="fa-solid fa-image"></i></span>';
          return (
            '<li class="im-attach__item' + (a.isBase ? ' is-base' : '') + '" data-att-id="' + a.id + '">' +
              '<span class="im-attach__num" style="background:' + numColor + '">' + (i + 1) + '</span>' +
              '<span class="im-attach__handle"><i class="fa-solid fa-grip-vertical"></i></span>' +
              thumb +
              '<div class="im-attach__meta">' +
                '<span class="im-attach__nameline">' +
                  '<span class="im-attach__name" title="' + escapeHtml(a.name) + '">' + escapeHtml(a.name) + '</span>' +
                  (a.isBase ? '<span class="im-attach__badge">기준</span>' : '') +
                '</span>' +
                '<span class="im-attach__size">' + formatSize(a.size) + '</span>' +
              '</div>' +
              '<button type="button" class="im-attach__base' + (a.isBase ? ' is-active' : '') + '" title="' + (a.isBase ? '기준 이미지 해제' : '기준 이미지로 지정') + '"><i class="fa-solid fa-thumbtack"></i></button>' +
              '<button type="button" class="im-attach__remove" title="첨부 삭제"><i class="fa-solid fa-trash-can"></i></button>' +
            '</li>'
          );
        })
        .join('');

      ws.listEl.querySelectorAll('.im-attach__item').forEach((item) => {
        item.querySelector('.im-attach__base').addEventListener('click', () =>
          this._setBaseAttachment(tabId, item.dataset.attId)
        );
        item.querySelector('.im-attach__remove').addEventListener('click', () =>
          this._removeAttachment(tabId, item.dataset.attId)
        );
        item.addEventListener('mouseenter', () => this._showPreview(item));
        item.addEventListener('mouseleave', () => this._hidePreview());
      });

      ws.listEl.closest('.im-attach').classList.toggle('has-attachments', ws.attachments.length > 0);

      // 첨부 수 변경 시 프롬프트 강조 색상 매핑 갱신 + 상태 저장
      this._updatePromptHighlight(tabId);
      this._scheduleSave();
    }

    /* ---------- 호버 미리보기 ---------- */

    _showPreview(item) {
      const img = item.querySelector('img.im-attach__thumb');
      if (!img) return;
      this.flyPreview.src = img.src;
      this.flyPreview.hidden = false;

      const rect = item.getBoundingClientRect();
      const W = 260;
      const H = 280;
      let left = rect.right + 16;
      if (left + W > window.innerWidth - 8) left = Math.max(8, rect.left - W - 16);
      let top = rect.top;
      if (top + H > window.innerHeight - 8) top = Math.max(8, window.innerHeight - H - 8);
      this.flyPreview.style.left = left + 'px';
      this.flyPreview.style.top = top + 'px';
    }

    _hidePreview() {
      this.flyPreview.hidden = true;
    }

    /* ---------- 전체화면 이미지 뷰어 (라이트박스) ---------- */

    _createLightbox() {
      const el = document.createElement('div');
      el.className = 'im-lightbox';
      el.hidden = true;
      el.innerHTML =
        '<div class="im-lightbox__body">' +
          '<div class="im-lightbox__stage"><img class="im-lightbox__img" alt=""></div>' +
          '<div class="im-lightbox__side">' +
            '<div class="im-lightbox__prompt-box">' +
              '<p class="im-lightbox__prompt"></p>' +
            '</div>' +
            '<div class="im-lightbox__model-box">' +
              '<p class="im-lightbox__model"></p>' +
              '<div class="im-lightbox__schema"></div>' +
            '</div>' +
          '</div>' +
          '<div class="im-lightbox__thumbs-wrap">' +
            '<p class="im-lightbox__thumbs-label">다른 이미지</p>' +
            '<div class="im-lightbox__thumbs"></div>' +
          '</div>' +
        '</div>' +
        '<div class="im-lightbox__actions">' +
          '<div class="im-lightbox__view" hidden>' +
            '<button type="button" data-view="original" title="편집 전 원본 보기"><i class="fa-regular fa-image"></i><span>원본</span></button>' +
            '<button type="button" data-view="edited" title="편집본 보기"><i class="fa-solid fa-sliders"></i><span>편집본</span></button>' +
          '</div>' +
          '<button type="button" class="im-lightbox__edit" title="편집"><i class="fa-solid fa-sliders"></i><span>편집</span></button>' +
          '<button type="button" class="im-lightbox__download" title="다운로드"><i class="fa-solid fa-download"></i><span>다운로드</span></button>' +
          '<button type="button" class="im-lightbox__close" title="닫기"><i class="fa-solid fa-xmark"></i></button>' +
        '</div>';

      el.querySelectorAll('.im-lightbox__view button').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (this._lightboxView === btn.dataset.view) return;
          this._lightboxView = btn.dataset.view;
          this._renderLightbox(this.workspaces.get(this._lightboxTabId));
        });
      });

      el.querySelector('.im-lightbox__edit').addEventListener('click', () => this._editFromLightbox());
      el.querySelector('.im-lightbox__download').addEventListener('click', () => this._downloadFromLightbox());
      el.querySelector('.im-lightbox__close').addEventListener('click', () => this._closeLightbox());
      // 배경 클릭 시 닫기 — 본문/상단 액션 바 안쪽 클릭은 무시 (버튼 클릭으로 창이 닫히지 않도록)
      el.addEventListener('click', (e) => {
        if (e.target.closest('.im-lightbox__body') || e.target.closest('.im-lightbox__actions')) return;
        this._closeLightbox();
      });

      this._lightboxKeyHandler = (e) => {
        if (e.key === 'Escape') this._closeLightbox();
        else if (e.key === 'ArrowLeft') this._moveLightbox(-1);
        else if (e.key === 'ArrowRight') this._moveLightbox(1);
      };
      return el;
    }

    _openLightbox(tabId, resultId) {
      const ws = this.workspaces.get(tabId);
      if (!ws || ws.results.length === 0) return;

      this._lightboxTabId = tabId;
      this._lightboxIndex = Math.max(0, ws.results.findIndex((r) => r.id === resultId));
      this._lightboxView = ws.results[this._lightboxIndex].edit ? 'edited' : 'original';

      // "다른 이미지" 표시 범위를 열 때 1회 확정 (클릭 시 재계산하지 않아 순서 고정)
      const size = LIGHTBOX_THUMB_RANGE * 2 + 1;
      const start = Math.max(0, Math.min(this._lightboxIndex - LIGHTBOX_THUMB_RANGE, Math.max(0, ws.results.length - size)));
      this._thumbWin = { start: start, end: Math.min(ws.results.length, start + size) };
      this._thumbWinKey = null;

      // 윈도우 구간만 서명 → 썸네일 URL 확보 (원본 로드 방지·요청 수 제한)
      this._signItems(ws.results.slice(this._thumbWin.start, this._thumbWin.end), (changed) => {
        if (changed && !this.lightboxEl.hidden) {
          this._thumbWinKey = null; // 서명 완료 → 썸네일을 작은 썸네일로 재구성
          this._renderLightbox(ws);
        }
      });

      this._renderLightbox(ws);

      this.lightboxEl.hidden = false;
      document.removeEventListener('keydown', this._lightboxKeyHandler);
      document.addEventListener('keydown', this._lightboxKeyHandler);
    }

    _renderLightbox(ws) {
      const result = ws.results[this._lightboxIndex];
      if (!result) return;

      // [원본 | 편집본] 토글 — 편집값이 있는 이미지에서만 노출
      const hasEdited = Boolean(result.edit);
      const view = hasEdited ? this._lightboxView : 'original';
      const viewEl = this.lightboxEl.querySelector('.im-lightbox__view');
      viewEl.hidden = !hasEdited;
      viewEl.querySelectorAll('button').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.view === view);
      });
      if (view === 'edited') {
        this._ensureEditedThumb(result, () => {
          if (this.lightboxEl && !this.lightboxEl.hidden) this._renderLightbox(ws);
        });
      }

      // 지금 보고 있는 이미지(원본/편집본)를 그대로 표시
      const showEdited = view === 'edited' && Boolean(result.editedThumbUrl);
      const img = this.lightboxEl.querySelector('.im-lightbox__img');
      img.src = showEdited ? result.editedThumbUrl : result.url;
      img.alt = result.prompt || '';

      // 다운로드 버튼 상태 (지금 보고 있는 이미지 기준)
      const dlBtn = this.lightboxEl.querySelector('.im-lightbox__download');
      const dlIcon = dlBtn.querySelector('i');
      const dlLabel = dlBtn.querySelector('span');
      const downloaded = showEdited ? Boolean(result.editedDownloaded) : Boolean(result.downloaded);
      if (downloaded) {
        dlBtn.classList.add('is-downloaded');
        dlBtn.disabled = true;
        dlBtn.title = '다운로드됨';
        dlIcon.className = 'fa-solid fa-circle-check';
        dlLabel.textContent = '다운로드됨';
      } else {
        dlBtn.classList.remove('is-downloaded');
        dlBtn.disabled = false;
        dlBtn.title = showEdited ? '편집본 다운로드' : '원본 다운로드';
        dlIcon.className = 'fa-solid fa-download';
        dlLabel.textContent = showEdited ? '편집본 받기' : '다운로드';
      }

      // 생성 정보 표시 (프롬프트 + 모델 + 스키마 설정값)
      const promptEl = this.lightboxEl.querySelector('.im-lightbox__prompt');
      const modelEl = this.lightboxEl.querySelector('.im-lightbox__model');
      const schemaEl = this.lightboxEl.querySelector('.im-lightbox__schema');
      promptEl.textContent = '프롬프트: ' + (result.prompt || '');
      modelEl.textContent = '모델: ' + (MODEL_NAMES[result.model] || result.model);

      const spec = window.App.schemaFor(result.model, result.provider || 'fal');
      const fields = spec.fields;
      const rows = fields
        .filter((f) => f.key !== 'prompt' && f.key !== spec.imageInputKey && f.key !== 'mask_url')
        .map((f) => {
          const val = result.schema && result.schema[f.key];
          if (val === undefined || val === null || val === '') return '';
          const text = typeof val === 'object'
            ? (val.width && val.height ? val.width + '×' + val.height : JSON.stringify(val))
            : String(val);
          return (
            '<span class="im-lightbox__schema-row"><b>' + escapeHtml(f.label) + '</b>' +
              '<span>' + escapeHtml(text) + '</span></span>'
          );
        })
        .filter(Boolean)
        .join('');
      schemaEl.innerHTML = rows
        ? rows
        : '<span class="im-lightbox__schema-empty">스키마 설정값 없음</span>';

      // "다른 이미지" — 현재 이미지 앞뒤 N장만 렌더 (윈도우 고정: 클릭 시 재계산하지 않음)
      const thumbs = this.lightboxEl.querySelector('.im-lightbox__thumbs');
      const size = LIGHTBOX_THUMB_RANGE * 2 + 1;
      const len = ws.results.length;
      const win = this._thumbWin;
      if (win) {
        if (this._lightboxIndex < win.start || this._lightboxIndex >= win.end) {
          // 윈도우 밖으로 이동한 경우에만 최소한으로 슬라이드
          if (this._lightboxIndex < win.start) {
            const delta = win.start - this._lightboxIndex;
            win.start -= delta;
            win.end -= delta;
          } else {
            const delta = this._lightboxIndex - win.end + 1;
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
            const item = ws.results[i];
            thumbsHtml +=
              '<img class="im-lightbox__thumb' + (i === this._lightboxIndex ? ' is-active' : '') + '"' +
                ' src="' + (item.thumbUrl || item.url) + '" alt="" loading="lazy" data-index="' + i + '">';
          }
          thumbs.innerHTML = thumbsHtml;
          thumbs.scrollTop = prevScrollTop;
          this._thumbWinKey = winKey;

          thumbs.querySelectorAll('.im-lightbox__thumb').forEach((el) => {
            el.addEventListener('click', (e) => {
              e.stopPropagation(); // 썸네일 클릭으로 라이트박스가 닫히지 않도록
              this._lightboxIndex = Number(el.dataset.index);
              this._renderLightbox(ws);
            });
          });
        } else {
          // 같은 윈도우 → 하이라이트만 갱신 (순서·스크롤·요청 변화 없음)
          thumbs.querySelectorAll('.im-lightbox__thumb').forEach((el) => {
            el.classList.toggle('is-active', Number(el.dataset.index) === this._lightboxIndex);
          });
        }
      }
    }

    /** 라이트박스에서 현재 이미지 다운로드 */
    async _downloadFromLightbox() {
      const ws = this.workspaces.get(this._lightboxTabId);
      if (!ws) return;
      const result = ws.results[this._lightboxIndex];
      if (!result) return;

      // 지금 보고 있는 이미지(원본/편집본)를 저장
      const edited = this._lightboxView === 'edited' && Boolean(result.edit);
      const ok = await this._downloadResult(this._lightboxTabId, result.id, edited ? 'edited' : 'original');
      if (ok) {
        this._renderLightbox(ws); // 버튼 → "다운로드됨" 상태 반영
        this._showLightboxSaved(); // 이미지 위 "저장완료" 배지 (2초 후 제거)
      }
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

    /** 라이트박스 이전/다음 이동 (키보드 ←/→) */
    _moveLightbox(dir) {
      const ws = this.workspaces.get(this._lightboxTabId);
      if (!ws || ws.results.length === 0) return;
      this._lightboxIndex = (this._lightboxIndex + dir + ws.results.length) % ws.results.length;
      this._renderLightbox(ws);
    }

    _closeLightbox() {
      if (this.lightboxEl) this.lightboxEl.hidden = true;
      document.removeEventListener('keydown', this._lightboxKeyHandler);
    }

    /** 프롬프트 "N번" 강조 오버레이 갱신 (실제 프롬프트 텍스트는 그대로 유지) */
    _updatePromptHighlight(tabId) {
      const ws = this.workspaces.get(tabId);
      if (!ws) return;

      ws.highlightEl.style.width = ws.promptEl.clientWidth + 'px';
      ws.highlightEl.style.height = ws.promptEl.clientHeight + 'px';
      ws.highlightEl.innerHTML = renderPromptHighlight(ws.promptEl.value, ws.attachments.length);
      ws.highlightEl.scrollTop = ws.promptEl.scrollTop;
      ws.highlightEl.scrollLeft = ws.promptEl.scrollLeft;
    }

    /* ---------- 상태 저장 / 복원 ---------- */

    _scheduleSave() {
      clearTimeout(this._saveTimer);
      this._saveTimer = setTimeout(() => this._saveState(), 300);
    }

    /** R2 이미지 다운로드 완료를 전역 레지스트리에 기록 (탭 삭제 후에도 이미지 관리에서 배지 유지) */
    async _markR2Downloaded(key) {
      const reg = (await window.App.Storage.stateGet(R2_DOWNLOADED_KEY)) || {};
      if (reg[key]) return;
      reg[key] = true;
      await window.App.Storage.statePut(R2_DOWNLOADED_KEY, reg);
    }

    _saveState() {
      const state = {
        version: 1,
        schemaApi: currentProvider(), // 스키마 값의 API 기준 — 다른 API로 저장된 값은 복원을 생략합니다
        activeTabId: this.activeTabId,
        tabs: this.tabs.map((t) => ({ id: t.id, title: t.title })),
        workspaces: {}
      };

      this.workspaces.forEach((ws, tabId) => {
        state.workspaces[tabId] = {
          prompt: ws.promptEl.value,
          model: ws.el.querySelector('.im-generate__model').value,
          schema: this._collectAllSchema(ws.el),
          schemaOpen: !ws.el.querySelector('.im-schema__body').hidden,
          connectOpen: !ws.el.querySelector('.im-connect__body').hidden,
          thumbSize: ws.el.querySelector('.im-results__size').value,
          lastRandomPrompt: ws.lastRandomPrompt || null,
          results: ws.results.map((r) => ({
            id: r.id, prompt: r.prompt, model: r.model, provider: r.provider || 'fal', gradient: r.gradient, url: r.url, r2Key: r.r2Key, thumbKey: r.thumbKey,
            costUsd: r.costUsd || 0, schema: r.schema, time: r.time.toISOString(), downloaded: Boolean(r.downloaded),
            edit: r.edit || null, editedDownloaded: Boolean(r.editedDownloaded)
          })),
          attachments: ws.attachments.map((a) => ({
            id: a.id, name: a.name, size: a.size, type: a.type, isBase: Boolean(a.isBase)
          }))
        };

        // 첨부 이미지 바이너리는 IndexedDB에 저장 (작업영역별 키)
        // 이미 저장된 첨부는 다시 쓰지 않음 (Blob 중복 누적 방지 — ProductInfo와 동일 규칙)
        ws.attachments.forEach((a) => {
          if (a.file && !a.saved) {
            a.saved = true;
            window.App.Storage.idbPut('attachment:' + this.workspaceId + ':' + tabId + ':' + a.id, a.file);
          }
        });
      });

      // 작업영역 공통 생성 이미지 (모든 탭에서 공유되는 결과)
      state.sharedResults = this.sharedResults.map((r) => ({
        id: r.id, prompt: r.prompt, model: r.model, provider: r.provider || 'fal', gradient: r.gradient, url: r.url, r2Key: r.r2Key, thumbKey: r.thumbKey,
        costUsd: r.costUsd || 0, schema: r.schema, time: r.time.toISOString(), downloaded: Boolean(r.downloaded),
        edit: r.edit || null, editedDownloaded: Boolean(r.editedDownloaded)
      }));

      // 상품정보 탭 상태 (상품 이미지 · 도매거래처명 · 프롬프트 · 생성된 상품명)
      state.product = this.productInfo ? this.productInfo.getState() : null;

      window.App.Storage.statePut(this.stateKey, state);
    }

    /** 모델별 스키마 값을 전역 기본값으로 저장 (새 작업영역·새 탭에 자동 적용) */
    _saveSchemaDefaults(el) {
      window.App.Storage.set(defaultsKey(currentProvider()), this._collectAllSchema(el));
    }

    _collectAllSchema(el) {
      const all = {};
      el.querySelectorAll('.im-schema__model').forEach((modelEl) => {
        const key = modelEl.dataset.model;
        const values = {};
        modelEl.querySelectorAll('.im-field__control[data-key]').forEach((ctrl) => {
          if (ctrl.type === 'checkbox') values[ctrl.dataset.key] = ctrl.checked;
          else if (ctrl.type === 'number') values[ctrl.dataset.key] = ctrl.value === '' ? null : Number(ctrl.value);
          else if (ctrl.type === 'password') return; // 보안상 저장하지 않음
          else values[ctrl.dataset.key] = ctrl.value;
        });
        all[key] = values;
      });
      return all;
    }

    _applySchema(el, schema) {
      if (!schema) return;
      el.querySelectorAll('.im-schema__model').forEach((modelEl) => {
        const values = schema[modelEl.dataset.model];
        if (!values) return;
        modelEl.querySelectorAll('.im-field__control[data-key]').forEach((ctrl) => {
          const key = ctrl.dataset.key;
          if (ctrl.type === 'checkbox') ctrl.checked = Boolean(values[key]);
          else if (ctrl.type === 'number') ctrl.value = values[key] === null || values[key] === undefined ? '' : String(values[key]);
          else if (ctrl.type === 'password') return; // 복원하지 않음
          else if (values[key] !== undefined) ctrl.value = values[key];
        });
      });
    }

    async _restoreState() {
      let state = await window.App.Storage.stateGet(this.stateKey);
      if (!state) {
        // 이전 localStorage 데이터 마이그레이션
        const legacy = window.App.Storage.get(this.stateKey, null);
        if (legacy) {
          await window.App.Storage.statePut(this.stateKey, legacy);
          window.App.Storage.remove(this.stateKey);
          state = legacy;
        }
      }
      if (!state || state.version !== 1 || !Array.isArray(state.tabs) || state.tabs.length === 0) {
        // 최초 진입 — 기본 탭 3개(베이스샷 · 디테일컷 · 고스트컷) 자동 생성
        ['베이스샷', '디테일컷', '고스트컷'].forEach((title) => this._addTab({ title }));
        this._activateTab(this.tabs[0].id);
        return;
      }

      // 상품정보 탭 상태 복원 (탭 유무와 무관하게 항상 존재)
      if (this.productInfo && state.product) {
        this.productInfo.setState(state.product);
      }

      this.tabSeq = 0;
      state.tabs.forEach((t) => {
        const n = parseInt(String(t.id).replace('tab-', ''), 10);
        if (!isNaN(n) && n > this.tabSeq) this.tabSeq = n;
      });

      const restoreSchema = state.schemaApi === currentProvider(); // 다른 API로 저장된 스키마 값은 복원 생략
      state.tabs.forEach((t) => {
        let wsState = (state.workspaces || {})[t.id];
        if (wsState && !restoreSchema) wsState = Object.assign({}, wsState, { schema: null });
        this._addTab({ id: t.id, title: t.title, wsState });

        // id 충돌 방지를 위해 시퀀스 보정
        if (wsState && wsState.attachments) {
          wsState.attachments.forEach((a) => {
            const n = parseInt(String(a.id).replace('att-', ''), 10);
            if (!isNaN(n) && n > this._attSeq) this._attSeq = n;
          });
        }
        if (wsState && wsState.results) {
          wsState.results.forEach((r) => {
            const n = parseInt(String(r.id).replace('res-', ''), 10);
            if (!isNaN(n) && n > this._resSeq) this._resSeq = n;
          });
        }
      });

      if (state.activeTabId === PRODUCT_TAB_ID) {
        this._activateTab(PRODUCT_TAB_ID);
      } else if (state.activeTabId && this.tabs.some((t) => t.id === state.activeTabId)) {
        this._activateTab(state.activeTabId);
      }

      // 작업영역 공통 생성 이미지 복원 (모든 탭에서 공유)
      this.sharedResults = (state.sharedResults || []).map((r) => ({
        id: r.id, prompt: r.prompt, model: r.model, provider: r.provider || 'fal', gradient: r.gradient, url: r.url, r2Key: r.r2Key,
        thumbKey: r.thumbKey || null, thumbUrl: null,
        costUsd: Number(r.costUsd) || unitCostUsd(r.model, r.schema, false, r.provider || 'fal'), schema: r.schema, time: new Date(r.time),
        downloaded: Boolean(r.downloaded), edit: r.edit || null,
        editedThumbUrl: null, editedDownloaded: Boolean(r.editedDownloaded)
      }));

      // 구버전 데이터(sharedResults 미포함) 대비: 각 탭의 결과를 공통 풀에 병합
      const sharedIds = new Set(this.sharedResults.map((r) => r.id));
      this.workspaces.forEach((ws) => {
        ws.results.forEach((r) => {
          if (!sharedIds.has(r.id)) {
            this.sharedResults.push(r);
            sharedIds.add(r.id);
          }
        });
      });
      this.sharedResults.sort((a, b) => b.time - a.time);

      // 첨부 이미지 바이너리 복원 (비동기)
      const tasks = state.tabs.map((t) => this._restoreAttachments(t.id));
      Promise.all(tasks).catch(() => {});

      // 공통 풀 병합 후 비용 표시 갱신
      this._updateCosts();
    }

    async _restoreAttachments(tabId) {
      const ws = this.workspaces.get(tabId);
      if (!ws || ws.attachments.length === 0) return;

      // 병렬 로드 (전환 속도 최적화)
      await Promise.all(
        ws.attachments.map(async (att) => {
          try {
            const blob = await window.App.Storage.idbGet('attachment:' + this.workspaceId + ':' + tabId + ':' + att.id);
            if (blob) {
              att.file = new File([blob], att.name, { type: att.type });
              att.url = URL.createObjectURL(att.file);
              att.saved = true; // 이미 IndexedDB에 있는 첨부 → 다시 쓰지 않음 (Blob 중복 방지)
            }
          } catch (e) {
            // 개별 파일 복원 실패 시 건너뜀
          }
        })
      );
      this._renderAttachments(tabId);
    }

    /* ---------- 이미지 생성 (fal.ai / Replicate) ---------- */

    async _generate(tabId, el) {
      const ws = this.workspaces.get(tabId);

      const promptEl = el.querySelector('.im-generate__prompt');
      const prompt = promptEl.value.trim();
      if (!prompt) {
        promptEl.focus();
        return;
      }

      await this._generateWith(tabId, el, ws.attachments, prompt, {});
    }

    /** 이미지 1회 생성 — attachments(참고 이미지 목록) · prompt를 인자로 받아 요청
     *  opts.singleImage: num_images를 1로 고정 (대량생성: 1요청 = 1결과) */
    async _generateWith(tabId, el, attachments, prompt, opts) {
      const ws = this.workspaces.get(tabId);

      const tStart = performance.now(); // [TIMING] 진단용 (클릭 시점)
      const sinceStart = () => Math.round(performance.now() - tStart);
      console.log('[TIMING] #1 클릭');

      // 선택된 이미지 생성 API (fal | replicate)
      const provider = el.querySelector('.im-generate__provider').value === 'replicate' ? 'replicate' : 'fal';
      const api = provider === 'replicate' ? window.App.ReplicateImage : window.App.Fal;
      if (!api || !api.isConfigured()) {
        this._setConnectOpen(el, true); // 접힌 상태였으면 펼친 뒤 입력 유도
        el.querySelector('.im-generate__apiurl').focus();
        this._setGenerateStatus(
          el,
          provider === 'replicate'
            ? 'Worker 주소 또는 Replicate API 키를 입력해주세요.'
            : 'Worker 주소 또는 fal.ai API 키를 입력해주세요.',
          true
        );
        return;
      }

      const model = el.querySelector('.im-generate__model').value;
      const schema = this._collectSchema(el, model);
      if (opts && opts.singleImage) {
        if ('num_images' in schema) schema.num_images = 1;
        if ('number_of_images' in schema) schema.number_of_images = 1;
      }
      const spec = window.App.schemaFor(model, provider);
      const isEdit = attachments.length > 0; // 참고 이미지가 있으면 편집(edit) 요청

      // 입력 페이로드 구성 (스키마 값 + 프롬프트)
      const input = { prompt };
      spec.fields.forEach((f) => {
        if (f.key === 'prompt') return;
        const val = schema[f.key];
        if (val === null || val === undefined || val === '') return;
        input[f.key] = val;
      });

      // custom 해상도 → fal 규격 { width, height } 객체로 변환 ('custom' 문자열은 전송하지 않음)
      if (input.image_size === 'custom') {
        const width = Number(schema.image_width);
        const height = Number(schema.image_height);
        if (width > 0 && height > 0) input.image_size = { width: width, height: height };
        else delete input.image_size;
      }
      delete input.image_width;
      delete input.image_height;

      // output_compression 은 jpeg·webp 에서만 허용 → png(또는 미지정)일 때는 전송하지 않음
      if (input.output_format !== 'jpeg' && input.output_format !== 'webp') {
        delete input.output_compression;
      }

      // GIF 프레임 설정은 gif 출력일 때만 유효
      if (input.output_format !== 'gif') {
        delete input.frame_count;
        delete input.frame_duration_ms;
      }

      // 마스크는 이미지 편집(edit)에서만 유효
      if (!isEdit) delete input.mask_url;

      // transparent 배경은 png 출력에서만 지원 (nano-banana-3 공식 제약)
      if (model === 'nano-banana-3' && input.background === 'transparent') input.output_format = 'png';

      const imageInputKey = spec.imageInputKey;

      // 생성 중 대기 카드 추가 (그리드에 시각적 표시, 다중 생성 시 개수만큼)
      // — 첨부 업로드(await)보다 먼저 표시해 클릭 즉시 로딩이 보이도록 함
      this._pendingSeq += 1;
      const pid = 'pending-' + this._pendingSeq;
      const expectedCount = this._expectedImageCount(model, schema);
      ws.pending = ws.pending || [];
      for (let i = 0; i < expectedCount; i++) {
        ws.pending.push({ pid, prompt });
      }
      this._renderResults(tabId);

      // 동시 생성 지원: 진행 중 개수 증가 + 버튼 상태 갱신
      ws.activeGens = (ws.activeGens || 0) + 1;
      this._updateGenerateButton(el, ws.activeGens);
      this._setGenerateStatus(el, '', false);
      console.log('[TIMING] #2 로딩표시 · 클릭 후 ' + sinceStart() + 'ms');

      try {
        // 첨부 이미지를 fal storage에 업로드해 URL로 전달 (원본 화질 유지 · 요청 본문 수 KB)
        // — 업로드 실패 시 기존 data URI(1536px JPEG)로 자동 폴백
        if (isEdit && imageInputKey) {
          console.log('[TIMING] #3 첨부업로드 시작 · ' + attachments.length + '장 · provider=' + provider);
          input[imageInputKey] = await this._attachmentUrls(provider, attachments);
          console.log('[TIMING] #4 첨부업로드 완료 · 클릭 후 ' + sinceStart() + 'ms');
        }

        // 결과 카드에 표시할 스키마 설정값 (이미지 데이터 제외)
        const sentSchema = Object.assign({}, input);
        delete sentSchema.prompt;
        delete sentSchema[imageInputKey];

        const modelId = spec.endpoint(isEdit);
        if (!modelId) {
          throw new Error(provider === 'replicate' ? 'Replicate 모델 정보가 없습니다.' : 'fal.ai 모델 정보가 없습니다.');
        }

        // [TIMING] 진단용 — 클릭 → 제출 직전까지 (첨부 업로드·직렬화 포함)
        console.log('[TIMING] #5 제출직전 ' + sinceStart() + 'ms · 본문 '
          + (JSON.stringify(input).length / 1048576).toFixed(2) + 'MB · 첨부 '
          + attachments.length + '장 · 모델=' + model);

        // nano-banana-3는 4K·8K/high에서 수 분 소요될 수 있음 → 타임아웃 연장
        const timeoutMs = model === 'nano-banana-3' ? 600000 : 180000;
        const result = await api.run(modelId, input, { timeoutMs });
        console.log('[TIMING] #6 응답완료 · 클릭 후 ' + sinceStart() + 'ms');

        const urls = api.imageUrls(result);

        // 이미지별 저장을 동시에 진행 (저장 완료 후 한 번에 결과 카드에 반영)
        const savedList = await Promise.all(urls.map(async (imageUrl) => {
          this._resSeq += 1;
          const resId = 'res-' + this._resSeq;
          let displayUrl = imageUrl;
          let r2Key = null;
          let thumbKey = null;
          let thumbUrl = null;

          // Electron: R2 전용 저장 (로컬 저장 안 함) 또는 로컬 저장 폴백
          //  — 저장이 실패해도 생성된 이미지는 fal URL로 그대로 표시 (기존 동작 유지)
          try {
            if (window.AppBridge && window.AppBridge.isElectron) {
              const filename = resId + this._extFromUrl(imageUrl);
              const workerUrl = api.workerUrl();
              const saved = await window.AppBridge.saveGeneratedImage(imageUrl, this.workspaceName, filename, workerUrl);
              if (saved && saved.ok) {
                displayUrl = saved.r2Url || saved.localUrl || imageUrl;
                r2Key = saved.r2Key || null;
                thumbKey = saved.thumbKey || null;
                thumbUrl = saved.thumbUrl || null;
                // 이미 발급받은 서명 URL은 세션 캐시에 등록 (재발급 방지)
                if (r2Key && displayUrl) this._signedUrls().set(r2Key, displayUrl);
                if (thumbKey && thumbUrl) this._signedUrls().set(thumbKey, thumbUrl);
              }
            }
          } catch (e) {
            // 저장 실패 → fal URL 그대로 사용
          }

          return {
            id: resId,
            prompt,
            model,
            provider,
            url: displayUrl,
            r2Key,
            thumbKey,
            thumbUrl,
            costUsd: unitCostUsd(model, sentSchema, isEdit, provider, attachments.length), // 이미지 1장 비용(USD, fal 가격표 기준)
            schema: sentSchema,
            gradient: GRADIENTS[Math.floor(Math.random() * GRADIENTS.length)],
            time: new Date()
          };
        }));

        console.log('[TIMING] #7 저장완료 · 클릭 후 ' + sinceStart() + 'ms · 이미지 ' + savedList.length + '장');

        // 기존 순서 유지: 마지막 이미지가 목록 맨 앞에 오도록 순서대로 unshift
        savedList.forEach((item) => {
          ws.results.unshift(item);
          this.sharedResults.unshift(item); // 작업영역 공통 풀에도 추가 (모든 탭에서 첨부 가능)
        });

        ws.pending = (ws.pending || []).filter((p) => p.pid !== pid);
        this._renderResults(tabId);
        console.log('[TIMING] #8 결과표시 · 클릭 후 ' + sinceStart() + 'ms');

        // fal 실제 청구액 보정 (billing-events · 권한 없음/지연 시 추정 단가 유지)
        if (provider === 'fal' && result.request_id) {
          this._syncActualCost(result.request_id, savedList);
        }
        if (urls.length === 0) {
          this._setGenerateStatus(el, '이미지가 생성되지 않았습니다.', true);
          return false;
        }
        return true;
      } catch (err) {
        ws.pending = (ws.pending || []).filter((p) => p.pid !== pid);
        this._renderResults(tabId);
        this._setGenerateStatus(el, err.message || '이미지 생성에 실패했습니다.', true);
        return false;
      } finally {
        ws.activeGens = Math.max(0, ws.activeGens - 1);
        this._updateGenerateButton(el, ws.activeGens);
      }
    }

    /** 대량생성 — 기준이미지(1번) + 참고이미지(2번)를 페어로 묶어 참고이미지 수만큼 요청 */
    async _generateBatch(tabId, el) {
      const ws = this.workspaces.get(tabId);
      if (!ws || ws.batchRunning) return;

      const promptEl = el.querySelector('.im-generate__prompt');
      const prompt = promptEl.value.trim();
      if (!prompt) {
        promptEl.focus();
        this._setGenerateStatus(el, '프롬프트를 입력해주세요.', true);
        return;
      }

      const base = ws.attachments.find((a) => a.isBase);
      const refs = ws.attachments.filter((a) => !a.isBase);
      if (!base) {
        this._setGenerateStatus(el, '기준 이미지를 1장 지정해주세요. (첨부 항목의 핀 버튼)', true);
        return;
      }
      if (refs.length === 0) {
        this._setGenerateStatus(el, '참고 이미지를 1장 이상 첨부해주세요.', true);
        return;
      }

      const provider = el.querySelector('.im-generate__provider').value === 'replicate' ? 'replicate' : 'fal';
      const api = provider === 'replicate' ? window.App.ReplicateImage : window.App.Fal;
      if (!api || !api.isConfigured()) {
        this._setConnectOpen(el, true);
        el.querySelector('.im-generate__apiurl').focus();
        this._setGenerateStatus(
          el,
          provider === 'replicate'
            ? 'Worker 주소 또는 Replicate API 키를 입력해주세요.'
            : 'Worker 주소 또는 fal.ai API 키를 입력해주세요.',
          true
        );
        return;
      }

      ws.batchRunning = true;
      ws.batchStop = false;
      const stopBtn = el.querySelector('.im-generate__batch-stop');
      stopBtn.hidden = false;

      const total = refs.length;
      const workerCount = Math.min(BATCH_CONCURRENCY, total);
      let done = 0;
      let failed = 0;
      const setProgress = () =>
        this._setGenerateStatus(
          el,
          '대량생성 ' + done + ' / ' + total + (failed ? ' · 실패 ' + failed : '') + ' · 동시 ' + workerCount + '개',
          false
        );
      setProgress();

      let cursor = 0;
      const worker = async () => {
        while (!ws.batchStop) {
          const index = cursor;
          cursor += 1;
          if (index >= refs.length) return;
          const ok = await this._generateWith(tabId, el, [base, refs[index]], prompt, { singleImage: true });
          done += 1;
          if (!ok) failed += 1;
          setProgress();
        }
      };

      try {
        const workers = [];
        for (let i = 0; i < workerCount; i++) workers.push(worker());
        await Promise.all(workers);
      } finally {
        ws.batchRunning = false;
        stopBtn.hidden = true;
        this._setGenerateStatus(
          el,
          (ws.batchStop ? '대량생성 중지 — ' : '대량생성 완료 — ') + done + ' / ' + total + ' 완료' + (failed ? ' · 실패 ' + failed : ''),
          false
        );
      }
    }

    /** 대량생성 중지 — 진행 중인 요청은 마치고 새 요청만 중단 */
    _stopBatch(tabId) {
      const ws = this.workspaces.get(tabId);
      if (ws) ws.batchStop = true;
    }

    /** 생성 버튼 상태 갱신 (진행 중에도 클릭 가능 → 추가 생성) */
    _updateGenerateButton(el, count) {
      const btn = el.querySelector('.im-generate__btn');
      const btnIcon = btn.querySelector('i');
      const btnText = btn.querySelector('span');

      if (count > 0) {
        // 진행 중: 스피너 + 개수 표시, 하지만 버튼은 활성 상태 유지
        btn.disabled = false;
        btnIcon.className = 'fa-solid fa-circle-notch fa-spin';
        btnText.textContent = '생성 중... (' + count + ')';
      } else {
        btn.disabled = false;
        btnIcon.className = 'fa-solid fa-wand-magic-sparkles';
        btnText.textContent = '이미지 생성';
      }
    }

    /** 이번 요청에서 생성될 이미지 개수 (모델 스키마 기준) */
    _expectedImageCount(model, schema) {
      const n = Number(schema && (schema.num_images || schema.number_of_images));
      return n >= 1 ? Math.min(10, n) : 1;
    }

    /** URL에서 이미지 확장자 추출 */
    _extFromUrl(url) {
      const m = String(url).split('?')[0].match(/\.([a-zA-Z0-9]{2,5})$/);
      return m ? '.' + m[1].toLowerCase() : '.png';
    }

    /** File → data URI 변환 */
    _readAsDataURL(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('이미지를 읽지 못했습니다: ' + file.name));
        reader.readAsDataURL(file);
      });
    }

    /** File → ImageBitmap (해상도 확인용, 미지원 시 HTMLImageElement) */
    _loadImageSource(file) {
      if (typeof createImageBitmap === 'function') return createImageBitmap(file);
      return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('이미지를 읽지 못했습니다: ' + file.name));
        img.src = URL.createObjectURL(file);
      });
    }

    /**
     * 첨부 이미지 → API 전송용 값
     * - fal: fal storage 업로드 후 URL 사용 (원본 그대로 · 요청 본문 수 KB)
     * - Replicate / 업로드 실패: 기존 data URI(1536px JPEG) 폴백
     */
    async _attachmentUrls(provider, attachments) {
      const canUpload = provider === 'fal' && window.App.Fal && typeof window.App.Fal.uploadBlob === 'function';
      return Promise.all(
        attachments.map(async (a, i) => {
          const tFile = performance.now();
          const label = '[ATTACH] ' + (i + 1) + '/' + attachments.length + ' ' + a.name;

          if (!canUpload) {
            const dataUrl = await this._imageDataURLForApi(a.file);
            console.log(label + ' · base64 변환 ' + Math.round(performance.now() - tFile) + 'ms');
            return dataUrl;
          }
          if (a.falUrl) {
            console.log(label + ' · 세션 캐시 재사용 (업로드 생략)');
            return a.falUrl; // 세션 캐시 (같은 첨부 재업로드 방지)
          }
          try {
            const url = await window.App.Fal.uploadBlob(a.file, a.name);
            a.falUrl = url;
            console.log(label + ' · fal 업로드 ' + Math.round(performance.now() - tFile) + 'ms');
            return url;
          } catch (err) {
            console.warn('[FAL] 첨부 업로드 실패 → base64 폴백:', err && err.message);
            const dataUrl = await this._imageDataURLForApi(a.file);
            console.log(label + ' · base64 폴백 ' + Math.round(performance.now() - tFile) + 'ms');
            return dataUrl;
          }
        })
      );
    }

    /**
     * 첨부 이미지 → API 전송용 data URI (긴 변 1536px · JPEG 0.9 압축)
     * - 6장 첨부 시 본문 20MB → 약 2~3MB로 줄어 업로드 시간이 크게 단축됩니다.
     * - 이미 작은 이미지는 원본 그대로 전송, 변환 실패 시에도 원본 전송으로 폴백합니다.
     */
    async _imageDataURLForApi(file) {
      try {
        const img = await this._loadImageSource(file);
        const w = img.width;
        const h = img.height;
        const scale = Math.min(1, ATTACH_MAX_EDGE / Math.max(w, h));
        if (scale === 1 && file.size <= ATTACH_MAX_BYTES) return await this._readAsDataURL(file);

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/jpeg', ATTACH_JPEG_QUALITY);
      } catch (err) {
        return this._readAsDataURL(file);
      }
    }

    /** Replicate API 요청 (Electron: 메인 프로세스 브리지 / 웹: fetch + Worker)
     *  — 상품정보 탭(상품명 생성)이 계속 Replicate를 사용하므로 유지 */
    async _replicateRequest(url, method, body, token) {
      if (window.AppBridge && window.AppBridge.isElectron) {
        return window.AppBridge.replicate(url, method, body, token);
      }

      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      const res = await fetch(url, {
        method,
        headers,
        body: body === undefined || body === null ? undefined : JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data };
    }

    /** 생성 상태 메시지 표시 */
    _setGenerateStatus(el, message, isError) {
      const status = el.querySelector('.im-generate__status');
      status.textContent = message;
      status.hidden = !message;
      status.classList.toggle('is-error', Boolean(isError));
    }

    _collectSchema(el, modelKey) {
      const modelEl = el.querySelector('.im-schema__model[data-model="' + modelKey + '"]');
      if (!modelEl) return {};
      const values = {};
      modelEl.querySelectorAll('.im-field__control[data-key]').forEach((ctrl) => {
        if (ctrl.type === 'checkbox') values[ctrl.dataset.key] = ctrl.checked;
        else if (ctrl.type === 'number') values[ctrl.dataset.key] = ctrl.value === '' ? null : Number(ctrl.value);
        else values[ctrl.dataset.key] = ctrl.value;
      });
      return values;
    }

    /* ---------- 결과 그리드 ---------- */

    /** R2 객체 키 → 직결 서명 URL 캐시 (UTC 날짜가 바뀌면 자동으로 비워 재발급) */
    _signedUrls() {
      const today = new Date().toISOString().slice(0, 10); // 서명 기준과 동일하게 UTC 날짜 사용
      if (!this._signedUrlMap || this._signedDay !== today) {
        this._signedUrlMap = new Map();
        this._signedDay = today;
      }
      return this._signedUrlMap;
    }

    /**
     * 항목 배열에 필요한 R2 직결 서명 URL을 확보해 url·thumbUrl에 반영한다.
     * - r2Key(원본)·thumbKey(목록용 썸네일)가 있으면 서명 URL로 교체
     * - 서명 실패 시 기존 URL 유지(Worker 경로 폴백)
     * - onUpdated(true)는 새 URL을 받아 화면 갱신이 필요할 때만 호출
     */
    _signItems(items, onUpdated) {
      const list = items || [];
      if (!window.AppBridge || typeof window.AppBridge.presignImages !== 'function') return;

      const cache = this._signedUrls();
      const need = [];
      list.forEach((r) => {
        [r.r2Key, r.thumbKey].forEach((k) => {
          if (k && !cache.has(k)) need.push(k);
        });
      });

      const apply = () => {
        list.forEach((r) => {
          const direct = r.r2Key ? cache.get(r.r2Key) : '';
          if (direct) r.url = direct;
          const thumb = r.thumbKey ? cache.get(r.thumbKey) : '';
          if (thumb) r.thumbUrl = thumb;
        });
      };

      if (need.length === 0) {
        apply();
        if (onUpdated) onUpdated(false);
        return;
      }

      need.forEach((k) => cache.set(k, null)); // 중복 요청 방지
      window.AppBridge.presignImages(need)
        .then((res) => {
          const urls = (res && res.urls) || {};
          const fallbacks = (res && res.fallbacks) || {};
          // 직결 서명 URL 우선, 발급 실패 시 Worker 서빙 URL(만료 없음)로 대체
          need.forEach((k) => cache.set(k, urls[k] || fallbacks[k] || null));
          apply();
          if (onUpdated) onUpdated(true);
        })
        .catch(() => {});
    }

    _renderResults(tabId) {
      const ws = this.workspaces.get(tabId);
      this._signItems(ws.results.slice(0, ws.visibleCount || 30), (changed) => {
        if (changed) this._renderResults(tabId);
      });
      const grid = ws.el.querySelector('.im-results__grid');
      const empty = ws.el.querySelector('.im-results__empty');
      const count = ws.el.querySelector('.im-results__count');
      const pendingCount = (ws.pending || []).length;

      // 생성 중 대기 카드
      const pendingHtml = (ws.pending || [])
        .map((p) => {
          return (
            '<div class="im-result im-result--pending" title="이미지 생성 중">' +
              '<div class="im-result__pending">' +
                '<i class="fa-solid fa-circle-notch fa-spin"></i>' +
                '<span>생성 중...</span>' +
                (p.prompt ? '<span class="im-result__pending-prompt">' + escapeHtml(p.prompt) + '</span>' : '') +
              '</div>' +
            '</div>'
          );
        })
        .join('');

      const selectMode = Boolean(ws.selectMode);
      const visibleCount = ws.visibleCount || 30;
      const resultsHtml = ws.results
        .slice(0, visibleCount)
        .map((r) => {
          const thumbSrc = r.edit && r.editedThumbUrl ? r.editedThumbUrl : (r.thumbUrl || r.url);
          const thumb = r.url
            ? '<img src="' + thumbSrc + '" alt="' + escapeHtml(r.prompt) + '" class="im-result__img" loading="lazy" decoding="async">'
            : '<div class="im-result__thumb" style="background:' + r.gradient + '"><i class="fa-solid fa-wand-magic-sparkles"></i></div>';
          const selected = selectMode && ws.selected.has(r.id);
          const bandClass = MODEL_BAND_CLASS[r.model] || '';
          return (
            '<figure class="im-result' + (selected ? ' is-selected' : '') + '" data-res-id="' + r.id + '"' +
              (selectMode ? ' title="클릭하여 선택"' : ' title="클릭하여 크게 보기"') + '>' +
              '<div class="im-result__media">' +
                thumb +
                (selectMode
                  ? '<span class="im-result__check' + (selected ? ' is-checked' : '') + '"><i class="fa-solid fa-check"></i></span>'
                  : '') +
                (r.r2Key && !selectMode
                  ? '<span class="im-result__cloud" title="R2 저장됨: ' + escapeHtml(r.r2Key) + '"><i class="fa-solid fa-cloud"></i></span>'
                  : '') +
                (r.downloaded && !selectMode
                  ? '<span class="im-result__downloaded" title="다운로드됨"><i class="fa-solid fa-circle-check"></i> 다운로드됨</span>'
                  : '') +
                (r.edit && !selectMode
                  ? '<span class="im-result__edited" title="편집됨"><i class="fa-solid fa-sliders"></i> 편집됨</span>'
                  : '') +
                (!selectMode && r.url
                  ? '<button type="button" class="im-result__download" title="' + (r.edit ? '편집본 다운로드' : '원본 다운로드') + '"><i class="fa-solid fa-download"></i></button>'
                  : '') +
                (!selectMode && r.url
                  ? '<button type="button" class="im-result__edit" title="편집"><i class="fa-solid fa-sliders"></i></button>'
                  : '') +
                (!selectMode
                  ? '<button type="button" class="im-result__remove" title="이미지 삭제"><i class="fa-solid fa-xmark"></i></button>'
                  : '') +
              '</div>' +
              '<div class="im-result__model' + (bandClass ? ' ' + bandClass : '') + '">' +
                escapeHtml(MODEL_NAMES[r.model] || r.model || '') +
              '</div>' +
            '</figure>'
          );
        })
        .join('');

      // 더 보기 버튼 (남은 이미지 수 표시)
      const hasMore = ws.results.length > visibleCount;
      const moreHtml = hasMore
        ? '<button type="button" class="im-results__more"><i class="fa-solid fa-chevron-down"></i><span>더 보기 (' + (ws.results.length - visibleCount) + '장)</span></button>'
        : '';
      grid.innerHTML = pendingHtml + resultsHtml + moreHtml;

      count.textContent = ws.results.length + '장';
      empty.hidden = ws.results.length > 0 || pendingCount > 0;
      grid.hidden = ws.results.length === 0 && pendingCount === 0;

      // 개별 이미지 다운로드 (썸네일 좌하단 아이콘)
      grid.querySelectorAll('.im-result__download').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this._downloadResult(tabId, btn.closest('.im-result').dataset.resId);
        });
      });

      // 개별 이미지 편집 (썸네일 좌하단 아이콘)
      grid.querySelectorAll('.im-result__edit').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this._openEditor(tabId, [btn.closest('.im-result').dataset.resId]);
        });
      });

      grid.querySelectorAll('.im-result__remove').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const resId = btn.closest('.im-result').dataset.resId;
          const target = ws.results.find((r) => r.id === resId);
          if (target) this._discardEditedThumb(target, true); // 편집본 미리보기도 함께 정리
          ws.results = ws.results.filter((r) => r.id !== resId);
          this.sharedResults = this.sharedResults.filter((r) => r.id !== resId); // 작업영역 공통 풀에서도 제거
          ws.selected.delete(resId);
          this._renderResults(tabId);
        });
      });

      // 편집본 썸네일이 아직 없으면 IndexedDB/원본에서 복원해 해당 카드만 교체
      ws.results.slice(0, visibleCount).forEach((r) => {
        if (!r.edit || r.editedThumbUrl) return;
        this._ensureEditedThumb(r, () => {
          const img = grid.querySelector('.im-result[data-res-id="' + r.id + '"] .im-result__img');
          if (img) img.src = r.editedThumbUrl;
        });
      });

      // 썸네일 클릭 → 선택 모드면 선택 토글, 아니면 전체화면 뷰어 (대기 카드 제외)
      grid.querySelectorAll('figure.im-result').forEach((fig) => {
        fig.addEventListener('click', () => {
          if (selectMode) this._toggleSelect(tabId, fig.dataset.resId);
          else this._openLightbox(tabId, fig.dataset.resId);
        });
      });

      // 더 보기 버튼 → 30장씩 증분 로딩 (스크롤 위치 유지)
      const moreBtn = grid.querySelector('.im-results__more');
      if (moreBtn) {
        moreBtn.addEventListener('click', () => {
          const scrollTop = grid.scrollTop;
          ws.visibleCount = (ws.visibleCount || 30) + 30;
          this._renderResults(tabId);
          grid.scrollTop = scrollTop;
        });
      }

      this._updateSelectUI(tabId);
      this._updateCosts();

      // 결과 변경 시 상태 저장
      this._scheduleSave();
    }

    /* ---------- 이미지 선택 / 다운로드 ---------- */

    /** 선택 모드에서 썸네일 선택 토글 (클릭 즉시 DOM만 갱신) */
    _toggleSelect(tabId, resId) {
      const ws = this.workspaces.get(tabId);
      if (ws.selected.has(resId)) ws.selected.delete(resId);
      else ws.selected.add(resId);

      const fig = ws.el.querySelector('.im-result[data-res-id="' + resId + '"]');
      if (fig) {
        fig.classList.toggle('is-selected', ws.selected.has(resId));
        const check = fig.querySelector('.im-result__check');
        if (check) check.classList.toggle('is-checked', ws.selected.has(resId));
      }
      this._updateSelectUI(tabId);
    }

    /** 툴바 [이미지 선택]/[다운로드 (N)]/[편집본 (N)]/[편집 (N)] 버튼 상태 갱신 */
    _updateSelectUI(tabId) {
      const ws = this.workspaces.get(tabId);
      const selectBtn = ws.el.querySelector('.im-results__select');
      const downloadAllBtn = ws.el.querySelector('.im-results__download-all');
      selectBtn.classList.toggle('is-active', Boolean(ws.selectMode));
      selectBtn.querySelector('span').textContent = ws.selectMode ? '선택 해제' : '이미지 선택';
      downloadAllBtn.hidden = !ws.selectMode;
      const editAllBtn = ws.el.querySelector('.im-results__edit-all');
      editAllBtn.hidden = !ws.selectMode;
      const editedAllBtn = ws.el.querySelector('.im-results__edited-all');
      const editedCount = ws.results.filter((r) => ws.selected.has(r.id) && r.edit).length;
      editedAllBtn.hidden = !ws.selectMode || editedCount === 0;
      editedAllBtn.querySelector('span').textContent = '편집본 (' + editedCount + ')';
      const n = ws.selected ? ws.selected.size : 0;
      downloadAllBtn.querySelector('span').textContent = '다운로드 (' + n + ')';
      downloadAllBtn.disabled = n === 0;
      editAllBtn.querySelector('span').textContent = '편집 (' + n + ')';
      editAllBtn.disabled = n === 0;
    }

    /** 파일명/폴더명에 쓸 수 없는 문자를 밑줄로 치환 */
    _sanitizeName(name) {
      return String(name || 'image').replace(/[\\/:*?"<>|]/g, '_').trim() || 'image';
    }

    /** 원본 URL에서 이미지 바이너리(Blob) 가져오기 */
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
        if (handle.queryPermission) {
          if ((await handle.queryPermission({ mode: 'readwrite' })) === 'granted') return handle;
        }
        if (handle.requestPermission) {
          if ((await handle.requestPermission({ mode: 'readwrite' })) === 'granted') return handle;
        }
      } catch (e) {
        // 권한 확인 실패 시 null 반환
      }
      return null;
    }

    /**
     * 이미지 1개 다운로드.
     * 저장 폴더가 설정되어 있으면 {저장폴더}/{작업영역명}/파일명.ext 로 저장하고,
     * 없으면 브라우저 기본 다운로드를 사용한다.
     * @param {'auto'|'original'|'edited'} [mode] auto: 편집본이 있으면 편집본, 없으면 원본
     */
    async _downloadResult(tabId, resId, mode) {
      const ws = this.workspaces.get(tabId);
      const idx = ws.results.findIndex((r) => r.id === resId);
      if (idx === -1) return false;
      const result = ws.results[idx];

      // 편집본이 있는 이미지는 '편집본'을 기본으로 저장 (mode='original'이면 원본 강제)
      const wantEdited = mode === 'edited' || (mode !== 'original' && Boolean(result.edit));
      if (wantEdited) return this._downloadEdited(tabId, result);

      const tab = this.tabs.find((t) => t.id === tabId);
      // R2에 저장된 파일명(res-N.ext)을 그대로 사용 → 이름 충돌/덮어쓰기 방지 (이미지 관리 화면과 동일 규칙)
      const filename = result.r2Key
        ? this._sanitizeName(String(result.r2Key).split('/').pop())
        : this._sanitizeName(tab.title) + '-' + (idx + 1) + this._extFromUrl(result.url);

      let blob;
      try {
        blob = await this._fetchBlob(result.url);
      } catch (err) {
        this._showResultsNotice(tabId, err.message, true);
        return false;
      }

      const dir = await this._getSaveDir();
      if (dir) {
        try {
          const wsDir = await dir.getDirectoryHandle(this._sanitizeName(this.workspaceName), { create: true });
          const fileHandle = await wsDir.getFileHandle(filename, { create: true });
          const writable = await fileHandle.createWritable();
          await writable.write(blob);
          await writable.close();
        } catch (err) {
          this._showResultsNotice(tabId, '저장 실패: ' + err.message, true);
          return false;
        }
      } else {
        // 저장 폴더 미설정: 브라우저 기본 다운로드
        const objectUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = objectUrl;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
      }

      // 다운로드됨 상태 반영 + 즉시 배지 표시
      // (re-render로 "다운로드됨" 영구 배지를 그린 뒤, "저장완료" 임시 배지 표시)
      result.downloaded = true;
      if (result.r2Key) this._markR2Downloaded(result.r2Key); // 탭 삭제 후에도 관리 화면 배지 유지
      this._renderResults(tabId);
      this._showSavedBadge(tabId, resId);
      this._scheduleSave();
      return true;
    }

    /** 편집값을 원본 해상도로 적용해 {파일명}_edited.png 로 저장 */
    async _downloadEdited(tabId, result) {
      const ws = this.workspaces.get(tabId);
      if (!ws || !result.edit || !window.App.ImageEditor.isEdited(result.edit)) return false;

      const idx = ws.results.findIndex((r) => r.id === result.id);
      const tab = this.tabs.find((t) => t.id === tabId);
      const baseName = result.r2Key
        ? this._sanitizeName(String(result.r2Key).split('/').pop())
        : this._sanitizeName(tab ? tab.title : 'image') + '-' + (idx + 1) + this._extFromUrl(result.url);

      try {
        const blob = await window.App.ImageEditor.exportBlob(result.url, result.edit);
        await this._saveBlob(blob, this._editedName(baseName));
      } catch (err) {
        this._showResultsNotice(tabId, '편집본 저장 실패: ' + err.message, true);
        return false;
      }

      result.editedDownloaded = true;
      this._renderResults(tabId);
      this._showSavedBadge(tabId, result.id);
      this._scheduleSave();
      return true;
    }

    /** 선택된 이미지를 한 번에 다운로드 */
    async _downloadSelected(tabId) {
      const ws = this.workspaces.get(tabId);
      const ids = ws.results.map((r) => r.id).filter((id) => ws.selected.has(id));
      if (ids.length === 0) return;

      const dir = await this._getSaveDir();
      let ok = 0;
      for (const id of ids) {
        if (await this._downloadResult(tabId, id, 'original')) ok++;
        // 폴더 미설정(브라우저 다운로드) 시 여러 다운로드가 차단되지 않도록 간격 부여
        if (!dir) await new Promise((r) => setTimeout(r, 200));
      }

      const msg = dir
        ? ok + '개 이미지를 [' + dir.name + '\\' + this._sanitizeName(this.workspaceName) + '] 폴더에 저장했습니다.'
        : ok + '개 이미지를 다운로드했습니다.';
      this._showResultsNotice(tabId, msg, ok === 0);

      ws.selectMode = false;
      ws.selected.clear();
      this._renderResults(tabId);
    }

    /* ---------- 이미지 편집 (비파괴 보정) ---------- */

    /** 라이트박스에서 현재 이미지 편집 (라이트박스를 닫고 편집 모달로 전환) */
    _editFromLightbox() {
      const ws = this.workspaces.get(this._lightboxTabId);
      if (!ws) return;
      const result = ws.results[this._lightboxIndex];
      if (!result) return;
      const tabId = this._lightboxTabId;
      const resId = result.id;
      this._closeLightbox();
      this._openEditor(tabId, [resId]);
    }

    /** 선택된 이미지를 일괄 편집 (편집 모달 1개로 여러 장 동시 적용) */
    _openEditorForSelected(tabId) {
      const ws = this.workspaces.get(tabId);
      const ids = ws.results.map((r) => r.id).filter((id) => ws.selected.has(id));
      if (ids.length === 0) return;
      this._openEditor(tabId, ids);
    }

    /** 편집 모달 열기 (대상 1장 이상) */
    _openEditor(tabId, resIds) {
      const ws = this.workspaces.get(tabId);
      if (!ws || !this.editor) return;

      const targets = resIds
        .map((id) => ws.results.find((r) => r.id === id))
        .filter((r) => r && r.url);
      if (targets.length === 0) return;

      this.editor.open({
        items: targets.map((r) => ({
          id: r.id, url: r.url, thumbUrl: r.thumbUrl || r.url, edit: r.edit || null
        })),
        callbacks: {
          onApply: (items) => this._applyEdit(tabId, items),
          onDownloadOriginal: (items) => this._downloadMany(tabId, items.map((i) => i.id)),
          onDownloadEdited: (items) => this._downloadEditedMany(tabId, items.map((i) => ({ id: i.id, edit: i.edit })))
        }
      });
    }

    /**
     * 편집값을 대상 결과들에 저장 + 표시용 편집본 미리보기 생성 (원본 url/r2Key 는 그대로 보존)
     * @param {Array} entries [{ id, edit }] — 이미지별 편집값
     */
    async _applyEdit(tabId, entries) {
      const ws = this.workspaces.get(tabId);
      if (!ws) return;

      let edited = 0;
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const r = ws.results.find((x) => x.id === entry.id);
        if (!r) continue;

        const clean = window.App.ImageEditor.normalize(entry.edit);
        const value = window.App.ImageEditor.isEdited(clean) ? clean : null;
        r.edit = value;
        const shared = this.sharedResults.find((x) => x.id === r.id);
        if (shared) shared.edit = value;

        if (value) {
          this._showResultsNotice(tabId, '편집본 생성 중... (' + (i + 1) + '/' + entries.length + ')', false);
          await this._buildEditedThumb(r, value);
          edited++;
        } else {
          this._discardEditedThumb(r, true); // 편집 해제 → 미리보기 제거
        }
      }

      this._renderResults(tabId);
      this._scheduleSave();
      this._showResultsNotice(tabId, edited > 0 ? edited + '장에 편집을 적용했습니다.' : '편집을 해제했습니다.', false);
    }

    /* ---------- 편집본 미리보기 (그리드·라이트박스 표시용) ---------- */

    _editedThumbKey(resId) {
      return EDITED_THUMB_PREFIX + this.workspaceId + ':' + resId;
    }

    /** 편집값을 축소 이미지로 만들어 결과에 붙이고 IndexedDB에 보관 */
    async _buildEditedThumb(result, edit) {
      this._discardEditedThumb(result, false);
      try {
        const blob = await window.App.ImageEditor.exportPreviewBlob(result.url, edit);
        result.editedThumbUrl = URL.createObjectURL(blob);
        window.App.Storage.idbPut(this._editedThumbKey(result.id), blob);
      } catch (err) {
        // 미리보기 생성 실패 시 원본 썸네일 유지 (편집값은 보존)
      }
    }

    /** 편집본 미리보기 제거 (removeStored=true면 IndexedDB에서도 삭제) */
    _discardEditedThumb(result, removeStored) {
      if (result.editedThumbUrl) {
        URL.revokeObjectURL(result.editedThumbUrl);
        result.editedThumbUrl = null;
      }
      if (removeStored) window.App.Storage.idbDelete(this._editedThumbKey(result.id));
    }

    /**
     * 편집본 미리보기 확보 (메모리 → IndexedDB → 원본에서 재생성)
     * onReady는 새로 확보했을 때만 호출 (재렌더 무한 루프 방지)
     */
    _ensureEditedThumb(result, onReady) {
      if (!result || !result.edit || result.editedThumbUrl || result._editThumbLoading) return;
      result._editThumbLoading = true;

      window.App.Storage.idbGet(this._editedThumbKey(result.id))
        .then((blob) => {
          if (blob) return blob;
          return window.App.ImageEditor.exportPreviewBlob(result.url, result.edit).then((made) => {
            window.App.Storage.idbPut(this._editedThumbKey(result.id), made);
            return made;
          });
        })
        .then((blob) => {
          result._editThumbLoading = false;
          if (!blob || !result.edit) return;
          result.editedThumbUrl = URL.createObjectURL(blob);
          if (onReady) onReady();
        })
        .catch(() => { result._editThumbLoading = false; });
    }

    /**
     * 여러 이미지의 원본을 한 번에 저장 (편집본이 있어도 원본 그대로)
     * @returns {Promise<{message: string, isError: boolean}>} 모달 토스트용 결과
     */
    async _downloadMany(tabId, resIds) {
      const ws = this.workspaces.get(tabId);
      if (!ws) return { message: '작업영역을 찾을 수 없습니다.', isError: true };

      const dir = await this._getSaveDir();
      let ok = 0;
      for (const id of resIds) {
        if (await this._downloadResult(tabId, id, 'original')) ok++;
        if (!dir) await new Promise((r) => setTimeout(r, 200));
      }
      if (ok === 0) return { message: '저장할 이미지가 없습니다.', isError: true };

      const message = dir
        ? ok + '개 이미지를 [' + dir.name + '\\' + this._sanitizeName(this.workspaceName) + '] 폴더에 저장했습니다.'
        : ok + '개 이미지를 다운로드했습니다.';
      this._showResultsNotice(tabId, message, false);
      return { message: message, isError: false };
    }

    /**
     * 여러 이미지의 편집본 저장. 보정값이 없는 항목은 건너뛴다.
     * @param {Array} entries [{ id, edit }] — 이미지별 편집값
     * @returns {Promise<{message: string, isError: boolean}>} 모달 토스트용 결과
     */
    async _downloadEditedMany(tabId, entries) {
      const ws = this.workspaces.get(tabId);
      if (!ws) return { message: '작업영역을 찾을 수 없습니다.', isError: true };

      const dir = await this._getSaveDir();
      let ok = 0;
      let skipped = 0;
      for (const entry of entries) {
        const result = ws.results.find((r) => r.id === entry.id);
        const edit = window.App.ImageEditor.normalize(entry.edit);
        if (!result || !window.App.ImageEditor.isEdited(edit)) { skipped++; continue; }

        result.edit = edit;
        if (await this._downloadEdited(tabId, result)) ok++;
        if (!dir) await new Promise((r) => setTimeout(r, 200));
      }

      if (ok === 0) {
        return {
          message: skipped > 0
            ? '보정한 값이 없어 편집본을 만들 수 없습니다. 슬라이더로 보정한 뒤 다시 시도하세요.'
            : '편집본을 저장할 이미지가 없습니다.',
          isError: true
        };
      }

      const message = dir
        ? ok + '개 편집본을 [' + dir.name + '\\' + this._sanitizeName(this.workspaceName) + '] 폴더에 저장했습니다.'
        : ok + '개 편집본을 다운로드했습니다.';
      this._showResultsNotice(tabId, message, false);
      return { message: message, isError: false };
    }

    /** 선택된 이미지 중 편집된 것만 편집본으로 저장 (선택 모드 툴바) */
    async _downloadEditedSelected(tabId) {
      const ws = this.workspaces.get(tabId);
      if (!ws) return;
      const entries = ws.results
        .filter((r) => ws.selected.has(r.id) && r.edit)
        .map((r) => ({ id: r.id, edit: r.edit }));
      if (entries.length === 0) return;

      const res = await this._downloadEditedMany(tabId, entries);
      this._showResultsNotice(tabId, res.message, res.isError);
      if (!res.isError) {
        ws.selectMode = false;
        ws.selected.clear();
        this._renderResults(tabId);
      }
    }

    /** 편집본 파일명: 확장자를 _edited.png 로 교체 */
    _editedName(name) {
      const base = String(name).replace(/\.[a-zA-Z0-9]{2,5}$/, '');
      return this._sanitizeName(base) + '_edited.png';
    }

    /** Blob 저장 (저장 폴더 설정 시 그곳, 아니면 브라우저 기본 다운로드) — 저장 폴더 핸들 반환 */
    async _saveBlob(blob, filename) {
      const dir = await this._getSaveDir();
      if (dir) {
        const wsDir = await dir.getDirectoryHandle(this._sanitizeName(this.workspaceName), { create: true });
        const fileHandle = await wsDir.getFileHandle(filename, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(blob);
        await writable.close();
        return dir;
      }
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
      return null;
    }

    /** 썸네일에 "저장완료" 임시 배지 표시 (2초 후 자동 제거) */
    _showSavedBadge(tabId, resId) {
      const ws = this.workspaces.get(tabId);
      const fig = ws.el.querySelector('.im-result[data-res-id="' + resId + '"]');
      if (!fig) return;
      const existing = fig.querySelector('.im-result__saved');
      if (existing) existing.remove();
      const badge = document.createElement('span');
      badge.className = 'im-result__saved';
      badge.textContent = '저장완료';
      (fig.querySelector('.im-result__media') || fig).appendChild(badge);
      setTimeout(() => {
        if (badge.parentNode) badge.remove();
      }, 2000);
    }

    /** 결과 영역 알림 메시지 표시 (자동 숨김) */
    _showResultsNotice(tabId, message, isError) {
      const ws = this.workspaces.get(tabId);
      const notice = ws.el.querySelector('.im-results__notice');
      notice.textContent = message;
      notice.hidden = false;
      notice.classList.toggle('is-error', Boolean(isError));
      clearTimeout(this._noticeTimer);
      this._noticeTimer = setTimeout(() => {
        notice.hidden = true;
      }, 4000);
    }

    /* ---------- 프롬프트 불러오기 팝업 ---------- */

    _bindPickerEvents() {
      this.pickerCloseBtn = this.pickerEl.querySelector('.im-prompt-picker__close');
      this.pickerFoldersViewEl = this.pickerEl.querySelector('.im-prompt-picker__folders');
      this.pickerFoldersListEl = this.pickerFoldersViewEl.querySelector('.pm-list');
      this.pickerFoldersEmptyEl = this.pickerFoldersViewEl.querySelector('.pm-empty');
      this.pickerDetailViewEl = this.pickerEl.querySelector('.im-prompt-picker__detail');
      this.pickerBackBtn = this.pickerEl.querySelector('.im-prompt-picker__back');
      this.pickerTitleEl = this.pickerEl.querySelector('.im-prompt-picker__title');
      this.pickerPromptsListEl = this.pickerDetailViewEl.querySelector('.pm-prompts');
      this.pickerPromptsEmptyEl = this.pickerDetailViewEl.querySelector('.pm-prompts-empty');

      this.pickerCloseBtn.addEventListener('click', () => this._closePromptPicker());
      this.pickerEl.addEventListener('click', (event) => {
        if (event.target === this.pickerEl) this._closePromptPicker();
      });
      this.pickerBackBtn.addEventListener('click', () => this._showPickerFolders());

      this.pickerFoldersListEl.addEventListener('click', (event) => {
        const card = event.target.closest('.pm-folder');
        if (card) this._openPickerFolder(card.dataset.folderId);
      });
      this.pickerPromptsListEl.addEventListener('click', (event) => {
        const card = event.target.closest('.pm-prompt-card');
        if (card) this._applyPrompt(card.dataset.promptId);
      });
    }

    _openPromptPicker(tabId) {
      this.pickerTargetTabId = tabId;
      this._showPickerFolders();
      this.pickerEl.hidden = false;
    }

    _closePromptPicker() {
      this.pickerEl.hidden = true;
      this.pickerTargetTabId = null;
      this.pickerDetailViewEl.hidden = true;
      this.pickerFoldersViewEl.hidden = false;
    }

    _showPickerFolders() {
      const folders = window.App.Storage.get(PROMPT_FOLDERS_KEY, []);
      this.pickerFoldersEmptyEl.hidden = folders.length > 0;
      this.pickerFoldersListEl.hidden = folders.length === 0;
      this.pickerFoldersListEl.innerHTML = folders.map((f) => this._pickerFolderTemplate(f)).join('');
      this.pickerDetailViewEl.hidden = true;
      this.pickerFoldersViewEl.hidden = false;
    }

    _pickerFolderTemplate(folder) {
      return (
        '<li class="pm-folder" data-folder-id="' + folder.id + '">' +
          '<i class="fa-solid fa-folder pm-folder__icon" aria-hidden="true"></i>' +
          '<span class="pm-folder__name">' + escapeHtml(folder.name || '새 폴더') + '</span>' +
        '</li>'
      );
    }

    _openPickerFolder(folderId) {
      this.pickerFolderId = folderId;
      const folder = window.App.Storage.get(PROMPT_FOLDERS_KEY, [])
        .find((f) => f.id === folderId);
      if (!folder) return;

      const prompts = folder.prompts || [];
      this.pickerTitleEl.textContent = folder.name;
      this.pickerPromptsEmptyEl.hidden = prompts.length > 0;
      this.pickerPromptsListEl.hidden = prompts.length === 0;

      this._revokePickerThumbs();
      this.pickerPromptsListEl.innerHTML = prompts.map((p) => this._pickerPromptCardTemplate(p)).join('');
      this._loadPickerThumbs(prompts);

      this.pickerFoldersViewEl.hidden = true;
      this.pickerDetailViewEl.hidden = false;
    }

    _pickerPromptCardTemplate(prompt) {
      const thumbHtml = prompt.thumbKey
        ? '<span class="pm-prompt-card__thumb-ph" data-thumb-key="' + prompt.thumbKey + '"></span>'
        : '<span class="pm-prompt-card__thumb-none">공용</span>';
      return (
        '<li class="pm-prompt-card" data-prompt-id="' + prompt.id + '">' +
          '<div class="pm-prompt-card__thumb">' +
            thumbHtml +
          '</div>' +
          '<span class="pm-prompt-card__title">' + escapeHtml(prompt.title) + '</span>' +
        '</li>'
      );
    }

    _revokePickerThumbs() {
      this.pickerPromptsListEl.querySelectorAll('.pm-prompt-card__thumb-ph').forEach((ph) => {
        if (ph.dataset.url) {
          URL.revokeObjectURL(ph.dataset.url);
          delete ph.dataset.url;
        }
      });
    }

    _loadPickerThumbs(prompts) {
      prompts.forEach((prompt) => {
        if (!prompt.thumbKey) return;
        window.App.Storage.idbGet(prompt.thumbKey).then((blob) => {
          if (!blob) return;
          const ph = this.pickerPromptsListEl.querySelector(
            '.pm-prompt-card__thumb-ph[data-thumb-key="' + prompt.thumbKey + '"]'
          );
          if (!ph || ph.dataset.url) return;
          ph.dataset.url = URL.createObjectURL(blob);
          ph.style.backgroundImage = 'url("' + ph.dataset.url + '")';
        });
      });
    }

    async _applyPrompt(promptId) {
      const folder = window.App.Storage.get(PROMPT_FOLDERS_KEY, [])
        .find((f) => f.id === this.pickerFolderId);
      const prompt = folder && (folder.prompts || []).find((p) => p.id === promptId);
      if (!prompt || !this.pickerTargetTabId) return;

      const tabId = this.pickerTargetTabId;
      const ws = this.workspaces.get(tabId);
      if (!ws) return;

      // 프롬프트 텍스트 적용
      ws.promptEl.value = prompt.prompt;
      this._clearPromptSource(tabId);
      this._scheduleSave();

      // 썸네일이 있는 프롬프트 — 기존 참고 이미지는 유지하고 썸네일을 1번(맨 앞)에 추가
      // (생성 시 _readAsDataURL → image_urls 로 API 요청에 함께 전송됨)
      if (prompt.thumbKey) {
        const blob = await window.App.Storage.idbGet(prompt.thumbKey);
        if (blob) {
          this._attSeq += 1;
          const safeName = String(prompt.title).replace(/[\\/:*?"<>|]/g, ' ').trim() || '참고 이미지';
          const file = new File([blob], safeName + mimeToExt(blob.type), { type: blob.type || 'image/png' });
          ws.attachments.unshift({
            id: 'att-' + this._attSeq,
            file,
            name: file.name,
            size: file.size,
            type: file.type,
            url: URL.createObjectURL(file)
          });
          this._renderAttachments(tabId);
        }
      }

      this._updatePromptHighlight(tabId);
      this._closePromptPicker();
    }

    /** [프롬프트 대량요청] JSON에서 1개를 무작위로 골라 프롬프트 입력창에 적용 */
    async _applyRandomPosePrompt(tabId, el) {
      const ws = this.workspaces.get(tabId);
      if (!ws || !ws.promptEl) return;

      const btn = el.querySelector('.im-generate__random-list');
      const icon = btn ? btn.querySelector('i') : null;
      const prevIcon = icon ? icon.className : '';

      if (!window.App.PosePrompts) {
        this._setGenerateStatus(el, '랜덤 프롬프트 서비스를 사용할 수 없습니다.', true);
        return;
      }

      if (btn) {
        btn.disabled = true;
        if (icon) icon.className = 'fa-solid fa-circle-notch fa-spin';
      }

      try {
        const res = await window.App.PosePrompts.random(ws.lastRandomPromptId);
        if (!res.ok) {
          this._setGenerateStatus(el, res.error || '랜덤 프롬프트를 불러오지 못했습니다.', true);
          return;
        }

        const common = String(res.commonPrompt || '').trim();
        const randomPrompt = String(res.item.prompt || '').trim();
        ws.promptEl.value = [common, randomPrompt].filter(Boolean).join('\n\n');
        ws.lastRandomPromptId = res.item.id;
        ws.lastRandomPrompt = {
          id: res.item.id,
          imageName: res.item.imageName || '',
          thumbKey: res.item.thumbKey || null
        };
        ws.lastRandomThumbUrl = res.thumbUrl || '';
        this._updatePromptHighlight(tabId);
        this._renderPromptSource(tabId);
        this._scheduleSave();
        this._setGenerateStatus(
          el,
          (common ? '공통 + 랜덤 프롬프트를 적용했습니다. (총 ' : '랜덤 프롬프트를 적용했습니다. (총 ') +
            res.total + '개)',
          false
        );
      } catch (err) {
        this._setGenerateStatus(
          el,
          '랜덤 프롬프트 적용 실패 — ' + ((err && err.message) || String(err)),
          true
        );
      } finally {
        if (btn) btn.disabled = false;
        if (icon) icon.className = prevIcon;
      }
    }

    /** 랜덤 프롬프트 참고 이미지 썸네일 칩 표시 */
    async _renderPromptSource(tabId) {
      const ws = this.workspaces.get(tabId);
      if (!ws) return;

      const box = ws.el.querySelector('.im-generate__prompt-source');
      if (!box) return;

      const info = ws.lastRandomPrompt;
      if (!info) {
        box.hidden = true;
        return;
      }

      box.hidden = false;
      const nameEl = box.querySelector('.im-generate__prompt-source-name');
      const img = box.querySelector('.im-generate__prompt-source-img');
      const placeholder = box.querySelector('.im-generate__prompt-source-ph');
      const preview = box.querySelector('.im-generate__prompt-source-preview');
      const previewImg = box.querySelector('.im-generate__prompt-source-preview-img');

      const name = info.imageName || '참고 이미지';
      if (nameEl) {
        nameEl.textContent = name;
        nameEl.title = name;
      }

      let url = ws.lastRandomThumbUrl || '';
      if (!url && info.thumbKey && window.App.PosePrompts) {
        url = await window.App.PosePrompts.getThumbUrl(info.thumbKey);
        ws.lastRandomThumbUrl = url;
      }

      if (this.workspaces.get(tabId) !== ws) return;
      if (img) {
        img.onload = () => {
          img.hidden = false;
          if (placeholder) placeholder.hidden = true;
        };
        img.onerror = () => {
          img.hidden = true;
          if (placeholder) placeholder.hidden = false;
          if (preview) preview.hidden = true;
        };
        if (url) {
          img.src = url;
        } else {
          img.hidden = true;
          img.removeAttribute('src');
          if (placeholder) placeholder.hidden = false;
        }
      }

      if (preview) preview.hidden = !url;
      if (previewImg) {
        previewImg.onerror = () => {
          if (preview) preview.hidden = true;
        };
        if (url) previewImg.src = url;
        else previewImg.removeAttribute('src');
      }
    }

    /** 랜덤 참고 이미지 칩 숨김 (수동 입력/일반 프롬프트 적용 시) */
    _clearPromptSource(tabId) {
      const ws = this.workspaces.get(tabId);
      if (!ws) return;

      ws.lastRandomPrompt = null;
      ws.lastRandomThumbUrl = '';
      const box = ws.el.querySelector('.im-generate__prompt-source');
      if (box) box.hidden = true;
    }

    /* ---------- 배경 프롬프트 팝업 (클립보드 복사 전용 + 등록/관리) ---------- */

    /** 배경 프롬프트 팝업 셸 HTML (프롬프트 관리와 동일한 레이아웃) */
    _bgPickerShellTemplate() {
      return (
        '<div class="im-bg-picker__dialog" role="dialog" aria-modal="true" aria-label="배경 프롬프트">' +
          '<header class="im-bg-picker__header">' +
            '<h2><i class="fa-solid fa-mountain-sun" aria-hidden="true"></i> 배경 프롬프트</h2>' +
            '<button type="button" class="im-bg-picker__close" title="닫기">' +
              '<i class="fa-solid fa-xmark" aria-hidden="true"></i>' +
            '</button>' +
          '</header>' +
          '<div class="im-bg-picker__body">' +
            '<div class="im-bg-picker__list-view">' +
              '<div class="im-bg-picker__bar">' +
                '<span class="im-bg-picker__bar-label">폴더</span>' +
                '<button type="button" class="im-bg-picker__create-folder">' +
                  '<i class="fa-solid fa-plus" aria-hidden="true"></i> 폴더 생성' +
                '</button>' +
              '</div>' +
              '<p class="pm-empty" hidden>아직 폴더가 없습니다.<br>폴더 생성 버튼으로 배경 프롬프트를 정리해보세요.</p>' +
              '<ul class="pm-list" hidden></ul>' +
            '</div>' +
            '<div class="im-bg-picker__detail-view" hidden>' +
              '<div class="im-bg-picker__bar">' +
                '<button type="button" class="im-bg-picker__back" title="폴더 목록으로">' +
                  '<i class="fa-solid fa-chevron-left" aria-hidden="true"></i>' +
                '</button>' +
                '<span class="im-bg-picker__title"></span>' +
                '<button type="button" class="im-bg-picker__create-prompt">' +
                  '<i class="fa-solid fa-plus" aria-hidden="true"></i> 프롬프트 생성' +
                '</button>' +
              '</div>' +
              '<p class="pm-prompts-empty" hidden>아직 프롬프트가 없습니다.<br>프롬프트 생성 버튼으로 첫 배경을 만들어보세요.</p>' +
              '<ul class="pm-prompts" hidden></ul>' +
            '</div>' +
          '</div>' +
          '<p class="im-bg-picker__status" hidden></p>' +
        '</div>'
      );
    }

    /** 배경 프롬프트 생성/수정 모달 셸 HTML */
    _bgModalShellTemplate() {
      return (
        '<div class="pm-modal__dialog" role="dialog" aria-modal="true" aria-label="배경 프롬프트">' +
          '<h2>배경 프롬프트 생성</h2>' +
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
              '<textarea class="pm-modal__prompt" placeholder="배경 프롬프트 내용을 입력하세요"></textarea>' +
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
        '</div>'
      );
    }

    _bindBgPickerEvents() {
      this.bgFoldersViewEl = this.bgPickerEl.querySelector('.im-bg-picker__list-view');
      this.bgFoldersListEl = this.bgFoldersViewEl.querySelector('.pm-list');
      this.bgFoldersEmptyEl = this.bgFoldersViewEl.querySelector('.pm-empty');
      this.bgDetailViewEl = this.bgPickerEl.querySelector('.im-bg-picker__detail-view');
      this.bgBackBtn = this.bgPickerEl.querySelector('.im-bg-picker__back');
      this.bgTitleEl = this.bgPickerEl.querySelector('.im-bg-picker__title');
      this.bgPromptsListEl = this.bgDetailViewEl.querySelector('.pm-prompts');
      this.bgPromptsEmptyEl = this.bgDetailViewEl.querySelector('.pm-prompts-empty');
      this.bgStatusEl = this.bgPickerEl.querySelector('.im-bg-picker__status');

      this.bgPickerEl.querySelector('.im-bg-picker__close').addEventListener('click', () => this._closeBgPromptPicker());
      this.bgPickerEl.addEventListener('click', (event) => {
        if (event.target === this.bgPickerEl) this._closeBgPromptPicker();
      });
      this.bgPickerEl.querySelector('.im-bg-picker__create-folder').addEventListener('click', () => this._createBgFolder());
      this.bgPickerEl.querySelector('.im-bg-picker__create-prompt').addEventListener('click', () => this._openBgModal());
      this.bgBackBtn.addEventListener('click', () => this._showBgFolders());

      this.bgFoldersListEl.addEventListener('click', (event) => {
        const card = event.target.closest('.pm-folder');
        if (!card || card.classList.contains('is-editing')) return;
        this._openBgFolder(card.dataset.folderId);
      });

      this.bgPromptsListEl.addEventListener('click', (event) => {
        const card = event.target.closest('.pm-prompt-card');
        if (!card) return;
        const promptId = card.dataset.promptId;
        if (event.target.closest('.pm-prompt-card__edit')) {
          this._openBgModal(promptId);
        } else if (event.target.closest('.pm-prompt-card__delete')) {
          this._deleteBgPrompt(promptId);
        } else {
          this._copyBgPrompt(promptId);
        }
      });

      // 생성/수정 모달
      this.bgModalTitleEl = this.bgModalEl.querySelector('.pm-modal__dialog h2');
      this.bgThumbInput = this.bgModalEl.querySelector('.pm-modal__thumb-input');
      this.bgThumbSelectBtn = this.bgModalEl.querySelector('.pm-modal__thumb-select');
      this.bgThumbEmptyEl = this.bgModalEl.querySelector('.pm-modal__thumb-empty');
      this.bgThumbPreviewEl = this.bgModalEl.querySelector('.pm-modal__thumb-img');
      this.bgTitleInput = this.bgModalEl.querySelector('.pm-modal__title');
      this.bgPromptInput = this.bgModalEl.querySelector('.pm-modal__prompt');

      this.bgModalEl.addEventListener('click', (event) => {
        if (event.target === this.bgModalEl) this._closeBgModal();
      });
      this.bgThumbSelectBtn.addEventListener('click', () => this.bgThumbInput.click());
      this.bgThumbInput.addEventListener('change', (event) => this._handleBgThumbSelect(event));
      this.bgModalEl.querySelector('.pm-modal__cancel').addEventListener('click', () => this._closeBgModal());
      this.bgModalEl.querySelector('.pm-modal__save').addEventListener('click', () => this._handleBgSave());
    }

    _openBgPromptPicker() {
      this._showBgFolders();
      this.bgPickerEl.hidden = false;
    }

    _closeBgPromptPicker() {
      this.bgPickerEl.hidden = true;
      this._closeBgModal();
      this._revokeBgThumbs();
      this.bgFolderId = null;
      this._bgSetStatus('');
    }

    _bgFolders() {
      return window.App.Storage.get(BG_PROMPT_FOLDERS_KEY, []) || [];
    }

    _bgSaveFolders(folders) {
      window.App.Storage.set(BG_PROMPT_FOLDERS_KEY, folders);
    }

    _bgSetStatus(message, isError) {
      this.bgStatusEl.textContent = message || '';
      this.bgStatusEl.hidden = !message;
      this.bgStatusEl.classList.toggle('is-error', Boolean(isError));
    }

    _showBgFolders() {
      const folders = this._bgFolders();
      this.bgFoldersEmptyEl.hidden = folders.length > 0;
      this.bgFoldersListEl.hidden = folders.length === 0;
      this.bgFoldersListEl.innerHTML = folders.map((f) => this._bgFolderTemplate(f)).join('');
      this.bgDetailViewEl.hidden = true;
      this.bgFoldersViewEl.hidden = false;
      this.bgFolderId = null;
      this._bgSetStatus('');
    }

    _bgFolderTemplate(folder) {
      return (
        '<li class="pm-folder" data-folder-id="' + folder.id + '">' +
          '<i class="fa-solid fa-folder pm-folder__icon" aria-hidden="true"></i>' +
          '<span class="pm-folder__name">' + escapeHtml(folder.name || BG_PROMPT_DEFAULT_NAME) + '</span>' +
          '<input type="text" class="pm-folder__input" placeholder="폴더 이름" maxlength="30" hidden>' +
        '</li>'
      );
    }

    _createBgFolder() {
      const folders = this._bgFolders();
      const folder = { id: bgUid(), name: '' };
      folders.unshift(folder);
      this._bgSaveFolders(folders);
      this._showBgFolders();
      this._startBgFolderEdit(folder.id);
    }

    /** 폴더 이름 인라인 편집 (Enter/blur 확정, Esc 취소) */
    _startBgFolderEdit(folderId) {
      const card = this.bgFoldersListEl.querySelector('.pm-folder[data-folder-id="' + folderId + '"]');
      if (!card) return;

      const nameEl = card.querySelector('.pm-folder__name');
      const input = card.querySelector('.pm-folder__input');
      card.classList.add('is-editing');
      nameEl.hidden = true;
      input.hidden = false;
      input.value = '';
      input.focus();

      const finish = () => {
        if (input.dataset.done) return;
        input.dataset.done = '1';
        if (input.dataset.cancelled) {
          this._cancelBgFolderEdit(folderId);
        } else {
          this._confirmBgFolderEdit(folderId, input);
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

    _confirmBgFolderEdit(folderId, input) {
      const folders = this._bgFolders();
      const folder = folders.find((f) => f.id === folderId);
      if (!folder) return;
      folder.name = input.value.trim() || BG_PROMPT_DEFAULT_NAME;
      this._bgSaveFolders(folders);
      this._showBgFolders();
    }

    /** 이름 확정 전 취소 — 이름 없는 새 폴더는 제거 */
    _cancelBgFolderEdit(folderId) {
      const folders = this._bgFolders();
      const index = folders.findIndex((f) => f.id === folderId);
      if (index === -1) return;
      if (!folders[index].name) folders.splice(index, 1);
      this._bgSaveFolders(folders);
      this._showBgFolders();
    }

    _openBgFolder(folderId) {
      this.bgFolderId = folderId;
      const folder = this._bgFolders().find((f) => f.id === folderId);
      if (!folder) return;

      const prompts = folder.prompts || [];
      this.bgTitleEl.textContent = folder.name || BG_PROMPT_DEFAULT_NAME;
      this.bgPromptsEmptyEl.hidden = prompts.length > 0;
      this.bgPromptsListEl.hidden = prompts.length === 0;

      this._revokeBgThumbs();
      this.bgPromptsListEl.innerHTML = prompts.map((p) => this._bgPromptCardTemplate(p)).join('');
      this._loadBgThumbs(prompts);

      this.bgFoldersViewEl.hidden = true;
      this.bgDetailViewEl.hidden = false;
      this._bgSetStatus('');
    }

    _bgPromptCardTemplate(prompt) {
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

    _revokeBgThumbs() {
      this.bgPromptsListEl.querySelectorAll('.pm-prompt-card__thumb-ph').forEach((ph) => {
        if (ph.dataset.url) {
          URL.revokeObjectURL(ph.dataset.url);
          delete ph.dataset.url;
        }
      });
    }

    _loadBgThumbs(prompts) {
      prompts.forEach((prompt) => {
        if (!prompt.thumbKey) return;
        window.App.Storage.idbGet(prompt.thumbKey).then((blob) => {
          if (!blob) return;
          const ph = this.bgPromptsListEl.querySelector(
            '.pm-prompt-card__thumb-ph[data-thumb-key="' + prompt.thumbKey + '"]'
          );
          if (!ph || ph.dataset.url) return;
          ph.dataset.url = URL.createObjectURL(blob);
          ph.style.backgroundImage = 'url("' + ph.dataset.url + '")';
        });
      });
    }

    /** 배경 프롬프트 카드 클릭 — 클립보드 복사만 (프롬프트 내용창은 변경하지 않음) */
    async _copyBgPrompt(promptId) {
      const folder = this._bgFolders().find((f) => f.id === this.bgFolderId);
      const prompt = folder && (folder.prompts || []).find((p) => p.id === promptId);
      if (!prompt) return;

      const text = prompt.prompt || '';
      let ok = false;
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch (e) {
        ok = false;
      }
      if (!ok) {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try {
          ok = document.execCommand('copy');
        } catch (err) {
          ok = false;
        }
        ta.remove();
      }
      this._bgSetStatus(
        ok ? '"' + prompt.title + '" 내용을 클립보드에 복사했습니다.' : '복사하지 못했습니다.',
        !ok
      );
    }

    /** 배경 프롬프트 생성/수정 모달 열기 (promptId 없으면 생성 모드) */
    _openBgModal(promptId) {
      this.bgEditingId = promptId || null;
      this.bgPendingThumb = null;
      this.bgThumbInput.value = '';
      this.bgThumbEmptyEl.hidden = false;
      this.bgThumbPreviewEl.hidden = true;
      this.bgThumbPreviewEl.removeAttribute('src');

      const folder = this._bgFolders().find((f) => f.id === this.bgFolderId);
      const editing = this.bgEditingId && folder
        ? (folder.prompts || []).find((p) => p.id === this.bgEditingId)
        : null;

      if (editing) {
        this.bgModalTitleEl.textContent = '배경 프롬프트 수정';
        this.bgTitleInput.value = editing.title;
        this.bgPromptInput.value = editing.prompt;
        this._loadBgModalThumb(editing.thumbKey);
      } else {
        this.bgModalTitleEl.textContent = '배경 프롬프트 생성';
        this.bgTitleInput.value = '';
        this.bgPromptInput.value = '';
      }

      this.bgModalEl.hidden = false;
      this.bgTitleInput.focus();
    }

    _closeBgModal() {
      this.bgEditingId = null;
      if (this.bgModalThumbUrl) {
        URL.revokeObjectURL(this.bgModalThumbUrl);
        this.bgModalThumbUrl = null;
      }
      this.bgModalEl.hidden = true;
    }

    _loadBgModalThumb(key) {
      if (!key) return;
      window.App.Storage.idbGet(key).then((blob) => {
        if (!blob) return;
        this.bgThumbEmptyEl.hidden = true;
        this.bgModalThumbUrl = URL.createObjectURL(blob);
        this.bgThumbPreviewEl.src = this.bgModalThumbUrl;
        this.bgThumbPreviewEl.hidden = false;
      });
    }

    _handleBgThumbSelect(event) {
      const file = event.target.files && event.target.files[0];
      if (!file || !file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = () => {
        this.bgPendingThumb = { blob: file, dataUrl: reader.result };
        this.bgThumbEmptyEl.hidden = true;
        this.bgThumbPreviewEl.src = reader.result;
        this.bgThumbPreviewEl.hidden = false;
      };
      reader.readAsDataURL(file);
    }

    async _handleBgSave() {
      const folders = this._bgFolders();
      const folder = folders.find((f) => f.id === this.bgFolderId);
      if (!folder) return;

      const title = this.bgTitleInput.value.trim();
      const prompt = this.bgPromptInput.value.trim();
      if (!title) { this.bgTitleInput.focus(); return; }
      if (!prompt) { this.bgPromptInput.focus(); return; }

      const editing = this.bgEditingId
        ? (folder.prompts || []).find((p) => p.id === this.bgEditingId)
        : null;

      if (editing) {
        // 수정 모드 — 기존 데이터 갱신
        editing.title = title;
        editing.prompt = prompt;
        if (this.bgPendingThumb) {
          if (!editing.thumbKey) editing.thumbKey = bgThumbKey(folder.id, editing.id);
          await window.App.Storage.idbPut(editing.thumbKey, this.bgPendingThumb.blob);
        }
        this._bgSaveFolders(folders);
        this._closeBgModal();
        this._openBgFolder(folder.id);
        return;
      }

      // 생성 모드
      const promptId = bgUid();
      const newPrompt = {
        id: promptId,
        title: title,
        prompt: prompt,
        thumbKey: this.bgPendingThumb ? bgThumbKey(folder.id, promptId) : null
      };
      folder.prompts = folder.prompts || [];
      folder.prompts.push(newPrompt);

      if (this.bgPendingThumb) {
        await window.App.Storage.idbPut(newPrompt.thumbKey, this.bgPendingThumb.blob);
      }
      this._bgSaveFolders(folders);
      this._closeBgModal();
      this._openBgFolder(folder.id);
    }

    _deleteBgPrompt(promptId) {
      const folders = this._bgFolders();
      const folder = folders.find((f) => f.id === this.bgFolderId);
      if (!folder) return;
      const prompt = (folder.prompts || []).find((p) => p.id === promptId);
      if (!prompt) return;
      if (!confirm('"' + prompt.title + '" 배경 프롬프트를 삭제할까요?')) return;

      folder.prompts = folder.prompts.filter((p) => p.id !== promptId);
      this._bgSaveFolders(folders);
      if (prompt.thumbKey) window.App.Storage.idbDelete(prompt.thumbKey);
      this._openBgFolder(folder.id);
    }

    /* ---------- 에셋 선택 팝업 (참고 이미지로 불러오기) ---------- */

    /** 에셋 선택 팝업 셸 HTML */
    _assetPickerShellTemplate() {
      return (
        '<div class="im-asset-picker__dialog" role="dialog" aria-modal="true" aria-label="에셋 선택">' +
          '<header class="im-asset-picker__header">' +
            '<button type="button" class="im-asset-picker__back" title="상위 폴더로" hidden>' +
              '<i class="fa-solid fa-chevron-left" aria-hidden="true"></i>' +
            '</button>' +
            '<h2 class="im-asset-picker__title">' +
              '<i class="fa-solid fa-layer-group" aria-hidden="true"></i>' +
              '<span>에셋 선택</span>' +
            '</h2>' +
            '<button type="button" class="im-asset-picker__fav" title="즐겨찾기만 보기">' +
              '<i class="fa-regular fa-star" aria-hidden="true"></i>' +
            '</button>' +
            '<button type="button" class="im-asset-picker__close" title="닫기">' +
              '<i class="fa-solid fa-xmark" aria-hidden="true"></i>' +
            '</button>' +
          '</header>' +
          '<div class="as-searchbar">' +
            '<i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>' +
            '<input type="text" class="as-searchbar__input" placeholder="에셋 이름 검색" maxlength="50">' +
          '</div>' +
          '<p class="as-empty im-asset-picker__empty" hidden></p>' +
          '<ul class="as-grid im-asset-picker__grid" hidden></ul>' +
        '</div>'
      );
    }

    _bindAssetPickerEvents() {
      this.assetPickerBackBtn = this.assetPickerEl.querySelector('.im-asset-picker__back');
      this.assetPickerTitleIconEl = this.assetPickerEl.querySelector('.im-asset-picker__title i');
      this.assetPickerTitleEl = this.assetPickerEl.querySelector('.im-asset-picker__title span');
      this.assetPickerFavBtn = this.assetPickerEl.querySelector('.im-asset-picker__fav');
      this.assetPickerFavIcon = this.assetPickerFavBtn.querySelector('i');
      this.assetPickerSearchInput = this.assetPickerEl.querySelector('.as-searchbar__input');
      this.assetPickerEmptyEl = this.assetPickerEl.querySelector('.im-asset-picker__empty');
      this.assetPickerGridEl = this.assetPickerEl.querySelector('.im-asset-picker__grid');

      this.assetPickerEl.querySelector('.im-asset-picker__close')
        .addEventListener('click', () => this._closeAssetPicker());
      this.assetPickerBackBtn.addEventListener('click', () => this._backAssetPicker());
      this.assetPickerFavBtn.addEventListener('click', () => {
        this.assetPickerFavOnly = !this.assetPickerFavOnly;
        if (this.assetPickerFavOnly) this.assetPickerFolderId = null; // 즐겨찾기 보기는 전체 기준
        this._renderAssetPicker();
      });
      this.assetPickerSearchInput.addEventListener('input', () => {
        this.assetPickerSearch = this.assetPickerSearchInput.value.trim();
        this._renderAssetPicker();
      });
      this.assetPickerSearchInput.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          this.assetPickerSearch = '';
          this.assetPickerSearchInput.value = '';
          this._renderAssetPicker();
        }
      });
      this.assetPickerEl.addEventListener('click', (event) => {
        if (event.target === this.assetPickerEl) this._closeAssetPicker();
      });
      this.assetPickerGridEl.addEventListener('click', (event) => {
        const folderCard = event.target.closest('.as-folder');
        if (folderCard) {
          this._enterAssetPickerFolder(folderCard.dataset.folderId);
          return;
        }
        const assetCard = event.target.closest('.as-asset');
        if (assetCard) this._applyAsset(assetCard.dataset.assetId);
      });
    }

    _openAssetPicker(tabId) {
      this.assetPickerTabId = tabId;
      this.assetPickerFolderId = null;
      this.assetPickerFavOnly = false;
      this.assetPickerSearch = '';
      this.assetPickerSearchInput.value = '';
      this._renderAssetPicker();
      this.assetPickerEl.hidden = false;
    }

    _closeAssetPicker() {
      this.assetPickerEl.hidden = true;
      this.assetPickerTabId = null;
      this.assetPickerFolderId = null;
      this.assetPickerFavOnly = false;
      this.assetPickerSearch = '';
    }

    _enterAssetPickerFolder(folderId) {
      this.assetPickerFolderId = folderId;
      this.assetPickerFavOnly = false;
      this.assetPickerSearch = '';
      this.assetPickerSearchInput.value = '';
      this._renderAssetPicker();
    }

    _backAssetPicker() {
      const folder = this.assetPickerFolderId
        ? readAssetsData().folders.find((f) => f.id === this.assetPickerFolderId)
        : null;
      this.assetPickerFolderId = folder ? folder.parentId : null;
      this.assetPickerFavOnly = false;
      this.assetPickerSearch = '';
      this.assetPickerSearchInput.value = '';
      this._renderAssetPicker();
    }

    _renderAssetPicker() {
      const data = readAssetsData();
      this._assetData = data;

      const searchTerm = (this.assetPickerSearch || '').toLowerCase();
      const searchActive = searchTerm !== '';
      const inFolder = !!this.assetPickerFolderId;
      const folder = inFolder ? data.folders.find((f) => f.id === this.assetPickerFolderId) : null;

      this.assetPickerBackBtn.hidden = !inFolder || searchActive;
      if (searchActive) {
        this.assetPickerTitleIconEl.className = 'fa-solid fa-magnifying-glass';
        this.assetPickerTitleEl.textContent = '검색 결과';
      } else if (this.assetPickerFavOnly) {
        this.assetPickerTitleIconEl.className = 'fa-solid fa-star';
        this.assetPickerTitleEl.textContent = '즐겨찾기';
      } else if (folder) {
        this.assetPickerTitleIconEl.className = 'fa-solid fa-folder';
        this.assetPickerTitleEl.textContent = folder.name;
      } else {
        this.assetPickerTitleIconEl.className = 'fa-solid fa-layer-group';
        this.assetPickerTitleEl.textContent = '에셋 선택';
      }

      this.assetPickerFavBtn.classList.toggle('is-on', this.assetPickerFavOnly);
      this.assetPickerFavIcon.className =
        (this.assetPickerFavOnly ? 'fa-solid' : 'fa-regular') + ' fa-star';

      const pid = this.assetPickerFolderId;
      let subFolders = [];
      let assets = [];
      if (searchActive) {
        const pool = this.assetPickerFavOnly ? data.assets.filter((a) => a.fav) : data.assets;
        assets = pool.filter((a) => (a.name || '').toLowerCase().indexOf(searchTerm) !== -1);
        if (!this.assetPickerFavOnly) {
          subFolders = data.folders.filter(
            (f) => (f.name || '').toLowerCase().indexOf(searchTerm) !== -1
          );
        }
      } else if (this.assetPickerFavOnly) {
        assets = data.assets.filter((a) => a.fav);
      } else {
        subFolders = data.folders.filter((f) => f.parentId === pid);
        assets = data.assets.filter((a) => a.folderId === pid);
      }
      subFolders = subFolders.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      assets = assets.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

      // 폴더 카드에 표시할 자식 개수 맵
      this._assetPickerCounts = {};
      data.folders.forEach((f) => {
        this._assetPickerCounts[f.parentId] = (this._assetPickerCounts[f.parentId] || 0) + 1;
      });
      data.assets.forEach((a) => {
        this._assetPickerCounts[a.folderId] = (this._assetPickerCounts[a.folderId] || 0) + 1;
      });

      // 이전 썸네일 objectURL 정리
      this.assetPickerGridEl.querySelectorAll('.as-asset__img[data-url]').forEach((img) => {
        URL.revokeObjectURL(img.dataset.url);
        delete img.dataset.url;
      });
      this.assetPickerGridEl.innerHTML = '';

      const isEmpty = subFolders.length === 0 && assets.length === 0;
      this.assetPickerEmptyEl.hidden = !isEmpty;
      this.assetPickerGridEl.hidden = isEmpty;
      if (isEmpty) {
        this.assetPickerEmptyEl.innerHTML = this._assetPickerEmptyMessage(folder);
        return;
      }

      this.assetPickerGridEl.innerHTML =
        subFolders.map((f) => this._assetPickerFolderTemplate(f)).join('') +
        assets.map((a) => this._assetPickerCardTemplate(a)).join('');
      this._loadAssetPickerThumbs(assets);
    }

    _assetPickerEmptyMessage(folder) {
      if (this.assetPickerSearch) {
        return '"' + escapeHtml(this.assetPickerSearch) + '" 검색 결과가 없습니다.<br>이름을 확인하거나 다른 키워드로 검색해보세요.';
      }
      if (this.assetPickerFavOnly) {
        return '즐겨찾기한 에셋이 없습니다.<br>에셋 이미지의 별 아이콘을 눌러 즐겨찾기에 추가해보세요.';
      }
      if (folder) {
        return '이 폴더에 등록된 에셋이 없습니다.';
      }
      return '등록된 에셋이 없습니다.<br>사이드바 [에셋] 화면에서 먼저 에셋을 추가해보세요.';
    }

    _assetPickerFolderTemplate(folder) {
      const count = this._assetPickerCounts[folder.id] || 0;
      return (
        '<li class="as-folder" data-folder-id="' + folder.id + '">' +
          '<i class="fa-solid fa-folder as-folder__icon" aria-hidden="true"></i>' +
          '<span class="as-folder__name">' + escapeHtml(folder.name || '새 폴더') + '</span>' +
          (count > 0 ? '<span class="as-folder__count">' + count + '개</span>' : '') +
        '</li>'
      );
    }

    _assetPickerCardTemplate(asset) {
      return (
        '<li class="as-asset" data-asset-id="' + asset.id + '">' +
          '<div class="as-asset__thumb">' +
            '<img class="as-asset__img" alt="">' +
          '</div>' +
          '<div class="as-asset__meta">' +
            '<span class="as-asset__name">' + escapeHtml(asset.name) + '</span>' +
            (this.assetPickerFavOnly || this.assetPickerSearch
              ? '<span class="as-asset__path">' + escapeHtml(this._assetPickerPathText(asset.folderId)) + '</span>'
              : '') +
          '</div>' +
        '</li>'
      );
    }

    /** 폴더 경로 문자열 (즐겨찾기/검색 보기에서 위치 표시용) */
    _assetPickerPathText(folderId) {
      if (!folderId) return '최상위';
      const data = this._assetData || readAssetsData();
      const parts = [];
      let cur = data.folders.find((f) => f.id === folderId);
      let guard = 0;
      while (cur && guard++ < 100) {
        parts.unshift(cur.name || '새 폴더');
        cur = cur.parentId ? data.folders.find((f) => f.id === cur.parentId) : null;
      }
      return parts.join(' / ');
    }

    /** 에셋 저장 Blob을 읽어 픽커 썸네일 표시 */
    _loadAssetPickerThumbs(assets) {
      assets.forEach((asset) => {
        const img = this.assetPickerGridEl.querySelector('.as-asset[data-asset-id="' + asset.id + '"] .as-asset__img');
        if (!img) return;
        window.App.Storage.idbGet(assetFileKey(asset.id)).then((blob) => {
          if (!blob) return;
          if (!this.assetPickerGridEl.contains(img)) return; // 렌더 도중 다시 그려진 경우 무시
          img.dataset.url = URL.createObjectURL(blob);
          img.src = img.dataset.url;
        });
      });
    }

    /** 선택한 에셋을 참고 이미지(첨부) 1번으로 불러오기 */
    async _applyAsset(assetId) {
      const tabId = this.assetPickerTabId;
      const ws = tabId ? this.workspaces.get(tabId) : null;
      if (!ws) return;

      const asset = readAssetsData().assets.find((a) => a.id === assetId);
      if (!asset) return;

      const blob = await window.App.Storage.idbGet(assetFileKey(assetId));
      if (!blob) return;

      this._attSeq += 1;
      const ext = mimeToExt(blob.type);
      const safeName = String(asset.name).replace(/[\\/:*?"<>|]/g, ' ').trim() || '에셋';
      const file = new File([blob], safeName + ext, { type: blob.type || 'image/png' });

      ws.attachments.unshift({
        id: 'att-' + this._attSeq,
        file,
        name: file.name,
        size: file.size,
        type: file.type,
        url: URL.createObjectURL(file)
      });
      this._renderAttachments(tabId);
      this._closeAssetPicker();
    }

    /* ---------- 비용 표시 (탭별 / 작업영역 합계 · USD → KRW 자동 환율) ---------- */

    /** 환율을 불러온 뒤 비용 표시를 갱신한다 */
    async _loadFxRate() {
      const rate = await loadUsdKrw();
      this._usdKrw = rate || KRW_FALLBACK;
      this._updateCosts();
    }

    /** 각 탭의 사용 비용과 작업영역 총 비용 UI를 갱신한다 */
    _updateCosts() {
      const rate = this._usdKrw || KRW_FALLBACK;

      this.tabs.forEach((t) => {
        const ws = this.workspaces.get(t.id);
        const usd = ws ? ws.results.reduce((sum, r) => sum + (Number(r.costUsd) || 0), 0) : 0;
        const costEl = t.el.querySelector('.im-tab__cost');
        if (costEl) {
          costEl.textContent = usd > 0 ? formatKrw(usd, rate) : '';
          costEl.title = usd > 0 ? '$' + usd.toFixed(3) + ' 사용' : '';
        }
      });

      const totalUsd = this.sharedResults.reduce((sum, r) => sum + (Number(r.costUsd) || 0), 0);
      const totalEl = this.rootEl.querySelector('.im-tabs__meta-total');
      if (totalEl) {
        totalEl.textContent = '총 ' + formatKrw(totalUsd, rate);
        const meta = this.rootEl.querySelector('.im-tabs__meta');
        if (meta) {
          meta.title = '작업영역 전체 탭 사용 비용 합계: $' + totalUsd.toFixed(3) +
            ' · 환율 1 USD = ' + rate.toLocaleString('ko-KR') + '원 (자동 갱신)';
        }
      }
    }

    /** fal billing-events로 요청 1건의 실제 청구액(USD)을 받아 결과 카드 비용을 보정한다 */
    async _syncActualCost(requestId, items) {
      const fal = window.App.Fal;
      if (!fal || typeof fal.billingCostUsd !== 'function' || !items || !items.length) return;

      const total = await fal.billingCostUsd(requestId);
      if (!total) return;

      const each = total / items.length;
      items.forEach((item) => { item.costUsd = each; });
      this._updateCosts();
      this._scheduleSave();
    }

    /* ---------- 작업영역 이미지 팝업 (작업영역 전체 생성 이미지를 참고 이미지로 첨부) ---------- */

    /** 작업영역 이미지 팝업 셸 HTML (에셋 선택 팝업과 동일한 다이얼로그 스타일 공유) */
    _wsImagePickerShellTemplate() {
      return (
        '<div class="im-asset-picker__dialog" role="dialog" aria-modal="true" aria-label="작업영역 이미지 선택">' +
          '<header class="im-asset-picker__header">' +
            '<h2 class="im-asset-picker__title">' +
              '<i class="fa-solid fa-images" aria-hidden="true"></i>' +
              '<span>작업영역 이미지</span>' +
            '</h2>' +
            '<span class="im-wsimage-picker__count"></span>' +
            '<button type="button" class="im-asset-picker__close" title="닫기">' +
              '<i class="fa-solid fa-xmark" aria-hidden="true"></i>' +
            '</button>' +
          '</header>' +
          '<p class="im-wsimage-picker__tip">이미지를 클릭하여 여러 장 선택한 뒤 [선택 추가]를 누르세요.</p>' +
          '<p class="im-wsimage-picker__empty" hidden></p>' +
          '<ul class="im-wsimage-picker__grid" hidden></ul>' +
          '<footer class="im-wsimage-picker__footer">' +
            '<button type="button" class="im-wsimage-picker__add" disabled>' +
              '<i class="fa-solid fa-plus" aria-hidden="true"></i>' +
              '<span>선택 추가 (0)</span>' +
            '</button>' +
          '</footer>' +
        '</div>'
      );
    }

    _bindWsImagePickerEvents() {
      this.wsImageCountEl = this.wsImageEl.querySelector('.im-wsimage-picker__count');
      this.wsImageEmptyEl = this.wsImageEl.querySelector('.im-wsimage-picker__empty');
      this.wsImageGridEl = this.wsImageEl.querySelector('.im-wsimage-picker__grid');
      this.wsImageAddBtn = this.wsImageEl.querySelector('.im-wsimage-picker__add');

      this.wsImageEl.querySelector('.im-asset-picker__close')
        .addEventListener('click', () => this._closeWsImagePicker());
      this.wsImageEl.addEventListener('click', (event) => {
        if (event.target === this.wsImageEl) this._closeWsImagePicker();
      });
      this.wsImageGridEl.addEventListener('click', (event) => {
        const card = event.target.closest('.im-wsimage-card');
        if (card) this._toggleWsImageSelect(card.dataset.resId);
      });
      this.wsImageAddBtn.addEventListener('click', () => this._applyWsImages());
    }

    _openWsImagePicker(tabId) {
      this.wsImageTargetTabId = tabId;
      this.wsImageSelected.clear();
      const tip = this.wsImageEl.querySelector('.im-wsimage-picker__tip');
      if (tip) {
        tip.textContent = tabId === PRODUCT_TAB_ID
          ? '이미지를 클릭해 여러 장 선택한 뒤 [선택 추가]를 누르면 [상품정보] 탭의 상품 이미지로 추가됩니다.'
          : '이미지를 클릭해 여러 장 선택한 뒤 [선택 추가]를 누르면 현재 탭의 참고 이미지로 첨부됩니다.';
      }
      this._renderWsImagePicker();
      this.wsImageEl.hidden = false;
    }

    _closeWsImagePicker() {
      this.wsImageEl.hidden = true;
      this.wsImageTargetTabId = null;
    }

    /** 작업영역 공통 이미지 그리드 렌더링 (최신순) */
    _renderWsImagePicker() {
      const items = this.sharedResults;
      this.wsImageCountEl.textContent = items.length > 0 ? '총 ' + items.length + '장' : '';
      this.wsImageEmptyEl.hidden = items.length > 0;
      this.wsImageGridEl.hidden = items.length === 0;

      if (items.length === 0) {
        this.wsImageEmptyEl.innerHTML =
          '이 작업영역에서 생성된 이미지가 없습니다.<br>이미지를 생성하면 모든 탭에서 바로 불러올 수 있습니다.';
        this._updateWsImageAddButton();
        return;
      }

      this.wsImageEmptyEl.innerHTML = '';
      this._signItems(items, (changed) => { if (changed) this._renderWsImagePicker(); });
      this.wsImageGridEl.innerHTML = items.map((r) => this._wsImageCardTemplate(r)).join('');
      this._updateWsImageAddButton();
    }

    _wsImageCardTemplate(r) {
      const modelName = MODEL_NAMES[r.model] || r.model || '모델';
      const selected = this.wsImageSelected.has(r.id);
      const thumb = r.url
        ? '<img src="' + (r.thumbUrl || r.url) + '" alt="" loading="lazy" class="im-wsimage-card__img">'
        : '<span class="im-wsimage-card__img im-wsimage-card__img--none"><i class="fa-solid fa-image"></i></span>';
      return (
        '<li class="im-wsimage-card' + (selected ? ' is-selected' : '') + '" data-res-id="' + r.id + '">' +
          '<div class="im-wsimage-card__thumb">' + thumb + '</div>' +
          '<span class="im-wsimage-card__model">' + escapeHtml(modelName) + '</span>' +
          '<span class="im-wsimage-card__check"><i class="fa-solid fa-check"></i></span>' +
        '</li>'
      );
    }

    /** 작업영역 이미지 카드 선택 토글 (다중 선택) */
    _toggleWsImageSelect(resId) {
      if (this.wsImageSelected.has(resId)) this.wsImageSelected.delete(resId);
      else this.wsImageSelected.add(resId);

      const card = this.wsImageGridEl.querySelector('.im-wsimage-card[data-res-id="' + resId + '"]');
      if (card) card.classList.toggle('is-selected', this.wsImageSelected.has(resId));
      this._updateWsImageAddButton();
    }

    /** [선택 추가 (N)] 버튼 라벨·활성 상태 갱신 */
    _updateWsImageAddButton() {
      const n = this.wsImageSelected.size;
      this.wsImageAddBtn.disabled = n === 0;
      this.wsImageAddBtn.querySelector('span').textContent = '선택 추가 (' + n + ')';
    }

    /** 선택한 작업영역 이미지들을 현재 탭의 참고 이미지로 불러오기 (다중 선택) */
    async _applyWsImages() {
      const ids = Array.from(this.wsImageSelected);
      if (ids.length === 0) return;

      const tabId = this.wsImageTargetTabId;
      const isProduct = tabId === PRODUCT_TAB_ID;
      const ws = isProduct ? null : (tabId ? this.workspaces.get(tabId) : null);
      if (!ws && !isProduct) return;

      let added = 0;
      for (const resId of ids) {
        const result = this.sharedResults.find((r) => r.id === resId);
        if (!result || !result.url) continue;

        let blob;
        try {
          blob = await this._fetchBlob(result.url);
        } catch (err) {
          this.wsImageEmptyEl.hidden = false;
          this.wsImageEmptyEl.innerHTML =
            '<i class="fa-solid fa-triangle-exclamation"></i> 이미지를 불러오지 못했습니다.<br>' + escapeHtml(err.message);
          continue;
        }

        const file = new File([blob], '생성-' + result.id + mimeToExt(blob.type), { type: blob.type || 'image/png' });

        // 상품정보 탭: 참고 이미지가 아니라 상품 이미지로 추가 / 그 외 탭: 참고 이미지로 첨부
        if (isProduct) {
          this.productInfo.addImageFile(file);
        } else {
          this._attSeq += 1;
          ws.attachments.unshift({
            id: 'att-' + this._attSeq,
            file,
            name: file.name,
            size: file.size,
            type: file.type,
            url: URL.createObjectURL(file)
          });
        }
        added += 1;
      }

      if (ws) this._renderAttachments(tabId);
      if (added > 0) this._closeWsImagePicker();
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    window.App = window.App || {};
    window.App.ImageMaker = ImageMaker; // 클래스 노출 (WorkspaceManager가 작업영역별 인스턴스 생성)
  });
})();
