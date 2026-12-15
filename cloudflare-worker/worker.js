/* ============================================================
   AI Image Maker — Cloudflare Worker: Replicate · fal.ai API CORS 프록시 + R2 이미지 서빙
   ------------------------------------------------------------
   배포 방법
   1. Cloudflare Dashboard → Workers & Pages → Create → Worker
   2. 편집기에 이 코드 전체를 붙여넣기 → Deploy
   3. Worker → Settings → Variables and Secrets → Add Secret
      - 이름: REPLICATE_API_TOKEN / 값: r8_... (Replicate 토큰 — 상품명·프롬프트 생성용)
      - 이름: FAL_KEY / 값: key_id:key_secret (fal.ai 키 — 이미지 생성용)
   4. Worker → Settings → Bindings → R2 Bucket 추가
      - 변수 이름: AI_IMAGE_MAKER_R2 / 값: (사용 중인 R2 버킷 선택)
   5. 앱의 "Worker 주소"에 Worker URL 입력
      (예: https://ai-image-maker.xxx.workers.dev)
   6. (선택) 이미지 접근 제한:
      - Worker → Settings → Variables and Secrets → Add Secret
        이름: R2_IMAGE_KEY / 값: 아무 긴 문자열 (예: 임의 32자리)
      - 앱의 [R2 설정] → "이미지 접근 키"에 같은 값을 입력
        (이 키를 설정하면 /img 요청에 ?k=키 가 없으면 403 거부)
   ------------------------------------------------------------
   이미지 URL 형식: {Worker URL}/img/{R2 객체 키(인코딩)}
   ------------------------------------------------------------
   러비니 어드민 (Cloudflare D1) 추가 설정
   7. Workers & Pages → D1 → Create database (이름 예: luvini-admin) 생성
      → Console 탭에 luvini-admin/cloudflare/schema.sql 내용을 붙여넣고 실행
   8. 이 Worker → Settings → Bindings → D1 database 추가
      - 변수 이름: DB_ADMIN / 값: 위에서 만든 D1 데이터베이스
   9. 이 Worker → Settings → Variables and Secrets → Add Secret
      - 이름: ADMIN_API_TOKEN / 값: 임의의 긴 문자열 (예: 32자리)
      - 앱의 [러비니 어드민 → 설정]에 같은 값을 입력
   10. 앱의 [러비니 어드민 → 설정]에 이 Worker 주소를 입력 → [연결 테스트]
   ============================================================ */

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // CORS 사전 요청(OPTIONS) 처리
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    // 러비니 어드민 API (Cloudflare D1): /admin/*
    if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) {
      return handleAdmin(request, env, url);
    }

    // R2에 저장된 이미지 서빙: GET /img/{key}
    if (request.method === 'GET' && url.pathname.startsWith('/img/')) {
      // (선택) 이미지 접근 키 인증 — R2_IMAGE_KEY 시크릿을 설정한 경우에만 검사
      const imgSecret = (env && env.R2_IMAGE_KEY) || '';
      if (imgSecret) {
        const k = url.searchParams.get('k') || '';
        if (k !== imgSecret) {
          return new Response('Forbidden', { status: 403, headers: corsHeaders() });
        }
      }

      const key = decodeURIComponent(url.pathname.slice(5));

      // 엣지 캐시 확인 (workers.dev에는 CDN 캐시가 자동 적용되지 않으므로 Cache API를 직접 사용)
      const cache = caches.default;
      const cacheKey = new Request(url.toString(), { method: 'GET' });
      const cached = await cache.match(cacheKey);
      if (cached) return cached;

      const obj = await env.AI_IMAGE_MAKER_R2.get(key);
      if (!obj) {
        return new Response('Not Found', { status: 404, headers: corsHeaders() });
      }
      const headers = new Headers();
      obj.writeHttpMetadata(headers);
      headers.set('etag', obj.httpEtag);
      headers.set('Cache-Control', 'public, max-age=2592000'); // 30일 (R2 이미지는 키별 고유, 새 이미지는 새 URL로 요청)
      const cors = corsHeaders();
      Object.keys(cors).forEach((k) => headers.set(k, cors[k]));
      const response = new Response(obj.body, { headers });
      if (ctx && ctx.waitUntil) ctx.waitUntil(cache.put(cacheKey, response.clone()));
      return response;
    }

    // fal.ai Queue API 프록시: /fal/{model_id...} → https://queue.fal.run/{model_id...}
    if (url.pathname === '/fal' || url.pathname.startsWith('/fal/')) {
      const target = 'https://queue.fal.run' + url.pathname.slice(4) + url.search;
      const headers = new Headers(request.headers);
      headers.delete('host');

      // 인증: Worker 시크릿 FAL_KEY 우선, 없으면 클라이언트가 보낸 Authorization 헤더 사용
      let token = (env && env.FAL_KEY) || '';
      if (!token) {
        const clientAuth = request.headers.get('authorization') || '';
        if (clientAuth) token = clientAuth;
      }
      if (token) {
        headers.set('Authorization', token.startsWith('Key ') ? token : 'Key ' + token);
      }

      // 본문을 고정 길이(ArrayBuffer)로 전달 — request.body(스트림)로 넘기면 Content-Length 없이
      // chunked 전송되어 대용량 base64 본문 업로드가 매우 느려집니다. (fal 2.8MB 실측 67초)
      const reqBody = request.method === 'GET' || request.method === 'HEAD'
        ? undefined
        : await request.arrayBuffer();
      headers.delete('content-length');

      const resp = await fetch(target, {
        method: request.method,
        headers: headers,
        body: reqBody
      });

      const result = new Response(resp.body, resp);
      const cors = corsHeaders();
      Object.keys(cors).forEach((key) => result.headers.set(key, cors[key]));
      return result;
    }

    // Replicate API로 프록시 (경로/쿼리 그대로 전달)
    const target = 'https://api.replicate.com' + url.pathname + url.search;
    const headers = new Headers(request.headers);
    headers.delete('host');

    // 인증: Worker 시크릿 우선, 없으면 클라이언트가 보낸 Authorization 헤더 사용
    let token = (env && env.REPLICATE_API_TOKEN) || '';
    if (!token) {
      const clientAuth = request.headers.get('authorization') || '';
      if (clientAuth) token = clientAuth;
    }
    if (token) {
      headers.set('Authorization', token.startsWith('Bearer ') ? token : 'Bearer ' + token);
    }

    const resp = await fetch(target, {
      method: request.method,
      headers: headers,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body
    });

    // 응답에 CORS 헤더 추가
    const result = new Response(resp.body, resp);
    const cors = corsHeaders();
    Object.keys(cors).forEach((key) => result.headers.set(key, cors[key]));
    return result;
  }
};

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Admin-Token',
    'Access-Control-Max-Age': '86400'
  };
}

