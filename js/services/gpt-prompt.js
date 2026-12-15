/* ============================================================
   AI Image Maker — GPT 프롬프트 서비스
   - Replicate의 openai/gpt-* 비전 모델로 이미지 1장을 분석
   - 기존 Replicate 연결 설정(Worker URL · API 키)을 그대로 사용
   - 예측 생성 600/분 · 그 외 3000/분 한도를 80% 안전 여유로 제한
   - 429(Throttled) 응답 시 안내된 시간만큼 대기 후 자동 재시도
   - 사용자가 입력한 시스템/유저 프롬프트를 그대로 전송
   - 응답 JSON의 prompt 단일 필드를 파싱
   ============================================================ */
(function () {
  'use strict';

  window.App = window.App || {};

  const REPLICATE_URL_KEY = 'ai-image-maker-replicate-url';
  const REPLICATE_TOKEN_KEY = 'ai-image-maker-replicate-token';

  const POLL_INTERVAL = 1500;
  const POLL_TIMEOUT = 300000; // 예측 1건 최대 5분 (reasoning_effort high/xhigh 대응)
  const DEFAULT_MAX_COMPLETION_TOKENS = 4096;

  /* ---------- Replicate API 레이트 리미터 ---------- */
  /* 공식 한도: 예측 생성 600/분, 그 외 엔드포인트 3,000/분 */
  const RATE_LIMITS = { create: 600, other: 3000 };
  const RATE_SAFETY = 0.8; // 한도의 80%까지만 사용해 버스트/재시도 여유 확보
  const RATE_WINDOW = 60 * 1000;
  const RATE_MAX_RETRIES = 2;

  const requestLog = { create: [], other: [] };
  let throttleUntil = 0;

  /** Replicate API 주소 (이미지 제작 화면과 동일한 저장값) */
  function apiBase() {
    let base = (window.App.Storage.get(REPLICATE_URL_KEY, '') || '').trim().replace(/\/+$/, '');
    if (!base && window.AppBridge && window.AppBridge.isElectron) {
      base = 'https://api.replicate.com'; // Electron: 메인 프로세스가 직접 호출
    }
    return base;
  }

  function apiToken() {
    return (window.App.Storage.get(REPLICATE_TOKEN_KEY, '') || '').trim();
  }

  /** 요청 종류 판별: 예측 생성 vs 그 외(조회·폴링) */
  function bucketFor(url, method) {
    return method === 'POST' && /\/v1\/(?:models\/[^/]+\/[^/]+\/)?predictions(?:\?|$)/.test(url)
      ? 'create'
      : 'other';
  }

  /** 분당 요청 슬롯 확보 (슬라이딩 윈도우 + 429 대기) */
  async function waitForRateSlot(kind) {
    const limit = Math.max(1, Math.floor(RATE_LIMITS[kind] * RATE_SAFETY));

    while (true) {
      const now = Date.now();

      if (throttleUntil > now) {
        await sleep(throttleUntil - now);
        continue;
      }

      const recent = requestLog[kind].filter((time) => now - time < RATE_WINDOW);
      requestLog[kind] = recent;

      if (recent.length < limit) {
        requestLog[kind].push(now);
        return;
      }

      await sleep(RATE_WINDOW - (now - recent[0]) + 50);
    }
  }

  /** 429 응답의 재시도 대기 시간 (기본 30초) */
  function throttleDelayMs(data) {
    const detail = data && typeof data.detail === 'string' ? data.detail : '';
    const match = detail.match(/resets in ~?(\d+)\s*s/i);
    const seconds = match ? Math.min(120, Math.max(3, Number(match[1]))) : 30;
    return seconds * 1000;
  }

  /** Replicate 요청 (Electron: 메인 프로세스 브리지 / 웹: fetch + Worker) */
  async function request(url, method, body, token, attempt) {
    const retry = attempt || 0;
    const kind = bucketFor(url, method);
    await waitForRateSlot(kind);

    let result;

    if (window.AppBridge && window.AppBridge.isElectron) {
      result = await window.AppBridge.replicate(url, method, body, token);
    } else {
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      const res = await fetch(url, {
        method,
        headers,
        body: body === undefined || body === null ? undefined : JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      result = { ok: res.ok, status: res.status, data };
    }

    // 429 Throttled → 모든 요청을 잠시 멈추고 자동 재시도
    if (result.status === 429 && retry < RATE_MAX_RETRIES) {
      throttleUntil = Math.max(throttleUntil, Date.now() + throttleDelayMs(result.data));
      return request(url, method, body, token, retry + 1);
    }

    return result;
  }

  function errorMessage(result, fallback) {
    const data = result.data || {};
    return (typeof data.detail === 'string' && data.detail) || data.error || fallback;
  }

  /** 예측 출력(문자열 배열) → 하나의 텍스트 */
  function outputText(data) {
    const out = data && data.output;
    if (Array.isArray(out)) return out.filter((v) => typeof v === 'string').join('');
    return typeof out === 'string' ? out : '';
  }

  /** 코드 펜스/앞뒤 설명이 섞여 있어도 첫 JSON 객체를 추출 */
  function parseJsonObject(text) {
    let source = String(text || '').trim();
    source = source.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();

    try {
      return JSON.parse(source);
    } catch (e) { /* 아래에서 { } 구간 재시도 */ }

    const start = source.indexOf('{');
    const end = source.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(source.slice(start, end + 1));
      } catch (e) { /* 파싱 실패 */ }
    }
    return null;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** 예측 완료까지 폴링 */
  async function waitPrediction(id, base, token) {
    const started = Date.now();

    while (Date.now() - started < POLL_TIMEOUT) {
      const result = await request(base + '/v1/predictions/' + id, 'GET', null, token);
      const data = result.data || {};

      if (data.status === 'succeeded') return data;
      if (data.status === 'failed' || data.status === 'canceled') {
        throw new Error(data.error || 'GPT 요청 실패 (' + data.status + ')');
      }

      await sleep(POLL_INTERVAL);
    }

    throw new Error('GPT 응답 시간이 초과되었습니다. (5분)');
  }

  /**
   * 이미지 1장 → 사용자 정의 시스템/유저 프롬프트로 요청
   * @param {{ imageDataUri: string, systemPrompt: string, userPrompt: string, model: string, schema: object }} options
   * @returns {Promise<{ prompt: string, predictionId: string, raw: string }>}
   */
  async function requestPrompt(options) {
    const opts = options || {};
    const base = apiBase();
    if (!base) {
      throw new Error('Replicate API 주소(Worker URL)가 없습니다. [이미지 제작] 화면의 Replicate 연결 설정을 먼저 입력하세요.');
    }

    const model = String(opts.model || 'openai/gpt-5.6-sol').trim();
    if (!/^[^/\s]+\/[^/\s]+$/.test(model)) {
      throw new Error('모델은 owner/name 형식으로 입력하세요. (예: openai/gpt-5.6-sol)');
    }

    const userPrompt = String(opts.userPrompt || '').trim();
    if (!userPrompt) throw new Error('유저 프롬프트를 입력하세요.');

    const systemPrompt = String(opts.systemPrompt || '').trim();
    const schema = opts.schema || {};
    const maxTokens = Math.floor(Number(schema.max_completion_tokens));
    const input = {
      prompt: userPrompt,
      image_input: [opts.imageDataUri],
      max_completion_tokens: maxTokens > 0 ? maxTokens : DEFAULT_MAX_COMPLETION_TOKENS
    };

    if (systemPrompt) input.system_prompt = systemPrompt;

    // gpt-5.6-sol 스키마에서 지원하는 생성 옵션만 전달
    if (schema.reasoning_effort) input.reasoning_effort = String(schema.reasoning_effort);
    if (schema.verbosity) input.verbosity = String(schema.verbosity);

    const created = await request(
      base + '/v1/models/' + model + '/predictions',
      'POST',
      { input },
      apiToken()
    );

    if (!created.ok) {
      throw new Error(errorMessage(created, 'Replicate 요청 실패 (' + created.status + ')'));
    }

    const prediction = created.data || {};
    if (!prediction.id) throw new Error('Replicate 예측 ID를 받지 못했습니다.');

    const done = prediction.status === 'succeeded'
      ? prediction
      : await waitPrediction(prediction.id, base, apiToken());

    const raw = outputText(done);
    const parsed = parseJsonObject(raw);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('응답을 JSON으로 해석하지 못했습니다.');
    }

    const prompt = String(parsed.prompt || '').trim();
    if (!prompt) {
      throw new Error('응답에 prompt 값이 없습니다. 시스템 프롬프트의 JSON 형식을 확인하세요.');
    }

    return { prompt, predictionId: prediction.id, raw };
  }

  window.App.GptPrompt = {
    isConfigured: function () {
      const base = apiBase();
      if (!base) return false;
      // Worker를 거치지 않고 Replicate로 직접 호출할 때는 API 키가 필요
      if (base === 'https://api.replicate.com' && !apiToken()) return false;
      return true;
    },
    apiBase: apiBase,
    request: requestPrompt
  };
})();
