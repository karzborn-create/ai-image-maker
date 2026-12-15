/* ============================================================
   러비니 어드민 — 데이터 접근 계층 (AdminRepository)
   페이지/컴포넌트는 이 객체만 호출합니다.

   - 설정됨: Cloudflare Worker(/admin/*) → Cloudflare D1
   - 미설정: UI 확인용 mock 데이터 (오프라인 · UI 개발용)
   두 경우 모두 반환 형태가 같으므로 페이지 코드는 수정할 필요가 없습니다.
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  /* 상품정보 — 임시 메모리 보관 (새로고침 시 초기화됨)
     Cloudflare D1 연동 시 이 파일 내부 구현만 fetch 기반으로 교체합니다. */
  let productRows = null;

  function getProductRows() {
    if (!productRows) {
      productRows = window.LuviniAdmin.mock.productInfo.rows.map(function (row) {
        const copy = normalizeProductRow(row);

        /* 옵션 메타는 원본 mock 데이터를 건드리지 않도록 복사 */
        copy.optionMeta = copy.optionMeta.map(function (item) {
          return Object.assign({}, item);
        });

        return copy;
      });
    }
    return productRows;
  }

  /** 상품코드 → 거래처명 · 도매상품명 (mock 모드에서 상품정보 데이터를 참조)
      재고정리 상품은 도매정보가 옵션마다 다르므로 상품 단위 값 대신 '옵션별' 로 표시합니다. */
  function productLabels(code) {
    const product = getProductRows().filter(function (row) {
      return row.sellerCode === code;
    })[0];

    if (product && product.productType === 'clearance') {
      return { vendorName: '', wholesaleName: '옵션별' };
    }

    return {
      vendorName: (product && product.vendorName) || '',
      wholesaleName: (product && product.wholesaleName) || ''
    };
  }

  /* 상품별 일정 — 임시 메모리 보관 (새로고침 시 초기화됨) */
  let scheduleRows = null;
  let scheduleSeq = 0;

  function getScheduleRows() {
    if (!scheduleRows) {
      /* 거래처명 · 도매상품명은 상품정보 데이터를 상품코드로 조회해 사용 (API 모드는 DB 조인 결과 사용) */
      scheduleRows = window.LuviniAdmin.mock.productSchedules.rows.map(function (row) {
        scheduleSeq += 1;

        return Object.assign({ id: 'SCH-' + scheduleSeq }, productLabels(row.productCode), row);
      });
    }
    return scheduleRows;
  }

  /** 일정 목록 → 상품별 그룹 (최근 추가된 일정/상품이 상단) */
  function buildScheduleGroups(rows) {
    const groups = [];
    const byCode = {};

    rows.forEach(function (row) {
      if (!byCode[row.productCode]) {
        byCode[row.productCode] = {
          productCode: row.productCode,
          productName: row.productName,
          vendorName: row.vendorName || '',
          wholesaleName: row.wholesaleName || '',
          schedules: []
        };
        groups.push(byCode[row.productCode]);
      }

      byCode[row.productCode].schedules.push({
        id: row.id,
        optionName: row.optionName || '',
        arrivalDate: row.arrivalDate,
        arrivalEndDate: row.arrivalEndDate || '',
        memo: row.memo || ''
      });
    });

    return groups;
  }

  /** 입고 일정 KPI (실제 일정 데이터 기준 계산) */
  function buildScheduleStats(rows) {
    const DateUtil = window.LuviniAdmin.DateUtil;
    const todayKey = DateUtil.toKey(new Date());
    const weekEnd = new Date();
    weekEnd.setDate(weekEnd.getDate() + 7);
    const weekEndKey = DateUtil.toKey(weekEnd);

    /* 기간 일정(시작~종료)은 오늘 · 이번 주에 걸쳐 있으면 포함 */
    const endKeyOf = function (row) {
      return row.arrivalEndDate || row.arrivalDate;
    };

    const todayCount = rows.filter(function (row) {
      return row.arrivalDate <= todayKey && endKeyOf(row) >= todayKey;
    }).length;

    const weekCount = rows.filter(function (row) {
      return row.arrivalDate <= weekEndKey && endKeyOf(row) >= todayKey;
    }).length;

    return [
      { label: '전체 일정', value: rows.length + '건', icon: 'fa-solid fa-calendar-days' },
      { label: '오늘 입고', value: todayCount + '건', icon: 'fa-solid fa-circle-exclamation', plain: true },
      { label: '7일 내 입고', value: weekCount + '건', icon: 'fa-solid fa-chart-line' }
    ];
  }

  /* 상품별 이슈 — 임시 메모리 보관 (새로고침 시 초기화됨) */
  let issueRows = null;
  let issueSeq = 0;
  let taskSeq = 0;

  function getIssueRows() {
    if (!issueRows) {
      issueRows = window.LuviniAdmin.mock.productIssues.rows.map(function (row) {
        issueSeq += 1;

        const issue = Object.assign({}, row);
        issue.id = 'ISS-' + issueSeq;
        issue.wholesaleName = productLabels(row.productCode).wholesaleName;
        issue.carrier = row.carrier || '';
        issue.tasks = (row.tasks || []).map(function (task) {
          taskSeq += 1;
          return { id: 'T-' + taskSeq, text: task.text, done: !!task.done };
        });

        return issue;
      });
    }
    return issueRows;
  }

  /** 이슈 KPI (실제 이슈 데이터 기준 계산) */
  function buildIssueStats(rows) {
    const countBy = function (status) {
      return rows.filter(function (row) {
        return row.status === status;
      }).length;
    };

    return [
      { label: '전체 이슈', value: rows.length + '건', icon: 'fa-solid fa-triangle-exclamation' },
      { label: '미해결', value: countBy('open') + '건', icon: 'fa-solid fa-circle-exclamation', plain: true },
      { label: '해결중', value: countBy('progress') + '건', icon: 'fa-solid fa-magnifying-glass', plain: true },
      { label: '해결완료', value: countBy('done') + '건', icon: 'fa-solid fa-chart-line' }
    ];
  }

  /** 금액 정규화 (문자 · 음수 제거 · 원 단위 반올림) */
  function toAmount(value) {
    const number = Math.round(Number(value));
    return Number.isFinite(number) && number > 0 ? number : 0;
  }

  /** 상품 행에 순수익 · 마진률 계산값 추가 */
  function withProfit(row) {
    const summary = window.LuviniAdmin.ProfitUtil.summary(row.price, row.cost);

    return Object.assign({}, row, summary);
  }

  /** 옵션 배열 정규화 (공백 제거 · 중복 제거 · 문자열/배열 모두 허용) */
  function normalizeOptions(list) {
    const source = Array.isArray(list) ? list : [];
    const result = [];

    source.forEach(function (item) {
      const value = String(item == null ? '' : item).trim();
      if (value && result.indexOf(value) === -1) result.push(value);
    });

    return result;
  }

  /** 상품 행 정규화 — 상품 유형 · 옵션별 도매정보/원본 재고 링크(optionMeta) 보정 */
  function normalizeProductRow(row) {
    const options = normalizeOptions(row.options);
    const metaList = Array.isArray(row.optionMeta) ? row.optionMeta : [];
    const byName = {};

    metaList.forEach(function (item) {
      const name = String((item && item.name) || '').trim();
      if (name) byName[name] = item;
    });

    return Object.assign({}, row, {
      productType: row.productType === 'clearance' ? 'clearance' : 'normal',
      options: options,
      optionMeta: options.map(function (name) {
        const meta = byName[name] || {};

        return {
          name: name,
          vendorName: String(meta.vendorName || '').trim(),
          wholesaleName: String(meta.wholesaleName || '').trim(),
          sourceProductCode: String(meta.sourceProductCode || '').trim(),
          sourceOptionName: String(meta.sourceOptionName || '').trim(),
          price: Math.max(0, Math.round(Number(meta.price) || 0)),
          cost: Math.max(0, Math.round(Number(meta.cost) || 0))
        };
      })
    });
  }

  /* 재고 — 상품 + 옵션 조합 기준 (새로고침 시 초기화됨) */
  let stockRows = null;
  let stockSeq = 0;

  /* 재고 부족 기준 (추후 설정값으로 분리 가능) */
  const LOW_STOCK_THRESHOLD = 10;

  function stockLevel(quantity) {
    if (quantity <= 0) return 'out';
    if (quantity <= LOW_STOCK_THRESHOLD) return 'low';
    return 'enough';
  }

  function getStockRows() {
    if (!stockRows) {
      stockRows = window.LuviniAdmin.mock.inventory.rows.map(function (row) {
        stockSeq += 1;

        const stock = Object.assign({}, row);
        stock.id = 'STK-' + stockSeq;
        stock.wholesaleName = productLabels(row.productCode).wholesaleName;
        return stock;
      });
    }
    return stockRows;
  }

  /** 재고 + 반품 목록 → 상품별 그룹 (일반 재고 · 반품 재고를 함께 표시)
      재고정리 상품은 자체 재고 행이 없으므로 원본 재고를 참조하는 그룹을 뒤에 추가합니다. */
  function buildStockGroups(stockRows, returnRows, products) {
    const groups = [];
    const byCode = {};

    function ensureGroup(code, name, wholesaleName) {
      if (!byCode[code]) {
        byCode[code] = {
          productCode: code,
          productName: name,
          wholesaleName: wholesaleName || '',
          updatedAt: '',
          normalOptions: [],
          returnItems: []
        };
        groups.push(byCode[code]);
      }
      return byCode[code];
    }

    stockRows.forEach(function (row) {
      const group = ensureGroup(row.productCode, row.productName, row.wholesaleName);

      group.normalOptions.push({
        id: row.id,
        option: row.option,
        quantity: row.quantity,
        level: stockLevel(row.quantity)
      });

      if (row.updatedAt > group.updatedAt) group.updatedAt = row.updatedAt;
    });

    /* 반품으로 들어온 재고 (반품건마다 고객 · 컬러 · 수량) */
    returnRows.forEach(function (row) {
      const group = ensureGroup(row.productCode, row.productName, row.wholesaleName);

      group.returnItems.push({
        id: row.id,
        date: row.date || '',
        customerName: row.customerName,
        option: row.option,
        quantity: row.quantity
      });

      if (row.date > group.updatedAt) group.updatedAt = row.date;
    });

    groups.forEach(function (group) {
      group.normalTotal = group.normalOptions.reduce(function (sum, option) {
        return sum + option.quantity;
      }, 0);
      group.returnTotal = group.returnItems.reduce(function (sum, item) {
        return sum + item.quantity;
      }, 0);
      group.totalQuantity = group.normalTotal + group.returnTotal;
      group.level = stockLevel(group.totalQuantity);
    });

    /* 재고정리 상품 — 원본 그룹의 재고를 참조해 표시용 그룹을 만듭니다 (재고 복제 없음) */
    buildClearanceGroups(products, groups).forEach(function (group) {
      group.normalTotal = group.normalOptions.reduce(function (sum, option) {
        return sum + option.quantity;
      }, 0);
      group.returnTotal = group.returnItems.reduce(function (sum, item) {
        return sum + item.quantity;
      }, 0);
      group.totalQuantity = group.normalTotal + group.returnTotal;
      group.level = stockLevel(group.totalQuantity);
      groups.push(group);
    });

    return groups;
  }

  /**
   * 재고정리 상품 그룹 (옵션별 원본 재고 참조)
   * - 옵션마다 다른 원본 상품·옵션의 일반 재고 · 반품 재고를 그대로 읽습니다.
   * - 수량은 읽기 전용이며, 실제 재고는 원본 상품에서만 수정합니다.
   */
  function buildClearanceGroups(products, sourceGroups) {
    const byCode = {};

    sourceGroups.forEach(function (group) {
      byCode[group.productCode] = group;
    });

    const groups = [];

    (products || []).forEach(function (product) {
      if (product.productType !== 'clearance') return;

      const group = {
        productCode: product.sellerCode,
        productName: product.name,
        wholesaleName: '옵션별',
        updatedAt: '',
        isClearance: true,
        normalOptions: [],
        returnItems: []
      };

      (product.optionMeta || []).forEach(function (meta) {
        const source = byCode[meta.sourceProductCode];

        const normal = source
          ? (source.normalOptions || []).filter(function (item) {
            return item.option === meta.sourceOptionName;
          })[0]
          : null;

        const quantity = normal ? normal.quantity : 0;

        group.normalOptions.push({
          option: meta.name,
          quantity: quantity,
          level: stockLevel(quantity),
          sourceProductCode: meta.sourceProductCode,
          sourceOptionName: meta.sourceOptionName
        });

        /* 연결된 원본 옵션의 반품 재고 */
        const linkedReturns = source
          ? (source.returnItems || []).filter(function (item) {
            return item.option === meta.sourceOptionName;
          })
          : [];

        linkedReturns.forEach(function (item) {
          group.returnItems.push({
            id: item.id,
            date: item.date || '',
            customerName: item.customerName,
            option: meta.name,
            quantity: item.quantity,
            linked: true
          });

          if (item.date > group.updatedAt) group.updatedAt = item.date;
        });

        if (source && source.updatedAt > group.updatedAt) group.updatedAt = source.updatedAt;
      });

      groups.push(group);
    });

    return groups;
  }

  /** 재고 KPI (일반 재고 + 반품 재고 기준 계산) */
  function buildStockStats(stockRows, returnRows) {
    const normalTotal = stockRows.reduce(function (sum, row) {
      return sum + row.quantity;
    }, 0);

    const returnTotal = returnRows.reduce(function (sum, row) {
      return sum + row.quantity;
    }, 0);

    const countLevel = function (level) {
      return stockRows.filter(function (row) {
        return stockLevel(row.quantity) === level;
      }).length;
    };

    return [
      { label: '전체 SKU', value: stockRows.length + '개', icon: 'fa-solid fa-warehouse' },
      { label: '총 재고 수량', value: (normalTotal + returnTotal) + '개', icon: 'fa-solid fa-boxes-stacked' },
      { label: '반품 재고', value: returnTotal + '개', icon: 'fa-solid fa-rotate-left' },
      { label: '품절', value: countLevel('out') + '개', icon: 'fa-solid fa-circle-exclamation', plain: true },
      { label: '재고 부족', value: countLevel('low') + '개', icon: 'fa-solid fa-triangle-exclamation', plain: true }
    ];
  }

  /* 반품 — 반품건 단위 (고객 · 상품 · 옵션 · 수량) — 새로고침 시 초기화됨 */
  let returnRows = null;
  let returnSeq = 0;

  function getReturnRows() {
    if (!returnRows) {
      returnRows = window.LuviniAdmin.mock.returns.rows.map(function (row) {
        returnSeq += 1;

        const item = Object.assign({}, row);
        item.id = 'RET-' + returnSeq;
        item.wholesaleName = productLabels(row.productCode).wholesaleName;
        return item;
      });
    }
    return returnRows;
  }

  /** 반품 KPI (실제 반품 데이터 기준 계산) */
  function buildReturnStats(rows) {
    const totalQuantity = rows.reduce(function (sum, row) {
      return sum + row.quantity;
    }, 0);

    const customers = [];
    rows.forEach(function (row) {
      const name = row.customerName || '';
      if (name && customers.indexOf(name) === -1) customers.push(name);
    });

    return [
      { label: '반품 건수', value: rows.length + '건', icon: 'fa-solid fa-rotate-left' },
      { label: '반품 수량', value: totalQuantity + '개', icon: 'fa-solid fa-boxes-stacked' },
      { label: '고객 수', value: customers.length + '명', icon: 'fa-solid fa-user', plain: true }
    ];
  }

  /* 교환 — 교환건 단위 (상품 · 옵션 · 교환일 · 상태 · 메모) — 새로고침 시 초기화됨
     D1 교환 테이블 연동 전이므로 mock 데이터로만 동작합니다. */
  let exchangeRows = null;
  let exchangeSeq = 0;

  function getExchangeRows() {
    if (!exchangeRows) {
      exchangeRows = window.LuviniAdmin.mock.exchange.rows.map(function (row) {
        exchangeSeq += 1;

        const labels = productLabels(row.productCode);
        const item = Object.assign({}, row);
        item.id = 'EXC-' + exchangeSeq;
        item.vendorName = labels.vendorName;
        item.wholesaleName = labels.wholesaleName;
        return item;
      });
    }
    return exchangeRows;
  }

  /** 교환 KPI (전체 · 오늘 픽업 · 픽업 지연 · 교환대기중) */
  function buildExchangeStats(rows) {
    const DateUtil = window.LuviniAdmin.DateUtil;
    const todayKey = DateUtil.toKey(new Date());

    const countBy = function (status) {
      return rows.filter(function (row) {
        return row.status === status;
      }).length;
    };

    const todayPickups = rows.filter(function (row) {
      return row.pickupDate === todayKey && row.status !== 'done';
    }).length;

    const overduePickups = rows.filter(function (row) {
      return row.pickupDate && row.pickupDate < todayKey && row.status !== 'done';
    }).length;

    return [
      { label: '전체 교환건', value: rows.length + '건', icon: 'fa-solid fa-right-left' },
      { label: '오늘 픽업', value: todayPickups + '건', icon: 'fa-solid fa-box-open' },
      { label: '픽업 지연', value: overduePickups + '건', icon: 'fa-solid fa-triangle-exclamation', plain: true },
      { label: '교환 대기중', value: countBy('waiting') + '건', icon: 'fa-solid fa-clock', plain: true }
    ];
  }

  /* ============================================================
     D1 API (Cloudflare Worker /admin/*)
     ============================================================ */

  function useApi() {
    return !!(window.LuviniAdmin.AdminApi && window.LuviniAdmin.AdminApi.isConfigured());
  }

  /** 금액 표시 (예: 19,900원) */
  function formatWon(value) {
    return Number(value || 0).toLocaleString('ko-KR') + '원';
  }

  /** JSON 문자열(옵션 · 처리 항목) → 배열 */
  function parseJsonArray(value) {
    try {
      const list = JSON.parse(value || '[]');
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  /** DB 행 → 화면에서 쓰는 상품 행 */
  function mapProduct(row) {
    return normalizeProductRow({
      sellerCode: row.seller_code,
      name: row.name,
      thumbnail: row.thumbnail || '',
      price: row.price || 0,
      cost: row.cost || 0,
      vendorName: row.vendor_name || '',
      contact: row.contact || '',
      kakao: row.kakao || '',
      wholesaleName: row.wholesale_name || '',
      options: parseJsonArray(row.options),
      productType: row.product_type || 'normal',
      optionMeta: parseJsonArray(row.option_meta)
    });
  }

  /** DB 행 → 화면에서 쓰는 일정 행 (거래처명은 DB 조인 결과) */
  function mapSchedule(row) {
    return {
      id: row.id,
      productCode: row.seller_code,
      productName: row.product_name,
      vendorName: row.vendor_name || '',
      wholesaleName: row.wholesale_name || '',
      arrivalDate: row.arrival_date,
      arrivalEndDate: row.arrival_end_date || '',
      optionName: row.option_name || '',
      memo: row.memo || ''
    };
  }

  /** DB 행 → 화면에서 쓰는 이슈 행 */
  function mapIssue(row) {
    return {
      id: row.id,
      productCode: row.seller_code || '',
      productName: row.product_name || '',
      wholesaleName: row.wholesale_name || '',
      customerName: row.customer_name || '',
      invoice: row.invoice || '',
      carrier: row.carrier || '',
      content: row.content || '',
      memo: row.memo || '',
      status: row.status,
      createdAt: row.created_at || '',
      tasks: parseJsonArray(row.tasks).map(function (task) {
        return { id: task.id, text: task.text, done: !!task.done };
      })
    };
  }

  /** DB 행 → 화면에서 쓰는 재고 행 */
  function mapStock(row) {
    return {
      id: row.id,
      productCode: row.seller_code,
      productName: row.product_name,
      wholesaleName: row.wholesale_name || '',
      option: row.option_name || '',
      quantity: row.quantity || 0,
      updatedAt: row.updated_at || ''
    };
  }

  /** DB 행 → 화면에서 쓰는 반품 행 (반품건 단위) */
  function mapReturn(row) {
    return {
      id: row.id,
      date: row.created_at || '',
      customerName: row.customer_name || '',
      productCode: row.seller_code || '',
      productName: row.product_name || '',
      wholesaleName: row.wholesale_name || '',
      option: row.option_name || '',
      quantity: row.quantity || 0
    };
  }

  /** DB 행 → 화면에서 쓰는 교환 행 (교환건 단위) */
  function mapExchange(row) {
    return {
      id: row.id,
      productCode: row.seller_code || '',
      productName: row.product_name || '',
      vendorName: row.vendor_name || '',
      wholesaleName: row.wholesale_name || '',
      option: row.option_name || '',
      quantity: row.quantity || 0,
      exchangeDate: row.exchange_date || '',
      pickupDate: row.pickup_date || '',
      status: row.status,
      memo: row.memo || ''
    };
  }

  /* ---------- 자원 캐시 ----------
     관리 화면 진입 시 bootstrap() 으로 6개 목록을 한 번에 받아 두고,
     화면 전환은 캐시로 즉시 처리합니다(요청 0회).
     쓰기가 발생하면 그 자원만 정확히 갱신(patch)하거나 무효화(invalidate)합니다.
     값은 Promise 로 보관 → 동시 호출 시 요청 중복 방지 · 실패 시 자동 해제 */

  const cache = {
    products: null,
    schedules: null,
    issues: null,
    inventory: null,
    returns: null,
    exchanges: null
  };

  function cached(key, loader) {
    if (!cache[key]) {
      cache[key] = loader().catch(function (error) {
        cache[key] = null;
        throw error;
      });
    }

    return cache[key];
  }

  /** 로드된 캐시만 부분 갱신 (아직 안 받아둔 자원은 다음 조회 때 새로 받습니다) */
  function patch(key, updater) {
    if (!cache[key]) return;

    cache[key] = cache[key].then(function (rows) {
      try {
        return updater(rows);
      } catch (error) {
        return rows;   /* 갱신 실패 시 이전 목록 유지 */
      }
    });
  }

  function invalidate(keys) {
    keys.forEach(function (key) {
      cache[key] = null;
    });
  }

  function apiProducts() {
    return window.LuviniAdmin.AdminApi.get('/products').then(function (rows) {
      return rows.map(mapProduct);
    });
  }

  function apiSchedules() {
    return window.LuviniAdmin.AdminApi.get('/schedules').then(function (rows) {
      return rows.map(mapSchedule);
    });
  }

  function apiIssues() {
    return window.LuviniAdmin.AdminApi.get('/issues').then(function (rows) {
      return rows.map(mapIssue);
    });
  }

  function apiInventory() {
    return window.LuviniAdmin.AdminApi.get('/inventory').then(function (rows) {
      return rows.map(mapStock);
    });
  }

  function apiReturns() {
    return window.LuviniAdmin.AdminApi.get('/returns').then(function (rows) {
      return rows.map(mapReturn);
    });
  }

  function apiExchanges() {
    return window.LuviniAdmin.AdminApi.get('/exchanges').then(function (rows) {
      return rows.map(mapExchange);
    });
  }

  function ensureProducts() {
    return cached('products', apiProducts);
  }

  function ensureSchedules() {
    return cached('schedules', apiSchedules);
  }

  function ensureIssues() {
    return cached('issues', apiIssues);
  }

  function ensureInventory() {
    return cached('inventory', apiInventory);
  }

  function ensureReturns() {
    return cached('returns', apiReturns);
  }

  function ensureExchanges() {
    return cached('exchanges', apiExchanges);
  }

  /** 관리 화면 진입 시 1회 일괄 로드 (이미 받아둔 자원은 건너뜀 · 요청 1회) */
  async function bootstrap() {
    if (!useApi()) return;
    if (cache.products && cache.schedules && cache.issues && cache.inventory && cache.returns && cache.exchanges) return;

    try {
      const data = await window.LuviniAdmin.AdminApi.bootstrap();

      cache.products = Promise.resolve((data.products || []).map(mapProduct));
      cache.schedules = Promise.resolve((data.schedules || []).map(mapSchedule));
      cache.issues = Promise.resolve((data.issues || []).map(mapIssue));
      cache.inventory = Promise.resolve((data.inventory || []).map(mapStock));
      cache.returns = Promise.resolve((data.returns || []).map(mapReturn));
      cache.exchanges = Promise.resolve((data.exchanges || []).map(mapExchange));
      return;
    } catch (error) {
      /* Worker 가 아직 bootstrap 을 지원하지 않는 경우(구버전 배포) → 개별 조회로 대체 */
      if (error.status !== 404) throw error;

      await Promise.all([
        ensureProducts(), ensureSchedules(), ensureIssues(), ensureInventory(), ensureReturns(), ensureExchanges()
      ]);
    }
  }

  /** 상품 KPI (실제 상품 데이터 기준 계산) */
  function buildProductStats(rows) {
    const count = rows.length;

    const average = function (pick) {
      if (!count) return 0;

      return rows.reduce(function (sum, row) {
        return sum + pick(row);
      }, 0) / count;
    };

    const avgPrice = Math.round(average(function (row) { return row.price || 0; }));
    const avgProfit = Math.round(average(function (row) { return withProfit(row).netProfit; }));
    const avgMargin = Math.round(average(function (row) { return withProfit(row).marginRate; }) * 10) / 10;

    return [
      { label: '등록 상품', value: count + '개', icon: 'fa-solid fa-box' },
      { label: '평균 판매가', value: formatWon(avgPrice), icon: 'fa-solid fa-won-sign' },
      { label: '평균 순수익', value: formatWon(avgProfit), icon: 'fa-solid fa-chart-line' },
      { label: '평균 마진률', value: avgMargin.toFixed(1) + '%', icon: 'fa-solid fa-percent' }
    ];
  }

  function mock(key) {
    return window.LuviniAdmin.mock[key];
  }

  /** 상품 저장 payload (상품 유형 · 옵션별 도매정보 · 원본 재고 링크 포함) */
  function productPayload(input) {
    return normalizeProductRow({
      thumbnail: String(input.thumbnail || '').trim(),
      sellerCode: String(input.sellerCode || '').trim(),
      name: String(input.name || '').trim(),
      options: normalizeOptions(input.options),
      optionMeta: Array.isArray(input.optionMeta) ? input.optionMeta : [],
      price: toAmount(input.price),
      cost: toAmount(input.cost),
      vendorName: String(input.vendorName || '').trim(),
      contact: String(input.contact || '').trim(),
      kakao: String(input.kakao || '').trim(),
      wholesaleName: String(input.wholesaleName || '').trim(),
      productType: input.productType === 'clearance' ? 'clearance' : 'normal'
    });
  }


  window.LuviniAdmin.AdminRepository = {
    /** 관리 화면 진입 시 1회 일괄 로드 (탭 전환은 요청 없이 캐시 사용) */
    bootstrap: bootstrap,

    /** 캐시 초기화 (API 설정이 바뀐 뒤 호출) */
    resetCache() {
      invalidate(['products', 'schedules', 'issues', 'inventory', 'returns', 'exchanges']);
    },

    /** 상품정보 목록 (KPI 는 실제 상품 데이터 기준 계산) */
    async getProductInfo() {
      const rows = useApi() ? await ensureProducts() : getProductRows();
      const withProfits = rows.map(withProfit);

      return { stats: buildProductStats(withProfits), rows: withProfits };
    },

    /** 상품 등록 (D1 모드에서는 서버 저장 · 중복 코드는 오류로 전달) */
    async addProduct(input) {
      const row = productPayload(input);

      if (!useApi()) {
        getProductRows().unshift(row);
        return row;
      }

      const result = await window.LuviniAdmin.AdminApi.post('/products', row);

      /* 새 상품만 목록 맨 앞에 반영 (다른 화면 데이터에는 영향 없음) */
      const saved = result && result.row ? mapProduct(result.row) : row;
      patch('products', function (rows) {
        return [saved].concat(rows);
      });

      return saved;
    },

    /** 상품 수정 (기존 상품코드 기준) */
    async updateProduct(originalCode, input) {
      const row = productPayload(input);

      if (!useApi()) {
        const rows = getProductRows();
        const index = rows.findIndex(function (item) {
          return item.sellerCode === originalCode;
        });

        if (index === -1) return null;

        rows[index] = row;
        return row;
      }

      const result = await window.LuviniAdmin.AdminApi.put('/products/' + encodeURIComponent(originalCode), row);
      const saved = result && result.row ? mapProduct(result.row) : row;

      /* 상품명 · 거래처명이 다른 화면에도 표시되므로 그쪽 캐시는 다음 조회 때 새로 받습니다 */
      patch('products', function (rows) {
        return rows.map(function (item) {
          return item.sellerCode === originalCode ? saved : item;
        });
      });
      invalidate(['schedules', 'issues', 'inventory', 'returns', 'exchanges']);

      return saved;
    },

    /** 상품 삭제 (상품코드 기준 · 관련 일정/옵션/재고는 서버에서 함께 정리) */
    async deleteProduct(sellerCode) {
      if (!useApi()) {
        const rows = getProductRows();
        const index = rows.findIndex(function (row) {
          return row.sellerCode === sellerCode;
        });

        if (index === -1) return false;

        rows.splice(index, 1);
        return true;
      }

      await window.LuviniAdmin.AdminApi.remove('/products/' + encodeURIComponent(sellerCode));

      patch('products', function (rows) {
        return rows.filter(function (item) {
          return item.sellerCode !== sellerCode;
        });
      });
      invalidate(['schedules', 'issues', 'inventory', 'returns', 'exchanges']);

      return true;
    },

    /** 상품 선택 목록 ([상품정보] 등록 상품 · 옵션 포함) */
    async getProductOptions() {
      const rows = useApi() ? await ensureProducts() : getProductRows();

      return rows.map(function (row) {
        return {
          code: row.sellerCode,
          name: row.name,
          thumbnail: row.thumbnail,
          vendorName: row.vendorName || '',
          wholesaleName: row.wholesaleName || '',
          productType: row.productType || 'normal',
          options: (row.options || []).slice(),
          optionMeta: (row.optionMeta || []).map(function (item) {
            return Object.assign({}, item);
          })
        };
      });
    },

    /** 상품별 일정 (상품별 그룹 + KPI) */
    async getProductSchedules() {
      const rows = useApi() ? await ensureSchedules() : getScheduleRows();

      return { stats: buildScheduleStats(rows), groups: buildScheduleGroups(rows) };
    },

    /** 일정 등록 (최신 일정이 상단) */
    async addSchedule(input) {
      const payload = {
        productCode: String(input.productCode || '').trim(),
        arrivalDate: String(input.arrivalDate || '').trim(),
        arrivalEndDate: String(input.arrivalEndDate || '').trim(),
        optionName: String(input.optionName || '').trim(),
        memo: String(input.memo || '').trim()
      };

      if (!useApi()) {
        scheduleSeq += 1;

        const row = Object.assign({ id: 'SCH-' + scheduleSeq }, productLabels(payload.productCode), payload);
        row.productName = String(input.productName || '').trim();

        getScheduleRows().unshift(row);
        return row;
      }

      const result = await window.LuviniAdmin.AdminApi.post('/schedules', payload);
      const saved = result && result.row
        ? mapSchedule(result.row)
        : Object.assign({ id: '', productName: '', vendorName: '' }, payload);

      patch('schedules', function (rows) {
        return [saved].concat(rows);
      });

      return saved;
    },

    /** 일정 수정 (id 기준) */
    async updateSchedule(id, input) {
      const payload = {
        productCode: String(input.productCode || '').trim(),
        arrivalDate: String(input.arrivalDate || '').trim(),
        arrivalEndDate: String(input.arrivalEndDate || '').trim(),
        optionName: String(input.optionName || '').trim(),
        memo: String(input.memo || '').trim()
      };

      if (!useApi()) {
        const rows = getScheduleRows();
        const index = rows.findIndex(function (row) {
          return row.id === id;
        });

        if (index === -1) return null;

        const row = Object.assign({
          id: id,
          vendorName: rows[index].vendorName || '',
          wholesaleName: rows[index].wholesaleName || ''
        }, payload);
        row.productName = String(input.productName || '').trim();

        rows[index] = row;
        return row;
      }

      const result = await window.LuviniAdmin.AdminApi.put('/schedules/' + encodeURIComponent(id), payload);
      const saved = result && result.row ? mapSchedule(result.row) : null;

      patch('schedules', function (rows) {
        return saved
          ? rows.map(function (item) { return item.id === id ? saved : item; })
          : rows;
      });

      return saved;
    },

    /** 일정 삭제 (id 기준) */
    async deleteSchedule(id) {
      if (!useApi()) {
        const rows = getScheduleRows();
        const index = rows.findIndex(function (row) {
          return row.id === id;
        });

        if (index === -1) return false;

        rows.splice(index, 1);
        return true;
      }

      await window.LuviniAdmin.AdminApi.remove('/schedules/' + encodeURIComponent(id));

      patch('schedules', function (rows) {
        return rows.filter(function (item) {
          return item.id !== id;
        });
      });

      return true;
    },

    /** 상품별 이슈 (KPI + 최신 등록 순 목록) */
    async getProductIssues() {
      const rows = useApi() ? await ensureIssues() : getIssueRows();

      return { stats: buildIssueStats(rows), rows: rows };
    },

    /** 이슈 등록 (기본 상태 미해결 · 최신 이슈가 상단) */
    async addIssue(input) {
      const payload = {
        productCode: String(input.productCode || '').trim(),
        productName: String(input.productName || '').trim(),
        customerName: String(input.customerName || '').trim(),
        invoice: String(input.invoice || '').trim(),
        carrier: String(input.carrier || '').trim(),
        content: String(input.content || '').trim(),
        memo: String(input.memo || '').trim(),
        tasks: input.tasks || []
      };

      if (!useApi()) {
        issueSeq += 1;

        const row = Object.assign({}, payload, {
          id: 'ISS-' + issueSeq,
          wholesaleName: productLabels(payload.productCode).wholesaleName,
          status: 'open',
          createdAt: window.LuviniAdmin.DateUtil.toKey(new Date())
        });

        getIssueRows().unshift(row);
        return row;
      }

      const result = await window.LuviniAdmin.AdminApi.post('/issues', payload);
      const saved = result && result.row ? mapIssue(result.row) : null;

      if (saved) {
        patch('issues', function (rows) {
          return [saved].concat(rows);
        });
      }

      return saved;
    },

    /** 이슈 수정 (상태 · 메모 등 부분 갱신) */
    async updateIssue(id, changes) {
      if (!useApi()) {
        const issue = getIssueRows().filter(function (row) {
          return row.id === id;
        })[0];

        if (!issue) return null;

        Object.assign(issue, changes);
        return issue;
      }

      const result = await window.LuviniAdmin.AdminApi.put('/issues/' + encodeURIComponent(id), {
        status: changes.status,
        memo: changes.memo
      });
      const saved = result && result.row ? mapIssue(result.row) : null;

      if (saved) {
        patch('issues', function (rows) {
          return rows.map(function (item) {
            return item.id === id ? saved : item;
          });
        });
      }

      return saved;
    },

    /** 추가 처리 항목 추가 */
    async addIssueTask(issueId, text) {
      const value = String(text || '').trim();

      if (!useApi()) {
        const issue = getIssueRows().filter(function (row) {
          return row.id === issueId;
        })[0];

        if (!issue || !value) return null;

        taskSeq += 1;

        const task = { id: 'T-' + taskSeq, text: value, done: false };
        issue.tasks.push(task);
        return task;
      }

      if (!value) return null;

      const result = await window.LuviniAdmin.AdminApi.post(
        '/issues/' + encodeURIComponent(issueId) + '/tasks',
        { text: value }
      );
      const saved = result && result.row ? mapIssue(result.row) : null;

      if (saved) {
        patch('issues', function (rows) {
          return rows.map(function (item) {
            return item.id === issueId ? saved : item;
          });
        });
      }

      return saved;
    },

    /** 추가 처리 항목 완료 체크 토글 */
    async toggleIssueTask(issueId, taskId) {
      if (!useApi()) {
        const issue = getIssueRows().filter(function (row) {
          return row.id === issueId;
        })[0];

        if (!issue) return null;

        const task = issue.tasks.filter(function (item) {
          return item.id === taskId;
        })[0];

        if (!task) return null;

        task.done = !task.done;
        return task;
      }

      const result = await window.LuviniAdmin.AdminApi.put(
        '/issues/' + encodeURIComponent(issueId) + '/tasks/' + encodeURIComponent(taskId)
      );
      const saved = result && result.row ? mapIssue(result.row) : null;

      if (saved) {
        patch('issues', function (rows) {
          return rows.map(function (item) {
            return item.id === issueId ? saved : item;
          });
        });
      }

      return saved;
    },

    /** 재고 (KPI + 상품별 일반 재고 · 반품 재고 그룹 + 재고정리 상품 연동 그룹) */
    async getInventory() {
      const stockRows = useApi() ? await ensureInventory() : getStockRows();
      const returnRows = useApi() ? await ensureReturns() : getReturnRows();
      const products = useApi() ? await ensureProducts() : getProductRows();

      return {
        stats: buildStockStats(stockRows, returnRows),
        groups: buildStockGroups(stockRows, returnRows, products)
      };
    },

    /** 재고 등록 · 수정 (상품 + 옵션 조합 기준 upsert) */
    async saveStock(product, entries) {
      if (useApi()) {
        const result = await window.LuviniAdmin.AdminApi.post('/inventory', {
          productCode: product.code,
          entries: entries.map(function (entry) {
            return { option: String(entry.option || '').trim(), quantity: entry.quantity };
          })
        });

        /* 저장한 상품의 재고 행만 교체 → 해당 상품이 목록 맨 앞으로 (부분 갱신) */
        const saved = ((result && result.rows) || []).map(mapStock);
        const code = product.code;

        if (saved.length) {
          patch('inventory', function (rows) {
            return saved.concat(rows.filter(function (row) {
              return row.productCode !== code;
            }));
          });
        }

        return saved;
      }

      const rows = getStockRows();
      const updatedAt = window.LuviniAdmin.DateUtil.toKey(new Date());
      const saved = [];
      const newRows = [];

      entries.forEach(function (entry) {
        const option = String(entry.option || '').trim();
        const quantity = Math.max(0, Math.floor(Number(entry.quantity) || 0));

        const found = rows.filter(function (row) {
          return row.productCode === product.code && row.option === option;
        })[0];

        if (found) {
          found.quantity = quantity;
          found.updatedAt = updatedAt;
          saved.push(found);
          return;
        }

        stockSeq += 1;
        newRows.push({
          id: 'STK-' + stockSeq,
          productCode: product.code,
          productName: product.name,
          wholesaleName: productLabels(product.code).wholesaleName,
          option: option,
          quantity: quantity,
          updatedAt: updatedAt
        });
      });

      if (newRows.length) {
        rows.unshift.apply(rows, newRows);
      }

      return saved.concat(newRows);
    },

    /** 재고 삭제 (해당 상품의 일반 재고 행 전체 삭제 · 반품 재고는 그대로) */
    async deleteStock(productCode) {
      if (useApi()) {
        await window.LuviniAdmin.AdminApi.remove('/inventory/' + encodeURIComponent(productCode));

        patch('inventory', function (rows) {
          return rows.filter(function (row) {
            return row.productCode !== productCode;
          });
        });

        return true;
      }

      const rows = getStockRows();
      const remaining = rows.filter(function (row) {
        return row.productCode !== productCode;
      });

      if (remaining.length === rows.length) return false;

      stockRows = remaining;
      return true;
    },

    /** 반품 (KPI + 반품건 목록) */
    async getReturns() {
      const rows = useApi() ? await ensureReturns() : getReturnRows();

      return { stats: buildReturnStats(rows), rows: rows };
    },

    /** 반품 등록 (고객 · 상품 · 옵션 · 수량 · 등록일) */
    async addReturn(input) {
      const payload = {
        productCode: input.product.code,
        customerName: String(input.customerName || '').trim(),
        option: String(input.option || '').trim(),
        quantity: Math.max(0, Math.floor(Number(input.quantity) || 0))
      };

      if (useApi()) {
        const result = await window.LuviniAdmin.AdminApi.post('/returns', payload);
        const saved = result && result.row
          ? mapReturn(result.row)
          : Object.assign({ id: '', date: '', productName: '', wholesaleName: '' }, payload);

        patch('returns', function (rows) {
          return [saved].concat(rows);
        });

        return saved;
      }

      const rows = getReturnRows();
      returnSeq += 1;

      const row = {
        id: 'RET-' + returnSeq,
        date: window.LuviniAdmin.DateUtil.toKey(new Date()),
        customerName: payload.customerName,
        productCode: input.product.code,
        productName: input.product.name,
        wholesaleName: productLabels(input.product.code).wholesaleName,
        option: payload.option,
        quantity: payload.quantity
      };

      rows.unshift(row);
      return row;
    },

    /** 반품 수정 (id 기준 · 고객 · 상품 · 옵션 · 수량) */
    async updateReturn(id, input) {
      const payload = {
        productCode: input.product.code,
        customerName: String(input.customerName || '').trim(),
        option: String(input.option || '').trim(),
        quantity: Math.max(0, Math.floor(Number(input.quantity) || 0))
      };

      if (useApi()) {
        const result = await window.LuviniAdmin.AdminApi.put('/returns/' + encodeURIComponent(id), payload);
        const saved = result && result.row
          ? mapReturn(result.row)
          : Object.assign({ id: id, date: '', productName: '', wholesaleName: '' }, payload);

        patch('returns', function (rows) {
          return rows.map(function (item) {
            return item.id === id ? saved : item;
          });
        });

        return saved;
      }

      const rows = getReturnRows();
      const index = rows.findIndex(function (row) {
        return row.id === id;
      });

      if (index === -1) return null;

      const row = rows[index];
      row.customerName = payload.customerName;
      row.productCode = input.product.code;
      row.productName = input.product.name;
      row.wholesaleName = productLabels(input.product.code).wholesaleName;
      row.option = payload.option;
      row.quantity = payload.quantity;

      return row;
    },

    /** 반품 삭제 (id 기준) */
    async deleteReturn(id) {
      if (!useApi()) {
        const rows = getReturnRows();
        const index = rows.findIndex(function (row) {
          return row.id === id;
        });

        if (index === -1) return false;

        rows.splice(index, 1);
        return true;
      }

      await window.LuviniAdmin.AdminApi.remove('/returns/' + encodeURIComponent(id));

      patch('returns', function (rows) {
        return rows.filter(function (item) {
          return item.id !== id;
        });
      });

      return true;
    },

    /** 교환 (KPI + 교환건 목록) */
    async getExchange() {
      const rows = useApi() ? await ensureExchanges() : getExchangeRows();

      return { stats: buildExchangeStats(rows), rows: rows };
    },

    /** 교환건 등록 (상품 · 옵션 · 수량 · 교환 가는날 · 픽업날 · 상태 · 메모) */
    async addExchange(input) {
      const payload = {
        productCode: input.product.code,
        option: String(input.option || '').trim(),
        quantity: Math.max(0, Math.floor(Number(input.quantity) || 0)),
        exchangeDate: String(input.exchangeDate || ''),
        pickupDate: String(input.pickupDate || ''),
        status: String(input.status || 'received'),
        memo: String(input.memo || '').trim()
      };

      if (useApi()) {
        const result = await window.LuviniAdmin.AdminApi.post('/exchanges', payload);
        const saved = result && result.row
          ? mapExchange(result.row)
          : Object.assign({ id: '', productName: input.product.name, vendorName: '', wholesaleName: '' }, payload);

        patch('exchanges', function (rows) {
          return [saved].concat(rows);
        });

        return saved;
      }

      const rows = getExchangeRows();
      exchangeSeq += 1;

      const labels = productLabels(input.product.code);

      const row = Object.assign({ id: 'EXC-' + exchangeSeq }, payload, {
        productName: input.product.name,
        vendorName: labels.vendorName,
        wholesaleName: labels.wholesaleName
      });

      rows.unshift(row);
      return row;
    },

    /** 교환건 수정 (id 기준) */
    async updateExchange(id, input) {
      const payload = {
        productCode: input.product.code,
        option: String(input.option || '').trim(),
        quantity: Math.max(0, Math.floor(Number(input.quantity) || 0)),
        exchangeDate: String(input.exchangeDate || ''),
        pickupDate: String(input.pickupDate || ''),
        status: String(input.status || 'received'),
        memo: String(input.memo || '').trim()
      };

      if (useApi()) {
        const result = await window.LuviniAdmin.AdminApi.put('/exchanges/' + encodeURIComponent(id), payload);
        const saved = result && result.row
          ? mapExchange(result.row)
          : Object.assign({ id: id, productName: input.product.name, vendorName: '', wholesaleName: '' }, payload);

        patch('exchanges', function (rows) {
          return rows.map(function (item) {
            return item.id === id ? saved : item;
          });
        });

        return saved;
      }

      const rows = getExchangeRows();
      const index = rows.findIndex(function (row) {
        return row.id === id;
      });

      if (index === -1) return null;

      const labels = productLabels(input.product.code);

      Object.assign(rows[index], payload, {
        productName: input.product.name,
        vendorName: labels.vendorName,
        wholesaleName: labels.wholesaleName
      });

      return rows[index];
    },

    /** 교환 상태만 변경 (표에서 바로 변경) */
    async updateExchangeStatus(id, status) {
      const rows = useApi() ? await ensureExchanges() : getExchangeRows();
      const row = rows.filter(function (item) {
        return item.id === id;
      })[0];

      if (!row) return null;

      const nextStatus = String(status || 'received');

      if (useApi()) {
        /* 상태만 바뀌므로 기존 값 그대로 서버에 전달합니다 */
        const result = await window.LuviniAdmin.AdminApi.put('/exchanges/' + encodeURIComponent(id), {
          productCode: row.productCode,
          option: row.option,
          quantity: row.quantity,
          exchangeDate: row.exchangeDate,
          pickupDate: row.pickupDate,
          status: nextStatus,
          memo: row.memo
        });

        const saved = mapExchange(result.row);

        patch('exchanges', function (list) {
          return list.map(function (item) {
            return item.id === id ? saved : item;
          });
        });

        return saved;
      }

      row.status = nextStatus;
      return row;
    },

    /** 교환건 삭제 (id 기준) */
    async deleteExchange(id) {
      if (!useApi()) {
        const rows = getExchangeRows();
        const index = rows.findIndex(function (row) {
          return row.id === id;
        });

        if (index === -1) return false;

        rows.splice(index, 1);
        return true;
      }

      await window.LuviniAdmin.AdminApi.remove('/exchanges/' + encodeURIComponent(id));

      patch('exchanges', function (rows) {
        return rows.filter(function (item) {
          return item.id !== id;
        });
      });

      return true;
    },

    /** 정산 */
    async getSettlement() {
      return mock('settlement');
    }
  };
})();