/* ============================================================
   러비니 어드민 API (Cloudflare D1) — /admin/*
   ------------------------------------------------------------
   - D1 바인딩 이름: DB_ADMIN
   - 시크릿: ADMIN_API_TOKEN (미설정 시 /admin/* 전체 거부)
   - 응답 규격
     성공: { ok: true, rows: [...] } / { ok: true, row: {...} }
     실패: { ok: false, error: '한국어 메시지' } + 상태코드(400/401/404/409/500/503)
   - id 규격: 일정 'SCH-{id}' · 이슈 'ISS-{id}' · 이슈 항목 'T-{id}' · 재고 'STK-{id}' · 반품 'RET-{id}' · 교환 'EXC-{id}'
   ============================================================ */

/* ---------- 조회 SQL (프론트가 쓰는 형태 그대로 내려줍니다) ---------- */

const PRODUCT_COLUMNS = `
  p.id, p.seller_code, p.name, p.thumbnail, p.price, p.cost,
  p.vendor_name, p.contact, p.kakao, p.wholesale_name, p.updated_at, p.product_type,
  COALESCE((
    SELECT json_group_array(o.name)
    FROM (SELECT name FROM product_options WHERE product_id = p.id ORDER BY sort_order, id) o
  ), '[]') AS options,
  COALESCE((
    SELECT json_group_array(json_object(
      'name', o.name,
      'vendorName', o.vendor_name,
      'wholesaleName', o.wholesale_name,
      'sourceProductCode', o.source_product_code,
      'sourceOptionName', o.source_option_name,
      'price', o.price,
      'cost', o.cost
    ))
    FROM (SELECT * FROM product_options WHERE product_id = p.id ORDER BY sort_order, id) o
  ), '[]') AS option_meta
  FROM products p`;

const SQL_PRODUCTS = 'SELECT' + PRODUCT_COLUMNS + ' ORDER BY p.id DESC';
const SQL_PRODUCT_ONE = 'SELECT' + PRODUCT_COLUMNS + ' WHERE p.id = ?';

