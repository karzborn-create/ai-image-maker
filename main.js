/* ============================================================
   AI Image Maker — Electron 메인 프로세스
   - 창 생성 (index.html 로드)
   - Replicate API 요청 프록시 (CORS 없음)
   - Cloudflare R2 이미지 저장 (작업영역명/날짜/파일명 구조)
   ============================================================ */
const { app, BrowserWindow, ipcMain, nativeImage, net, dialog, shell } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

/* AWS S3 SDK는 R2 사용 시점에만 지연 로딩 (앱 시작 속도 최적화) */
let _s3 = null;
function s3() {
  if (!_s3) _s3 = require('@aws-sdk/client-s3');
  return _s3;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#000000',
    icon: path.join(__dirname, 'logo.png'),
    title: 'AI Image Maker',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  win.loadFile('index.html');
  return win;
}

/* ---------- 앱 설정 (R2 자격증명 등) ---------- */

function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function loadConfig() {
  try {
    return JSON.parse(fs.readFileSync(configPath(), 'utf8'));
  } catch (e) {
    return {};
  }
}

function saveConfig(config) {
  fs.writeFileSync(configPath(), JSON.stringify(config || {}, null, 2));
}

/* ---------- Cloudflare R2 ---------- */

/* R2 클라이언트 캐시 — 같은 자격증명이면 재사용 (호출마다 TLS 핸드셰이크 반복 방지) */
let _r2Client = null;
let _r2ClientKey = '';

function createR2Client(r2) {
  const cacheKey = [r2.accountId, r2.accessKeyId, r2.secretAccessKey].join('|');
  if (_r2Client && _r2ClientKey === cacheKey) return _r2Client;

  const { S3Client } = s3();
  _r2Client = new S3Client({
    region: 'auto',
    endpoint: 'https://' + r2.accountId + '.r2.cloudflarestorage.com',
    credentials: {
      accessKeyId: r2.accessKeyId,
      secretAccessKey: r2.secretAccessKey
    }
  });
  _r2ClientKey = cacheKey;
  return _r2Client;
}

function isR2Configured(r2) {
  return Boolean(r2 && r2.accountId && r2.accessKeyId && r2.secretAccessKey && r2.bucket);
}

