/* ============================================================
   러비니 어드민 — 정산: 엑셀 열 매핑 · 비용 상수
   - 전체주문내역 엑셀  (B 상품주문번호 · C 주문번호 · D 상품번호 · E 상품명)
   - 정산세부내역 엑셀  (H 상품 주문 번호 · I 결제 금액 · J 배송비 · K 결제 수수료
                        · L 프로모션 지원금 · M 플랫폼 수수료 · N 정산금)
   열 번호는 1부터 시작하는 1-based 값입니다 (SheetJS 배열 인덱스 = 값 - 1).
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  window.LuviniAdmin.SettlementColumns = {
    /* ---------- 전체주문내역 ---------- */
    /* 첫 번째 시트 사용 (0-based 인덱스 0) */
    ORDER_SHEET_INDEX: 0,
    /* 1행은 헤더 → 데이터는 2행부터 (0-based 인덱스 1) */
    ORDER_DATA_START_ROW: 1,
    /* 전체주문내역 열 (1-based) */
    ORDER: {
      PRODUCT_ORDER_NO: 2,   /* B 상품주문번호 */
      ORDER_NO: 3,           /* C 주문번호 */
      PRODUCT_NO: 4,         /* D 상품번호 */
      PRODUCT_NAME: 5        /* E 상품명 */
    },

    /* ---------- 정산세부내역 ---------- */
    SETTLEMENT_SHEET_INDEX: 0,
    SETTLEMENT_DATA_START_ROW: 1,
    /* 정산세부내역 열 (1-based) */
    SETTLEMENT: {
      PRODUCT_ORDER_NO: 8,   /* H 상품 주문 번호 */
      PAYMENT_AMOUNT: 9,     /* I 결제 금액 */
      SHIPPING_FEE: 10,      /* J 배송비 */
      PAYMENT_FEE: 11,       /* K 결제 수수료 */
      PROMOTION: 12,         /* L 프로모션 지원금 */
      PLATFORM_FEE: 13,      /* M 플랫폼 수수료 */
      SETTLEMENT_AMOUNT: 14  /* N 정산금 */
    },

    /* ---------- 비용 상수 ---------- */
    FULFILLMENT_BASE: 5060,    /* 풀필먼트 비용 (주문당) */
    FULFILLMENT_EXTRA: 550,    /* 합배송 추가 상품 1건당 */
    COST_VAT_RATE: 0.1,        /* 원가의 10% */

    /* ---------- 반품 판정 (I 결제금액 · K 결제수수료 · L 프로모션 지원금 · M 플랫폼 수수료 = 0) ---------- */
    RETURN: {
      PAYMENT_AMOUNT: 0,
      PAYMENT_FEE: 0,
      PROMOTION: 0,
      PLATFORM_FEE: 0
    }
  };
})();
