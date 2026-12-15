/* ============================================================
   AI Image Maker — Replicate 이미지 생성 서비스
   - Replicate Predictions API: 생성 요청 → 상태 폴링 → 결과 조회
   - 웹: Cloudflare Worker(/v1/*) 프록시 경유 / Electron: AppBridge.replicate()
   - [이미지 제작] 화면의 이미지 생성 전용 (fal.js와 동일한 인터페이스)
     (상품명·프롬프트 생성은 js/services/gpt-prompt.js 사용)
   ============================================================ */
(function () {
  'use strict';

  window.App = window.App || {};

  /* Worker 주소 저장 키 — R2 이미지 서빙·fal 프록시와 공용 */
  const WORKER_URL_KEY = 'ai-image-maker-replicate-url';

  /* Replicate API 토큰 저장 키 — 상품명·프롬프트 생성과 공용 */
  const TOKEN_KEY = 'ai-image-maker-replicate-token';

  const API_ORIGIN = 'https://api.replicate.com';
  const POLL_INTERVAL = 1500;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function isElectron() {
    return Boolean(window.AppBridge && window.AppBridge.isElectron);
  }

  /** Worker 주소 (끝 슬래시 제거) — api.replicate.com 은 Worker 주소가 아니므로 무시 */
  function workerUrl() {
    const url = (window.App.Storage.get(WORKER_URL_KEY, '') || '').trim().replace(/\/+$/, '');
    return /^https?:\/\/api\.replicate\.com$/i.test(url) ? '' : url;
  }

  function apiKey() {
    return (window.App.Storage.get(TOKEN_KEY, '') || '').trim();
  }

  function setApiKey(value) {
    window.App.Storage.set(TOKEN_KEY, String(value || '').trim());
  }

  /** 요청 기본 주소 — Worker가 있으면 프록시, Electron에서 없으면 Replicate 직접 호출 */
  function apiBase() {
    const base = workerUrl();
    if (base) return base;
    return isElectron() ? API_ORIGIN : '';
  }

  function isConfigured() {
    const base = apiBase();
    if (!base) return false;
    // Worker 없이 Replicate로 직접 호출할 때는 API 키가 필요
    if (base === API_ORIGIN && !apiKey()) return false;
    return true;
  }

  /** Replicate 절대 URL → 실제 호출 URL (웹은 Worker 프록시 경유) */
  function resolve(url) {
    const u = String(url || '');
    const base = workerUrl();
    if (!base || !u) return u;
    if (u.indexOf(API_ORIGIN + '/') === 0) {
      return base + u.slice(API_ORIGIN.length);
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

    if (isElectron() && window.AppBridge.replicate) {
      result = await window.AppBridge.replicate(target, method, body, token);
    } else {
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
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
   * Replicate 모델 실행 (Predictions API)
   * @param {string} modelId Replicate 모델 id (예: owner/name)
   * @param {object} input 모델 입력값
   * @param {{ timeoutMs?: number }} options
   * @returns {Promise<object>} 완료된 prediction JSON (output 포함)
   */
  async function run(modelId, input, options) {
    const opts = options || {};
    const base = apiBase();
    if (!base) {
      throw new Error('Worker 주소가 없습니다. [이미지 제작] 화면의 API 연결 설정에서 입력해주세요.');
    }

    const id = String(modelId || '').trim();
    if (!/^[^/\s]+\/[^/\s]+$/.test(id)) {
      throw new Error('Replicate 모델 ID가 올바르지 않습니다: ' + (id || '(없음)'));
    }

    const timeoutMs = Number(opts.timeoutMs) || 180000;

    const tPost = Date.now();
    const created = await request(base + '/v1/models/' + id + '/predictions', 'POST', { input: input || {} });
    if (!created.ok) {
      throw new Error(errorMessage(created, 'Replicate 요청 실패 (' + created.status + ')'));
    }
    console.log('[TIMING] Replicate POST ' + (Date.now() - tPost) + 'ms · 모델=' + id);

    let prediction = created.data || {};
    if (!prediction.id) throw new Error('Replicate 예측 ID를 받지 못했습니다.');

    const started = Date.now();
    let loggedFirst = false; // [TIMING] 진단용 — 첫 상태 1회만 기록

    while (prediction.status !== 'succeeded') {
      if (prediction.status === 'failed' || prediction.status === 'canceled') {
        throw new Error(prediction.error || '이미지 생성 실패 (' + prediction.status + ')');
      }
      if (Date.now() - started >= timeoutMs) {
        throw new Error('생성 시간이 초과되었습니다. (' + Math.round(timeoutMs / 60000) + '분)');
      }

      await sleep(POLL_INTERVAL);

      const polled = await request(base + '/v1/predictions/' + prediction.id, 'GET', null);
      if (!polled.ok) {
        throw new Error(errorMessage(polled, '생성 상태 조회 실패 (' + polled.status + ')'));
      }
      prediction = polled.data || {};

      if (!loggedFirst) {
        loggedFirst = true;
        console.log('[TIMING] 첫 상태=' + (prediction.status || '(없음)') + ' · 제출 후 ' + (Date.now() - started) + 'ms');
      }
    }

    return prediction;
  }

  /** 결과 JSON → 이미지 URL 배열 (output: 문자열 또는 문자열 배열) */
  function imageUrls(result) {
    const output = (result || {}).output;
    if (!output) return [];
    const list = Array.isArray(output) ? output : [output];
    return list
      .map((item) => (typeof item === 'string' ? item : (item && item.url) || ''))
      .filter(Boolean);
  }

  window.App.ReplicateImage = {
    workerUrl: workerUrl,
    apiKey: apiKey,
    setApiKey: setApiKey,
    isConfigured: isConfigured,
    run: run,
    imageUrls: imageUrls
  };
})();