const SQL_PRODUCT_INSERT = `
  INSERT INTO products (seller_code, name, thumbnail, price, cost, vendor_name, contact, kakao, wholesale_name, product_type, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

const SQL_PRODUCT_UPDATE = `
  UPDATE products
  SET seller_code = ?, name = ?, thumbnail = ?, price = ?, cost = ?,
      vendor_name = ?, contact = ?, kakao = ?, wholesale_name = ?, product_type = ?, updated_at = ?
  WHERE id = ?`;

const SCHEDULE_COLUMNS = `
  'SCH-' || s.id AS id, s.product_id, p.seller_code, p.name AS product_name, p.vendor_name, p.wholesale_name,
  s.arrival_date, s.arrival_end_date, s.option_name, s.memo
  FROM schedules s JOIN products p ON p.id = s.product_id`;

const SQL_SCHEDULES = 'SELECT' + SCHEDULE_COLUMNS + ' ORDER BY s.id DESC';
const SQL_SCHEDULE_ONE = 'SELECT' + SCHEDULE_COLUMNS + ' WHERE s.id = ?';

/* 상품코드로 product_id 를 찾아 한 번에 등록 (상품이 없으면 0건) */
const SQL_SCHEDULE_INSERT = `
  INSERT INTO schedules (product_id, arrival_date, arrival_end_date, option_name, memo, created_at)
  SELECT id, ?, ?, ?, ?, ? FROM products WHERE seller_code = ?`;

const SQL_SCHEDULE_UPDATE = `
  UPDATE schedules SET product_id = ?, arrival_date = ?, arrival_end_date = ?, option_name = ?, memo = ? WHERE id = ?`;

const ISSUE_COLUMNS = `
  'ISS-' || i.id AS id, i.product_id,
  COALESCE(p.seller_code, i.product_code) AS seller_code,
  COALESCE(p.name, i.product_name) AS product_name,
  COALESCE(p.wholesale_name, '') AS wholesale_name,
  i.customer_name, i.invoice, i.carrier, i.content, i.memo, i.status, i.created_at,
  COALESCE((
    SELECT json_group_array(json_object('id', 'T-' || t.id, 'text', t.text, 'done', t.done))
    FROM (SELECT * FROM issue_tasks WHERE issue_id = i.id ORDER BY sort_order, id) t
  ), '[]') AS tasks
  FROM issues i LEFT JOIN products p ON p.id = i.product_id`;

const SQL_ISSUES = 'SELECT' + ISSUE_COLUMNS + ' ORDER BY i.id DESC';
const SQL_ISSUE_ONE = 'SELECT' + ISSUE_COLUMNS + ' WHERE i.id = ?';

/* 상품코드로 상품명 스냅샷까지 함께 저장 (상품이 없으면 0건) */
const SQL_ISSUE_INSERT = `
  INSERT INTO issues (product_id, product_code, product_name, customer_name, invoice, carrier, content, memo, status, created_at)
  SELECT id, seller_code, name, ?, ?, ?, ?, ?, 'open', ?
  FROM products WHERE seller_code = ?`;

const SQL_TASK_INSERT = `
  INSERT INTO issue_tasks (issue_id, text, done, sort_order)
  SELECT i.id, ?, 0, COALESCE((SELECT MAX(t.sort_order) + 1 FROM issue_tasks t WHERE t.issue_id = i.id), 0)
  FROM issues i WHERE i.id = ?`;

const SQL_TASK_TOGGLE = `
  UPDATE issue_tasks SET done = CASE done WHEN 1 THEN 0 ELSE 1 END WHERE id = ? AND issue_id = ?`;

const INVENTORY_COLUMNS = `
  'STK-' || n.id AS id, n.product_id, p.seller_code, p.name AS product_name, p.wholesale_name,
  n.option_name, n.quantity, n.updated_at
  FROM inventory n JOIN products p ON p.id = n.product_id`;

const SQL_INVENTORY = 'SELECT' + INVENTORY_COLUMNS + ' ORDER BY n.updated_at DESC, n.id DESC';

/* 재고 저장 후 해당 상품의 행만 반환 (앱이 목록 전체를 다시 받지 않도록) */
const SQL_INVENTORY_BY_PRODUCT = 'SELECT' + INVENTORY_COLUMNS + ' WHERE p.seller_code = ? ORDER BY n.id';

/* 상품코드로 product_id 를 찾아 옵션별 재고 upsert (상품이 없으면 0건) */
const SQL_INVENTORY_UPSERT = `
  INSERT INTO inventory (product_id, option_name, quantity, updated_at)
  SELECT id, ?, ?, ? FROM products WHERE seller_code = ?
  ON CONFLICT (product_id, option_name) DO UPDATE SET
    quantity = excluded.quantity,
    updated_at = excluded.updated_at`;

/* 상품코드 기준 재고 행 전체 삭제 */
const SQL_INVENTORY_DELETE = `
  DELETE FROM inventory
  WHERE product_id = (SELECT id FROM products WHERE seller_code = ?)`;

/* 반품 — 반품건 단위 (고객 · 상품 · 옵션 · 수량) */
const RETURN_COLUMNS = `
  'RET-' || r.id AS id, r.product_id, p.seller_code, p.name AS product_name, p.wholesale_name,
  r.customer_name, r.option_name, r.quantity, r.created_at
  FROM returns r JOIN products p ON p.id = r.product_id`;

const SQL_RETURNS = 'SELECT' + RETURN_COLUMNS + ' ORDER BY r.id DESC';
const SQL_RETURN_ONE = 'SELECT' + RETURN_COLUMNS + ' WHERE r.id = ?';

/* 상품코드로 product_id 를 찾아 반품 1건 등록 (상품이 없으면 0건) */
const SQL_RETURN_INSERT = `
  INSERT INTO returns (product_id, customer_name, option_name, quantity, created_at)
  SELECT id, ?, ?, ?, ? FROM products WHERE seller_code = ?`;

const SQL_RETURN_UPDATE = `
  UPDATE returns SET product_id = ?, customer_name = ?, option_name = ?, quantity = ? WHERE id = ?`;

/* 교환 — 교환건 단위 (상품 · 옵션 · 수량 · 교환 가는날 · 픽업날 · 상태 · 메모) */
const EXCHANGE_COLUMNS = `
  'EXC-' || e.id AS id, e.product_id, p.seller_code, p.name AS product_name,
  p.vendor_name, p.wholesale_name, e.option_name, e.quantity,
  e.exchange_date, e.pickup_date, e.status, e.memo
  FROM exchanges e JOIN products p ON p.id = e.product_id`;

const SQL_EXCHANGES = 'SELECT' + EXCHANGE_COLUMNS + ' ORDER BY e.id DESC';
const SQL_EXCHANGE_ONE = 'SELECT' + EXCHANGE_COLUMNS + ' WHERE e.id = ?';

/* 상품코드로 product_id 를 찾아 교환 1건 등록 (상품이 없으면 0건) */
const SQL_EXCHANGE_INSERT = `
  INSERT INTO exchanges (product_id, option_name, quantity, exchange_date, pickup_date, status, memo, created_at)
  SELECT id, ?, ?, ?, ?, ?, ?, ? FROM products WHERE seller_code = ?`;

const SQL_EXCHANGE_UPDATE = `
  UPDATE exchanges
  SET product_id = ?, option_name = ?, quantity = ?,
      exchange_date = ?, pickup_date = ?, status = ?, memo = ?
  WHERE id = ?`;

const OPTION_INSERT = 'INSERT INTO product_options (product_id, name, sort_order, vendor_name, wholesale_name, source_product_code, source_option_name, price, cost) VALUES ';
const OPTIONS_PER_STATEMENT = 11;   /* 바인딩 100개 한도 (11 × 9 = 99) */

/* ---------- 공통 유틸 ---------- */

function jsonResponse(data, status, cors) {
  const headers = Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, cors || corsHeaders());
  return new Response(JSON.stringify(data), { status: status || 200, headers });
}

function fail(message, status, cors) {
  return jsonResponse({ ok: false, error: message }, status || 400, cors);
}

async function readJson(request) {
  try {
    const raw = await request.text();
    if (!raw) return {};

    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : {};
  } catch (err) {
    return {};
  }
}

/** 한국 시간(KST) 기준 오늘 날짜 'YYYY-MM-DD' */
function kstToday() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 'SCH-12' → 12 (프리픽스 불일치 · 숫자 아님 → null) */
function numericId(value, prefix) {
  const raw = String(value == null ? '' : value).slice(prefix.length);
  return /^\d+$/.test(raw) ? Number(raw) : null;
}

/** 문자열 정리 */
function text(value) {
  return String(value == null ? '' : value).trim();
}

/** 금액 정리 (0 이상 정수) */
function amount(value) {
  const number = Math.round(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/** 옵션 목록 정리 (빈 값 · 중복 제거) */
function optionList(value) {
  const source = Array.isArray(value) ? value : [];
  const result = [];

  source.forEach((item) => {
    const name = text(item);
    if (name && !result.includes(name)) result.push(name);
  });

  return result;
}

/** 옵션 INSERT 문 목록 (11개 단위로 분할) */
function optionStatements(db, productId, optionMeta) {
  const statements = [];
  const rows = Array.isArray(optionMeta) ? optionMeta : [];

  for (let start = 0; start < rows.length; start += OPTIONS_PER_STATEMENT) {
    const chunk = rows.slice(start, start + OPTIONS_PER_STATEMENT);
    const binds = [];

    chunk.forEach((item) => binds.push(
      productId, item.name, item.sortOrder,
      item.vendorName, item.wholesaleName, item.sourceProductCode, item.sourceOptionName,
      item.price, item.cost
    ));

    statements.push(
      db.prepare(OPTION_INSERT + chunk.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')).bind(...binds)
    );
  }

  return statements;
}

/**
 * 옵션별 정보 (도매거래처 · 도매상품명 · 원본 재고 연결 · 판매가 · 원가)
 * options 순서에 맞춰 정리합니다.
 */
function optionMetaList(value, options) {
  const source = Array.isArray(value) ? value : [];
  const byName = {};

  source.forEach((item) => {
    const name = text(item && item.name);
    if (name) byName[name] = item;
  });

  return options.map((name, index) => {
    const meta = byName[name] || {};

    return {
      name: name,
      sortOrder: index,
      vendorName: text(meta.vendorName),
      wholesaleName: text(meta.wholesaleName),
      sourceProductCode: text(meta.sourceProductCode),
      sourceOptionName: text(meta.sourceOptionName),
      price: amount(meta.price),
      cost: amount(meta.cost)
    };
  });
}

/** 요청 본문 → 상품 입력값 */
function normalizeProduct(body) {
  const data = body || {};
  const options = optionList(data.options);

  return {
    sellerCode: text(data.sellerCode),
    name: text(data.name),
    thumbnail: text(data.thumbnail),
    price: amount(data.price),
    cost: amount(data.cost),
    vendorName: text(data.vendorName),
    contact: text(data.contact),
    kakao: text(data.kakao),
    wholesaleName: text(data.wholesaleName),
    productType: text(data.productType) === 'clearance' ? 'clearance' : 'normal',
    options: options,
    optionMeta: optionMetaList(data.optionMeta, options)
  };
}

/* ---------- 진입점 ---------- */

async function handleAdmin(request, env, url) {
  const cors = corsHeaders();
  const secret = (env && env.ADMIN_API_TOKEN) || '';
  const db = env && env.DB_ADMIN;

  if (!secret) return fail('Worker 에 ADMIN_API_TOKEN 시크릿이 설정되지 않았습니다.', 503, cors);
  if (request.headers.get('x-admin-token') !== secret) return fail('어드민 토큰이 올바르지 않습니다.', 401, cors);
  if (!db) return fail('Worker 에 D1 바인딩(DB_ADMIN)이 없습니다.', 503, cors);

  const parts = url.pathname.slice('/admin'.length).split('/').filter(Boolean);
  const method = request.method;
  const body = method === 'GET' || method === 'HEAD' ? {} : await readJson(request);

  try {
    return await routeAdmin(db, parts, method, body, cors);
  } catch (err) {
    return fail((err && err.message) || 'D1 처리 중 오류가 발생했습니다.', 500, cors);
  }
}

async function routeAdmin(db, parts, method, body, cors) {
  const resource = parts[0] || '';

  if (resource === 'health' && method === 'GET') {
    await db.prepare('SELECT 1 AS ok').first();
    return jsonResponse({ ok: true, database: 'connected' }, 200, cors);
  }

  /* 관리 화면 진입 시 1회 일괄 조회 — D1 왕복 1번(batch)으로 6개 목록을 모두 반환
     (이후 화면 전환은 앱의 캐시를 사용하므로 추가 요청이 없습니다) */
  if (resource === 'bootstrap' && method === 'GET') {
    const results = await db.batch([
      db.prepare(SQL_PRODUCTS),
      db.prepare(SQL_SCHEDULES),
      db.prepare(SQL_ISSUES),
      db.prepare(SQL_INVENTORY),
      db.prepare(SQL_RETURNS),
      db.prepare(SQL_EXCHANGES)
    ]);

    return jsonResponse({
      ok: true,
      products: (results[0] && results[0].results) || [],
      schedules: (results[1] && results[1].results) || [],
      issues: (results[2] && results[2].results) || [],
      inventory: (results[3] && results[3].results) || [],
      returns: (results[4] && results[4].results) || [],
      exchanges: (results[5] && results[5].results) || []
    }, 200, cors);
  }

  if (resource === 'products') return routeProducts(db, parts, method, body, cors);
  if (resource === 'schedules') return routeSchedules(db, parts, method, body, cors);
  if (resource === 'issues') return routeIssues(db, parts, method, body, cors);
  if (resource === 'inventory') return routeInventory(db, parts, method, body, cors);
  if (resource === 'returns') return routeReturns(db, parts, method, body, cors);
  if (resource === 'exchanges') return routeExchanges(db, parts, method, body, cors);

  return fail('알 수 없는 경로입니다: /admin/' + parts.join('/'), 404, cors);
}

/* ---------- 상품정보 ---------- */

async function routeProducts(db, parts, method, body, cors) {
  const code = parts[1] ? decodeURIComponent(parts[1]) : '';

  if (method === 'GET' && !code) {
    const rows = await db.prepare(SQL_PRODUCTS).all();
    return jsonResponse({ ok: true, rows: rows.results || [] }, 200, cors);
  }

  if (method === 'POST' && !code) {
    const input = normalizeProduct(body);
    if (!input.sellerCode) return fail('판매자 상품코드를 입력하세요.', 400, cors);
    if (!input.name) return fail('상품명을 입력하세요.', 400, cors);

    const today = kstToday();
    let created;

    /* 중복 검사용 SELECT 를 따로 실행하지 않고, UNIQUE 제약 오류를 그대로 안내합니다 (D1 왕복 1회 절약) */
    try {
      created = await db.prepare(SQL_PRODUCT_INSERT).bind(
        input.sellerCode, input.name, input.thumbnail, input.price, input.cost,
        input.vendorName, input.contact, input.kakao, input.wholesaleName, input.productType, today, today
      ).run();
    } catch (err) {
      if (/UNIQUE|constraint/i.test((err && err.message) || '')) {
        return fail('이미 사용 중인 판매자 상품코드입니다.', 409, cors);
      }

      throw err;
    }

    const id = created.meta.last_row_id;
    const options = optionStatements(db, id, input.optionMeta);
    if (options.length) await db.batch(options);

    const row = await db.prepare(SQL_PRODUCT_ONE).bind(id).first();
    return jsonResponse({ ok: true, row: row }, 201, cors);
  }

  if (method === 'PUT' && code) {
    const target = await db.prepare('SELECT id FROM products WHERE seller_code = ?').bind(code).first();
    if (!target) return fail('수정할 상품을 찾을 수 없습니다.', 404, cors);

    const input = normalizeProduct(body);
    if (!input.sellerCode) return fail('판매자 상품코드를 입력하세요.', 400, cors);
    if (!input.name) return fail('상품명을 입력하세요.', 400, cors);

    if (input.sellerCode !== code) {
      const dup = await db.prepare('SELECT id FROM products WHERE seller_code = ?').bind(input.sellerCode).first();
      if (dup) return fail('이미 사용 중인 판매자 상품코드입니다.', 409, cors);
    }

    const statements = [
      db.prepare(SQL_PRODUCT_UPDATE).bind(
        input.sellerCode, input.name, input.thumbnail, input.price, input.cost,
        input.vendorName, input.contact, input.kakao, input.wholesaleName, input.productType,
        kstToday(), target.id
      ),
      db.prepare('DELETE FROM product_options WHERE product_id = ?').bind(target.id)
    ];

    optionStatements(db, target.id, input.optionMeta).forEach((statement) => statements.push(statement));

    /* 옵션 목록에서 빠진 옵션의 재고 행 정리 */
    if (input.options.length) {
      const placeholders = input.options.map(() => '?').join(', ');
      statements.push(
        db.prepare("DELETE FROM inventory WHERE product_id = ? AND option_name <> '' AND option_name NOT IN (" + placeholders + ')')
          .bind(target.id, ...input.options)
      );
    } else {
      statements.push(db.prepare("DELETE FROM inventory WHERE product_id = ? AND option_name <> ''").bind(target.id));
    }

    await db.batch(statements);

    const row = await db.prepare(SQL_PRODUCT_ONE).bind(target.id).first();
    return jsonResponse({ ok: true, row: row }, 200, cors);
  }

  if (method === 'DELETE' && code) {
    const target = await db.prepare('SELECT id FROM products WHERE seller_code = ?').bind(code).first();
    if (!target) return fail('삭제할 상품을 찾을 수 없습니다.', 404, cors);

    /* 이슈는 이력 보존(product_id NULL + 상품명 스냅샷) · 일정/옵션/재고는 함께 삭제
       (반품 · 교환은 외래키 ON DELETE CASCADE 로 함께 삭제됩니다) */
    await db.batch([
      db.prepare('UPDATE issues SET product_id = NULL WHERE product_id = ?').bind(target.id),
      db.prepare('DELETE FROM inventory WHERE product_id = ?').bind(target.id),
      db.prepare('DELETE FROM schedules WHERE product_id = ?').bind(target.id),
      db.prepare('DELETE FROM product_options WHERE product_id = ?').bind(target.id),
      db.prepare('DELETE FROM products WHERE id = ?').bind(target.id)
    ]);

    return jsonResponse({ ok: true }, 200, cors);
  }

  return fail('지원하지 않는 요청입니다.', 405, cors);
}

/* ---------- 상품별 일정 ---------- */

async function routeSchedules(db, parts, method, body, cors) {
  const rawId = parts[1] ? decodeURIComponent(parts[1]) : '';

  if (method === 'GET' && !rawId) {
    const rows = await db.prepare(SQL_SCHEDULES).all();
    return jsonResponse({ ok: true, rows: rows.results || [] }, 200, cors);
  }

  if (method === 'POST' && !rawId) {
    const productCode = text(body.productCode);
    const arrivalDate = text(body.arrivalDate);
    const arrivalEndDate = text(body.arrivalEndDate);

    if (!productCode) return fail('상품을 선택하세요.', 400, cors);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(arrivalDate)) return fail('입고일을 선택하세요.', 400, cors);
    if (arrivalEndDate && !/^\d{4}-\d{2}-\d{2}$/.test(arrivalEndDate)) return fail('입고 종료일이 올바르지 않습니다.', 400, cors);

    const created = await db.prepare(SQL_SCHEDULE_INSERT)
      .bind(arrivalDate, arrivalEndDate, text(body.optionName), text(body.memo), kstToday(), productCode).run();

    if (!created.meta.changes) return fail('상품을 찾을 수 없습니다. [상품정보]에서 먼저 등록하세요.', 404, cors);

    const row = await db.prepare(SQL_SCHEDULE_ONE).bind(created.meta.last_row_id).first();
    return jsonResponse({ ok: true, row: row }, 201, cors);
  }

  const id = numericId(rawId, 'SCH-');
  if (!id) return fail('일정 id가 올바르지 않습니다.', 400, cors);

  if (method === 'PUT') {
    const productCode = text(body.productCode);
    const arrivalDate = text(body.arrivalDate);
    const arrivalEndDate = text(body.arrivalEndDate);

    if (!productCode) return fail('상품을 선택하세요.', 400, cors);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(arrivalDate)) return fail('입고일을 선택하세요.', 400, cors);
    if (arrivalEndDate && !/^\d{4}-\d{2}-\d{2}$/.test(arrivalEndDate)) return fail('입고 종료일이 올바르지 않습니다.', 400, cors);

    const product = await db.prepare('SELECT id FROM products WHERE seller_code = ?').bind(productCode).first();
    if (!product) return fail('상품을 찾을 수 없습니다. [상품정보]에서 먼저 등록하세요.', 404, cors);

    const updated = await db.prepare(SQL_SCHEDULE_UPDATE)
      .bind(product.id, arrivalDate, arrivalEndDate, text(body.optionName), text(body.memo), id).run();

    if (!updated.meta.changes) return fail('수정할 일정을 찾을 수 없습니다.', 404, cors);

    const row = await db.prepare(SQL_SCHEDULE_ONE).bind(id).first();
    return jsonResponse({ ok: true, row: row }, 200, cors);
  }

  if (method === 'DELETE') {
    const deleted = await db.prepare('DELETE FROM schedules WHERE id = ?').bind(id).run();
    if (!deleted.meta.changes) return fail('삭제할 일정을 찾을 수 없습니다.', 404, cors);

    return jsonResponse({ ok: true }, 200, cors);
  }

  return fail('지원하지 않는 요청입니다.', 405, cors);
}

/* ---------- 상품별 이슈 ---------- */

const ISSUE_STATUS = ['open', 'progress', 'done'];

async function routeIssues(db, parts, method, body, cors) {
  const rawId = parts[1] ? decodeURIComponent(parts[1]) : '';

  if (method === 'GET' && !rawId) {
    const rows = await db.prepare(SQL_ISSUES).all();
    return jsonResponse({ ok: true, rows: rows.results || [] }, 200, cors);
  }

  if (method === 'POST' && !rawId) {
    const productCode = text(body.productCode);
    const content = text(body.content);

    if (!productCode) return fail('상품을 선택하세요.', 400, cors);
    if (!content) return fail('이슈 내용을 입력하세요.', 400, cors);

    const created = await db.prepare(SQL_ISSUE_INSERT).bind(
      text(body.customerName), text(body.invoice), text(body.carrier),
      content, text(body.memo), kstToday(), productCode
    ).run();

    if (!created.meta.changes) return fail('상품을 찾을 수 없습니다. [상품정보]에서 먼저 등록하세요.', 404, cors);

    const id = created.meta.last_row_id;
    const tasks = Array.isArray(body.tasks) ? body.tasks : [];

    if (tasks.length) {
      const statements = tasks
        .map((task) => text(task && task.text))
        .filter(Boolean)
        .map((item) => db.prepare(SQL_TASK_INSERT).bind(item, id));

      if (statements.length) await db.batch(statements);
    }

    const row = await db.prepare(SQL_ISSUE_ONE).bind(id).first();
    return jsonResponse({ ok: true, row: row }, 201, cors);
  }

  const id = numericId(rawId, 'ISS-');
  if (!id) return fail('이슈 id가 올바르지 않습니다.', 400, cors);

  /* 이슈 추가 처리 사항 */
  const taskId = parts[2] === 'tasks' && parts[3] ? numericId(decodeURIComponent(parts[3]), 'T-') : null;

  if (parts[2] === 'tasks') {
    if (method === 'POST' && !parts[3]) {
      const value = text(body.text);
      if (!value) return fail('추가할 내용을 입력하세요.', 400, cors);

      const created = await db.prepare(SQL_TASK_INSERT).bind(value, id).run();
      if (!created.meta.changes) return fail('이슈를 찾을 수 없습니다.', 404, cors);

      /* 갱신된 이슈 행을 함께 반환 → 앱이 목록을 다시 받지 않고 화면만 갱신 */
      const row = await db.prepare(SQL_ISSUE_ONE).bind(id).first();
      return jsonResponse({ ok: true, row: row }, 201, cors);
    }

    if (method === 'PUT' && taskId) {
      const toggled = await db.prepare(SQL_TASK_TOGGLE).bind(taskId, id).run();
      if (!toggled.meta.changes) return fail('처리 항목을 찾을 수 없습니다.', 404, cors);

      const row = await db.prepare(SQL_ISSUE_ONE).bind(id).first();
      return jsonResponse({ ok: true, row: row }, 200, cors);
    }

    return fail('지원하지 않는 요청입니다.', 405, cors);
  }

  /* 이슈 상태 · 메모 부분 수정 */
  if (method === 'PUT') {
    const sets = [];
    const binds = [];

    if (body.status !== undefined) {
      const status = text(body.status);
      if (ISSUE_STATUS.indexOf(status) === -1) return fail('이슈 상태 값이 올바르지 않습니다.', 400, cors);

      sets.push('status = ?');
      binds.push(status);
    }

    if (body.memo !== undefined) {
      sets.push('memo = ?');
      binds.push(text(body.memo));
    }

    if (!sets.length) return fail('변경할 내용이 없습니다.', 400, cors);

    binds.push(id);

    const updated = await db.prepare('UPDATE issues SET ' + sets.join(', ') + ' WHERE id = ?').bind(...binds).run();
    if (!updated.meta.changes) return fail('이슈를 찾을 수 없습니다.', 404, cors);

    const row = await db.prepare(SQL_ISSUE_ONE).bind(id).first();
    return jsonResponse({ ok: true, row: row }, 200, cors);
  }

  return fail('지원하지 않는 요청입니다.', 405, cors);
}

/* ---------- 재고 ---------- */

async function routeInventory(db, parts, method, body, cors) {
  if (method === 'GET' && !parts[1]) {
    const rows = await db.prepare(SQL_INVENTORY).all();
    return jsonResponse({ ok: true, rows: rows.results || [] }, 200, cors);
  }

  if (method === 'POST' && !parts[1]) {
    const productCode = text(body.productCode);
    const entries = Array.isArray(body.entries) ? body.entries : [];

    if (!productCode) return fail('상품을 선택하세요.', 400, cors);
    if (!entries.length) return fail('재고 수량을 입력하세요.', 400, cors);

    const today = kstToday();
    const statements = entries.map((entry) => db.prepare(SQL_INVENTORY_UPSERT).bind(
      text(entry && entry.option),
      Math.max(0, Math.floor(Number(entry && entry.quantity) || 0)),
      today,
      productCode
    ));

    const results = await db.batch(statements);
    const touched = results.reduce((sum, result) => sum + ((result.meta && result.meta.changes) || 0), 0);

    if (!touched) return fail('상품을 찾을 수 없습니다. [상품정보]에서 먼저 등록하세요.', 404, cors);

    /* 해당 상품의 재고 행을 함께 반환 → 앱이 목록을 다시 받지 않고 화면만 갱신 */
    const rows = await db.prepare(SQL_INVENTORY_BY_PRODUCT).bind(productCode).all();
    return jsonResponse({ ok: true, rows: rows.results || [] }, 200, cors);
  }

  /* 재고 삭제 — 해당 상품(상품코드)의 일반 재고 행 전체 삭제 */
  if (method === 'DELETE' && parts[1]) {
    const productCode = decodeURIComponent(parts[1]);
    const deleted = await db.prepare(SQL_INVENTORY_DELETE).bind(productCode).run();

    if (!deleted.meta.changes) return fail('삭제할 재고를 찾을 수 없습니다.', 404, cors);

    return jsonResponse({ ok: true }, 200, cors);
  }

  return fail('지원하지 않는 요청입니다.', 405, cors);
}

/* ---------- 반품 ---------- */

async function routeReturns(db, parts, method, body, cors) {
  if (method === 'GET' && !parts[1]) {
    const rows = await db.prepare(SQL_RETURNS).all();
    return jsonResponse({ ok: true, rows: rows.results || [] }, 200, cors);
  }

  if (method === 'POST' && !parts[1]) {
    const productCode = text(body.productCode);
    const customerName = text(body.customerName);
    const quantity = Math.max(0, Math.floor(Number(body.quantity) || 0));

    if (!productCode) return fail('상품을 선택하세요.', 400, cors);
    if (!customerName) return fail('고객명을 입력하세요.', 400, cors);
    if (!quantity) return fail('반품 수량을 입력하세요.', 400, cors);

    /* 상품코드로 product_id 를 찾아 반품 1건 등록 (상품이 없으면 0건) */
    const created = await db.prepare(SQL_RETURN_INSERT).bind(
      customerName, text(body.option), quantity, kstToday(), productCode
    ).run();

    if (!created.meta.changes) return fail('상품을 찾을 수 없습니다. [상품정보]에서 먼저 등록하세요.', 404, cors);

    const row = await db.prepare(SQL_RETURN_ONE).bind(created.meta.last_row_id).first();
    return jsonResponse({ ok: true, row: row }, 201, cors);
  }

  const id = numericId(decodeURIComponent(parts[1] || ''), 'RET-');
  if (!id) return fail('반품 id가 올바르지 않습니다.', 400, cors);

  if (method === 'PUT') {
    const productCode = text(body.productCode);
    const customerName = text(body.customerName);
    const quantity = Math.max(0, Math.floor(Number(body.quantity) || 0));

    if (!productCode) return fail('상품을 선택하세요.', 400, cors);
    if (!customerName) return fail('고객명을 입력하세요.', 400, cors);
    if (!quantity) return fail('반품 수량을 입력하세요.', 400, cors);

    const product = await db.prepare('SELECT id FROM products WHERE seller_code = ?').bind(productCode).first();
    if (!product) return fail('상품을 찾을 수 없습니다. [상품정보]에서 먼저 등록하세요.', 404, cors);

    const updated = await db.prepare(SQL_RETURN_UPDATE)
      .bind(product.id, customerName, text(body.option), quantity, id).run();

    if (!updated.meta.changes) return fail('수정할 반품을 찾을 수 없습니다.', 404, cors);

    const row = await db.prepare(SQL_RETURN_ONE).bind(id).first();
    return jsonResponse({ ok: true, row: row }, 200, cors);
  }

  if (method === 'DELETE') {
    const deleted = await db.prepare('DELETE FROM returns WHERE id = ?').bind(id).run();
    if (!deleted.meta.changes) return fail('삭제할 반품을 찾을 수 없습니다.', 404, cors);

    return jsonResponse({ ok: true }, 200, cors);
  }

  return fail('지원하지 않는 요청입니다.', 405, cors);
}

/* ---------- 교환 ---------- */

const EXCHANGE_STATUS = ['received', 'waiting', 'done'];

/** 교환 입력값 정리 (상태값이 이상하면 '접수'로 저장) */
function normalizeExchange(body) {
  const status = text(body.status);

  return {
    productCode: text(body.productCode),
    option: text(body.option),
    quantity: Math.max(0, Math.floor(Number(body.quantity) || 0)),
    exchangeDate: text(body.exchangeDate),
    pickupDate: text(body.pickupDate),
    status: EXCHANGE_STATUS.indexOf(status) !== -1 ? status : 'received',
    memo: text(body.memo)
  };
}

/** 교환 입력값 검증 (문제가 있으면 한국어 메시지, 없으면 '') */
function validateExchange(input) {
  if (!input.productCode) return '상품을 선택하세요.';
  if (!input.quantity) return '교환 수량을 입력하세요.';
  if (input.status === 'waiting' && !input.exchangeDate) return '교환대기중은 교환 가는날을 선택해야 합니다.';

  return '';
}

async function routeExchanges(db, parts, method, body, cors) {
  if (method === 'GET' && !parts[1]) {
    const rows = await db.prepare(SQL_EXCHANGES).all();
    return jsonResponse({ ok: true, rows: rows.results || [] }, 200, cors);
  }

  if (method === 'POST' && !parts[1]) {
    const input = normalizeExchange(body);
    const problem = validateExchange(input);

    if (problem) return fail(problem, 400, cors);

    /* 상품코드로 product_id 를 찾아 교환 1건 등록 (상품이 없으면 0건) */
    const created = await db.prepare(SQL_EXCHANGE_INSERT).bind(
      input.option, input.quantity, input.exchangeDate, input.pickupDate,
      input.status, input.memo, kstToday(), input.productCode
    ).run();

    if (!created.meta.changes) return fail('상품을 찾을 수 없습니다. [상품정보]에서 먼저 등록하세요.', 404, cors);

    const row = await db.prepare(SQL_EXCHANGE_ONE).bind(created.meta.last_row_id).first();
    return jsonResponse({ ok: true, row: row }, 201, cors);
  }

  const id = numericId(decodeURIComponent(parts[1] || ''), 'EXC-');
  if (!id) return fail('교환 id가 올바르지 않습니다.', 400, cors);

  if (method === 'PUT') {
    const input = normalizeExchange(body);
    const problem = validateExchange(input);

    if (problem) return fail(problem, 400, cors);

    const product = await db.prepare('SELECT id FROM products WHERE seller_code = ?').bind(input.productCode).first();
    if (!product) return fail('상품을 찾을 수 없습니다. [상품정보]에서 먼저 등록하세요.', 404, cors);

    const updated = await db.prepare(SQL_EXCHANGE_UPDATE).bind(
      product.id, input.option, input.quantity, input.exchangeDate, input.pickupDate,
      input.status, input.memo, id
    ).run();

    if (!updated.meta.changes) return fail('수정할 교환건을 찾을 수 없습니다.', 404, cors);

    const row = await db.prepare(SQL_EXCHANGE_ONE).bind(id).first();
    return jsonResponse({ ok: true, row: row }, 200, cors);
  }

  if (method === 'DELETE') {
    const deleted = await db.prepare('DELETE FROM exchanges WHERE id = ?').bind(id).run();
    if (!deleted.meta.changes) return fail('삭제할 교환건을 찾을 수 없습니다.', 404, cors);

    return jsonResponse({ ok: true }, 200, cors);
  }

  return fail('지원하지 않는 요청입니다.', 405, cors);
}






