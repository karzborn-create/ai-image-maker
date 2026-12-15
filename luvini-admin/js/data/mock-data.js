/* ============================================================
   러비니 어드민 — UI 확인용 mock 데이터
   실제 데이터(Cloudflare D1) 연동 시 이 파일 대신 API 응답을 사용합니다.
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  /* 오늘 기준 날짜 키 ('YYYY-MM-DD') — mock 교환 데이터의 날짜 예시용 */
  function dateKey(offset) {
    const date = new Date();
    date.setDate(date.getDate() + (offset || 0));

    const pad = function (value) { return String(value).padStart(2, '0'); };

    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }

  function todayKey() {
    return dateKey(0);
  }

  window.LuviniAdmin.mock = {
    /* ---------- 상품정보 ---------- */
    productInfo: {
      rows: [
        /* 재고정리 상품 — 옵션마다 도매상품명 · 도매거래처가 다르고, 원본 상품·옵션의 재고를 참조합니다.
           (옵션명은 에이블리에 올릴 옵션명과 동일하게 "코드-색상" 형태로 등록) */
        {
          thumbnail: '', sellerCode: 'LV-2001', name: '재고정리 특가 세일!',
          options: ['A001-화이트', 'A001-블랙', 'B003-아이보리', 'B003-차콜'],
          optionMeta: [
            { name: 'A001-화이트', vendorName: '동대문 A도매', wholesaleName: '코튼 반팔 20수', sourceProductCode: 'LV-1001', sourceOptionName: '화이트', price: 9900, cost: 4500 },
            { name: 'A001-블랙', vendorName: '동대문 A도매', wholesaleName: '코튼 반팔 20수', sourceProductCode: 'LV-1001', sourceOptionName: '블랙', price: 9900, cost: 4500 },
            { name: 'B003-아이보리', vendorName: '동대문 C섬유', wholesaleName: '크롭 라운드 니트', sourceProductCode: 'LV-1003', sourceOptionName: '아이보리', price: 12900, cost: 7000 },
            { name: 'B003-차콜', vendorName: '동대문 C섬유', wholesaleName: '크롭 라운드 니트', sourceProductCode: 'LV-1003', sourceOptionName: '차콜', price: 14900, cost: 8000 }
          ],
          productType: 'clearance',
          price: 11900, cost: 6000, vendorName: '', contact: '', kakao: '', wholesaleName: ''
        },
        { thumbnail: '', sellerCode: 'LV-1001', name: '베이직 코튼 반팔 티셔츠', options: ['화이트', '블랙'], price: 19900, cost: 9000, vendorName: '동대문 A도매', contact: '010-2345-6789', kakao: 'luvini_a', wholesaleName: '코튼 반팔 20수' },
        { thumbnail: '', sellerCode: 'LV-1002', name: '와이드 린넨 슬랙스', options: ['베이지', '블랙', '네이비'], price: 42900, cost: 21000, vendorName: '동대문 B상사', contact: '010-3456-7890', kakao: 'luvini_b', wholesaleName: '린넨 와이드 팬츠' },
        { thumbnail: '', sellerCode: 'LV-1003', name: '오버핏 크롭 니트', options: ['차콜', '아이보리', '그레이'], price: 39900, cost: 24000, vendorName: '동대문 C섬유', contact: '010-4567-8901', kakao: 'luvini_c', wholesaleName: '크롭 라운드 니트' },
        { thumbnail: '', sellerCode: 'LV-1004', name: '소프트 플리스 후드 집업', options: ['그레이', '블랙'], price: 68900, cost: 38000, vendorName: '동대문 A도매', contact: '010-2345-6789', kakao: 'luvini_a', wholesaleName: '기모 후드 집업' },
        { thumbnail: '', sellerCode: 'LV-1005', name: '에어리 셔츠 블라우스', options: [], price: 35900, cost: 26000, vendorName: '동대문 D무역', contact: '010-5678-9012', kakao: 'luvini_d', wholesaleName: '셔츠 블라우스' }
      ]
    },

    /* ---------- 상품별 일정 (입고 일정) ---------- */
    productSchedules: {
      rows: [
        { productCode: 'LV-1001', productName: '베이직 코튼 반팔 티셔츠', optionName: '블랙', arrivalDate: dateKey(0), arrivalEndDate: dateKey(2), memo: '블랙 컬러만 우선 입고' },
        { productCode: 'LV-1001', productName: '베이직 코튼 반팔 티셔츠', optionName: '화이트', arrivalDate: dateKey(3), arrivalEndDate: dateKey(5), memo: '아이보리 추가 입고' },
        { productCode: 'LV-1003', productName: '오버핏 크롭 니트', optionName: '', arrivalDate: dateKey(7), arrivalEndDate: '', memo: '거래처 일정 확인 필요' },
        { productCode: 'LV-1004', productName: '소프트 플리스 후드 집업', optionName: '그레이', arrivalDate: dateKey(-4), arrivalEndDate: dateKey(-2), memo: '2차 리오더' }
      ]
    },

    /* ---------- 상품별 이슈 ---------- */
    productIssues: {
      rows: [
        {
          productCode: 'LV-1003', productName: '오버핏 크롭 니트',
          customerName: '김서연', invoice: '1234-5678-9012',
          content: '고객이 블랙 컬러 봉제 마감 불량 문의',
          memo: '고객 사진 확인 후 거래처 불량 여부 확인 예정', status: 'open', createdAt: '2026-09-29',
          tasks: [
            { text: '고객 사진 확인', done: true },
            { text: '거래처 불량 여부 확인', done: false }
          ]
        },
        {
          productCode: 'LV-1002', productName: '와이드 린넨 슬랙스',
          customerName: '박준호', invoice: '',
          content: '실측 사이즈 오차 문의 (표기 대비 2cm 차이)',
          memo: '', status: 'progress', createdAt: '2026-09-28',
          tasks: [{ text: '실측 재확인 후 상세페이지 수정', done: false }]
        },
        {
          productCode: 'LV-1001', productName: '베이직 코튼 반팔 티셔츠',
          customerName: '이하늘', invoice: '9876-5432-1098',
          content: '교환 상품 재발송 필요',
          memo: '재발송 운송장 등록 완료', status: 'done', createdAt: '2026-09-27',
          tasks: [{ text: '교환 상품 확보', done: true }, { text: '재발송', done: true }]
        },
        {
          productCode: 'LV-1005', productName: '에어리 셔츠 블라우스',
          customerName: '',
          invoice: '',
          content: '거래처 원단 수급 지연으로 입고 일정 변경 요청',
          memo: '동대문 D무역 연락 완료 · 10월 2주차 예정', status: 'progress', createdAt: '2026-09-25',
          tasks: []
        },
        {
          productCode: 'LV-1004', productName: '소프트 플리스 후드 집업',
          customerName: '정민아', invoice: '5555-6666-7777',
          content: '고객이 상품 오배송 문의 (그레이 주문 → 차콜 배송)',
          memo: '', status: 'open', createdAt: '2026-09-24',
          tasks: [{ text: '고객 사진 요청', done: false }]
        }
      ]
    },

    /* ---------- 재고 (상품 + 옵션 기준) ---------- */
    inventory: {
      rows: [
        { productCode: 'LV-1001', productName: '베이직 코튼 반팔 티셔츠', option: '화이트', quantity: 12, updatedAt: '2026-09-30' },
        { productCode: 'LV-1001', productName: '베이직 코튼 반팔 티셔츠', option: '블랙', quantity: 0, updatedAt: '2026-09-30' },
        { productCode: 'LV-1002', productName: '와이드 린넨 슬랙스', option: '베이지', quantity: 8, updatedAt: '2026-09-30' },
        { productCode: 'LV-1002', productName: '와이드 린넨 슬랙스', option: '네이비', quantity: 41, updatedAt: '2026-09-28' },
        { productCode: 'LV-1003', productName: '오버핏 크롭 니트', option: '차콜', quantity: 0, updatedAt: '2026-09-30' },
        { productCode: 'LV-1003', productName: '오버핏 크롭 니트', option: '아이보리', quantity: 3, updatedAt: '2026-09-29' },
        { productCode: 'LV-1004', productName: '소프트 플리스 후드 집업', option: '그레이', quantity: 24, updatedAt: '2026-09-28' }
      ]
    },

    /* ---------- 반품 (반품건 단위 — 고객 · 상품 · 옵션 · 수량) ---------- */
    returns: {
      rows: [
        { date: '2026-09-29', customerName: '김민지', productCode: 'LV-1002', productName: '와이드 린넨 슬랙스', option: '네이비', quantity: 1 },
        { date: '2026-09-28', customerName: '이준호', productCode: 'LV-1001', productName: '베이직 코튼 반팔 티셔츠', option: '화이트', quantity: 2 },
        { date: '2026-09-26', customerName: '박서연', productCode: 'LV-1003', productName: '오버핏 크롭 니트', option: '차콜', quantity: 1 },
        { date: '2026-09-24', customerName: '정민아', productCode: 'LV-1004', productName: '소프트 플리스 후드 집업', option: '그레이', quantity: 1 }
      ]
    },

    /* ---------- 교환 (교환건 단위 — 상품 · 옵션 · 수량 · 교환 가는날 · 픽업날 · 상태 · 메모) ---------- */
    exchange: {
      rows: [
        /* 같은 상품 · 여러 옵션 → 한 상품 블록 안에서 옵션별 ㄴ 행으로 표시되는지 확인용
           (옵션마다 교환 가는날 · 픽업날이 다른 상황) */
        { productCode: 'LV-1003', productName: '오버핏 크롭 니트', option: '차콜', quantity: 2, exchangeDate: dateKey(-2), pickupDate: todayKey(), status: 'waiting', memo: '거래처 확인 후 당일 교환' },
        { productCode: 'LV-1003', productName: '오버핏 크롭 니트', option: '아이보리', quantity: 1, exchangeDate: dateKey(-1), pickupDate: dateKey(-1), status: 'waiting', memo: '' },
        { productCode: 'LV-1001', productName: '베이직 코튼 반팔 티셔츠', option: '블랙', quantity: 3, exchangeDate: '', pickupDate: '', status: 'received', memo: '봉제 마감 불량 (사진 확인 완료)' },
        { productCode: 'LV-1001', productName: '베이직 코튼 반팔 티셔츠', option: '화이트', quantity: 1, exchangeDate: '', pickupDate: '', status: 'received', memo: '' },
        { productCode: 'LV-1002', productName: '와이드 린넨 슬랙스', option: '네이비', quantity: 1, exchangeDate: '2026-10-28', pickupDate: '2026-10-28', status: 'done', memo: '교환 완료 · 불량 확인' },
        { productCode: 'LV-1004', productName: '소프트 플리스 후드 집업', option: '그레이', quantity: 1, exchangeDate: '2026-11-03', pickupDate: '', status: 'waiting', memo: '' }
      ]
    },

    /* ---------- 정산 ---------- */
    settlement: {
      stats: [
        { label: '이번 달 매출', value: '48,260,000원', delta: '3,120,000원', up: true, icon: 'fa-solid fa-chart-line' },
        { label: '순수익', value: '12,940,000원', delta: '820,000원', up: true, icon: 'fa-solid fa-won-sign' },
        { label: '정산 완료', value: '39,410,000원', delta: '2,100,000원', up: true, icon: 'fa-solid fa-boxes-stacked' },
        { label: '정산 예정', value: '8,850,000원', delta: '1,020,000원', up: false, icon: 'fa-solid fa-calendar-days', plain: true }
      ],
      rows: [
        { month: '2026-09', revenue: 48260000, cost: 21540000, refund: 13780000, net: 12940000 },
        { month: '2026-08', revenue: 45140000, cost: 20110000, refund: 12880000, net: 12150000 },
        { month: '2026-07', revenue: 42730000, cost: 19480000, refund: 12040000, net: 11210000 },
        { month: '2026-06', revenue: 39880000, cost: 18320000, refund: 11360000, net: 10200000 }
      ]
    }
  };
})();
