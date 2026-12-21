/* ============================================================
   러비니 어드민 — 발주서 생성 서비스
   1) parseAbley      : 에이블리 주문 내역 엑셀(두 번째 시트) 파싱
   2) buildOrderRows  : 상품정보 매칭 후 발주서 행(A~M) 생성
   3) writeToTemplate : 거래처 발주서(세 번째 시트)에 값 기록 후 Blob 반환

   ※ 서식 완전 보존을 위해 ZIP(xlsx) 내부의 대상 시트 XML만 수정합니다.
      - styles.xml · theme · 다른 시트 · sharedStrings 는 건드리지 않습니다.
      - 값은 셀 내부 문자열(inlineStr)로 기록합니다.
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};

  const C = window.LuviniAdmin.PurchaseOrderColumns;
  const NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

  /**
   * 깨져 보이는 문자 제거
   * - 미완성 서로게이트 · 사용자 정의 영역(PUA) · CJK 호환용 한자 · 제어문자 · 대체문자(U+FFFD)
   * 에이블리 상품명 등에 섞인 특수문자가 웹/브라우저에서 □로 표시되는 문제를 방지합니다.
   * (정상 이모지·한글·영문·일반 기호는 그대로 유지)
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

  function str(value) {
    if (value === null || value === undefined) return '';
    return clean(String(value));
  }

  /** 상품명 정규화 — 매칭용. 한글·영문·숫자만 남기고 모두 제거 (이모지·특수문자·깨진 문자 대응) */
  function normalize(value) {
    return str(value).toLowerCase().replace(/[^0-9a-z가-힣ㄱ-ㅎㅏ-ㅣ]/g, '');
  }

  /** 옵션정보에서 컬러만 추출 (예: "화이트/FREE" → "화이트") */
  function optionColor(option) {
    const s = str(option);
    if (!s) return '';

    const cut = s.indexOf('/');
    return (cut === -1 ? s : s.slice(0, cut)).trim();
  }

  /** 결제일시 정렬 키 (YYYYMMDDHHMMSS 숫자). 형식이 달라도 숫자만 뽑아 비교, 실패 시 맨 뒤로 */
  function dateKey(value) {
    const m = str(value).match(
      /(\d{2,4})[.\-/년\s]+(\d{1,2})[.\-/월\s]+(\d{1,2})(?:\D+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/
    );
    if (!m) return Number.MAX_SAFE_INTEGER;

    let year = Number(m[1]);
    if (year < 100) year += 2000;

    const month = Number(m[2]);
    const day = Number(m[3]);
    const hour = m[4] ? Number(m[4]) : 0;
    const minute = m[5] ? Number(m[5]) : 0;
    const second = m[6] ? Number(m[6]) : 0;

    /* 시:분:초까지 포함해 비교 (YYYYMMDDHHMMSS) */
    return year * 1e10 + month * 1e8 + day * 1e6 + hour * 1e4 + minute * 1e2 + second;
  }

  /* ---------- 1. 에이블리 주문 내역 파싱 ---------- */

  function cell(row, oneBasedIndex) {
    if (!row) return '';
    return row[oneBasedIndex - 1];
  }

  function parseAbley(arrayBuffer) {
    const XLSX = window.XLSX;
    if (!XLSX) throw new Error('엑셀 라이브러리(SheetJS)를 불러오지 못했습니다.');

    const workbook = XLSX.read(arrayBuffer, { type: 'array' });
    const sheetName = workbook.SheetNames[C.ABLEY_SHEET_INDEX];
    if (!sheetName) throw new Error('에이블리 파일에서 두 번째 시트를 찾을 수 없습니다.');

    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });

    const orders = [];

    for (let r = C.ABLEY_DATA_START_ROW; r < rows.length; r += 1) {
      const row = rows[r];
      if (!row) continue;

      const productName = str(cell(row, C.ABLEY.PRODUCT_NAME));
      const receiverName = str(cell(row, C.ABLEY.RECEIVER_NAME));

      /* 상품명·수취인명이 모두 비어 있으면 빈 행으로 간주 */
      if (!productName && !receiverName) continue;

      orders.push({
        paymentDate: str(cell(row, C.ABLEY.PAYMENT_DATE)),
        orderNo: str(cell(row, C.ABLEY.ORDER_NO)),
        productName: productName,
        option: str(cell(row, C.ABLEY.OPTION)),
        quantity: str(cell(row, C.ABLEY.QUANTITY)),
        receiverName: receiverName,
        receiverPhone: str(cell(row, C.ABLEY.RECEIVER_PHONE)),
        address: str(cell(row, C.ABLEY.ADDRESS)),
        memo: str(cell(row, C.ABLEY.MEMO))
      });
    }

    return orders;
  }

  /* ---------- 2. 상품정보 매칭 (도매거래처명 / 도매상품명) ---------- */

  function matchProduct(productName, productRows) {
    const target = normalize(productName);
    if (!target) return null;

    /* 1차: 정규화 완전 일치 */
    let found = productRows.filter(function (p) {
      return normalize(p.name) === target;
    })[0];

    /* 2차: 부분 포함 일치 */
    if (!found) {
      found = productRows.filter(function (p) {
        const name = normalize(p.name);
        return name && (name.indexOf(target) !== -1 || target.indexOf(name) !== -1);
      })[0];
    }

    if (!found) return null;

    return {
      sellerCode: found.sellerCode || '',
      vendorName: found.vendorName || '',
      wholesaleName: found.wholesaleName || '',
      productType: found.productType || 'normal',
      optionMeta: found.optionMeta || []
    };
  }

  /** 옵션명 → 옵션 메타 (재고정리 상품의 옵션별 도매정보 · 원본 재고 링크) */
  function findOptionInfo(list, optionName) {
    const target = normalize(optionName);
    if (!target) return null;

    const items = list || [];

    /* 1차: 정규화 완전 일치 */
    const exact = items.filter(function (item) {
      return normalize(item.name) === target;
    })[0];

    if (exact) return exact;

    /* 2차: 부분 포함 일치 (공백 · 하이픈 차이 대응) */
    return items.filter(function (item) {
      const name = normalize(item.name);
      return name && (name.indexOf(target) !== -1 || target.indexOf(name) !== -1);
    })[0] || null;
  }

  /* ---------- 3. 발주서 행 생성 (상품 → 옵션 → 결제일 오름차순) ---------- */

  function buildOrderRows(orders, settings, productRows) {
    const s = settings || {};

    /* 1) 상품 → 옵션 → 결제일 오래된 순으로 정렬 (각 항목의 첫 등장 순서 유지) */
    const productSeq = {};
    const optionSeq = {};
    let productCount = 0;

    const prepared = orders.map(function (order, index) {
      const productKey = normalize(order.productName);
      const optionKey = productKey + '||' + normalize(optionColor(order.option));

      if (productSeq[productKey] === undefined) {
        productSeq[productKey] = productCount;
        productCount += 1;
      }

      if (optionSeq[optionKey] === undefined) {
        optionSeq[optionKey] = Object.keys(optionSeq).length;
      }

      return {
        order: order,
        index: index,
        group: productSeq[productKey],     /* 1순위: 같은 상품끼리 */
        sub: optionSeq[optionKey],         /* 2순위: 그 안에서 같은 옵션끼리 */
        date: dateKey(order.paymentDate)   /* 3순위: 결제일 오래된 순 */
      };
    });

    prepared.sort(function (a, b) {
      if (a.group !== b.group) return a.group - b.group;
      if (a.sub !== b.sub) return a.sub - b.sub;
      if (a.date !== b.date) return a.date - b.date;
      return a.index - b.index;            /* 동일 조건은 원본 순서 유지 */
    });

    /* 2) 발주서 행으로 변환 (J열 = 거래처 전달 내용은 재고 연계 단계에서 채웁니다) */
    return prepared.map(function (item) {
      const order = item.order;
      const matched = matchProduct(order.productName, productRows) || {};
      const isClearance = matched.productType === 'clearance';
      const color = optionColor(order.option);
      const optionInfo = isClearance ? findOptionInfo(matched.optionMeta, color) : null;

      /* 재고정리 상품 — F/G열은 옵션에 연결된 도매정보, 재고는 원본 상품·옵션 기준 */
      const vendorName = isClearance
        ? ((optionInfo && optionInfo.vendorName) || '')
        : (matched.vendorName || '');
      const wholesaleName = isClearance
        ? ((optionInfo && optionInfo.wholesaleName) || '')
        : (matched.wholesaleName || '');
      const stockSource = isClearance && optionInfo && optionInfo.sourceProductCode
        ? { productCode: optionInfo.sourceProductCode, option: optionInfo.sourceOptionName || '' }
        : null;

      /* E열: 쇼핑몰상품명/컬러/사이즈/수량 (예: 골지 브이넥 니트/블랙/FREE/1) */
      const spec = [order.productName, order.option, order.quantity]
        .filter(function (v) { return str(v) !== ''; })
        .join('/');

      return {
        matched: isClearance ? !!optionInfo : !!(matched.vendorName || matched.wholesaleName),
        clearance: isClearance,
        optionMismatch: isClearance && !optionInfo,
        stockSource: stockSource,
        sourceLabel: stockSource
          ? '원본: ' + stockSource.productCode + ' ' + (stockSource.option || '옵션 없음')
          : '',
        productCode: matched.sellerCode || '',
        productName: order.productName,
        optionText: order.option,
        color: color,
        orderNo: order.orderNo,
        values: {
          A: s.senderName || '',
          B: s.senderPhone || '',
          C: order.receiverName,
          D: order.address,
          E: spec,
          F: vendorName,
          G: wholesaleName,
          H: order.receiverPhone,
          I: order.memo,
          J: '',
          K: order.quantity,
          L: s.senderAddress || '',
          M: s.senderZip || ''
        }
      };
    });
  }

  /** 상품명(E) 앞의 표시 접두어 제거 — "(합)" · "(킵)" 이 어떤 순서로 붙어 있어도 제거 */
  function stripMarks(value) {
    return str(value).replace(/^(?:\(합\)|\(킵\))+/, '');
  }

  /**
   * 배송지 주소(D)가 같은 주문이 2건 이상이면 "(합)", 재고가 남아 있는 주문은 "(킵)" 을
   * 상품명(E) 앞에 붙인다. 접두어 순서는 "(합)" → "(킵)" 로 고정합니다.
   */
  function markMergedAddresses(rows) {
    const counts = {};

    (rows || []).forEach(function (row) {
      const address = str(row.values && row.values.D);
      if (address) counts[address] = (counts[address] || 0) + 1;
    });

    (rows || []).forEach(function (row) {
      if (!row.values) return;

      const base = stripMarks(row.values.E);   /* 기존 표시 제거 후 재적용 */
      const address = str(row.values.D);
      const merged = address && counts[address] > 1;

      row.values.E = (merged ? '(합)' : '') + (row.keep ? '(킵)' : '') + base;
    });

    return rows;
  }

  /* ---------- 3-1. 재고 연계 (킵 표시 · 거래처 전달 내용 · 소모 계획) ---------- */

  /** 재고 그룹(AdminRepository.getInventory().groups) → 상품코드별 조회용 인덱스 */
  function buildStockIndex(stockGroups) {
    const index = {};

    (stockGroups || []).forEach(function (group) {
      index[group.productCode] = {
        productName: group.productName,
        general: (group.normalOptions || []).map(function (item) {
          return { option: item.option, quantity: item.quantity };
        }),
        /* 반품 재고 — 등록일이 오래된 반품건부터 소모 */
        returns: (group.returnItems || []).slice().sort(function (a, b) {
          const left = str(a.date);
          const right = str(b.date);
          if (left === right) return 0;
          return left < right ? -1 : 1;
        }).map(function (item) {
          return { id: item.id, customerName: item.customerName, option: item.option, quantity: item.quantity };
        })
      };
    });

    return index;
  }

  /** 잔여 수량이 남아 있는 옵션 재고 찾기 (정규화 완전 일치 → 부분 포함 일치) */
  function findStockEntry(list, optionName) {
    const target = normalize(optionName);
    if (!target) return null;

    const available = (list || []).filter(function (item) {
      return item.quantity > 0;
    });

    const exact = available.filter(function (item) {
      return normalize(item.option) === target;
    })[0];

    if (exact) return exact;

    return available.filter(function (item) {
      const option = normalize(item.option);
      return option && (option.indexOf(target) !== -1 || target.indexOf(option) !== -1);
    })[0] || null;
  }

  /**
   * 재고 잔여를 표 순서대로 확인해 (킵) 표시 · J열(거래처 전달 내용) · 재고 소모 계획을 계산합니다.
   * - 표시와 계획만 계산하며 실제 재고는 변경하지 않습니다 (다운로드 확인 시 반영).
   * - 반품 재고를 먼저 소모하고, 반품 재고로 처리된 주문은 J열에 "고객명-반품재고건" 을 기록합니다.
   * - 잔여 재고가 주문 수량보다 적으면 (킵) 을 적용하지 않고 거래처 발주로 남깁니다.
   * @param {Array} rows 발주서 행
   * @param {Array} stockGroups AdminRepository.getInventory().groups
   * @returns {Array<{type, productCode, productName, option, returnId, customerName, before, after, used}>}
   */
  function applyStockPlan(rows, stockGroups) {
    const index = buildStockIndex(stockGroups);
    const plan = [];
    const items = {};

    function planItem(key, seed, quantity) {
      if (!items[key]) {
        items[key] = Object.assign({ used: 0 }, seed);
        plan.push(items[key]);
      }

      items[key].used += quantity;
      items[key].after = items[key].before - items[key].used;
      return items[key];
    }

    (rows || []).forEach(function (row) {
      if (!row.values) return;

      /* 이미 재고에 반영된 행은 표시를 그대로 두고 다시 차감하지 않음 */
      if (row.stockApplied) return;

      row.keep = false;
      row.insufficient = false;

      /* 재고정리 상품은 옵션에 연결된 원본 상품 · 옵션의 재고를 사용 */
      const source = row.stockSource && row.stockSource.productCode ? row.stockSource : null;
      const targetCode = source ? source.productCode : row.productCode;
      const option = source ? (source.option || '') : (optionColor(row.optionText) || '');
      const quantity = Math.max(1, Math.floor(Number(String(row.values.K).replace(/[^0-9.-]/g, '')) || 0));

      row.values.J = source ? (row.sourceLabel || '') : '';

      /* 재고정리 상품에 원본 재고 연결이 없으면(옵션 매칭 실패) 거래처 발주로 보내지 않음 */
      if (row.clearance && !source) {
        row.insufficient = true;
        return;
      }

      const group = index[targetCode];

      let stock = null;
      let type = '';

      if (group) {
        stock = findStockEntry(group.returns, option);
        if (stock) type = 'return';
        else {
          stock = findStockEntry(group.general, option);
          if (stock) type = 'general';
        }
      }

      /* 재고가 없거나 수량이 부족한 경우
         - 일반 상품: 거래처 발주 대상으로 남김
         - 재고정리 상품: 거래처 발주 없이 '재고 없음' 으로 표시 */
      if (!stock || stock.quantity < quantity) {
        if (row.clearance) row.insufficient = true;
        return;
      }

      row.keep = true;
      row.stockUsed = true;
      stock.quantity -= quantity;

      const seed = {
        type: type,
        productCode: targetCode,
        productName: (group && group.productName) || row.productName,
        option: stock.option,
        returnId: type === 'return' ? stock.id : '',
        customerName: type === 'return' ? (stock.customerName || '') : '',
        before: stock.quantity + quantity
      };

      const item = planItem(type + '-' + (type === 'return' ? stock.id : targetCode + '|' + stock.option), seed, quantity);

      if (type === 'return') row.values.J = (item.customerName || '고객 미상') + '-반품재고건';
    });

    markMergedAddresses(rows);

    return plan;
  }

  /* ---------- 4. 거래처 발주서에 기록 (JSZip — 대상 시트 XML만 수정) ---------- */

  function colLetterToIndex(letter) {
    let index = 0;
    for (let i = 0; i < letter.length; i += 1) {
      index = index * 26 + (letter.charCodeAt(i) - 64);
    }
    return index; /* 1-based */
  }

  /** workbook.xml + rels 로 대상 시트의 XML 경로를 찾는다 */
  async function resolveSheetPath(zip) {
    const workbookXml = await zip.file('xl/workbook.xml').async('string');
    const relsXml = await zip.file('xl/_rels/workbook.xml.rels').async('string');

    const parser = new DOMParser();
    const wbDoc = parser.parseFromString(workbookXml, 'application/xml');
    const relDoc = parser.parseFromString(relsXml, 'application/xml');

    const sheets = Array.prototype.slice.call(wbDoc.getElementsByTagName('sheet'));

    /* 시트명 우선, 없으면 세 번째 시트 */
    let target = sheets.filter(function (node) {
      return node.getAttribute('name') === C.ORDER_SHEET_NAME;
    })[0];

    if (!target) target = sheets[C.ORDER_SHEET_INDEX];
    if (!target) throw new Error('발주서 파일에서 대상 시트를 찾을 수 없습니다.');

    const rid = target.getAttribute('r:id') || target.getAttributeNS(NS, 'id');
    const rels = Array.prototype.slice.call(relDoc.getElementsByTagName('Relationship'));

    const rel = rels.filter(function (node) {
      return node.getAttribute('Id') === rid;
    })[0];

    if (!rel) throw new Error('발주서 파일의 시트 관계 정보를 찾을 수 없습니다.');

    let path = rel.getAttribute('Target') || '';

    if (path.charAt(0) === '/') {
      path = path.slice(1);
    } else {
      path = 'xl/' + path;
    }

    return path;
  }

  function findRow(sheetDataEl, rowNumber) {
    const rows = sheetDataEl.getElementsByTagName('row');

    for (let i = 0; i < rows.length; i += 1) {
      if (Number(rows[i].getAttribute('r')) === rowNumber) return rows[i];
    }

    return null;
  }

  function createRow(doc, sheetDataEl, rowNumber) {
    const rowEl = doc.createElementNS(sheetDataEl.namespaceURI, 'row');
    rowEl.setAttribute('r', String(rowNumber));

    /* 행 번호 오름차순 유지 */
    const rows = Array.prototype.slice.call(sheetDataEl.getElementsByTagName('row'));
    let inserted = false;

    for (let i = 0; i < rows.length; i += 1) {
      if (Number(rows[i].getAttribute('r')) > rowNumber) {
        sheetDataEl.insertBefore(rowEl, rows[i]);
        inserted = true;
        break;
      }
    }

    if (!inserted) sheetDataEl.appendChild(rowEl);

    return rowEl;
  }

  /** 같은 셀이 있으면 그 서식(s 속성)을 유지한 채 값만 채운다 */
  function setCellValue(doc, rowEl, colLetter, rowNumber, value) {
    const ref = colLetter + rowNumber;
    let cellEl = null;

    const cells = rowEl.getElementsByTagName('c');

    for (let i = 0; i < cells.length; i += 1) {
      if (cells[i].getAttribute('r') === ref) {
        cellEl = cells[i];
        break;
      }
    }

    if (!cellEl) {
      cellEl = doc.createElementNS(rowEl.namespaceURI, 'c');
      cellEl.setAttribute('r', ref);

      /* 열 순서(A→M)에 맞게 삽입 */
      const targetIndex = colLetterToIndex(colLetter);
      const list = Array.prototype.slice.call(rowEl.getElementsByTagName('c'));
      let inserted = false;

      for (let i = 0; i < list.length; i += 1) {
        const letter = (list[i].getAttribute('r') || '').replace(/[0-9]/g, '');

        if (colLetterToIndex(letter) > targetIndex) {
          rowEl.insertBefore(cellEl, list[i]);
          inserted = true;
          break;
        }
      }

      if (!inserted) rowEl.appendChild(cellEl);
    }

    /* 기존 값 제거 후 셀 내부 문자열로 기록 (sharedStrings 미수정) */
    while (cellEl.firstChild) cellEl.removeChild(cellEl.firstChild);
    cellEl.setAttribute('t', 'inlineStr');

    const is = doc.createElementNS(rowEl.namespaceURI, 'is');
    const t = doc.createElementNS(rowEl.namespaceURI, 't');
    t.setAttribute('xml:space', 'preserve');
    t.textContent = value == null ? '' : String(value);

    is.appendChild(t);
    cellEl.appendChild(is);
  }

  /**
   * @param {ArrayBuffer} templateBuffer 최초 등록한 거래처 발주서 파일
   * @param {Array<{values: Object}>} orderRows 화면에서 편집된 최종 행
   * @returns {Promise<Blob>} 값이 기록된 발주서 파일 (원본 서식 보존)
   */
  async function writeToTemplate(templateBuffer, orderRows) {
    const JSZip = window.JSZip;
    if (!JSZip) throw new Error('압축 라이브러리(JSZip)를 불러오지 못했습니다.');

    const zip = await JSZip.loadAsync(templateBuffer);
    const sheetPath = await resolveSheetPath(zip);

    const sheetFile = zip.file(sheetPath);
    if (!sheetFile) throw new Error('발주서 파일의 대상 시트를 열 수 없습니다.');

    const sheetXml = await sheetFile.async('string');
    const doc = new DOMParser().parseFromString(sheetXml, 'application/xml');

    const sheetDataEl = doc.getElementsByTagName('sheetData')[0];
    if (!sheetDataEl) throw new Error('발주서 시트 구조를 해석할 수 없습니다.');

    const startRow = C.ORDER_DATA_START_ROW;
    let lastRow = startRow - 1;

    orderRows.forEach(function (order, index) {
      const rowNumber = startRow + index;
      lastRow = rowNumber;

      let rowEl = findRow(sheetDataEl, rowNumber);
      if (!rowEl) rowEl = createRow(doc, sheetDataEl, rowNumber);

      C.ORDER_COLUMN_ORDER.forEach(function (colLetter) {
        setCellValue(doc, rowEl, colLetter, rowNumber, order.values[colLetter]);
      });
    });

    /* dimension 범위 갱신 (마지막 데이터 행 반영) */
    const dimensionEl = doc.getElementsByTagName('dimension')[0];
    if (dimensionEl && lastRow >= startRow) {
      const start = (dimensionEl.getAttribute('ref') || 'A1').split(':')[0] || 'A1';
      dimensionEl.setAttribute('ref', start + ':M' + lastRow);
    }

    let newXml = new XMLSerializer().serializeToString(doc);
    if (newXml.indexOf('<?xml') !== 0) {
      newXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' + newXml;
    }

    zip.file(sheetPath, newXml);

    return zip.generateAsync({
      type: 'blob',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
  }

  /* ---------- 5. 오늘 픽업 교환건 인덱스 ---------- */

  /**
   * 오늘 픽업 예정인 교환건을 "도매상품명|컬러" 키로 수량 합산합니다.
   * 오늘 픽업 + 픽업 지연(과거 날짜) 건을 대상으로 하며, 교환완료(done) 건은 제외합니다.
   * (교환 페이지 · 발주정보 우측 '오늘 픽업' 패널과 동일한 범위)
   * @param {Array} exchanges AdminRepository.getExchange().rows
   * @param {string} todayKey 'YYYY-MM-DD'
   * @returns {Object} 예: { '크롭라운드니트|아이보리': 1 }
   */
  function buildPickupIndex(exchanges, todayKey) {
    const index = {};

    (exchanges || []).forEach(function (row) {
      if (!row.pickupDate || row.pickupDate > todayKey || row.status === 'done') return;

      const qty = Math.max(0, Math.floor(Number(row.quantity) || 0));
      if (!qty) return;

      const key = normalize(row.wholesaleName) + '|' + normalize(optionColor(row.option));

      index[key] = (index[key] || 0) + qty;
    });

    return index;
  }

  /**
   * 교환 가는날이 오늘이거나 지난 '교환대기중' 교환건을 "도매상품명|컬러" 키로 수량 합산합니다.
   * 아직 픽업 전(픽업날이 없거나 오늘 이후)인 건만 대상으로 하며,
   * 교환완료(done) 건과 오늘 픽업 인덱스에 이미 잡힌 건은 제외합니다. (중복 차감 방지)
   * @param {Array} exchanges AdminRepository.getExchange().rows
   * @param {string} todayKey 'YYYY-MM-DD'
   * @returns {Object} 예: { '크롭라운드니트|아이보리': 2 }
   */
  function buildWaitingIndex(exchanges, todayKey) {
    const index = {};

    (exchanges || []).forEach(function (row) {
      if (row.status === 'done') return;
      if (row.pickupDate && row.pickupDate <= todayKey) return;   /* 오늘 픽업 인덱스에서 이미 차감 */
      if (!row.exchangeDate || row.exchangeDate > todayKey) return;

      const qty = Math.max(0, Math.floor(Number(row.quantity) || 0));
      if (!qty) return;

      const key = normalize(row.wholesaleName) + '|' + normalize(optionColor(row.option));

      index[key] = (index[key] || 0) + qty;
    });

    return index;
  }

  /**
   * 발주정보 팝업 오른쪽 확인용 — 교환 탭 '오늘 픽업' 과 동일한 대상 (오늘 픽업 → 픽업 지연)
   * 교환완료(done) 건은 제외합니다.
   * @param {Array} exchanges AdminRepository.getExchange().rows
   * @param {string} todayKey 'YYYY-MM-DD'
   * @returns {Array}
   */
  function pickPickupRows(exchanges, todayKey) {
    const list = exchanges || [];

    const today = list.filter(function (row) {
      return row.pickupDate === todayKey && row.status !== 'done';
    });

    const overdue = list.filter(function (row) {
      return row.pickupDate && row.pickupDate < todayKey && row.status !== 'done';
    });

    return today.concat(overdue);
  }

  /**
   * 발주정보 팝업 오른쪽 '교환대기중' 확인용 — 교환 가는날이 오늘이거나 지났고 아직 픽업 전인 건
   * (buildWaitingIndex 와 동일한 대상 · 교환완료 건과 오늘 픽업 인덱스에 잡힌 건은 제외)
   * @param {Array} exchanges AdminRepository.getExchange().rows
   * @param {string} todayKey 'YYYY-MM-DD'
   * @returns {Array}
   */
  function pickWaitingRows(exchanges, todayKey) {
    return (exchanges || []).filter(function (row) {
      if (row.status === 'done') return false;
      if (row.pickupDate && row.pickupDate <= todayKey) return false;   /* 오늘 픽업 패널에 이미 표시 */
      return !!row.exchangeDate && row.exchangeDate <= todayKey;
    });
  }

  /* ---------- 6. 거래처별 발주 요약 (거래처 → 도매상품명 → 컬러별 총 수량) ---------- */

  /**
   * @param {Array<{values: Object, color?: string}>} rows
   * @param {Object} [pickupIndex] buildPickupIndex 결과 (오늘 픽업 교환건 수량)
   * @param {Object} [waitingIndex] buildWaitingIndex 결과 (교환대기중 교환건 수량)
   * @returns {Array<{vendor: string, products: Array<{name: string, colors: Array<{color: string, qty: number, pickupQty: number, waitQty: number, orderQty: number}>}>}>}
   */
  function buildVendorSummary(rows, pickupIndex, waitingIndex) {
    const vendorOrder = [];
    const vendors = {};
    const pickupLeft = Object.assign({}, pickupIndex || {});
    const waitingLeft = Object.assign({}, waitingIndex || {});

    (rows || []).forEach(function (row) {
      const values = row.values || {};

      /* 재고로 처리되는 (킵) 건은 거래처에 발주할 대상이 아니므로 제외 */
      if (row.keep || str(values.E).indexOf('(킵)') !== -1) return;

      const vendor = str(values.F) || '거래처 미지정';
      const product = str(values.G) || '도매상품명 없음';
      const color = str(row.color) || '-';
      const qty = Number(String(values.K == null ? '' : values.K).replace(/[^0-9.-]/g, '')) || 0;

      if (!vendors[vendor]) {
        vendors[vendor] = { vendor: vendor, productOrder: [], products: {} };
        vendorOrder.push(vendor);
      }

      const v = vendors[vendor];

      if (!v.products[product]) {
        v.products[product] = { name: product, colorOrder: [], colors: {} };
        v.productOrder.push(product);
      }

      const p = v.products[product];

      if (!Object.prototype.hasOwnProperty.call(p.colors, color)) {
        p.colors[color] = 0;
        p.colorOrder.push(color);
      }

      p.colors[color] += qty;
    });

    /* 삽입 순서를 유지한 배열 구조로 변환 */
    return vendorOrder.map(function (vendorName) {
      const v = vendors[vendorName];

      return {
        vendor: v.vendor,
        products: v.productOrder.map(function (productName) {
          const p = v.products[productName];

          return {
            name: p.name,
            colors: p.colorOrder.map(function (color) {
              const qty = p.colors[color];
              const key = normalize(p.name) + '|' + normalize(color);
              const available = pickupLeft[key] || 0;
              const pickupQty = Math.min(qty, available);

              /* 같은 상품이 여러 거래처에 있어도 픽업 수량이 중복 반영되지 않도록 차감 */
              pickupLeft[key] = available - pickupQty;

              /* 오늘 픽업 차감 후 남은 수량에서 교환대기중(교환 가는날 도래) 수량을 차감 */
              const waiting = waitingLeft[key] || 0;
              const waitQty = Math.min(qty - pickupQty, waiting);
              waitingLeft[key] = waiting - waitQty;

              return {
                color: color,
                qty: qty,
                pickupQty: pickupQty,
                waitQty: waitQty,
                orderQty: qty - pickupQty - waitQty
              };
            })
          };
        })
      };
    });
  }

  /**
   * 발주 요약에 없는 "오늘 픽업 · 픽업 지연" 교환건을 요약 뒤에 추가합니다.
   * (오늘 발주 주문이 없는 상품이라도 복사 텍스트에 무조건 표시)
   * 이미 요약에 있는 상품 · 컬러는 기존 계산이 반영되어 있으므로 건너뜁니다.
   * @param {Array} summary buildVendorSummary 결과 (이 함수가 직접 수정)
   * @param {Array} exchanges AdminRepository.getExchange().rows
   * @param {string} todayKey 'YYYY-MM-DD'
   */
  function appendMissingPickups(summary, exchanges, todayKey) {
    const list = summary || [];
    const groups = {};
    const groupOrder = [];

    (exchanges || []).forEach(function (row) {
      if (!row.pickupDate || row.pickupDate > todayKey || row.status === 'done') return;

      const qty = Math.max(0, Math.floor(Number(row.quantity) || 0));
      if (!qty) return;

      const product = str(row.wholesaleName) || '도매상품명 없음';
      const color = optionColor(row.option) || '-';
      const key = normalize(product) + '|' + normalize(color);

      /* 이미 발주 요약에 있는 상품 · 컬러 → 기존 계산 결과를 그대로 사용 */
      const exists = list.some(function (vendor) {
        return vendor.products.some(function (item) {
          return item.colors.some(function (entry) {
            return normalize(item.name) + '|' + normalize(entry.color) === key;
          });
        });
      });

      if (exists) return;

      if (!groups[key]) {
        groups[key] = {
          vendor: str(row.vendorName) || '거래처 미지정',
          product: product,
          color: color,
          qty: 0
        };
        groupOrder.push(key);
      }

      groups[key].qty += qty;
    });

    /* 요약 배열 뒤에 추가 (좌측 목록 · 복사 텍스트에 그대로 반영) */
    groupOrder.forEach(function (key) {
      const group = groups[key];

      let vendor = list.filter(function (item) {
        return item.vendor === group.vendor;
      })[0];

      if (!vendor) {
        vendor = { vendor: group.vendor, products: [] };
        list.push(vendor);
      }

      let product = vendor.products.filter(function (item) {
        return item.name === group.product;
      })[0];

      if (!product) {
        product = { name: group.product, colors: [] };
        vendor.products.push(product);
      }

      product.colors.push({ color: group.color, qty: group.qty, pickupQty: group.qty, orderQty: 0 });
    });

    return list;
  }

  /* 복사용 구분선 — 상품 사이는 짧게, 거래처 사이는 길게 */
  const PRODUCT_DIVIDER = '──────────';
  const VENDOR_DIVIDER = '─────────────────────────────';

  /** 발주정보 한 줄 문구 — 오늘 픽업 · 교환대기중 교환건이 있으면 발주 수량과 나눠 표시 */
  function colorLineText(color) {
    const pickupQty = color.pickupQty || 0;
    const waitQty = color.waitQty || 0;

    if (!pickupQty && !waitQty) return color.color + ' ' + color.qty + '장';

    if (!color.orderQty) {
      return color.color + ' ' + color.qty + '장 ' + (waitQty ? '교환대기중이라 제외' : '교환 픽업');
    }

    const extras = [];
    if (pickupQty) extras.push('교환 ' + pickupQty + '장픽업');
    if (waitQty) extras.push('교환대기중 ' + waitQty + '장 제외');

    return color.color + ' ' + color.orderQty + '장 + ' + extras.join(' + ');
  }

  /**
   * 요약 → 복사용 텍스트
   * [거래처명]
   *
   * 도매상품명
   * 화이트 1장
   * 네이비 2장 + 교환 1장픽업
   *
   * ──────────
   *
   * 도매상품명
   * 레드 6장 교환 픽업
   *
   * ─────────────────────────────
   *
   * [거래처B]
   */
  function vendorSummaryText(summary) {
    return (summary || []).map(function (vendor) {
      const blocks = vendor.products.map(function (product) {
        const lines = [product.name];

        product.colors.forEach(function (color) {
          lines.push(colorLineText(color));
        });

        return lines.join('\n');
      });

      return '[' + vendor.vendor + ']\n\n' + blocks.join('\n\n' + PRODUCT_DIVIDER + '\n\n');
    }).join('\n\n' + VENDOR_DIVIDER + '\n\n');
  }

  window.LuviniAdmin.PurchaseOrderService = {
    parseAbley: parseAbley,
    matchProduct: matchProduct,
    buildOrderRows: buildOrderRows,
    writeToTemplate: writeToTemplate,
    applyStockPlan: applyStockPlan,
    buildPickupIndex: buildPickupIndex,
    buildWaitingIndex: buildWaitingIndex,
    pickPickupRows: pickPickupRows,
    pickWaitingRows: pickWaitingRows,
    buildVendorSummary: buildVendorSummary,
    appendMissingPickups: appendMissingPickups,
    colorLineText: colorLineText,
    vendorSummaryText: vendorSummaryText
  };
})();
