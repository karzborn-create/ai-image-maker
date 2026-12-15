-- ============================================================
--  러비니 어드민 — Cloudflare D1 스키마
--  적용 방법: Cloudflare 대시보드 → Workers & Pages → D1 →
--            (내 데이터베이스) → Console 탭에 이 파일 전체를 붙여넣고 실행
--  이미 적용한 뒤 다시 실행해도 안전합니다 (IF NOT EXISTS).
-- ============================================================

-- ---------- ① 상품 ----------
CREATE TABLE IF NOT EXISTS products (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  seller_code    TEXT    NOT NULL UNIQUE,          -- 판매자 상품코드 (중복 불가)
  name           TEXT    NOT NULL,
  thumbnail      TEXT    NOT NULL DEFAULT '',
  price          INTEGER NOT NULL DEFAULT 0,       -- 판매가 (원)
  cost           INTEGER NOT NULL DEFAULT 0,       -- 원가 (원)
  vendor_name    TEXT    NOT NULL DEFAULT '',      -- 거래처명
  contact        TEXT    NOT NULL DEFAULT '',
  kakao          TEXT    NOT NULL DEFAULT '',
  wholesale_name TEXT    NOT NULL DEFAULT '',      -- 도매상품명
  product_type   TEXT    NOT NULL DEFAULT 'normal', -- normal | clearance(재고정리)
  created_at     TEXT    NOT NULL DEFAULT '',
  updated_at     TEXT    NOT NULL DEFAULT ''
);

-- ---------- ② 상품 옵션 (재고의 기준 · 옵션별 도매정보 · 원본 재고 연결) ----------
CREATE TABLE IF NOT EXISTS product_options (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id          INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name                TEXT    NOT NULL,
  sort_order          INTEGER NOT NULL DEFAULT 0,
  vendor_name         TEXT    NOT NULL DEFAULT '',  -- 옵션별 도매거래처
  wholesale_name      TEXT    NOT NULL DEFAULT '',  -- 옵션별 도매상품명
  source_product_code TEXT    NOT NULL DEFAULT '',  -- 재고정리: 원본 상품코드
  source_option_name  TEXT    NOT NULL DEFAULT '',  -- 재고정리: 원본 옵션명
  price               INTEGER NOT NULL DEFAULT 0,   -- 옵션별 판매가 (원)
  cost                INTEGER NOT NULL DEFAULT 0,   -- 옵션별 원가 (원)
  UNIQUE (product_id, name)
);

-- ---------- ③ 상품별 일정 (입고 일정) ----------
CREATE TABLE IF NOT EXISTS schedules (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id   INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  arrival_date TEXT    NOT NULL,                   -- 'YYYY-MM-DD'
  arrival_end_date TEXT NOT NULL DEFAULT '',       -- 입고 종료일 ('' = 하루)
  option_name  TEXT    NOT NULL DEFAULT '',        -- 옵션명 ('' = 전체 옵션)
  memo         TEXT    NOT NULL DEFAULT '',
  created_at   TEXT    NOT NULL DEFAULT ''
);

-- 이미 예전 버전으로 표를 만든 DB 는 아래 문장을 1회 실행하세요.
-- ALTER TABLE schedules ADD COLUMN option_name TEXT NOT NULL DEFAULT '';
-- ALTER TABLE schedules ADD COLUMN arrival_end_date TEXT NOT NULL DEFAULT '';

-- ---------- ④ 상품별 이슈 ----------
-- 상품 삭제 시 이력은 남기기 위해 product_id 는 NULL 이 되고,
-- product_code / product_name 스냅샷으로 화면 표시를 유지합니다.
CREATE TABLE IF NOT EXISTS issues (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id    INTEGER REFERENCES products(id) ON DELETE SET NULL,
  product_code  TEXT    NOT NULL DEFAULT '',
  product_name  TEXT    NOT NULL DEFAULT '',
  customer_name TEXT    NOT NULL DEFAULT '',
  invoice       TEXT    NOT NULL DEFAULT '',
  carrier       TEXT    NOT NULL DEFAULT '',
  content       TEXT    NOT NULL DEFAULT '',
  memo          TEXT    NOT NULL DEFAULT '',
  status        TEXT    NOT NULL DEFAULT 'open',   -- open | progress | done
  created_at    TEXT    NOT NULL DEFAULT ''
);

-- ---------- ⑤ 이슈 추가 처리 사항 ----------
CREATE TABLE IF NOT EXISTS issue_tasks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  issue_id   INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  text       TEXT    NOT NULL,
  done       INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- ---------- ⑥ 재고 (상품 + 옵션명) ----------
-- option_name = '' 은 "옵션 없는 상품"의 재고를 뜻합니다.
CREATE TABLE IF NOT EXISTS inventory (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id  INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  option_name TEXT    NOT NULL DEFAULT '',
  quantity    INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT    NOT NULL DEFAULT '',
  UNIQUE (product_id, option_name)
);

-- ---------- ⑦ 반품 (반품건 단위 — 고객 · 상품 · 옵션 · 수량) ----------
-- 한 건(row)이 "어떤 고객이 어떤 상품 / 옵션을 몇 개 반품했는지"를 뜻합니다.
CREATE TABLE IF NOT EXISTS returns (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id    INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  customer_name TEXT    NOT NULL DEFAULT '',
  option_name   TEXT    NOT NULL DEFAULT '',
  quantity      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT    NOT NULL DEFAULT ''
);

-- ---------- ⑧ 교환 (교환건 단위 — 상품 · 옵션 · 수량 · 교환 가는날 · 픽업날 · 상태 · 메모) ----------
-- 한 건(row)이 "어떤 상품 / 옵션을 몇 개, 언제 교환 가고 언제 픽업하는지"를 뜻합니다.
CREATE TABLE IF NOT EXISTS exchanges (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id    INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  option_name   TEXT    NOT NULL DEFAULT '',
  quantity      INTEGER NOT NULL DEFAULT 0,
  exchange_date TEXT    NOT NULL DEFAULT '',            -- 교환 가는날 'YYYY-MM-DD'
  pickup_date   TEXT    NOT NULL DEFAULT '',            -- 교환 픽업날 'YYYY-MM-DD'
  status        TEXT    NOT NULL DEFAULT 'received',    -- received | waiting | done
  memo          TEXT    NOT NULL DEFAULT '',
  created_at    TEXT    NOT NULL DEFAULT ''
);

-- ---------- 인덱스 ----------
CREATE INDEX IF NOT EXISTS idx_options_product   ON product_options(product_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_schedules_product ON schedules(product_id, arrival_date);
CREATE INDEX IF NOT EXISTS idx_issues_status     ON issues(status);
CREATE INDEX IF NOT EXISTS idx_tasks_issue       ON issue_tasks(issue_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_inventory_product ON inventory(product_id);
CREATE INDEX IF NOT EXISTS idx_returns_product   ON returns(product_id);
CREATE INDEX IF NOT EXISTS idx_exchanges_product ON exchanges(product_id);
