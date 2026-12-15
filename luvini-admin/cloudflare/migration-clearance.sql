ALTER TABLE products ADD COLUMN product_type TEXT NOT NULL DEFAULT 'normal';
ALTER TABLE product_options ADD COLUMN vendor_name TEXT NOT NULL DEFAULT '';
ALTER TABLE product_options ADD COLUMN wholesale_name TEXT NOT NULL DEFAULT '';
ALTER TABLE product_options ADD COLUMN source_product_code TEXT NOT NULL DEFAULT '';
ALTER TABLE product_options ADD COLUMN source_option_name TEXT NOT NULL DEFAULT '';
ALTER TABLE product_options ADD COLUMN price INTEGER NOT NULL DEFAULT 0;
ALTER TABLE product_options ADD COLUMN cost INTEGER NOT NULL DEFAULT 0;

-- ============================================================
--  러비니 어드민 — 재고정리 상품 마이그레이션
--  재고정리 상품: 옵션별 도매정보 · 판매가/원가 · 원본 재고 연결
--
--  실행 대상: 이미 schema.sql 로 DB 를 만든 뒤 사용 중인 경우 (1회)
--  실행 방법: Cloudflare 대시보드 → D1 → (내 데이터베이스) → Console 탭에서
--             위 ALTER 문을 한 줄씩 붙여넣고 Execute (권장)
--             또는 이 파일 전체를 붙여넣고 한 번에 Execute
--
--  새로 만드는 DB 는 schema.sql 에 이미 컬럼이 포함되어 있으므로
--  이 파일을 실행할 필요가 없습니다.
--  이미 반영된 컬럼은 "duplicate column name" 오류가 나며,
--  그 경우 이미 적용된 것이므로 다음 문으로 넘어가면 됩니다.
-- ============================================================
