/* ============================================================
   AI Image Maker — ImageEditor 컴포넌트 (이미지 편집 모달)
   - Canvas 2D 단일 파이프라인 (미리보기 = 축소본, 내보내기 = 원본 해상도)
   - 보정: 노출 · 대비 · 채도 · 온도 · 색조 · 명료도
   - 비파괴: 편집 파라미터만 저장하고 원본 이미지는 그대로 보존
   ============================================================ */
(function () {
  'use strict';

  // 미리보기 캔버스 최대 변 길이 (실시간 반응을 위해 축소)
  const PREVIEW_MAX = 1100;

  // 그리드·라이트박스에 보관할 편집본 미리보기 최대 변 길이
  const PREVIEW_THUMB_MAX = 1200;

  // 보정 항목 정의 (배열 순서 = UI 표시 순서)
  const ADJUSTMENTS = [
    { key: 'exposure', label: '노출', icon: 'fa-sun' },
    { key: 'contrast', label: '대비', icon: 'fa-circle-half-stroke' },
    { key: 'highlights', label: '하이라이트', icon: 'fa-circle-up' },
    { key: 'shadows', label: '그림자', icon: 'fa-circle-down' },
    { key: 'saturation', label: '채도', icon: 'fa-droplet' },
    { key: 'temperature', label: '온도', icon: 'fa-temperature-half' },
    { key: 'tint', label: '색조', icon: 'fa-palette' },
    { key: 'clarity', label: '명료도', icon: 'fa-wand-magic-sparkles' }
  ];

  // 편집값 기본(보정 없음)
  const DEFAULT_EDIT = {
    exposure: 0, contrast: 0, highlights: 0, shadows: 0,
    saturation: 0, temperature: 0, tint: 0, clarity: 0
  };

  function clamp255(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

  /** 편집값 정규화 (누락/이상값 → 기본값, -100~100 제한) */
  function normalizeEdit(edit) {
    const out = Object.assign({}, DEFAULT_EDIT);
    if (edit) {
      ADJUSTMENTS.forEach((a) => {
        const v = Number(edit[a.key]);
        if (Number.isFinite(v)) out[a.key] = Math.max(-100, Math.min(100, v));
      });
    }
    return out;
  }

  /** 실제로 적용된 보정이 있는지 */
  function isEdited(edit) {
    return ADJUSTMENTS.some((a) => Math.round(Number(edit && edit[a.key]) || 0) !== 0);
  }

  /** URL → HTMLImageElement (blob URL 사용 → canvas 오염 없이 toBlob 가능) */
  function loadImage(url) {
    return fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error('이미지 로드 실패 (' + res.status + ')');
        return res.blob();
      })
      .then((blob) => new Promise((resolve, reject) => {
        const img = new Image();
        const objUrl = URL.createObjectURL(blob);
        img.onload = () => { URL.revokeObjectURL(objUrl); resolve(img); };
        img.onerror = () => { URL.revokeObjectURL(objUrl); reject(new Error('이미지를 해석할 수 없습니다.')); };
        img.src = objUrl;
      }));
  }

  /** 캔버스 축소/확대 근사로 블러 복사본 생성 (명료도 언샤프 마스크용) */
  function blurCopy(canvas, radius) {
    const r = Math.max(1, Math.round(radius));
    const small = document.createElement('canvas');
    small.width = Math.max(1, Math.round(canvas.width / r));
    small.height = Math.max(1, Math.round(canvas.height / r));
    const sctx = small.getContext('2d');
    sctx.imageSmoothingEnabled = true;
    sctx.drawImage(canvas, 0, 0, small.width, small.height);

    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height;
    const octx = out.getContext('2d');
    octx.imageSmoothingEnabled = true;
    octx.drawImage(small, 0, 0, out.width, out.height);
    return out;
  }

  /**
   * 캔버스에 보정 파이프라인 적용 (미리보기·내보내기 공통 → WYSIWYG 보장)
   * @param {HTMLCanvasElement} canvas 이미지가 그려진 캔버스
   * @param {object} edit 편집값
   */
  function applyPipeline(canvas, edit) {
    const params = normalizeEdit(edit);
    if (!isEdited(params)) return canvas;

    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const imageData = ctx.getImageData(0, 0, w, h);
    const data = imageData.data;

    const exposure = params.exposure / 100;
    const contrast = params.contrast / 100;
    const highlights = params.highlights / 100;
    const shadows = params.shadows / 100;
    const saturation = params.saturation / 100;
    const temperature = params.temperature / 100;
    const tint = params.tint / 100;
    const clarity = params.clarity / 100;

    // 명료도(언샤프 마스크)용 블러 데이터
    let blurred = null;
    if (clarity !== 0) {
      const radius = Math.max(w, h) * 0.012;
      blurred = blurCopy(canvas, radius).getContext('2d').getImageData(0, 0, w, h).data;
    }

    const gain = 1 + exposure * 0.6;   // 노출
    const cFactor = 1 + contrast;      // 대비
    const sFactor = 1 + saturation;    // 채도

    for (let i = 0; i < data.length; i += 4) {
      let r = data[i];
      let g = data[i + 1];
      let b = data[i + 2];

      // 명료도: 국소 대비 강조
      if (blurred) {
        r += clarity * (r - blurred[i]) * 1.6;
        g += clarity * (g - blurred[i + 1]) * 1.6;
        b += clarity * (b - blurred[i + 2]) * 1.6;
      }

      // 노출
      r *= gain; g *= gain; b *= gain;

      // 대비 (중간값 128 기준)
      r = (r - 128) * cFactor + 128;
      g = (g - 128) * cFactor + 128;
      b = (b - 128) * cFactor + 128;

      // 하이라이트/그림자 (휘도 기준 영역 가중 — 밝은 곳/어두운 곳만 보정)
      if (highlights || shadows) {
        const lumN = clamp255(0.299 * r + 0.587 * g + 0.114 * b) / 255;
        let delta = 0;
        if (highlights) delta += highlights * 60 * Math.max(0, (lumN - 0.5) * 2);
        if (shadows) delta += shadows * 60 * Math.max(0, (0.5 - lumN) * 2);
        r += delta; g += delta; b += delta;
      }

      // 채도 (휘도 기준 보간)
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      r = lum + (r - lum) * sFactor;
      g = lum + (g - lum) * sFactor;
      b = lum + (b - lum) * sFactor;

      // 온도(따뜻함: R↑ B↓) · 색조(그린/마젠타: G 조정)
      if (temperature) { r += temperature * 24; b -= temperature * 24; }
      if (tint) g -= tint * 20;

      data[i] = clamp255(r);
      data[i + 1] = clamp255(g);
      data[i + 2] = clamp255(b);
    }

    ctx.putImageData(imageData, 0, 0);
    return canvas;
  }

  /**
   * 이미지 요소 → (축소)캔버스 → 보정 적용
   * @param {HTMLImageElement} image 원본 이미지
   * @param {object} edit 편집값
   * @param {number} maxDim 최대 변 길이 (0이면 원본 해상도)
   * @param {HTMLCanvasElement} [target] 사용할 캔버스 (없으면 새로 생성)
   */
  function renderToCanvas(image, edit, maxDim, target) {
    const w = image.naturalWidth || image.width;
    const h = image.naturalHeight || image.height;
    const scale = maxDim ? Math.min(1, maxDim / Math.max(w, h)) : 1;
    const canvas = target || document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return applyPipeline(canvas, edit);
  }

  /** 편집값(보정)을 적용한 캔버스 생성 */
  function renderEdited(image, edit, maxDim) {
    return renderToCanvas(image, edit, maxDim);
  }

  /* ============================================================
     ImageEditor — 편집 모달
     ============================================================ */
  class ImageEditor {
    constructor() {
      this.isOpen = false;
      this.items = [];            // [{ id, url, thumbUrl, edit }]
      this.activeIndex = 0;
      this._decoded = new Map();  // id → HTMLImageElement (세션 캐시)
      this._callbacks = {};
      this._showOriginal = false;
      this._rafPending = false;
      this._escHandler = (e) => { if (this.isOpen && e.key === 'Escape') this.close(); };
      this.el = this._build();
      document.body.appendChild(this.el);
    }

    /* ---------- DOM 구성 ---------- */

    _build() {
      const el = document.createElement('div');
      el.className = 'ie-modal';
      el.hidden = true;

      const sliders = ADJUSTMENTS.map((a) => (
        '<div class="ie-slider" data-key="' + a.key + '">' +
          '<div class="ie-slider__head">' +
            '<label><i class="fa-solid ' + a.icon + '"></i> ' + a.label + '</label>' +
            '<button type="button" class="ie-slider__value" title="클릭하여 초기화">0</button>' +
          '</div>' +
          '<input type="range" min="-100" max="100" step="1" value="0" data-key="' + a.key + '" aria-label="' + a.label + '">' +
        '</div>'
      )).join('');

      el.innerHTML =
        '<div class="ie-dialog" role="dialog" aria-modal="true" aria-label="이미지 편집">' +
          '<header class="ie-head">' +
            '<h2><i class="fa-solid fa-sliders"></i> 이미지 편집</h2>' +
            '<span class="ie-head__count"></span>' +
            '<button type="button" class="ie-head__close" title="닫기"><i class="fa-solid fa-xmark"></i></button>' +
          '</header>' +
          '<div class="ie-body">' +
            '<section class="ie-stage">' +
              '<span class="ie-stage__label"><i class="fa-solid fa-sliders"></i> <span>편집본 미리보기</span></span>' +
              '<canvas class="ie-stage__canvas"></canvas>' +
              '<div class="ie-stage__loading"><i class="fa-solid fa-circle-notch fa-spin"></i><span>불러오는 중...</span></div>' +
              '<span class="ie-stage__badge" hidden>편집본</span>' +
              '<p class="ie-toast" hidden></p>' +
            '</section>' +
            '<aside class="ie-panel">' +
              '<p class="ie-panel__title">보정</p>' +
              '<div class="ie-sliders">' + sliders + '</div>' +
              '<p class="ie-thumbs__label" hidden>편집 대상</p>' +
              '<div class="ie-thumbs" hidden></div>' +
            '</aside>' +
          '</div>' +
          '<footer class="ie-foot">' +
            '<div class="ie-foot__group">' +
              '<button type="button" class="ie-btn ie-toggle" data-action="compare" aria-pressed="false" title="원본과 편집본 비교"><i class="fa-solid fa-eye"></i> <span>원본 보기</span></button>' +
              '<button type="button" class="ie-btn" data-action="reset"><i class="fa-solid fa-rotate-left"></i> 초기화</button>' +
            '</div>' +
            '<div class="ie-foot__group">' +
              '<button type="button" class="ie-btn ie-btn--ghost" data-action="cancel">취소</button>' +
              '<button type="button" class="ie-btn" data-action="dl-original" title="편집 전 원본 이미지 저장"><i class="fa-solid fa-file-arrow-down"></i> 원본 받기</button>' +
              '<button type="button" class="ie-btn" data-action="dl-edited" title="보정을 적용한 이미지 저장"><i class="fa-solid fa-download"></i> 편집본 받기</button>' +
              '<button type="button" class="ie-btn ie-btn--primary" data-action="apply"><i class="fa-solid fa-check"></i> <span>적용</span></button>' +
            '</div>' +
          '</footer>' +
        '</div>';

      this._bind(el);
      return el;
    }

    _bind(el) {
      el.querySelector('.ie-head__close').addEventListener('click', () => this.close());
      el.querySelector('[data-action="cancel"]').addEventListener('click', () => this.close());
      el.querySelector('[data-action="apply"]').addEventListener('click', () => this._apply());
      el.querySelector('[data-action="reset"]').addEventListener('click', () => this._resetAll());

      // 원본 보기 토글 (편집본 ↔ 원본) — 단발 동작이므로 즉시 렌더
      const cmp = el.querySelector('[data-action="compare"]');
      cmp.addEventListener('click', () => {
        this._showOriginal = !this._showOriginal;
        cmp.classList.toggle('is-active', this._showOriginal);
        cmp.setAttribute('aria-pressed', this._showOriginal ? 'true' : 'false');
        cmp.querySelector('span').textContent = this._showOriginal ? '편집본 보기' : '원본 보기';
        this._renderPreview();
      });

      // 다운로드 (원본 / 편집본) — 결과는 모달 내부 토스트로 안내
      el.querySelector('[data-action="dl-original"]').addEventListener('click', () => {
        this._runDownload('onDownloadOriginal', '원본');
      });
      el.querySelector('[data-action="dl-edited"]').addEventListener('click', () => {
        this._runDownload('onDownloadEdited', '편집본');
      });

      // 슬라이더
      el.querySelectorAll('.ie-slider input[type="range"]').forEach((input) => {
        input.addEventListener('input', () => {
          this._setSliderLabel(input.dataset.key, input.value);
          this._schedulePreview();
        });
      });
      // 값 클릭 → 해당 항목만 초기화
      el.querySelectorAll('.ie-slider__value').forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = btn.closest('.ie-slider').dataset.key;
          const input = el.querySelector('.ie-slider input[data-key="' + key + '"]');
          input.value = 0;
          this._setSliderLabel(key, 0);
          this._schedulePreview();
        });
      });

      // 배경 클릭 → 닫기
      el.addEventListener('click', (e) => { if (e.target === el) this.close(); });
    }

    /* ---------- 열기 / 닫기 ---------- */

    /**
     * 편집 모달 열기
     * @param {object} opts
     * @param {Array} opts.items [{ id, url, thumbUrl?, edit? }] — 편집 대상(1장 이상)
     * @param {object} opts.callbacks { onApply, onDownloadOriginal, onDownloadEdited }
     */
    open(opts) {
      const list = (opts && Array.isArray(opts.items) ? opts.items : []).filter((i) => i && i.url);
      if (list.length === 0) return;

      this.items = list.map((i) => ({ id: i.id, url: i.url, thumbUrl: i.thumbUrl || i.url, edit: i.edit || null }));
      this._callbacks = (opts && opts.callbacks) || {};
      this.activeIndex = 0;

      this._setSliders(normalizeEdit(this.items[0].edit)); // 첫 이미지의 기존 편집값을 초기값으로
      this._renderHead();
      this._renderThumbs();
      this._resetCompare();
      this.el.querySelector('.ie-toast').hidden = true;

      this.el.hidden = false;
      this.isOpen = true;
      document.addEventListener('keydown', this._escHandler);

      this._loadActive();
    }

    close() {
      if (!this.isOpen) return;
      this._syncActiveEdit(); // 편집 중이던 보정 값 보존
      this.isOpen = false;
      this.el.hidden = true;
      document.removeEventListener('keydown', this._escHandler);
    }

    /* ---------- 슬라이더 ---------- */

    _setSliders(edit) {
      this.el.querySelectorAll('.ie-slider input[type="range"]').forEach((input) => {
        const v = edit[input.dataset.key] || 0;
        input.value = v;
        this._setSliderLabel(input.dataset.key, v);
      });
    }

    _setSliderLabel(key, value) {
      const btn = this.el.querySelector('.ie-slider[data-key="' + key + '"] .ie-slider__value');
      if (btn) { const n = Number(value); btn.textContent = (n > 0 ? '+' : '') + n; }
    }

    _currentEdit() {
      const edit = {};
      this.el.querySelectorAll('.ie-slider input[type="range"]').forEach((input) => {
        edit[input.dataset.key] = Number(input.value);
      });
      return normalizeEdit(edit);
    }

    _resetAll() {
      this._setSliders(DEFAULT_EDIT);
      this._resetCompare();
      this._renderPreview();
    }

    /* ---------- 미리보기 ---------- */

    _loadActive() {
      const item = this.items[this.activeIndex];
      if (!item) return;
      const loading = this.el.querySelector('.ie-stage__loading');
      const label = loading.querySelector('span');
      label.textContent = '불러오는 중...';

      if (this._decoded.has(item.id)) {
        loading.hidden = true;
        this._renderPreview();
        return;
      }

      loading.hidden = false;
      const reqIndex = this.activeIndex;
      loadImage(item.url)
        .then((image) => {
          this._decoded.set(item.id, image);
          if (this.activeIndex !== reqIndex) return; // 그 사이 다른 이미지로 전환됨
          loading.hidden = true;
          this._renderPreview();
        })
        .catch((err) => {
          if (this.activeIndex !== reqIndex) return;
          label.textContent = err.message || '이미지를 불러올 수 없습니다.';
        });
    }

    _schedulePreview() {
      if (this._rafPending) return;
      this._rafPending = true;
      requestAnimationFrame(() => {
        this._rafPending = false;
        this._renderPreview();
      });
    }

    _renderPreview() {
      const item = this.items[this.activeIndex];
      if (!item) return;
      const image = this._decoded.get(item.id);
      if (!image) return;

      const canvas = this.el.querySelector('.ie-stage__canvas');
      const edit = this._showOriginal ? DEFAULT_EDIT : this._currentEdit();
      renderToCanvas(image, edit, PREVIEW_MAX, canvas);

      // 지금 보고 있는 것이 원본인지 편집본인지 라벨로 명시
      const label = this.el.querySelector('.ie-stage__label');
      label.querySelector('span').textContent = this._showOriginal ? '원본 (편집 전)' : '편집본 미리보기';
      label.classList.toggle('is-original', this._showOriginal);
      this.el.querySelector('.ie-stage__badge').hidden = this._showOriginal || !isEdited(this._currentEdit());
    }

    /* ---------- 헤더 / 썸네일 ---------- */

    _renderHead() {
      this.el.querySelector('.ie-head__count').textContent = this.items.length + '장';
      const applyLabel = this.el.querySelector('[data-action="apply"] span');
      applyLabel.textContent = this.items.length > 1 ? this.items.length + '장 적용' : '적용';
    }

    _renderThumbs() {
      const wrap = this.el.querySelector('.ie-thumbs');
      const label = this.el.querySelector('.ie-thumbs__label');
      if (this.items.length <= 1) {
        wrap.hidden = true;
        label.hidden = true;
        return;
      }

      wrap.hidden = false;
      label.hidden = false;
      wrap.innerHTML = this.items.map((it, i) => (
        '<button type="button" class="ie-thumb' + (i === this.activeIndex ? ' is-active' : '') + '" data-index="' + i + '" title="편집 대상 전환">' +
          '<img src="' + it.thumbUrl + '" alt="" loading="lazy">' +
        '</button>'
      )).join('');

      wrap.querySelectorAll('.ie-thumb').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.index);
          if (idx === this.activeIndex) return;
          this._syncActiveEdit(); // 이전 대상의 조정값 보존
          this.activeIndex = idx;
          this._setSliders(normalizeEdit(this.items[idx].edit)); // 대상별 조정값 복원
          this._renderThumbs();
          this._loadActive();
        });
      });
    }

    /* ---------- 편집값 동기화 · 모달 내부 알림 ---------- */

    /** 현재 슬라이더 값을 활성 대상의 편집값으로 반영 */
    _syncActiveEdit() {
      const item = this.items[this.activeIndex];
      if (item) item.edit = this._currentEdit();
    }

    /** 모달 내부 토스트 (결과 영역 알림은 모달에 가려 보이지 않음) */
    _notify(message, isError) {
      const toast = this.el.querySelector('.ie-toast');
      if (!toast) return;
      toast.textContent = message;
      toast.hidden = false;
      toast.classList.toggle('is-error', Boolean(isError));
      clearTimeout(this._toastTimer);
      this._toastTimer = setTimeout(() => { toast.hidden = true; }, 3200);
    }

    /** 다운로드 콜백 실행 후 결과를 모달 안에서 안내 */
    _runDownload(callbackName, label) {
      const fn = this._callbacks[callbackName];
      if (!fn) return;
      this._syncActiveEdit();
      this._notify(label + ' 저장 중...');
      Promise.resolve(fn(this.items.slice()))
        .then((res) => {
          if (res && res.isError) this._notify((res && res.message) || '저장에 실패했습니다.', true);
          else this._notify((res && res.message) || label + '을 저장했습니다.', false);
        })
        .catch((err) => this._notify(err.message || '저장에 실패했습니다.', true));
    }

    /** 원본 보기 토글 상태 초기화 */
    _resetCompare() {
      this._showOriginal = false;
      const cmp = this.el.querySelector('[data-action="compare"]');
      if (!cmp) return;
      cmp.classList.remove('is-active');
      cmp.setAttribute('aria-pressed', 'false');
      cmp.querySelector('span').textContent = '원본 보기';
    }

    /** [적용] — 이미지별 편집값을 전달하고 닫기 */
    _apply() {
      this._syncActiveEdit();
      const items = this.items.map((it) => ({ id: it.id, edit: normalizeEdit(it.edit) }));
      if (this._callbacks.onApply) this._callbacks.onApply(items);
      this.close();
    }

  }

  /* 정적 유틸 노출 (ImageMaker에서 편집값 확인·내보내기에 사용) */
  ImageEditor.normalize = normalizeEdit;
  ImageEditor.isEdited = isEdited;
  ImageEditor.DEFAULT_EDIT = DEFAULT_EDIT;
  ImageEditor.ADJUSTMENTS = ADJUSTMENTS;

  /** URL의 이미지에 편집(보정 + 리퀴파이)을 적용해 PNG Blob 반환 (원본 해상도) */
  ImageEditor.exportBlob = function (url, edit) {
    return loadImage(url).then((image) => {
      const canvas = renderEdited(image, edit, 0);
      return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error('이미지 변환에 실패했습니다.'));
        }, 'image/png');
      });
    });
  };

  /** URL의 이미지에 편집(보정 + 리퀴파이)을 적용해 미리보기용 축소 Blob 반환 */
  ImageEditor.exportPreviewBlob = function (url, edit) {
    return loadImage(url).then((image) => {
      const canvas = renderEdited(image, edit, PREVIEW_THUMB_MAX);
      return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error('미리보기 생성에 실패했습니다.'));
        }, 'image/jpeg', 0.9);
      });
    });
  };

  window.App = window.App || {};
  window.App.ImageEditor = ImageEditor;
})();
