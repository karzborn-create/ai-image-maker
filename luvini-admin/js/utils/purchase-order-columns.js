/* ============================================================
   러비니 어드민 — 발주서 생성: 엑셀 열 매핑 상수
   - 에이블리 주문 내역 엑셀 (두 번째 시트)
   - 거래처 발주서 엑셀 (세 번째 시트)
   열 번호는 1부터 시작하는 1-based 값입니다 (SheetJS 배열 인덱스 = 값 - 1).
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  window.LuviniAdmin.PurchaseOrderColumns = {
    /* ---------- 에이블리 주문 내역 ---------- */
    /* 항상 두 번째 시트를 사용 (0-based 인덱스 1) */
    ABLEY_SHEET_INDEX: 1,
    /* 1행은 헤더 → 데이터는 2행부터 (0-based 인덱스 1) */
    ABLEY_DATA_START_ROW: 1,
    /* 에이블리 열 (1-based) */
    ABLEY: {
      PAYMENT_DATE: 1,    /* A 결제일 */
      ORDER_NO: 3,        /* C 주문번호 */
      PRODUCT_NAME: 7,    /* G 상품명 */
      OPTION: 9,          /* I 옵션정보 (예: 브라운/FREE) */
      QUANTITY: 10,       /* J 수량 */
      RECEIVER_NAME: 14,  /* N 수취인명 */
      RECEIVER_PHONE: 15, /* O 수취인 연락처 */
      ADDRESS: 17,        /* Q 배송지 주소 */
      MEMO: 18            /* R 배송 메모 */
    },

    /* ---------- 거래처 발주서 ---------- */
    /* 세 번째 시트 [발송대행(풀필먼트)주문서] (시트명으로 탐색, 없으면 인덱스 2) */
    ORDER_SHEET_NAME: '발송대행(풀필먼트)주문서',
    ORDER_SHEET_INDEX: 2,
    /* 1행 안내 / 2행 헤더 → 데이터는 3행부터 (실제 엑셀 행 번호) */
    ORDER_DATA_START_ROW: 3,
    /* 발주서 열 (엑셀 열 문자) */
    ORDER: {
      SENDER_NAME: 'A',     /* 송화인명 (고정) */
      SENDER_PHONE: 'B',    /* 송화인전번 (고정) */
      RECEIVER_NAME: 'C',   /* 수취인명 */
      ADDRESS: 'D',         /* 배송지 주소 */
      PRODUCT_SPEC: 'E',    /* 쇼핑몰상품명/컬러/사이즈/수량 */
      VENDOR_NAME: 'F',     /* 도매거래처명 (자동 매치) */
      WHOLESALE_NAME: 'G',  /* 도매상품명 (자동 매치) */
      RECEIVER_PHONE: 'H',  /* 수취인 연락처 */
      MEMO: 'I',            /* 배송메세지 */
      DELIVER_NOTE: 'J',    /* 거래처에 전달 할 내용 */
      QUANTITY: 'K',        /* 수량 */
      SENDER_ADDRESS: 'L',  /* 보내는 사람 주소 (고정) */
      SENDER_ZIP: 'M'       /* 보내는 사람 우편번호 (고정) */
    },
    /* 발주서 기록 열 순서 (A → M) */
    ORDER_COLUMN_ORDER: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M']
  };
})();
