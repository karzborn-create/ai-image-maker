/* ============================================================
   러비니 어드민 — 판매 수익 계산 유틸
   순수익 = 판매가 − 원가 − 5,060 − 결제수수료(VAT포함) − 플랫폼수수료(VAT포함) − (원가 × 10%)
   마진률 = 순수익 ÷ 판매가 × 100
   ※ 수수료율 · 고정비는 아래 상수만 수정하면 됩니다.
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  const SHIPPING_FEE = 5060;         /* 고정 차감액 (배송비 등) */
  const PAYMENT_FEE_RATE = 0.0396;   /* 결제 수수료 3.96% (VAT 별도) */
  const PLATFORM_FEE_RATE = 0.04;    /* 플랫폼 수수료 4.00% (VAT 별도) */
  const VAT_RATE = 0.1;              /* 부가세 (수수료 · 원가의 10%) */

  function toNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  }

  /** 반올림 전 순수익 (결제 · 플랫폼 수수료 VAT 포함) */
  function marginAmount(price, cost) {
    const p = toNumber(price);
    const c = toNumber(cost);
    const fee = p * (PAYMENT_FEE_RATE + PLATFORM_FEE_RATE) * (1 + VAT_RATE);

    return p - c - SHIPPING_FEE - fee - (c * VAT_RATE);
  }

  /** 순수익 (원 단위 반올림) */
  function netProfit(price, cost) {
    return Math.round(marginAmount(price, cost));
  }

  /** 마진률 % (판매가 0이면 0 · 반올림 전 순수익 기준 · 소수 1자리) */
  function marginRate(price, cost) {
    const p = toNumber(price);
    if (p <= 0) return 0;

    return Math.round((marginAmount(p, cost) / p) * 1000) / 10;
  }

  /** 순수익 + 마진률 */
  function summary(price, cost) {
    return { netProfit: netProfit(price, cost), marginRate: marginRate(price, cost) };
  }

  window.LuviniAdmin.ProfitUtil = {
    SHIPPING_FEE: SHIPPING_FEE,
    PAYMENT_FEE_RATE: PAYMENT_FEE_RATE,
    PLATFORM_FEE_RATE: PLATFORM_FEE_RATE,
    VAT_RATE: VAT_RATE,
    netProfit: netProfit,
    marginRate: marginRate,
    summary: summary
  };
})();
