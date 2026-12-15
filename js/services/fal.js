/* ============================================================
   AI Image Maker — fal.ai 서비스
   - fal.ai Queue API: 제출 → 상태 폴링 → 결과 조회
   - 웹: Cloudflare Worker(/fal/*) 프록시 경유 / Electron: AppBridge.fal()
   - 이미지 생성([이미지 제작]) · 상품명 생성([상품정보] openrouter/router/vision)
     (프롬프트 일괄 생성은 기존 Replicate 연결을 그대로 사용)
   ============================================================ */
(function () {
  'use strict';

  window.App = window.App || {};

  /* Worker 주소 저장 키 — R2 이미지 서빙·Replicate 프록시와 공용 */
  const WORKER_URL_KEY = 'ai-image-maker-replicate-url';

  /* fal.ai API 키 저장 키 */
  const FAL_KEY_KEY = 'ai-image-maker-fal-key';

  const QUEUE_ORIGIN = 'https://queue.fal.run';
  const PROXY_PREFIX = '/fal';
  const REST_ORIGIN = 'https://rest.fal.ai'; // 파일 업로드(storage)용 REST API
  const POLL_INTERVAL = 800;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function isElectron() {
    return Boolean(window.AppBridge && window.AppBridge.isElectron);
  }

  /** Worker 주소 (끝 슬래시 제거) — 예전 Electron 기본값(api.replicate.com)은 Worker 주소가 아니므로 무시 */
  function workerUrl() {
    const url = (window.App.Storage.get(WORKER_URL_KEY, '') || '').trim().replace(/\/+$/, '');
    return /^https?:\/\/api\.replicate\.com$/i.test(url) ? '' : url;
  }

  function apiKey() {
    return (window.App.Storage.get(FAL_KEY_KEY, '') || '').trim();
  }

  function setApiKey(value) {
    window.App.Storage.set(FAL_KEY_KEY, String(value || '').trim());
  }

  /** 요청 기본 주소
      - Electron + fal 키 보유: fal 직접 호출 (Worker 경유 시 2.8MB 본문 업로드가 67초까지 늘어나는 문제 회피)
      - 그 외: Worker 프록시 */
  function apiBase() {
    if (isElectron() && apiKey()) return QUEUE_ORIGIN;
    const base = workerUrl();
    if (base) return base + PROXY_PREFIX;
    return isElectron() ? QUEUE_ORIGIN : '';
  }

  function isConfigured() {
    const base = apiBase();
    if (!base) return false;
    // Worker 없이 fal로 직접 호출할 때는 API 키가 필요
    if (base === QUEUE_ORIGIN && !apiKey()) return false;
    return true;
  }

  /** fal이 돌려준 절대 URL → 실제 호출 URL (Worker 프록시를 쓰는 경우에만 변환) */
  function resolve(url) {
    const u = String(url || '');
    if (!u) return '';
    if (apiBase() === QUEUE_ORIGIN) return u; // fal 직접 호출
    if (u.indexOf(QUEUE_ORIGIN + '/') === 0) {
      return workerUrl() + PROXY_PREFIX + u.slice(QUEUE_ORIGIN.length);
    }
    return u;
  }

  function errorMessage(result, fallback) {
    const data = (result && result.data) || {};
    const detail = data.detail;
    if (typeof detail === 'string' && detail) return detail;
    if (Array.isArray(detail) && detail.length) {
      const first = detail[0] || {};
      if (first.msg) return String(first.msg);
    }
    if (typeof data.error === 'string' && data.error) return data.error;
    return fallback;
  }

  /** 단일 요청 (Electron: 메인 프로세스 브리지 / 웹: fetch) — 429는 3초 후 1회 재시도 */
  async function request(url, method, body, attempt) {
    const retry = attempt || 0;
    const target = resolve(url);
    const token = apiKey();

    let result;

    if (isElectron() && window.AppBridge.fal) {
      result = await window.AppBridge.fal(target, method, body, token);
    } else {
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = 'Key ' + token;
      const res = await fetch(target, {
        method,
        headers,
        body: body === undefined || body === null ? undefined : JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      result = { ok: res.ok, status: res.status, data };
    }

    if (result && result.status === 429 && retry < 1) {
      await sleep(3000);
      return request(url, method, body, retry + 1);
    }

    return result;
  }

  /**
   * fal.ai 모델 실행 (Queue API)
   * @param {string} modelId fal model id (예: google/nano-banana-3/edit)
   * @param {object} input 모델 입력값
   * @param {{ timeoutMs?: number }} options
   * @returns {Promise<object>} 결과 JSON (이미지 모델은 { images: [...] })
   */
  async function run(modelId, input, options) {
    const opts = options || {};
    const base = apiBase();
    if (!base) {
      throw new Error('Worker 주소가 없습니다. [이미지 제작] 화면의 API 연결 설정에서 입력해주세요.');
    }

    const timeoutMs = Number(opts.timeoutMs) || 180000;

    // [TIMING] 진단용 — 전송(업로드) 소요 시간과 fal 접수 시각
    const tPost = Date.now();
    const created = await request(base + '/' + modelId, 'POST', input || {});
    console.log('[TIMING] fal POST ' + (Date.now() - tPost) + 'ms · request_id='
      + ((created.data || {}).request_id || '-') + ' · 경로=' + (base === QUEUE_ORIGIN ? '직접' : 'Worker')
      + ' · 시각=' + new Date().toLocaleTimeString('ko-KR'));

    if (!created.ok) {
      throw new Error(errorMessage(created, '이미지 생성 요청 실패 (' + created.status + ')'));
    }

    const job = created.data || {};
    const requestId = job.request_id;
    if (!requestId) throw new Error('fal.ai 요청 ID를 받지 못했습니다.');

    const statusUrl = job.status_url || (QUEUE_ORIGIN + '/' + modelId + '/requests/' + requestId + '/status');
    const resultUrl = job.response_url || (QUEUE_ORIGIN + '/' + modelId + '/requests/' + requestId);

    const started = Date.now();
    let loggedFirst = false; // [TIMING] 진단용 — 첫 상태 1회만 기록
    let loggedProgress = false; // [TIMING] 진단용 — 실행 시작 1회만 기록

    while (Date.now() - started < timeoutMs) {
      const statusRes = await request(statusUrl, 'GET', null);
      if (!statusRes.ok) {
        throw new Error(errorMessage(statusRes, '생성 상태 조회 실패 (' + statusRes.status + ')'));
      }

      const status = String((statusRes.data || {}).status || '');

      if (!loggedFirst) {
        loggedFirst = true;
        console.log('[TIMING] 첫 상태=' + status + ' · 제출 후 ' + (Date.now() - started) + 'ms');
      }

      if (status === 'IN_PROGRESS' && !loggedProgress) {
        loggedProgress = true;
        console.log('[TIMING] 실행시작 · 제출 후 ' + (Date.now() - started) + 'ms');
      }

      if (status === 'COMPLETED') {
        const done = await request(resultUrl, 'GET', null);
        if (!done.ok) {
          throw new Error(errorMessage(done, '생성 결과 조회 실패 (' + done.status + ')'));
        }
        // 모델 출력에 request_id를 함께 반환 (billing-events 실제 청구액 조회용)
        return Object.assign({ request_id: requestId }, done.data || {});
      }

      if (status === 'FAILED' || status === 'ERROR' || status === 'CANCELED' || status === 'CANCELLED') {
        throw new Error(errorMessage(statusRes, '이미지 생성 실패 (' + status + ')'));
      }

      await sleep(POLL_INTERVAL);
    }

    throw new Error('생성 시간이 초과되었습니다. (' + Math.round(timeoutMs / 60000) + '분)');
  }

  /**
   * 파일을 fal storage에 업로드하고 URL을 반환 (원본 그대로 · 요청 본문 절감)
   * - initiate(POST /storage/upload/initiate) → PUT upload_url → file_url
   * - 실패 시 예외를 던져 호출부가 기존 base64 방식으로 폴백하도록 합니다.
   */
  async function uploadBlob(blob, fileName) {
    const token = apiKey();
    if (!token) throw new Error('fal.ai API 키가 없습니다.');

    const type = (blob && blob.type) || 'image/jpeg';
    const name = fileName || ('attach-' + Date.now() + (type.indexOf('png') !== -1 ? '.png' : '.jpg'));

    const tInit = Date.now();
    const init = await request(REST_ORIGIN + '/storage/upload/initiate', 'POST', {
      content_type: type,
      file_name: name
    });
    if (!init || !init.ok) {
      throw new Error(errorMessage(init, 'fal 업로드 준비 실패 (' + ((init && init.status) || 0) + ')'));
    }
    console.log('[TIMING] 업로드 준비(POST initiate) ' + (Date.now() - tInit) + 'ms');

    const data = init.data || {};
    const uploadUrl = data.upload_url || '';
    const fileUrl = data.file_url || '';
    if (!uploadUrl || !fileUrl) throw new Error('fal 업로드 URL을 받지 못했습니다.');

    const buffer = await blob.arrayBuffer();
    const tPut = Date.now();

    if (isElectron() && window.AppBridge && typeof window.AppBridge.falUpload === 'function') {
      const put = await window.AppBridge.falUpload(uploadUrl, buffer, type);
      if (!put || !put.ok) throw new Error('fal 업로드 실패 (' + ((put && put.status) || 0) + ')');
    } else {
      const res = await fetch(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': type },
        body: buffer
      });
      if (!res.ok) throw new Error('fal 업로드 실패 (' + res.status + ')');
    }
    console.log('[TIMING] 업로드 전송(PUT) ' + (Date.now() - tPut) + 'ms · ' + (buffer.byteLength / 1048576).toFixed(2) + 'MB');

    return fileUrl;
  }

  /* ============================================================
     요청 1건의 실제 청구액 조회 (fal Platform API — billing-events)
     - GET https://api.fal.ai/v1/models/billing-events?request_id=...
     - BILLING/FULL 프리셋 키만 조회 가능 (권한 없으면 403 → null)
     - 과금 이벤트 생성 지연 대비 0/3/8초 재시도
     ============================================================ */
  const PLATFORM_ORIGIN = 'https://api.fal.ai/v1';
  const COST_RETRY_DELAYS = [0, 3000, 8000];

  async function billingCostUsd(requestId) {
    const id = String(requestId || '').trim();
    if (!id) return null;

    for (let i = 0; i < COST_RETRY_DELAYS.length; i++) {
      if (COST_RETRY_DELAYS[i]) await sleep(COST_RETRY_DELAYS[i]);

      let res;
      try {
        res = await request(PLATFORM_ORIGIN + '/models/billing-events?request_id=' + encodeURIComponent(id), 'GET', null);
      } catch (e) {
        continue; // 네트워크 오류 → 재시도
      }
      if (!res || !res.ok) {
        if (res && (res.status === 401 || res.status === 403)) return null; // 권한 없음 → 재시도 무의미
        continue; // 그 외 오류·미조회(404) → 재시도
      }

      const events = (res.data && res.data.billing_events) || [];
      const hit = events.find((ev) => ev && ev.request_id === id);
      const cost = Number(hit && hit.cost_total);
      if (isFinite(cost) && cost > 0) return cost;
    }

    return null;
  }

  /* ============================================================
     비전 모델 목록 (openrouter/router/vision 용)
     - GET https://openrouter.ai/api/v1/models (인증 불필요 · CORS *)
     - 이미지 입력 + 텍스트 출력 모델만, Batch 전용(':batch') 제외
     - OpenRouter에 새 모델이 추가되면 별도 코드 수정 없이 자동 반영
     ============================================================ */
  const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';

  /** fal openrouter/router/vision 에서 선택할 수 있는 모델 [{ id, name }] */
  async function visionModels() {
    const res = await fetch(OPENROUTER_MODELS_URL);
    if (!res.ok) throw new Error('모델 목록을 불러오지 못했습니다. (' + res.status + ')');

    const data = await res.json();
    const list = Array.isArray(data && data.data) ? data.data : [];
    return list
      .filter((m) => {
        const arch = (m && m.architecture) || {};
        const inputs = Array.isArray(arch.input_modalities) ? arch.input_modalities : [];
        const outputs = Array.isArray(arch.output_modalities) ? arch.output_modalities : [];
        return inputs.indexOf('image') !== -1 && outputs.indexOf('text') !== -1 && !/:batch$/.test(m.id);
      })
      .map((m) => ({ id: m.id, name: m.name || m.id }));
  }

  /** 결과 JSON → 이미지 URL 배열 ({ images: [{ url }] }) */
  function imageUrls(result) {
    const data = result || {};
    const list = Array.isArray(data.images) ? data.images : (data.image ? [data.image] : []);
    return list
      .map((item) => (typeof item === 'string' ? item : (item && item.url) || ''))
      .filter(Boolean);
  }

  window.App.Fal = {
    workerUrl: workerUrl,
    apiKey: apiKey,
    setApiKey: setApiKey,
    isConfigured: isConfigured,
    run: run,
    uploadBlob: uploadBlob,
    billingCostUsd: billingCostUsd,
    imageUrls: imageUrls,
    visionModels: visionModels
  };
})();
