/* ============================================================
   AI Image Maker — 랜덤 프롬프트 서비스
   - [프롬프트 대량요청]이 저장한 JSON(prompts/pose-prompts.json)을 조회
   - 30초 메모리 캐시로 R2 읽기 최소화
   - prompt 값이 있는 항목 중 1개를 무작위 선택 (직전 항목 제외)
   ============================================================ */
(function () {
  'use strict';

  window.App = window.App || {};

  const CACHE_TTL = 30 * 1000;
  let cache = null; // { items, commonPrompt, source, at }
  const thumbUrls = new Map(); // thumbKey → 서명 URL

  /** prompt 값이 유효한 항목만 추린다 */
  function pickableItems(data) {
    const items = data && Array.isArray(data.items) ? data.items : [];
    return items.filter((item) => item && typeof item.prompt === 'string' && item.prompt.trim());
  }

  /** 관리 화면용 — id가 있는 모든 항목 */
  function allItems(data) {
    const items = data && Array.isArray(data.items) ? data.items : [];
    return items.filter((item) => item && typeof item.id === 'string');
  }

  /** JSON 로드 (force=true면 캐시 무시) */
  async function load(force) {
    if (!force && cache && Date.now() - cache.at < CACHE_TTL) {
      return {
        ok: true,
        items: cache.items,
        allItems: cache.allItems || cache.items,
        commonPrompt: cache.commonPrompt,
        source: cache.source,
        cached: true
      };
    }

    const bridge = window.AppBridge;
    if (!bridge || !bridge.isElectron || typeof bridge.loadPromptJson !== 'function') {
      return { ok: false, items: [], allItems: [], commonPrompt: '', error: '랜덤 프롬프트는 Electron 앱에서만 사용할 수 있습니다.' };
    }

    try {
      const res = await bridge.loadPromptJson();
      if (!res || !res.ok || !res.data) {
        return { ok: false, items: [], allItems: [], commonPrompt: '', error: (res && res.error) || '프롬프트 JSON을 불러오지 못했습니다.' };
      }

      const items = pickableItems(res.data);
      const all = allItems(res.data);
      const commonPrompt = typeof res.data.commonPrompt === 'string' ? res.data.commonPrompt : '';
      cache = { items: items, allItems: all, commonPrompt: commonPrompt, source: res.source, at: Date.now() };
      return { ok: true, items: items, allItems: all, commonPrompt: commonPrompt, source: res.source, cached: false };
    } catch (err) {
      return { ok: false, items: [], allItems: [], commonPrompt: '', error: (err && err.message) || String(err) };
    }
  }

  /** 랜덤 1개 선택 (excludeId는 직전에 적용한 항목) */
  async function random(excludeId) {
    const store = await load(false);
    if (!store.ok) return { ok: false, error: store.error };
    if (!store.items.length) {
      return {
        ok: false,
        error: '저장된 프롬프트가 없습니다. [프롬프트 대량요청]에서 JSON을 먼저 저장하세요.'
      };
    }

    let candidates = store.items;
    if (excludeId && store.items.length > 1) {
      const filtered = store.items.filter((item) => item.id !== excludeId);
      if (filtered.length) candidates = filtered;
    }

    const item = candidates[Math.floor(Math.random() * candidates.length)];
    const thumbUrl = item.thumbKey ? await getThumbUrl(item.thumbKey) : '';

    return {
      ok: true,
      item: item,
      total: store.items.length,
      commonPrompt: store.commonPrompt || '',
      thumbUrl: thumbUrl,
      source: store.source
    };
  }

  /** 썸네일 키 목록 → 서명 URL 맵 (세션 캐시) */
  async function getThumbUrls(keys) {
    const list = Array.from(
      new Set((keys || []).map((key) => String(key || '')).filter(Boolean))
    );
    const missing = list.filter((key) => !thumbUrls.has(key));

    if (missing.length) {
      const bridge = window.AppBridge;
      if (bridge && bridge.isElectron && typeof bridge.presignImages === 'function') {
        try {
          const res = await bridge.presignImages(missing);
          const urls = (res && res.urls) || {};
          const fallbacks = (res && res.fallbacks) || {};
          missing.forEach((key) => thumbUrls.set(key, urls[key] || fallbacks[key] || null));
        } catch (err) {
          missing.forEach((key) => thumbUrls.set(key, null));
        }
      } else {
        missing.forEach((key) => thumbUrls.set(key, null));
      }
    }

    const map = {};
    list.forEach((key) => {
      map[key] = thumbUrls.get(key) || '';
    });
    return map;
  }

  async function getThumbUrl(key) {
    if (!key) return '';
    const map = await getThumbUrls([key]);
    return map[key] || '';
  }

  /** 공통 IPC 호출 래퍼 */
  async function callBridge(method, args) {
    const bridge = window.AppBridge;
    if (!bridge || !bridge.isElectron || typeof bridge[method] !== 'function') {
      return { ok: false, error: '저장된 프롬프트 관리는 Electron 앱에서만 사용할 수 있습니다.' };
    }
    try {
      const res = await bridge[method].apply(bridge, args);
      if (res && res.ok) invalidate();
      return res;
    } catch (err) {
      const message = (err && err.message) || String(err);
      if (/No handler registered/i.test(message)) {
        return {
          ok: false,
          error: '앱의 메인 프로세스가 이전 버전입니다. Electron 앱을 완전히 종료한 뒤 다시 실행해 주세요.'
        };
      }
      return { ok: false, error: message };
    }
  }

  function updateItem(id, prompt) {
    return callBridge('updatePromptJson', [id, prompt]);
  }

  function deleteItems(ids) {
    return callBridge('deletePromptJson', [ids]);
  }

  function setCommonPrompt(commonPrompt) {
    return callBridge('setCommonPromptJson', [commonPrompt]);
  }

  function invalidate() {
    cache = null;
    thumbUrls.clear();
  }

  window.App.PosePrompts = {
    load: function () { return load(false); },
    reload: function () { return load(true); },
    random: random,
    getThumbUrl: getThumbUrl,
    getThumbUrls: getThumbUrls,
    updateItem: updateItem,
    deleteItems: deleteItems,
    setCommonPrompt: setCommonPrompt,
    invalidate: invalidate
  };
})();