/** 파일 경로로 사용할 수 없는 문자를 밑줄로 치환 */
function sanitizeName(name) {
  return String(name || 'workspace').replace(/[\\/:*?"<>|]/g, '_').trim() || 'workspace';
}

/** URL에 프로토콜이 없으면 https:// 자동 보정 */
function ensureHttps(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  return /^https?:\/\//i.test(s) ? s : 'https://' + s;
}

/* ---------- R2 이미지 직결 서명 URL (Worker 중간 경로 우회) ---------- */

/** 목록 표시용 썸네일 가로 폭(px) */
const THUMB_WIDTH = 480;
/** 서명 유효기간(초) — SigV4 최대 7일 */
const PRESIGN_EXPIRES = 604800;

function sha256Hex(str) {
  return crypto.createHash('sha256').update(str).digest('hex');
}

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

/** SigV4 쿼리 서명용 RFC3986 인코딩 */
function encodeRfc3986(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (ch) => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
}

/**
 * R2 객체 1개의 직결 서명 URL 생성.
 * - 서명 날짜를 UTC 자정으로 고정 → 하루 동안 같은 URL → 브라우저 캐시 재사용
 * - 유효기간 7일 (화면 표시 시 필요분을 다시 발급하므로 만료 문제 없음)
 */
function presignR2Get(r2, key) {
  if (!isR2Configured(r2) || !key || /^[a-z][a-z0-9+.-]*:\/\//i.test(key)) return '';

  const host = r2.accountId + '.r2.cloudflarestorage.com';
  const now = new Date();
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const datetime = day.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const date = datetime.slice(0, 8);
  const scope = date + '/auto/s3/aws4_request';
  const query = [
    'X-Amz-Algorithm=AWS4-HMAC-SHA256',
    'X-Amz-Credential=' + encodeURIComponent(r2.accessKeyId + '/' + scope),
    'X-Amz-Date=' + datetime,
    'X-Amz-Expires=' + PRESIGN_EXPIRES,
    'X-Amz-SignedHeaders=host'
  ].sort().join('&');

  const canonicalUri = '/' + r2.bucket + '/' + key.split('/').map(encodeRfc3986).join('/');
  const canonicalRequest = ['GET', canonicalUri, query, 'host:' + host, '', 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', datetime, scope, sha256Hex(canonicalRequest)].join('\n');

  let signingKey = hmac('AWS4' + r2.secretAccessKey, date);
  signingKey = hmac(signingKey, 'auto');
  signingKey = hmac(signingKey, 's3');
  signingKey = hmac(signingKey, 'aws4_request');
  const signature = crypto.createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  return 'https://' + host + canonicalUri + '?' + query + '&X-Amz-Signature=' + signature;
}

/** 목록 표시용 썸네일 객체 키 (`.../res-1.png` → `.../res-1_thumb.jpg`) */
function thumbKeyOf(key) {
  return String(key).replace(/\.[^./]+$/, '') + '_thumb.jpg';
}

/** 객체 키 → Worker 서빙 URL (서명 발급 실패 시 폴백 · 만료 없음). Worker URL 미설정 시 '' */
function workerServeUrl(r2, key) {
  const base = ensureHttps(r2 && r2.workerUrl).replace(/\/+$/, '');
  if (!base || !key || /^[a-z][a-z0-9+.-]*:\/\//i.test(key)) return '';

  const host = String(base).replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
  if (host === 'api.replicate.com') return '';

  let url = base + '/img/' + String(key).split('/').map(encodeURIComponent).join('/');
  if (r2.imageKey) url += '?k=' + encodeURIComponent(r2.imageKey);
  return url;
}

/** 썸네일 버퍼 생성 (Electron nativeImage 사용 — 추가 라이브러리 불필요) */
function makeThumbBuffer(buffer) {
  try {
    const img = nativeImage.createFromBuffer(buffer);
    if (img.isEmpty()) return null;
    const size = img.getSize();
    if (!size.width) return null;
    // 가로가 THUMB_WIDTH 이하면 원본 크기 그대로 JPEG 인코딩 (업스케일 없음)
    const target = size.width > THUMB_WIDTH ? img.resize({ width: THUMB_WIDTH, quality: 'good' }) : img;
    const jpeg = target.toJPEG(80);
    return jpeg && jpeg.length ? jpeg : null;
  } catch (err) {
    return null; // webp 등 미지원 형식은 썸네일 없이 원본 표시
  }
}

/* ---------- IPC 핸들러 ---------- */

/** 네트워크 예외 → 기존 응답 규격 오류로 변환 (IPC reject 방지 · 원인 코드 노출) */
function networkFail(channel, url, err) {
  const cause = (err && err.cause) || err || {};
  const code = cause.code || cause.message || (err && err.message) || 'UNKNOWN';

  let host = String(url || '');
  try { host = new URL(url).host; } catch (e) {} // URL 파싱 실패 시 원본 문자열 유지

  console.error('[' + channel + '] network failed:', host, code, cause);
  return {
    ok: false,
    status: 0,
    data: {
      detail: '네트워크 연결 실패 (' + code + ') — ' + host + ' 접속 불가. 인터넷·VPN·백신(방화벽) 설정을 확인해주세요.'
    }
  };
}

/** 연결 단계 실패 코드 (요청이 서버에 도달하기 전 실패) — 이 경우만 Chromium 스택으로 재시도 */
const CONNECT_FAIL_CODES = [
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH',
  'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT',
  'CERT_HAS_EXPIRED', 'SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID'
];

/**
 * 네트워크 요청 (Node fetch 우선 → 연결 단계 실패 시 Electron net.fetch로 1회 재시도)
 *  - Node fetch(undici): 대용량 업로드가 빠름
 *  - net.fetch(Chromium 스택): 시스템 프록시·인증서 정책 반영 → 백신 HTTPS 검사·사내 프록시 환경 대응
 *  - 전송 후 실패(응답 유실 등)는 재시도하지 않음 → 예측 중복 생성(중복 과금) 방지
 */
async function proxyFetch(url, init) {
  const method = String((init && init.method) || 'GET').toUpperCase();
  const idempotent = method === 'GET' || method === 'HEAD'; // 재시도해도 안전한 요청

  try {
    return await fetch(url, init);
  } catch (err) {
    const code = (err.cause && err.cause.code) || '';
    // GET·HEAD은 재시도 안전 / POST는 연결 단계 실패만 재시도(중복 생성=중복 과금 방지)
    if (!idempotent && CONNECT_FAIL_CODES.indexOf(code) === -1) throw err;

    try {
      return await net.fetch(url, init);
    } catch (err2) {
      err2.cause = err2.cause || err.cause; // 최종 실패 원인 유지
      throw err2;
    }
  }
}

/** Replicate API 요청 프록시 (렌더러 → 메인 → Replicate) */
ipcMain.handle('replicate:request', async (_event, payload) => {
  const { url, method, body, token } = payload || {};

  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers.Authorization = token.startsWith('Bearer ') ? token : 'Bearer ' + token;
  }

  try {
    const res = await proxyFetch(url, {
      method: method || 'GET',
      headers,
      body: body === undefined || body === null ? undefined : JSON.stringify(body)
    });

    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return networkFail('replicate:request', url, err);
  }
});

/** fal.ai Queue API 요청 프록시 (렌더러 → 메인 → fal.ai) */
ipcMain.handle('fal:request', async (_event, payload) => {
  const { url, method, body, token } = payload || {};

  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers.Authorization = token.startsWith('Key ') ? token : 'Key ' + token;
  }

  try {
    const res = await proxyFetch(url, {
      method: method || 'GET',
      headers,
      body: body === undefined || body === null ? undefined : JSON.stringify(body)
    });

    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return networkFail('fal:request', url, err);
  }
});

/** fal.ai storage 업로드 (렌더러 → 메인 → fal CDN) — 원본 바이너리 PUT (서명 URL이므로 인증 헤더 없음) */
ipcMain.handle('fal:upload', async (_event, payload) => {
  const { url, data, contentType } = payload || {};

  const headers = { 'Content-Type': contentType || 'application/octet-stream' };

  try {
    const res = await proxyFetch(url, {
      method: 'PUT',
      headers,
      body: Buffer.from(data)
    });

    return { ok: res.ok, status: res.status };
  } catch (err) {
    return networkFail('fal:upload', url, err);
  }
});

/** 설정 조회/저장 */
ipcMain.handle('config:get', () => loadConfig());
ipcMain.handle('config:set', (_event, config) => {
  saveConfig(config);
  return true;
});

/** R2 연결 테스트 */
ipcMain.handle('r2:test', async (_event, r2) => {
  try {
    const { HeadBucketCommand } = s3();
    const s3Client = createR2Client(r2);
    await s3Client.send(new HeadBucketCommand({ Bucket: r2.bucket }));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

/** R2 버킷의 전체 이미지 목록 조회 (1,000개 단위 페이징) */
ipcMain.handle('r2:list', async () => {
  const config = loadConfig();
  if (!isR2Configured(config.r2)) {
    return { ok: false, error: 'R2 설정 필요' };
  }

  try {
    const { ListObjectsV2Command } = s3();
    const s3Client = createR2Client(config.r2);
    const objects = [];
    let continuationToken;

    do {
      const res = await s3Client.send(
        new ListObjectsV2Command({
          Bucket: config.r2.bucket,
          MaxKeys: 1000,
          ContinuationToken: continuationToken
        })
      );
      (res.Contents || []).forEach((o) => {
        if (o.Key) {
          objects.push({
            key: o.Key,
            lastModified: o.LastModified ? o.LastModified.toISOString() : null
          });
        }
      });
      continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (continuationToken);

    return { ok: true, objects };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

/** R2 객체 키 목록 → 직결 서명 URL 일괄 발급 (이미지 표시용)
 *  - 직결 서명 발급에 실패한 키는 Worker 서빙 URL(만료 없음)을 fallbacks로 함께 돌려준다
 */
ipcMain.handle('r2:presign', (_event, payload) => {
  const keys = (payload && Array.isArray(payload.keys) ? payload.keys : [])
    .map((k) => String(k || '').trim())
    .filter(Boolean);
  const config = loadConfig();
  const urls = {};
  const fallbacks = {};
  keys.forEach((key) => {
    const url = presignR2Get(config.r2, key);
    if (url) {
      urls[key] = url;
      return;
    }
    const fb = workerServeUrl(config.r2, key);
    if (fb) fallbacks[key] = fb;
  });
  return { ok: Object.keys(urls).length > 0, urls, fallbacks };
});

/* ---------- 프롬프트 대량요청 JSON (R2 누적 저장) ---------- */

/** R2 객체 키 (단일 파일에 계속 누적) */
const PROMPT_JSON_KEY = 'prompts/pose-prompts.json';

function promptJsonLocalPath() {
  return path.join(app.getPath('userData'), 'prompts', 'pose-prompts.json');
}

function emptyPromptStore() {
  return { version: 1, updatedAt: null, commonPrompt: '', items: [] };
}

function normalizePromptStore(data) {
  const items = data && Array.isArray(data.items) ? data.items : [];
  return {
    version: 1,
    updatedAt: (data && data.updatedAt) || null,
    commonPrompt: data && typeof data.commonPrompt === 'string' ? data.commonPrompt : '',
    items: items.filter((it) => it && typeof it.id === 'string')
  };
}

/** 저장된 JSON 읽기 — R2 우선, 미설정 시 로컬 파일 */
async function readPromptStore() {
  const config = loadConfig();

  if (isR2Configured(config.r2)) {
    const { GetObjectCommand } = s3();
    const s3Client = createR2Client(config.r2);
    try {
      const res = await s3Client.send(
        new GetObjectCommand({ Bucket: config.r2.bucket, Key: PROMPT_JSON_KEY })
      );
      const text = Buffer.from(await res.Body.transformToByteArray()).toString('utf8');
      return { ok: true, source: 'r2', data: normalizePromptStore(JSON.parse(text)) };
    } catch (err) {
      const status = err && err.$metadata && err.$metadata.httpStatusCode;
      if (status === 404 || (err && (err.name === 'NoSuchKey' || err.name === 'NotFound'))) {
        return { ok: true, source: 'r2', data: emptyPromptStore() };
      }
      return { ok: false, error: (err && err.message) || String(err) };
    }
  }

  try {
    const text = fs.readFileSync(promptJsonLocalPath(), 'utf8');
    return { ok: true, source: 'local', data: normalizePromptStore(JSON.parse(text)) };
  } catch (err) {
    if (err && err.code === 'ENOENT') return { ok: true, source: 'local', data: emptyPromptStore() };
    return { ok: false, error: (err && err.message) || String(err) };
  }
}

/** 저장된 JSON 쓰기 — R2 우선, 미설정 시 로컬 파일 */
async function writePromptStore(store) {
  const config = loadConfig();
  const text = JSON.stringify(store, null, 2);

  if (isR2Configured(config.r2)) {
    const { PutObjectCommand } = s3();
    const s3Client = createR2Client(config.r2);
    await s3Client.send(
      new PutObjectCommand({
        Bucket: config.r2.bucket,
        Key: PROMPT_JSON_KEY,
        Body: text,
        ContentType: 'application/json; charset=utf-8',
        CacheControl: 'no-cache'
      })
    );
    return { source: 'r2', key: PROMPT_JSON_KEY };
  }

  const file = promptJsonLocalPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return { source: 'local', key: file };
}

/** 저장된 프롬프트 JSON 조회 */
ipcMain.handle('prompts:load', async () => {
  try {
    return await readPromptStore();
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/** 프롬프트 JSON에 항목 추가 (id 기준 중복 병합 후 덮어쓰기) */
ipcMain.handle('prompts:append', async (_event, payload) => {
  const incoming = payload && Array.isArray(payload.items) ? payload.items : [];
  if (!incoming.length) return { ok: false, error: '저장할 프롬프트가 없습니다.' };

  try {
    const current = await readPromptStore();
    if (!current.ok) return current;

    const map = new Map();
    current.data.items.forEach((it) => map.set(it.id, it));

    let added = 0;
    let updated = 0;
    incoming.forEach((it) => {
      if (!it || typeof it.id !== 'string' || !it.id) return;

      const existing = map.get(it.id);
      if (existing) {
        // 기존 항목에 썸네일만 새로 생긴 경우 반영
        if (!existing.thumbKey && it.thumbKey) {
          existing.thumbKey = String(it.thumbKey);
          updated += 1;
        }
        return;
      }

      map.set(it.id, {
        id: it.id,
        batchId: String(it.batchId || ''),
        imageName: String(it.imageName || ''),
        createdAt: String(it.createdAt || new Date().toISOString()),
        updatedAt: it.updatedAt ? String(it.updatedAt) : null,
        model: String(it.model || ''),
        prompt: String(it.prompt || ''),
        thumbKey: it.thumbKey ? String(it.thumbKey) : null
      });
      added += 1;
    });

    const key = current.source === 'r2' ? PROMPT_JSON_KEY : promptJsonLocalPath();
    if (!added && !updated) {
      return { ok: true, added: 0, updated: 0, total: map.size, source: current.source, key };
    }

    const next = {
      version: 1,
      updatedAt: new Date().toISOString(),
      commonPrompt: current.data.commonPrompt || '',
      items: Array.from(map.values())
    };
    const written = await writePromptStore(next);
    return {
      ok: true,
      added,
      updated,
      total: next.items.length,
      source: written.source,
      key: written.key
    };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/* ---------- 저장된 프롬프트 관리 (수정·삭제·공통 프롬프트·썸네일) ---------- */

/** 프롬프트 썸네일 R2 키 */
function promptThumbKey(id) {
  const safe = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  return 'prompts/thumbs/' + safe + '.jpg';
}

/** data:image/jpeg;base64,... → Buffer */
function parseImageDataUrl(dataUrl) {
  const match = /^data:image\/(jpeg|jpg|png);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!match) return null;
  return {
    contentType: match[1] === 'png' ? 'image/png' : 'image/jpeg',
    buffer: Buffer.from(match[2], 'base64')
  };
}

/** 프롬프트 1개 수정 */
ipcMain.handle('prompts:update', async (_event, payload) => {
  const id = String((payload && payload.id) || '');
  const prompt = String((payload && payload.prompt) || '').trim();
  if (!id) return { ok: false, error: '프롬프트 id가 없습니다.' };
  if (!prompt) return { ok: false, error: '프롬프트 내용이 비어 있습니다.' };

  try {
    const current = await readPromptStore();
    if (!current.ok) return current;

    const item = current.data.items.find((it) => it.id === id);
    if (!item) return { ok: false, error: '수정할 프롬프트를 찾을 수 없습니다.' };

    item.prompt = prompt;
    item.updatedAt = new Date().toISOString();

    const next = {
      version: 1,
      updatedAt: new Date().toISOString(),
      commonPrompt: current.data.commonPrompt || '',
      items: current.data.items
    };
    const written = await writePromptStore(next);
    return { ok: true, item, total: next.items.length, source: written.source, key: written.key };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/** 프롬프트 여러 개 삭제 (+ R2 썸네일 함께 삭제) */
ipcMain.handle('prompts:delete', async (_event, payload) => {
  const ids = Array.isArray(payload && payload.ids)
    ? Array.from(new Set(payload.ids.map((id) => String(id || '')).filter(Boolean)))
    : [];
  if (!ids.length) return { ok: false, error: '삭제할 프롬프트를 선택하세요.' };

  try {
    const current = await readPromptStore();
    if (!current.ok) return current;

    const removeIds = new Set(ids);
    const removed = current.data.items.filter((it) => removeIds.has(it.id));
    if (!removed.length) {
      return { ok: true, deleted: 0, total: current.data.items.length, source: current.source };
    }

    const next = {
      version: 1,
      updatedAt: new Date().toISOString(),
      commonPrompt: current.data.commonPrompt || '',
      items: current.data.items.filter((it) => !removeIds.has(it.id))
    };

    // 연결된 썸네일 정리 (실패해도 JSON 삭제는 계속)
    const config = loadConfig();
    if (isR2Configured(config.r2)) {
      const { DeleteObjectCommand } = s3();
      const s3Client = createR2Client(config.r2);
      const thumbKeys = removed.map((it) => it.thumbKey).filter(Boolean);
      await Promise.all(
        thumbKeys.map((key) =>
          s3Client
            .send(new DeleteObjectCommand({ Bucket: config.r2.bucket, Key: key }))
            .catch(() => null)
        )
      );
    }

    const written = await writePromptStore(next);
    return {
      ok: true,
      deleted: removed.length,
      total: next.items.length,
      source: written.source,
      key: written.key
    };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/** 공통 프롬프트 저장 */
ipcMain.handle('prompts:set-common', async (_event, payload) => {
  const commonPrompt = String((payload && payload.commonPrompt) || '');

  try {
    const current = await readPromptStore();
    if (!current.ok) return current;

    const next = {
      version: 1,
      updatedAt: new Date().toISOString(),
      commonPrompt: commonPrompt,
      items: current.data.items
    };
    const written = await writePromptStore(next);
    return {
      ok: true,
      commonPrompt: commonPrompt,
      total: next.items.length,
      source: written.source,
      key: written.key
    };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/** 프롬프트 썸네일 업로드 (160px JPEG) — R2 설정 필요 */
ipcMain.handle('prompts:upload-thumb', async (_event, payload) => {
  const id = String((payload && payload.id) || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!id) return { ok: false, error: '프롬프트 id가 올바르지 않습니다.' };

  const parsed = parseImageDataUrl(payload && payload.dataUrl);
  if (!parsed) return { ok: false, error: '썸네일 이미지 형식이 올바르지 않습니다.' };
  if (parsed.buffer.length > 1024 * 1024) {
    return { ok: false, error: '썸네일이 너무 큽니다. (최대 1MB)' };
  }

  const config = loadConfig();
  if (!isR2Configured(config.r2)) {
    return { ok: false, error: 'R2 설정이 필요합니다.' };
  }

  try {
    const key = promptThumbKey(id);
    const { PutObjectCommand } = s3();
    const s3Client = createR2Client(config.r2);
    await s3Client.send(
      new PutObjectCommand({
        Bucket: config.r2.bucket,
        Key: key,
        Body: parsed.buffer,
        ContentType: parsed.contentType,
        CacheControl: 'public, max-age=31536000, immutable'
      })
    );
    return { ok: true, key };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/**
 * 생성된 이미지 저장:
 * 1) R2 설정 + 이미지 서빙용 Worker URL이 있으면 → R2에만 업로드 (로컬 저장 안 함)
 * 2) R2만 설정된 경우 → 로컬 저장 + R2 업로드 (표시는 로컬 파일 사용)
 * 3) R2 미설정 → 로컬에만 저장
 */
ipcMain.handle('image:save', async (_event, payload) => {
  const { url, workspaceName, filename, workerUrl } = payload || {};

  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('이미지 다운로드 실패 (' + res.status + ')');

    const buffer = Buffer.from(await res.arrayBuffer());
    const ext = path.extname(filename) || '.png';
    const base = path.basename(filename, path.extname(filename));
    const fullName = base + ext;
    const date = new Date().toISOString().slice(0, 10);
    const safeWs = sanitizeName(workspaceName);
    const config = loadConfig();

    // R2 업로드 (설정 시) — 원본·썸네일을 동시에 업로드하고 성공 여부는 각각 처리
    let r2Key = null;
    let thumbKey = null;
    let r2Error = null;
    if (isR2Configured(config.r2)) {
      const key = safeWs + '/' + date + '/' + fullName;
      const thumbBuffer = makeThumbBuffer(buffer);
      const tKey = thumbBuffer ? thumbKeyOf(key) : null;
      const { PutObjectCommand } = s3();
      const s3Client = createR2Client(config.r2);

      const uploads = [
        s3Client.send(
          new PutObjectCommand({
            Bucket: config.r2.bucket,
            Key: key,
            Body: buffer,
            ContentType: res.headers.get('content-type') || 'image/png',
            CacheControl: 'public, max-age=31536000, immutable'
          })
        )
      ];
      if (thumbBuffer) {
        uploads.push(
          s3Client.send(
            new PutObjectCommand({
              Bucket: config.r2.bucket,
              Key: tKey,
              Body: thumbBuffer,
              ContentType: 'image/jpeg',
              CacheControl: 'public, max-age=31536000, immutable'
            })
          )
        );
      }

      const [origResult, thumbResult] = await Promise.allSettled(uploads);
      if (origResult.status === 'fulfilled') {
        r2Key = key;
        if (thumbResult && thumbResult.status === 'fulfilled') thumbKey = tKey;
      } else {
        r2Error = (origResult.reason && origResult.reason.message) || String(origResult.reason);
        console.error('[save] R2 원본 업로드 실패:', r2Error);
      }
    }

    // R2 저장 성공 → 로컬 저장 없이 R2 전용
    // 표시 URL은 R2 직결 서명 URL(빠름)을 우선 사용하고, 실패 시 Worker 경로로 폴백한다.
    const r2Cfg = config.r2 || {};
    let serveBase = ensureHttps(r2Cfg.workerUrl);
    if (!serveBase) serveBase = ensureHttps(workerUrl);
    serveBase = serveBase.replace(/\/+$/, '');
    const serveHost = serveBase ? String(serveBase).replace(/^https?:\/\//i, '').split('/')[0].toLowerCase() : '';
    const workerServeBase = serveBase && serveHost !== 'api.replicate.com' ? serveBase : '';
    const directUrl = r2Key ? presignR2Get(r2Cfg, r2Key) : '';

    if (r2Key && (directUrl || workerServeBase)) {
      let fallbackUrl = '';
      if (workerServeBase) {
        // 슬래시는 유지하고 폴더/파일명만 인코딩 (%2F 경로 차단 문제 예방)
        const encKey = r2Key.split('/').map(encodeURIComponent).join('/');
        fallbackUrl = workerServeBase + '/img/' + encKey;
        // 이미지 접근 키(R2_IMAGE_KEY)가 설정되어 있으면 URL에 자동 포함
        if (r2Cfg.imageKey) fallbackUrl += '?k=' + encodeURIComponent(r2Cfg.imageKey);
      }
      // 목록용 썸네일 주소: 직결 서명 우선, 실패 시 Worker 경로(만료 없음)
      let thumbUrl = '';
      if (thumbKey) {
        thumbUrl = presignR2Get(r2Cfg, thumbKey);
        if (!thumbUrl && workerServeBase) {
          thumbUrl = workerServeBase + '/img/' + thumbKey.split('/').map(encodeURIComponent).join('/');
          if (r2Cfg.imageKey) thumbUrl += '?k=' + encodeURIComponent(r2Cfg.imageKey);
        }
      }

      return {
        ok: true,
        r2Key,
        thumbKey,
        r2Url: directUrl || fallbackUrl,
        thumbUrl: thumbUrl || null,
        localUrl: null,
        localPath: null,
        r2Error
      };
    }

    // 그 외 경우: 로컬 저장 (R2 백업 포함)
    const dir = path.join(app.getPath('userData'), 'images', safeWs, date);
    fs.mkdirSync(dir, { recursive: true });
    const localPath = path.join(dir, fullName);
    fs.writeFileSync(localPath, buffer);
    const localUrl = 'file:///' + localPath.split(path.sep).join('/');

    return { ok: true, r2Key, r2Url: null, localUrl, localPath, r2Error };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

/* ---------- 자동 업데이트 (GitHub Releases) ---------- */

/** 렌더러(강제 업데이트 팝업)로 업데이트 상태 전송 */
function sendUpdateStatus(status) {
  BrowserWindow.getAllWindows().forEach((win) => {
    if (!win.isDestroyed()) win.webContents.send('update:status', status);
  });
}

function setupUpdater() {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => sendUpdateStatus({ state: 'checking' }));
  autoUpdater.on('update-available', (info) =>
    sendUpdateStatus({
      state: 'available',
      version: info.version,
      releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : ''
    })
  );
  autoUpdater.on('update-not-available', () => sendUpdateStatus({ state: 'latest' }));
  autoUpdater.on('download-progress', (p) =>
    sendUpdateStatus({ state: 'downloading', percent: Math.round(p.percent) })
  );
  autoUpdater.on('update-downloaded', (info) =>
    sendUpdateStatus({ state: 'downloaded', version: info.version })
  );
  autoUpdater.on('error', (err) =>
    sendUpdateStatus({ state: 'error', message: (err && err.message) || String(err) })
  );
}

/** 현재 앱 버전 */
ipcMain.handle('update:version', () => app.getVersion());

/** 업데이트 확인 (개발 실행 시 생략) */
ipcMain.handle('update:check', async () => {
  if (!app.isPackaged) return { ok: false, dev: true };
  try {
    await autoUpdater.checkForUpdates();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/** 업데이트 다운로드 시작 */
ipcMain.handle('update:download', async () => {
  try {
    await autoUpdater.downloadUpdate();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/** 재시작 및 업데이트 설치 */
ipcMain.handle('update:install', () => {
  autoUpdater.quitAndInstall();
  return { ok: true };
});

/* ---------- 발주서 파일 저장 (사용자 지정 폴더) ---------- */

/** 발주서 저장 폴더 선택 창 */
ipcMain.handle('order:pick-dir', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showOpenDialog(win, {
    title: '발주서 저장 폴더 선택',
    properties: ['openDirectory', 'createDirectory']
  });

  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

/** 같은 이름이 있으면 " (1)", " (2)" … 번호를 붙인 경로 */
function uniqueFilePath(dir, fileName) {
  const ext = path.extname(fileName);
  const base = path.basename(fileName, ext);
  let candidate = path.join(dir, fileName);
  let n = 1;

  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, base + ' (' + n + ')' + ext);
    n += 1;
  }

  return candidate;
}

/** 발주서 파일을 지정 폴더에 바로 저장 (다운로드 창 없음) */
ipcMain.handle('order:save-file', async (_event, payload) => {
  const dir = payload && typeof payload.dir === 'string' ? payload.dir.trim() : '';
  const rawName = payload && typeof payload.fileName === 'string' ? payload.fileName : '';

  if (!dir) return { ok: false, error: '저장 폴더가 설정되지 않았습니다.' };

  /* 경로 조작 방지: 파일명은 basename만 사용하고 .xlsx로 제한 */
  const fileName = path.basename(rawName);
  if (!fileName || path.extname(fileName).toLowerCase() !== '.xlsx') {
    return { ok: false, error: '저장할 파일 이름이 올바르지 않습니다.' };
  }

  if (!payload || !payload.data) return { ok: false, error: '저장할 데이터가 없습니다.' };

  try {
    if (!fs.existsSync(dir)) {
      return { ok: false, error: '저장 폴더를 찾을 수 없습니다: ' + dir };
    }

    const fullPath = uniqueFilePath(dir, fileName);
    await fs.promises.writeFile(fullPath, Buffer.from(payload.data));
    return { ok: true, path: fullPath, fileName: path.basename(fullPath) };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/** 저장한 파일이 있는 폴더를 열고 해당 파일을 선택 표시 */
ipcMain.handle('order:reveal', (_event, filePath) => {
  if (!filePath || typeof filePath !== 'string') return false;
  shell.showItemInFolder(filePath);
  return true;
});

app.whenReady().then(() => {
  setupUpdater();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
