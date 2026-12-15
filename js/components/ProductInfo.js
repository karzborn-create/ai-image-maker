/* ============================================================
   AI Image Maker — ProductInfo 컴포넌트 ([상품정보] 고정 탭)
   - 상품 이미지 선택 (작업영역 이미지 / 직접 첨부) · 순서 변경 · 삭제
   - 도매거래처명 · 프롬프트 입력
   - google/gemini-3.5-flash 로 상품명 후보 5개 생성
   ============================================================ */
(function () {
  'use strict';

  /* 상품명 생성 모델 (Replicate) */
  const MODEL_SLUG = 'google/gemini-3.5-flash';
  const NAME_COUNT = 5;                    // 생성할 상품명 후보 개수
  const MAX_IMAGES = 10;                   // 모델 이미지 입력 한도
  const MAX_IMAGE_BYTES = 7 * 1024 * 1024; // 이미지 1장 최대 용량 (7MB)

  /* Blob 저장 키 — 이미지 제작 탭 첨부와 동일한 규칙 (tabId 자리에 상품정보 탭 ID) */
  const STORAGE_TAB_ID = 'tab-product';

  /* Replicate 설정 저장 키 (이미지 제작 탭과 공용) */
  const REPLICATE_URL_KEY = 'ai-image-maker-replicate-url';
  const REPLICATE_TOKEN_KEY = 'ai-image-maker-replicate-token';

  /* 프롬프트 첫 줄 접두어 — 입력한 도매상품명이 자동으로 들어갑니다 */
  const PROMPT_NAME_PREFIX = '도매상품명: ';

  /* 고정 프롬프트 본문 (첫 줄 제외 · 사용자가 자유롭게 수정/추가 가능) */
  const PROMPT_BODY = [
    '',
    '당신은 에이블리 여성 의류 쇼핑몰의 상품명을 전문적으로 작성하는 AI입니다.',
    '',
    '제공된 상품 이미지를 세밀하게 분석하고, 아래에 제공되는 예시 상품명들의 네이밍 방식과 분위기, 키워드 선택 방식을 참고하여 해당 상품에 가장 자연스럽고 매력적인 상품명을 작성하세요.',
    '',
    '단, 예시 상품명을 그대로 복사하거나 특정 상품명을 단순 변형하지 마세요. 예시들은 네이밍 스타일과 구조를 이해하기 위한 참고 자료입니다.',
    'ㅡㅡㅡㅡㅡㅡㅡㅡㅡㅡㅡㅡㅡㅡㅡㅡㅡㅡㅡㅡ'
  ].join('\n');

  const DEFAULT_PROMPT = PROMPT_NAME_PREFIX + PROMPT_BODY;

  /* 상품명 네이밍 참고용 예시 목록 (js/config/example-names.js) */
  const EXAMPLE_NAMES = (window.App && window.App.EXAMPLE_NAMES) || [];

  /* 마진 계산 기준값 */
  const FULFILLMENT_FEE = 5060;     // 밤낮딜리버리 풀필먼트 비용 (고정)
  const PAYMENT_FEE_RATE = 0.0396;  // 결제 수수료 3.96% (VAT 별도)
  const PLATFORM_FEE_RATE = 0.04;   // 플랫폼 수수료 4.00% (VAT 별도)
  const VAT_RATE = 0.1;             // 부가세 (수수료 · 원가의 10%)

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  /** 숫자 → 원화 표기 (음수는 -₩1,234) */
  function formatKrw(value) {
    const n = Math.round(Number(value) || 0);
    return (n < 0 ? '-₩' : '₩') + Math.abs(n).toLocaleString('ko-KR');
  }

  class ProductInfo {
    constructor(rootEl, options) {
      this.rootEl = rootEl;
      this.options = options || {};
      this.workspaceId = this.options.workspaceId || '';

      this.images = []; // [{ id, name, size, type, file, url, saved }]
      this.names = [];  // 생성된 상품명 후보
      this._seq = 0;
      this._busy = false;

      this.rootEl.innerHTML = this._template();
      this.attachEl = this.rootEl.querySelector('.im-pi-attach');
      this.fileInput = this.rootEl.querySelector('.im-pi-file');
      this.listEl = this.rootEl.querySelector('.im-pi-list');
      this.vendorEl = this.rootEl.querySelector('.im-pi-vendor');
      this.promptEl = this.rootEl.querySelector('.im-pi-prompt');
      this.generateBtn = this.rootEl.querySelector('.im-pi-generate');
      this.statusEl = this.rootEl.querySelector('.im-pi-status');
      this.copyAllBtn = this.rootEl.querySelector('.im-pi-copy-all');
      this.namesEl = this.rootEl.querySelector('.im-pi-names');
      this.costEl = this.rootEl.querySelector('.im-pi-cost');
      this.priceEl = this.rootEl.querySelector('.im-pi-price');
      this.marginPayFeeEl = this.rootEl.querySelector('.im-pi-margin__pay');
      this.marginPlatformFeeEl = this.rootEl.querySelector('.im-pi-margin__platform');
      this.marginVatEl = this.rootEl.querySelector('.im-pi-margin__vat');
      this.marginTotalEl = this.rootEl.querySelector('.im-pi-margin__total');
      this.marginRateEl = this.rootEl.querySelector('.im-pi-margin__rate');

      this.promptEl.value = DEFAULT_PROMPT;
      this._renderNames(); // 빈 슬롯 5개를 미리 표시
      this._updateMargin();
      this._bindEvents();
    }

    /** 상품정보 탭 화면 HTML */
    _template() {
      return (
        '<div class="im-product-info">' +
          '<section class="im-attach im-pi-attach">' +
            '<div class="im-attach__head">' +
              '<h2 class="im-attach__title"><i class="fa-solid fa-image"></i> 상품 이미지</h2>' +
              '<div class="im-attach__actions">' +
                '<button type="button" class="im-attach__asset im-pi-wsimage" title="이 작업영역에서 생성한 이미지 선택">' +
                  '<i class="fa-solid fa-images"></i> 작업영역' +
                '</button>' +
                '<button type="button" class="im-attach__add im-pi-add" title="내 컴퓨터에서 이미지 첨부">' +
                  '<i class="fa-solid fa-image"></i> 이미지 첨부' +
                '</button>' +
              '</div>' +
            '</div>' +
            '<input type="file" class="im-pi-file" accept="image/*" multiple hidden>' +
            '<div class="im-attach__drop">' +
              '<i class="fa-solid fa-cloud-arrow-up"></i>' +
              '<p>이미지를 클릭하거나 끌어서 놓으세요</p>' +
              '<span>작업영역 이미지를 고르거나 직접 첨부할 수 있습니다 (최대 ' + MAX_IMAGES + '장)</span>' +
            '</div>' +
            '<ul class="im-attach__list im-pi-list"></ul>' +
          '</section>' +

          '<section class="im-pi-main">' +
            '<label class="im-pi-field">' +
              '<span class="im-generate__label">도매상품명</span>' +
              '<input type="text" class="im-pi-vendor" placeholder="예: 도매처에서 받은 상품명" autocomplete="off">' +
            '</label>' +

            // 프롬프트는 거의 바뀌지 않으므로 접이식 (기본 접힘)
            '<section class="im-pi-collapse">' +
              '<button type="button" class="im-pi-collapse__toggle" aria-expanded="false">' +
                '<i class="fa-solid fa-file-lines" aria-hidden="true"></i>' +
                '<span>프롬프트</span>' +
                '<i class="fa-solid fa-chevron-down im-pi-collapse__chevron" aria-hidden="true"></i>' +
              '</button>' +
              '<div class="im-pi-collapse__body" hidden>' +
                '<textarea class="im-pi-prompt" rows="10" placeholder="상품명을 어떻게 지을지 알려주세요..."></textarea>' +
              '</div>' +
            '</section>' +

            '<button type="button" class="im-pi-generate">' +
              '<i class="fa-solid fa-wand-magic-sparkles"></i><span>상품명 생성</span>' +
            '</button>' +
            '<p class="im-pi-status" hidden></p>' +

            '<section class="im-pi-results">' +
              '<div class="im-pi-results__head">' +
                '<h2><i class="fa-solid fa-tag"></i> 생성된 상품명</h2>' +
                '<button type="button" class="im-pi-copy-all"><i class="fa-solid fa-copy"></i> 전체 복사</button>' +
              '</div>' +
              '<ul class="im-pi-names"></ul>' +
            '</section>' +
          '</section>' +

          '<section class="im-pi-margin">' +
            '<h2 class="im-pi-margin__title"><i class="fa-solid fa-calculator"></i> 마진 계산</h2>' +
            '<label class="im-pi-field">' +
              '<span class="im-generate__label">원가 (원)</span>' +
              '<input type="number" class="im-pi-cost" min="0" step="100" placeholder="0" autocomplete="off">' +
            '</label>' +
            '<label class="im-pi-field">' +
              '<span class="im-generate__label">판매가 (원)</span>' +
              '<input type="number" class="im-pi-price" min="0" step="100" placeholder="0" autocomplete="off">' +
            '</label>' +
            '<ul class="im-pi-margin__list">' +
              '<li>' +
                '<span>밤낮딜리버리 풀필먼트</span>' +
                '<span class="im-pi-margin__value">-' + formatKrw(FULFILLMENT_FEE) + '</span>' +
              '</li>' +
              '<li>' +
                '<span>결제 수수료 (3.96% + VAT)</span>' +
                '<span class="im-pi-margin__value im-pi-margin__pay">-₩0</span>' +
              '</li>' +
              '<li>' +
                '<span>플랫폼 수수료 (4.00% + VAT)</span>' +
                '<span class="im-pi-margin__value im-pi-margin__platform">-₩0</span>' +
              '</li>' +
              '<li>' +
                '<span>부가세 (원가의 10%)</span>' +
                '<span class="im-pi-margin__value im-pi-margin__vat">-₩0</span>' +
              '</li>' +
            '</ul>' +
            '<div class="im-pi-margin__result">' +
              '<span>마진</span>' +
              '<strong class="im-pi-margin__total">₩0</strong>' +
            '</div>' +
            '<div class="im-pi-margin__rate-row">' +
              '<span>마진율</span>' +
              '<strong class="im-pi-margin__rate">0%</strong>' +
            '</div>' +
            '<p class="im-pi-margin__formula">' +
              '판매가 − 원가 − 5,060 − (판매가 × 3.96% × 1.1) − (판매가 × 4% × 1.1) − (원가 × 10%)' +
            '</p>' +
          '</section>' +
        '</div>'
      );
    }

    _bindEvents() {
      // 이미지 첨부 (드롭존 클릭 / 버튼 / 드래그&드롭)
      const drop = this.rootEl.querySelector('.im-attach__drop');
      const addBtn = this.rootEl.querySelector('.im-pi-add');
      drop.addEventListener('click', () => this.fileInput.click());
      addBtn.addEventListener('click', () => this.fileInput.click());
      this.fileInput.addEventListener('change', () => {
        this._addFiles(Array.from(this.fileInput.files));
        this.fileInput.value = '';
      });
      ['dragenter', 'dragover'].forEach((ev) => {
        drop.addEventListener(ev, (e) => {
          e.preventDefault();
          drop.classList.add('is-dragover');
        });
      });
      ['dragleave', 'drop'].forEach((ev) => {
        drop.addEventListener(ev, (e) => {
          e.preventDefault();
          drop.classList.remove('is-dragover');
        });
      });
      drop.addEventListener('drop', (e) => this._addFiles(Array.from(e.dataTransfer.files)));

      // 작업영역 이미지 팝업 (이미지 제작 화면의 팝업을 그대로 재사용)
      this.rootEl.querySelector('.im-pi-wsimage').addEventListener('click', () => {
        if (this.options.onPickWorkspaceImage) this.options.onPickWorkspaceImage(STORAGE_TAB_ID);
      });

      // 이미지 순서 변경 · 개별 삭제
      this.sortable = Sortable.create(this.listEl, {
        animation: 150,
        handle: '.im-attach__handle',
        ghostClass: 'is-drag',
        onEnd: () => this._syncOrder()
      });
      this.listEl.addEventListener('click', (e) => {
        const btn = e.target.closest('.im-attach__remove');
        if (btn) this._removeImage(btn.closest('.im-attach__item').dataset.imgId);
      });

      // 프롬프트 접이식 토글
      this.promptToggleEl = this.rootEl.querySelector('.im-pi-collapse__toggle');
      this.promptBodyEl = this.rootEl.querySelector('.im-pi-collapse__body');
      this.promptToggleEl.addEventListener('click', () => {
        const open = this.promptBodyEl.hidden;
        this.promptBodyEl.hidden = !open;
        this.promptToggleEl.setAttribute('aria-expanded', String(open));
        this.promptToggleEl.classList.toggle('is-open', open);
      });

      // 마진 계산 (원가 · 판매가 입력)
      this.costEl.addEventListener('input', () => {
        this._updateMargin();
        this._save();
      });
      this.priceEl.addEventListener('input', () => {
        this._updateMargin();
        this._save();
      });

      // 입력값 저장 (도매상품명은 프롬프트 첫 줄에 자동 반영)
      this.vendorEl.addEventListener('input', () => {
        this._syncPromptName();
        this._save();
      });
      this.promptEl.addEventListener('input', () => this._save());

      // 상품명 생성 · 복사
      this.generateBtn.addEventListener('click', () => this._generate());
      this.rootEl.querySelector('.im-pi-copy-all').addEventListener('click', () => this._copyAll());
      this.namesEl.addEventListener('click', (e) => {
        const btn = e.target.closest('.im-pi-name__copy');
        if (btn) this._copy(this.names[Number(btn.dataset.index)] || '');
      });
    }

    /** 프롬프트 첫 줄 '도매상품명: ...' 을 입력값으로 갱신 (첫 줄이 없으면 맨 위에 추가) */
    _syncPromptName() {
      const name = this.vendorEl.value.trim();
      const lines = this.promptEl.value.split('\n');

      if (lines.length > 0 && /^\s*도매상품명\s*:/.test(lines[0])) {
        lines[0] = PROMPT_NAME_PREFIX + name;
      } else {
        lines.unshift(PROMPT_NAME_PREFIX + name);
      }
      this.promptEl.value = lines.join('\n');
    }

    /** Blob 저장 키 (이미지 제작 화면 첨부와 동일 규칙) */
    _key(imgId) {
      return 'attachment:' + this.workspaceId + ':' + STORAGE_TAB_ID + ':' + imgId;
    }

    /** 외부(작업영역 이미지 팝업 등)에서 이미지 파일 1장 추가 */
    addImageFile(file) {
      this._addFiles([file]);
    }

    _addFiles(files) {
      const images = (files || []).filter((f) => f && String(f.type).startsWith('image/'));
      if (images.length === 0) return;

      let added = 0;
      let error = '';
      for (const file of images) {
        if (this.images.length >= MAX_IMAGES) {
          error = '상품 이미지는 최대 ' + MAX_IMAGES + '장까지 추가할 수 있습니다.';
          break;
        }
        if (file.size > MAX_IMAGE_BYTES) {
          error = '이미지 1장은 최대 7MB까지 사용할 수 있습니다: ' + file.name;
          continue;
        }
        this._seq += 1;
        this.images.push({
          id: 'pimg-' + this._seq,
          file,
          name: file.name || 'image',
          size: file.size || 0,
          type: file.type || 'image/*',
          url: URL.createObjectURL(file),
          saved: false
        });
        added += 1;
      }

      if (added === 0) {
        this._setStatus(error, true);
        return;
      }
      this._setStatus(error, Boolean(error));
      this._renderImages();
      this._save();
    }

    _removeImage(imgId) {
      const img = this.images.find((i) => i.id === imgId);
      if (img && img.url) URL.revokeObjectURL(img.url);
      this.images = this.images.filter((i) => i.id !== imgId);
      window.App.Storage.idbDelete(this._key(imgId));
      this._renderImages();
      this._save();
    }

    _syncOrder() {
      const order = Array.from(this.listEl.querySelectorAll('.im-attach__item')).map((el) => el.dataset.imgId);
      this.images.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      this._renderImages();
      this._save();
    }

    _renderImages() {
      this.attachEl.classList.toggle('has-attachments', this.images.length > 0);
      this.listEl.innerHTML = this.images
        .map((img, i) => {
          const thumb = img.url
            ? '<img src="' + img.url + '" alt="' + escapeHtml(img.name) + '" class="im-attach__thumb">'
            : '<span class="im-attach__thumb im-attach__thumb--empty"><i class="fa-solid fa-image"></i></span>';
          return (
            '<li class="im-attach__item" data-img-id="' + img.id + '">' +
              '<span class="im-attach__num">' + (i + 1) + '</span>' +
              '<span class="im-attach__handle"><i class="fa-solid fa-grip-vertical"></i></span>' +
              thumb +
              '<div class="im-attach__meta">' +
                '<span class="im-attach__name" title="' + escapeHtml(img.name) + '">' + escapeHtml(img.name) + '</span>' +
                '<span class="im-attach__size">' + formatSize(img.size) + '</span>' +
              '</div>' +
              '<button type="button" class="im-attach__remove" title="이미지 삭제">' +
                '<i class="fa-solid fa-trash-can"></i>' +
              '</button>' +
            '</li>'
          );
        })
        .join('');
    }

    /** 입력값 저장 + 아직 저장되지 않은 이미지 Blob을 IndexedDB에 기록 */
    _save() {
      this.images.forEach((img) => {
        if (img.file && !img.saved) {
          img.saved = true;
          window.App.Storage.idbPut(this._key(img.id), img.file);
        }
      });
      if (this.options.onSave) this.options.onSave();
    }

    /** 작업영역 상태로 저장할 값 (ImageMaker._saveState에서 호출) */
    getState() {
      return {
        vendor: this.vendorEl.value.trim(),
        prompt: this.promptEl.value,
        names: this.names.slice(),
        margin: { cost: this.costEl.value, price: this.priceEl.value },
        images: this.images.map((img) => ({ id: img.id, name: img.name, size: img.size, type: img.type }))
      };
    }

    /** 저장된 상태 복원 (이미지 Blob은 IndexedDB에서 읽어 썸네일 생성) */
    async setState(state) {
      if (!state) return;

      if (typeof state.vendor === 'string') this.vendorEl.value = state.vendor;
      if (typeof state.prompt === 'string' && state.prompt) this.promptEl.value = state.prompt;
      this._syncPromptName(); // 프롬프트 첫 줄을 저장된 도매상품명과 일치시킴
      this.names = (Array.isArray(state.names) ? state.names : []).slice(0, NAME_COUNT);

      if (state.margin) {
        if (state.margin.cost !== undefined) this.costEl.value = state.margin.cost;
        if (state.margin.price !== undefined) this.priceEl.value = state.margin.price;
      }
      this._updateMargin();
      this._renderNames();

      const list = Array.isArray(state.images) ? state.images : [];
      this.images = list.map((it) => ({
        id: it.id,
        name: it.name || 'image',
        size: it.size || 0,
        type: it.type || 'image/*',
        file: null,
        url: '',
        saved: true
      }));
      list.forEach((it) => {
        const n = parseInt(String(it.id).replace('pimg-', ''), 10);
        if (!isNaN(n) && n > this._seq) this._seq = n;
      });
      this._renderImages();

      await Promise.all(
        this.images.map(async (img) => {
          try {
            const blob = await window.App.Storage.idbGet(this._key(img.id));
            if (blob) {
              img.file = new File([blob], img.name, { type: img.type });
              img.url = URL.createObjectURL(img.file);
            }
          } catch (e) {
            // 개별 이미지 복원 실패 시 썸네일 없이 유지
          }
        })
      );
      this._renderImages();
    }

    /** Replicate API 주소 (이미지 제작 화면과 동일한 전역 설정 사용) */
    _apiBase() {
      let base = (window.App.Storage.get(REPLICATE_URL_KEY, '') || '').trim().replace(/\/+$/, '');
      if (!base && window.AppBridge && window.AppBridge.isElectron) {
        base = 'https://api.replicate.com'; // Electron: 메인 프로세스가 직접 호출
      }
      return base;
    }

    _token() {
      return (window.App.Storage.get(REPLICATE_TOKEN_KEY, '') || '').trim();
    }

    /** 전송용 프롬프트 — 입력한 프롬프트 뒤에 예시 상품명 목록을 붙임 (textarea 값은 건드리지 않음) */
    _buildPrompt() {
      const base = this.promptEl.value.trim();
      if (EXAMPLE_NAMES.length === 0) return base;
      return base + '\n\n[예시 상품명]\n' + EXAMPLE_NAMES.join('\n');
    }

    /** 상품명 생성 지시문 — 출력 형식만 고정 (도매상품명은 프롬프트 첫 줄로 전달) */
    _systemInstruction() {
      const lines = ['첨부된 상품 이미지와 사용자 프롬프트를 참고해 한국어 상품명 후보 ' + NAME_COUNT + '개를 만든다.'];
      lines.push('설명·이유·인사말 없이 아래 형식의 번호 목록만 출력한다.');
      for (let i = 1; i <= NAME_COUNT; i++) lines.push(i + '. 상품명');
      return lines.join('\n');
    }

    async _generate() {
      if (this._busy) return;

      const prompt = this.promptEl.value.trim();
      if (!prompt) {
        this.promptEl.focus();
        this._setStatus('프롬프트를 입력해주세요.', true);
        return;
      }

      const images = this.images.filter((img) => img.file);
      if (images.length === 0) {
        this._setStatus('상품 이미지를 1장 이상 선택해주세요.', true);
        return;
      }

      const apiBase = this._apiBase();
      if (!apiBase) {
        this._setStatus('Worker 주소가 없습니다. [이미지 제작] 탭의 API 연결 설정에서 입력해주세요.', true);
        return;
      }

      this._busy = true;
      this.generateBtn.disabled = true;
      this._setStatus('상품명을 생성하는 중입니다... (최대 3분)', false);

      try {
        const dataUris = await Promise.all(images.map((img) => this._readAsDataURL(img.file)));
        const output = await this._runPrediction(apiBase, this._token(), {
          prompt: this._buildPrompt(),
          images: dataUris,
          system_instruction: this._systemInstruction(),
          thinking_level: 'low'
        });

        const names = this._parseNames(this._extractText(output));
        if (names.length === 0) throw new Error('상품명을 받지 못했습니다. 프롬프트를 바꿔 다시 시도해보세요.');

        this.names = names;
        this._renderNames();
        this._setStatus('상품명 ' + names.length + '개를 생성했습니다.', false);
        this._save();
      } catch (err) {
        this._setStatus(err.message || '상품명 생성에 실패했습니다.', true);
      } finally {
        this._busy = false;
        this.generateBtn.disabled = false;
      }
    }

    /** 예측 생성 → 완료까지 폴링 (최대 3분) 후 output 반환 */
    async _runPrediction(apiBase, token, input) {
      const created = await this.options.request(
        apiBase + '/v1/models/' + MODEL_SLUG + '/predictions',
        'POST',
        { input },
        token
      );
      if (!created.ok) throw new Error(this._requestError(created));

      let data = created.data || {};
      if (!data.id) throw new Error(this._requestError(created));

      const maxWait = 180000;
      const start = Date.now();
      while (data.status !== 'succeeded') {
        if (data.status === 'failed' || data.status === 'canceled') {
          throw new Error(data.error || '상품명 생성 실패 (' + data.status + ')');
        }
        if (Date.now() - start > maxWait) throw new Error('생성 시간이 초과되었습니다. (3분)');

        await new Promise((r) => setTimeout(r, 1500));
        const res = await this.options.request(apiBase + '/v1/predictions/' + data.id, 'GET', null, token);
        data = res.data || {};
      }
      return data.output;
    }

    /** Replicate 에러 응답 → 한국어 메시지 */
    _requestError(result) {
      const data = (result && result.data) || {};
      return (
        (data.detail && typeof data.detail === 'string' && data.detail) ||
        data.error ||
        'Replicate 요청 실패 (' + ((result && result.status) || '알 수 없음') + ')'
      );
    }

    /** output(문자열 또는 배열) → 텍스트 */
    _extractText(output) {
      if (typeof output === 'string') return output;
      if (Array.isArray(output)) {
        return output
          .map((part) => {
            if (typeof part === 'string') return part;
            if (part && typeof part === 'object') return part.output || part.text || part.content || '';
            return '';
          })
          .join('');
      }
      return output ? String(output) : '';
    }

    /** 모델 출력 텍스트 → 상품명 후보 배열 (번호/기호 접두어 제거, 최대 5개) */
    _parseNames(text) {
      const names = [];
      String(text || '').split(/\r?\n/).forEach((line) => {
        let s = line.replace(/\*\*/g, '').trim();
        if (!s) return;
        s = s.replace(/^\d+\s*[.)\-:]\s*/, '').replace(/^[-*•·]\s*/, '').trim();
        if (!s || names.length >= NAME_COUNT) return;
        names.push(s);
      });
      return names;
    }

    /** 마진 = 판매가 − 원가 − 5,060 − 결제수수료(VAT포함) − 플랫폼수수료(VAT포함) − (원가 × 10%) / 마진율 = 마진 ÷ 판매가 × 100 */
    _updateMargin() {
      const cost = Number(this.costEl.value) || 0;
      const price = Number(this.priceEl.value) || 0;
      const payFee = price * PAYMENT_FEE_RATE * (1 + VAT_RATE);
      const platformFee = price * PLATFORM_FEE_RATE * (1 + VAT_RATE);
      const vat = cost * VAT_RATE;
      const margin = price - cost - FULFILLMENT_FEE - payFee - platformFee - vat;
      const rate = price > 0 ? (margin / price) * 100 : 0;

      this.marginPayFeeEl.textContent = '-' + formatKrw(payFee);
      this.marginPlatformFeeEl.textContent = '-' + formatKrw(platformFee);
      this.marginVatEl.textContent = '-' + formatKrw(vat);
      this.marginTotalEl.textContent = formatKrw(margin);
      this.marginRateEl.textContent = rate.toFixed(1) + '%';

      this.marginTotalEl.classList.toggle('is-negative', margin < 0);
      this.marginRateEl.classList.toggle('is-negative', rate < 0);
    }

    /** 결과 영역 — 항상 5개 슬롯을 표시 (생성 전에는 '생성 대기 중') */
    _renderNames() {
      const has = this.names.length > 0;
      this.copyAllBtn.disabled = !has;

      const rows = [];
      for (let i = 0; i < NAME_COUNT; i++) {
        const name = this.names[i] || '';
        rows.push(
          '<li class="im-pi-name' + (name ? '' : ' is-empty') + '">' +
            '<span class="im-pi-name__num">' + (i + 1) + '</span>' +
            '<span class="im-pi-name__text">' + (name ? escapeHtml(name) : '생성 대기 중') + '</span>' +
            (name
              ? '<button type="button" class="im-pi-name__copy" data-index="' + i + '" title="복사">' +
                  '<i class="fa-solid fa-copy"></i>' +
                '</button>'
              : '') +
          '</li>'
        );
      }
      this.namesEl.innerHTML = rows.join('');
    }

    _setStatus(message, isError) {
      this.statusEl.textContent = message;
      this.statusEl.hidden = !message;
      this.statusEl.classList.toggle('is-error', Boolean(isError));
    }

    /** File → data URI 변환 (모델 이미지 입력용) */
    _readAsDataURL(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('이미지를 읽지 못했습니다: ' + (file && file.name)));
        reader.readAsDataURL(file);
      });
    }

    async _copy(text) {
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        this._setStatus('클립보드에 복사했습니다.', false);
        return;
      } catch (e) {
        // 클립보드 API 실패 시 폴백
      }
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (err) {
        ok = false;
      }
      ta.remove();
      this._setStatus(ok ? '클립보드에 복사했습니다.' : '복사하지 못했습니다.', !ok);
    }

    _copyAll() {
      this._copy(this.names.join('\n'));
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    window.App = window.App || {};
    window.App.ProductInfo = ProductInfo; // 클래스 노출 (ImageMaker가 상품정보 탭에 생성)
  });
})();
