/* ============================================================
   러비니 어드민 — 정산 계산 서비스
   1) parseOrderHistory    : 전체주문내역(엑셀 · CSV, B ~ E) 파싱
   2) parseSettlementDetail: 정산세부내역(엑셀 · CSV, H ~ N) 파싱
   3) buildRows            : 주문 대조 · 합배송 · 반품 · 순마진 계산
   4) summarize            : 정산 요약(비용 · 순수익 · 평균 마진률)

   ※ 정산금(N) = 결제금액 − 결제수수료 − 플랫폼수수료 + 프로모션 지원금 (이미 정산된 금액)
     순마진 = 정산금 − 원가 − (원가 × 10%) − 풀필먼트
     → 수수료 · 프로모션 지원금은 정산금에 반영되어 있으므로 다시 차감/가산하지 않습니다.
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  const C = window.LuviniAdmin.SettlementColumns;

  /**
   * 깨져 보이는 문자 제거
   * - 미완성 서로게이트 · 사용자 정의 영역(PUA) · CJK 호환용 한자 · 제어문자 · 대체문자(U+FFFD)
   * 에이블리 상품명에 섞인 특수문자가 □ 로 표시되는 문제를 방지합니다.
   * (정상 이모지 · 한글 · 영문 · 일반 기호는 그대로 유지)
   */
  function clean(value) {
    const s = value === null || value === undefined ? '' : String(value);
    let out = '';

    for (let i = 0; i < s.length; i += 1) {
      const code = s.charCodeAt(i);

      if (code >= 0xd800 && code <= 0xdbff) {
        const next = s.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) { out += s[i] + s[i + 1]; i += 1; }
        continue;                                       /* 미완성 상위 서로게이트 */
      }

      if (code >= 0xdc00 && code <= 0xdfff) continue;   /* 미완성 하위 서로게이트 */
      if (code >= 0xe000 && code <= 0xf8ff) continue;   /* 사용자 정의 영역(PUA) */
      if (code >= 0xf900 && code <= 0xfaff) continue;   /* CJK 호환용 한자(레거시 깨짐 문자) */
      if (code === 0xfffd) continue;                    /* 대체 문자 */
      if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) continue;

      out += s[i];
    }

    return out.trim();
  }

  /** 문자열 정리 (null · 앞뒤 공백 · 깨진 문자 제거) */
  function str(value) {
    if (value === null || value === undefined) return '';
    return clean(String(value));
  }

  /** 상품주문번호 · 주문번호 비교 키 (중간 공백 제거) */
  function orderKey(value) {
    return str(value).replace(/\s/g, '');
  }

  /** 금액 파싱 — "12,900" · "12900원" · "(5,000)" · "-5000" → 숫자 */
  function amount(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;

    const raw = str(value).replace(/[,\s원₩]/g, '');
    if (!raw) return 0;

    const negative = raw.indexOf('-') === 0 || (raw.indexOf('(') === 0 && raw.indexOf(')') !== -1);
    const digits = raw.replace(/[^0-9.]/g, '');
    const number = Number(digits);

    if (!digits || !Number.isFinite(number)) return 0;
    return negative ? -number : number;
  }

  /** 1-based 열 번호 → 행 값 */
  function cell(row, oneBasedIndex) {
    if (!row) return '';
    return row[oneBasedIndex - 1];
  }

  /** 바이너리 워크북 여부 — xlsx(zip) · xls(OLE) */
  function isBinaryWorkbook(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer, 0, Math.min(4, arrayBuffer.byteLength));

    const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;                                        /* xlsx */
    const isOle = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0; /* xls */

    return isZip || isOle;
  }

  /** CSV 텍스트 디코딩 — UTF-8 우선, 실패하면 EUC-KR(CP949). BOM 은 TextDecoder 가 제거 */
  function decodeText(arrayBuffer) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(arrayBuffer);
    } catch (error) {
      return new TextDecoder('euc-kr').decode(arrayBuffer);
    }
  }

  /** 파일(엑셀 · CSV) → 2차원 배열 */
  function readRows(arrayBuffer, sheetIndex, label) {
    const XLSX = window.XLSX;
    if (!XLSX) throw new Error('엑셀 라이브러리(SheetJS)를 불러오지 못했습니다.');

    /* xlsx · xls 는 바이너리 그대로, CSV 는 인코딩을 맞춰 문자열로 파싱 */
    const workbook = isBinaryWorkbook(arrayBuffer)
      ? XLSX.read(arrayBuffer, { type: 'array' })
      : XLSX.read(decodeText(arrayBuffer), { type: 'string' });

    const sheetName = workbook.SheetNames[sheetIndex];
    if (!sheetName) throw new Error(label + ' 파일에서 시트를 찾지 못했습니다.');

    return XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], {
      header: 1, raw: false, defval: ''
    });
  }

  /* ---------- 1. 전체주문내역 ---------- */

  function parseOrderHistory(arrayBuffer) {
    const rows = readRows(arrayBuffer, C.ORDER_SHEET_INDEX, '전체주문내역');
    const orders = [];

    for (let r = C.ORDER_DATA_START_ROW; r < rows.length; r += 1) {
      const row = rows[r];
      if (!row) continue;

      const productOrderNo = orderKey(cell(row, C.ORDER.PRODUCT_ORDER_NO));
      if (!productOrderNo || !/\d/.test(productOrderNo)) continue;   /* 빈 행 · 헤더 */

      orders.push({
        productOrderNo: productOrderNo,
        orderNo: orderKey(cell(row, C.ORDER.ORDER_NO)),
        productNo: str(cell(row, C.ORDER.PRODUCT_NO)),
        productName: str(cell(row, C.ORDER.PRODUCT_NAME))
      });
    }

    return orders;
  }

  /* ---------- 2. 정산세부내역 ---------- */

  function parseSettlementDetail(arrayBuffer) {
    const rows = readRows(arrayBuffer, C.SETTLEMENT_SHEET_INDEX, '정산세부내역');
    const details = [];

    for (let r = C.SETTLEMENT_DATA_START_ROW; r < rows.length; r += 1) {
      const row = rows[r];
      if (!row) continue;

      const productOrderNo = orderKey(cell(row, C.SETTLEMENT.PRODUCT_ORDER_NO));
      if (!productOrderNo || !/\d/.test(productOrderNo)) continue;   /* 빈 행 · 헤더 */

      details.push({
        productOrderNo: productOrderNo,
        paymentAmount: amount(cell(row, C.SETTLEMENT.PAYMENT_AMOUNT)),
        shippingFee: amount(cell(row, C.SETTLEMENT.SHIPPING_FEE)),
        paymentFee: amount(cell(row, C.SETTLEMENT.PAYMENT_FEE)),
        promotion: amount(cell(row, C.SETTLEMENT.PROMOTION)),
        platformFee: amount(cell(row, C.SETTLEMENT.PLATFORM_FEE)),
        settlementAmount: amount(cell(row, C.SETTLEMENT.SETTLEMENT_AMOUNT))
      });
    }

    return details;
  }

  /* ---------- 3. 정산 행 생성 ---------- */

  /** 반품 판정 — 결제금액 · 결제수수료 · 프로모션 지원금 · 플랫폼 수수료 = 0 */
  function isReturnRow(detail) {
    return detail.paymentAmount === C.RETURN.PAYMENT_AMOUNT &&
      detail.paymentFee === C.RETURN.PAYMENT_FEE &&
      detail.promotion === C.RETURN.PROMOTION &&
      detail.platformFee === C.RETURN.PLATFORM_FEE;
  }

  /**
   * @param {Array} orderRows 전체주문내역 rows
   * @param {Array} detailRows 정산세부내역 rows (이번 정산 대상)
   * @param {Array} productRows 상품정보 rows (sellerCode · cost)
   */
  function buildRows(orderRows, detailRows, productRows) {
    const orderMap = {};

    (orderRows || []).forEach(function (order) {
      if (order.productOrderNo && !orderMap[order.productOrderNo]) {
        orderMap[order.productOrderNo] = order;
      }
    });

    const productMap = {};

    (productRows || []).forEach(function (product) {
      const code = str(product.sellerCode);
      if (code) productMap[code] = product;
    });

    /* 1) 정산세부내역 → 전체주문내역 → 상품정보(원가) 대조 */
    const resolved = (detailRows || []).map(function (detail) {
      const order = orderMap[detail.productOrderNo] || null;
      const productNo = order ? str(order.productNo) : '';
      const product = productNo ? productMap[productNo] : null;

      return {
        detail: detail,
        orderNo: order ? order.orderNo : '',
        productNo: productNo,
        productName: order ? order.productName : '',
        cost: product ? amount(product.cost) : 0,
        matched: !!(order && product),
        returned: isReturnRow(detail)
      };
    });

    /* 2) 합배송 — 같은 주문번호(C열)의 상품이 2건 이상이면 추가 상품은 550원 */
    const groupTotals = {};

    resolved.forEach(function (item) {
      if (item.returned || !item.orderNo) return;
      groupTotals[item.orderNo] = (groupTotals[item.orderNo] || 0) + 1;
    });

    const groupSeen = {};

    return resolved.map(function (item, index) {
      const detail = item.detail;
      let groupIndex = 0;

      if (!item.returned && item.orderNo) {
        groupSeen[item.orderNo] = (groupSeen[item.orderNo] || 0) + 1;
        groupIndex = groupSeen[item.orderNo];
      }

      const merged = !!item.orderNo && groupTotals[item.orderNo] > 1;
      const fulfillment = groupIndex > 1 ? C.FULFILLMENT_EXTRA : C.FULFILLMENT_BASE;
      const cost = item.returned ? 0 : item.cost;
      const costVat = Math.round(cost * C.COST_VAT_RATE);

      /* 반품건은 순수익에서 제외 — 정산금은 입금 비용으로 집계 */
      const depositCost = item.returned ? detail.settlementAmount : cost + costVat + fulfillment;
      const netMargin = item.returned ? 0 : Math.round(
        detail.settlementAmount - cost - costVat - fulfillment
      );

      const marginRate = !item.returned && detail.settlementAmount > 0
        ? Math.round((netMargin / detail.settlementAmount) * 1000) / 10
        : 0;

      return {
        no: index + 1,
        productOrderNo: detail.productOrderNo,
        orderNo: item.orderNo,
        productNo: item.productNo,
        productName: item.productName,
        paymentAmount: detail.paymentAmount,
        shippingFee: detail.shippingFee,
        paymentFee: detail.paymentFee,
        promotion: detail.promotion,
        platformFee: detail.platformFee,
        settlementAmount: detail.settlementAmount,
        cost: cost,
        costVat: costVat,
        fulfillment: item.returned ? 0 : fulfillment,
        depositCost: depositCost,
        netMargin: netMargin,
        marginRate: marginRate,
        matched: item.matched,
        returned: item.returned,
        merged: merged
      };
    });
  }

  /* ---------- 4. 정산 요약 ---------- */

  function summarize(rows) {
    const totals = {
      paymentAmount: 0, paymentFee: 0, promotion: 0, platformFee: 0,
      settlementAmount: 0, depositCost: 0, netMargin: 0, returnAmount: 0
    };

    const counts = { normal: 0, returned: 0, merged: 0, unmatched: 0 };

    (rows || []).forEach(function (row) {
      totals.paymentAmount += row.paymentAmount;
      totals.paymentFee += row.paymentFee;
      totals.promotion += row.promotion;
      totals.platformFee += row.platformFee;
      totals.settlementAmount += row.settlementAmount;
      totals.depositCost += row.depositCost;
      totals.netMargin += row.netMargin;

      if (row.returned) {
        counts.returned += 1;
        totals.returnAmount += row.settlementAmount;
      } else {
        counts.normal += 1;
      }

      if (row.merged) counts.merged += 1;
      if (!row.matched && !row.returned) counts.unmatched += 1;
    });

    const marginRate = totals.settlementAmount > 0
      ? Math.round((totals.netMargin / totals.settlementAmount) * 1000) / 10
      : 0;

    return { totals: totals, counts: counts, marginRate: marginRate };
  }

  window.LuviniAdmin.SettlementService = {
    parseOrderHistory: parseOrderHistory,
    parseSettlementDetail: parseSettlementDetail,
    buildRows: buildRows,
    summarize: summarize
  };
})();

