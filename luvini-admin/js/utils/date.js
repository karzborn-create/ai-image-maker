/* ============================================================
   러비니 어드민 — 날짜 유틸
   입고일 등록/표시 형식을 한 곳에서 관리합니다.
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

  function pad(value) {
    return String(value).padStart(2, '0');
  }

  /** Date → 'YYYY-MM-DD' (저장/비교용 키) */
  function toKey(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }

  /** 'YYYY-MM-DD' → Date */
  function parse(key) {
    const parts = String(key || '').split('-');
    return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  }

  /** 입고일 표시: '09-30일 수요일 밤' (요일은 실제 날짜로 계산) */
  function formatArrival(key) {
    if (!key) return '';

    const date = parse(key);

    return (
      pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + '일 ' +
      WEEKDAYS[date.getDay()] + '요일 밤'
    );
  }

  /** 교환일 표시: '11/3 화밤' (월/일 + 요일 + 밤 — 0 패딩 없음) */
  function formatExchangeDay(key) {
    if (!key) return '';

    const date = parse(key);

    return (
      (date.getMonth() + 1) + '/' + date.getDate() + ' ' +
      WEEKDAYS[date.getDay()] + '밤'
    );
  }

  window.LuviniAdmin.DateUtil = {
    WEEKDAYS: WEEKDAYS,
    toKey: toKey,
    parse: parse,
    formatArrival: formatArrival,
    formatExchangeDay: formatExchangeDay
  };
})();
