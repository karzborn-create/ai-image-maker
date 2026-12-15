/* ============================================================
   러비니 어드민 — D1 API 클라이언트 (AdminApi)
   Cloudflare Worker 의 /admin/* 엔드포인트 전용 저수준 래퍼입니다.
   - 페이지/컴포넌트는 이 파일을 직접 쓰지 않고 AdminRepository 만 사용합니다.
   - 설정(Worker 주소 · 어드민 토큰)은 러비니 어드민 전용 localStorage 키에 보관합니다.
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  /* 러비니 어드민 전용 설정 키 */
  const URL_KEY = 'luvini-admin-api-url';
  const TOKEN_KEY = 'luvini-admin-api-token';

  /* AI Image Maker 가 쓰는 Worker 주소 (같은 Worker 재사용) — 기본값 후보 */
  const AI_MAKER_URL_KEY = 'ai-image-maker-replicate-url';

  function readLocal(key) {
    try {
      return localStorage.getItem(key) || '';
    } catch (e) {
      return '';
    }
  }

  function writeLocal(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (e) {
      /* 저장 실패는 무시 */
    }
  }

  /** 주소 정리 (공백 제거 · https 자동 보정 · 끝 슬래시 제거) */
  function normalizeUrl(value) {
    const raw = String(value == null ? '' : value).trim();
    if (!raw) return '';

    const withScheme = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw;
    return withScheme.replace(/\/+$/, '');
  }

  /** AI Image Maker 에 입력된 Worker 주소 (설정 화면 기본값용) */
  function aiMakerUrl() {
    if (window.App && window.App.Storage) {
      return normalizeUrl(window.App.Storage.get(AI_MAKER_URL_KEY, '') || '');
    }

    return '';
  }

  function getUrl() {
    return normalizeUrl(readLocal(URL_KEY) || aiMakerUrl());
  }

  function getToken() {
    return readLocal(TOKEN_KEY).trim();
  }

  function isConfigured() {
    return !!(getUrl() && getToken());
  }

  async function request(method, path, body) {
    const base = getUrl();
    const token = getToken();

    if (!base || !token) {
      const error = new Error('러비니 어드민 API 설정이 필요합니다. [설정]에서 Worker 주소와 어드민 토큰을 입력하세요.');
      error.code = 'NOT_CONFIGURED';
      throw error;
    }

    let response;

    try {
      response = await fetch(base + '/admin' + path, {
        method: method,
        headers: { 'Content-Type': 'application/json', 'X-Admin-Token': token },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch (e) {
      throw new Error('어드민 API에 연결할 수 없습니다. 인터넷 연결과 Worker 주소를 확인하세요.');
    }

    const data = await response.json().catch(function () {
      return {};
    });

    if (!response.ok || data.ok === false) {
      const error = new Error(data.error || ('요청이 실패했습니다. (HTTP ' + response.status + ')'));
      error.status = response.status;
      throw error;
    }

    return data;
  }

  window.LuviniAdmin.AdminApi = {
    URL_KEY: URL_KEY,
    TOKEN_KEY: TOKEN_KEY,

    getUrl: getUrl,
    getToken: getToken,
    isConfigured: isConfigured,

    /** 설정 화면 기본값 (AI Image Maker 에 입력된 Worker 주소) */
    suggestedUrl: function () {
      return normalizeUrl(readLocal(URL_KEY)) || aiMakerUrl();
    },

    setUrl: function (value) {
      writeLocal(URL_KEY, normalizeUrl(value));
    },

    setToken: function (value) {
      writeLocal(TOKEN_KEY, String(value == null ? '' : value).trim());
    },

    /** 연결 테스트 (GET /admin/health) */
    health: function () {
      return request('GET', '/health');
    },

    /** 관리 화면 초기 데이터 1회 일괄 조회 (상품 · 일정 · 이슈 · 재고 · 반품 · 교환) */
    bootstrap: function () {
      return request('GET', '/bootstrap');
    },

    /** 조회 — rows 배열 반환 */
    get: function (path) {
      return request('GET', path).then(function (data) {
        return data.rows || [];
      });
    },

    post: function (path, body) {
      return request('POST', path, body);
    },

    put: function (path, body) {
      return request('PUT', path, body);
    },

    remove: function (path) {
      return request('DELETE', path);
    }
  };
})();
