/* ============================================================
   러비니 어드민 — 발주서 생성 페이지
   에이블리 주문 내역 → 거래처 발주서 변환 · 편집 · 다운로드
   ============================================================ */
(function () {
  'use strict';

  window.LuviniAdmin = window.LuviniAdmin || {};
  window.LuviniAdmin.pages = window.LuviniAdmin.pages || {};

  const Store = window.LuviniAdmin.PurchaseOrderStore;
  const Service = window.LuviniAdmin.PurchaseOrderService;

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** 로컬 기준 오늘 날짜 YYYY-MM-DD */
  function todayLabel() {
    const d = new Date();
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  /** 발주서 다운로드 파일명 — 다운로드 시점의 날짜로 자동 생성 */
  function buildOrderFileName() {
    return '(' + todayLabel() + ')러비니-밤낮딜리버리 사입발송대행 요청서.xlsx';
  }

  /* 발주서 표 열 (체크 · No · A~M · 매칭) — width는 기본 너비(px), 드래그로 조절 후 저장됨 */
  const COLUMNS = [
    { key: 'check', label: '', width: 40 },
    { key: 'no', label: 'No', width: 48 },
    { key: 'A', label: '송화인명', width: 90 },
    { key: 'B', label: '송화인전번', width: 110 },
    { key: 'C', label: '수취인명', width: 90 },
    { key: 'D', label: '배송지 주소', width: 220 },
    { key: 'E', label: '쇼핑몰상품명/컬러/사이즈/수량', width: 240 },
    { key: 'F', label: '도매거래처명', width: 120 },
    { key: 'G', label: '도매상품명', width: 130 },
    { key: 'H', label: '수취인 연락처', width: 120 },
    { key: 'I', label: '배송메세지', width: 130 },
    { key: 'J', label: '거래처 전달 내용', width: 130 },
    { key: 'K', label: '수량', width: 60 },
    { key: 'L', label: '보내는 사람 주소', width: 200 },
    { key: 'M', label: '보내는 사람 우편번호', width: 100 },
    { key: 'status', label: '매칭', width: 72 }
  ];

  class PurchaseOrderPage {
    constructor() {
      this.id = 'purchase-order';
      this.title = '발주서 생성';
      this.description = '에이블리 주문 내역을 거래처 발주서 양식으로 변환합니다.';
      this.templateInfo = null;
      this.settings = {};
      this.saveDir = '';
      this.ableyFile = null;
      this.mountEl = null;
      this.orderRows = [];   /* 현재 표 데이터 (원본) */
      this.stockGroups = []; /* 재고 (일반 · 반품) 그룹 — 변환 시 함께 불러옴 */
      this.keyword = '';     /* 검색어 */
      this.summaryModal = new window.LuviniAdmin.AdminPurchaseSummaryModal();
      this.stockModal = new window.LuviniAdmin.AdminStockUpdateModal();
    }

    async fetch() {
      return {
        templateInfo: await Store.getTemplateInfo(),
        settings: Store.getSettings(),
        saveDir: Store.getSaveDir()
      };
    }

    render(data) {
      this.templateInfo = data.templateInfo;
      this.settings = data.settings;
      this.saveDir = data.saveDir || '';

      return (
        window.LuviniAdmin.AdminPageHeader.render({
          title: this.title,
          description: this.description
        }) +
        '<div class="lu-po-row">' +
          this._ableyBar() +
          this._folderToggle() +
          this._templateToggle() +
          this._settingsToggle() +
        '</div>' +
        '<div class="lu-po-setup__actions">' +
          '<p class="lu-po-notice" id="lu-po-notice" hidden></p>' +
          '<button type="button" class="lu-btn lu-btn--primary" id="lu-po-convert">' +
            '<i class="fa-solid fa-arrows-rotate" aria-hidden="true"></i>변환</button>' +
        '</div>' +
        this._resultPanel() +
        '<input type="file" id="lu-po-template-input" accept=".xlsx,.xls" hidden>' +
        '<input type="file" id="lu-po-abley-input" accept=".xlsx,.xls" hidden>'
      );
    }

    /* ---------- 에이블리 업로드 바 (항상 표시) ---------- */

    _ableyBar() {
      return (
        '<div class="lu-po-uploadbar">' +
          '<i class="fa-solid fa-file-arrow-up lu-po-uploadbar__icon" aria-hidden="true"></i>' +
          '<div class="lu-po-uploadbar__text">' +
            '<span class="lu-po-uploadbar__label">에이블리 주문 내역 파일</span>' +
            '<span class="lu-po-uploadbar__file" id="lu-po-abley-status">선택된 파일 없음</span>' +
          '</div>' +
          '<button type="button" class="lu-btn" id="lu-po-abley-pick">' +
            '<i class="fa-solid fa-upload" aria-hidden="true"></i>파일 선택</button>' +
        '</div>'
      );
    }

    /* ---------- 거래처 발주서 파일 (접이식) ---------- */

    _templateToggle() {
      const hint = this.templateInfo ? this.templateInfo.name : '등록된 파일 없음';

      return (
        '<details class="lu-po-toggle" id="lu-po-template-toggle">' +
          '<summary class="lu-po-toggle__summary">' +
            '<i class="fa-solid fa-file-excel lu-po-toggle__icon" aria-hidden="true"></i>' +
            '<span class="lu-po-toggle__title">거래처 발주서 파일</span>' +
            '<span class="lu-po-toggle__hint" id="lu-po-template-status">' + escapeHtml(hint) + '</span>' +
            '<i class="fa-solid fa-chevron-down lu-po-toggle__arrow" aria-hidden="true"></i>' +
          '</summary>' +
          '<div class="lu-po-toggle__body">' +
            '<p class="lu-po-desc">최초 1회만 등록하면 이후 자동으로 적용됩니다.</p>' +
            '<div class="lu-po-actions">' +
              '<button type="button" class="lu-btn" id="lu-po-template-pick">' +
                '<i class="fa-solid fa-upload" aria-hidden="true"></i>파일 등록</button>' +
              '<button type="button" class="lu-btn" id="lu-po-template-clear">' +
                '<i class="fa-solid fa-trash" aria-hidden="true"></i>해제</button>' +
            '</div>' +
          '</div>' +
        '</details>'
      );
    }

    /* ---------- 저장 폴더 (접이식) ---------- */

    _folderToggle() {
      const hint = this.saveDir || '설정 안 됨 — 기본 다운로드';

      return (
        '<details class="lu-po-toggle" id="lu-po-folder-toggle">' +
          '<summary class="lu-po-toggle__summary">' +
            '<i class="fa-solid fa-folder-open lu-po-toggle__icon" aria-hidden="true"></i>' +
            '<span class="lu-po-toggle__title">저장 폴더</span>' +
            '<span class="lu-po-toggle__hint" id="lu-po-folder-status" title="' +
              escapeHtml(hint) + '">' + escapeHtml(hint) + '</span>' +
            '<i class="fa-solid fa-chevron-down lu-po-toggle__arrow" aria-hidden="true"></i>' +
          '</summary>' +
          '<div class="lu-po-toggle__body">' +
            '<p class="lu-po-desc">설정하면 다운로드 시 이 폴더에 자동 저장되고, 저장 후 폴더가 열립니다. ' +
              '설정하지 않으면 브라우저 기본 다운로드로 저장됩니다.</p>' +
            '<div class="lu-po-actions">' +
              '<button type="button" class="lu-btn" id="lu-po-folder-pick">' +
                '<i class="fa-solid fa-folder-open" aria-hidden="true"></i>폴더 선택</button>' +
              '<button type="button" class="lu-btn" id="lu-po-folder-clear">' +
                '<i class="fa-solid fa-xmark" aria-hidden="true"></i>해제</button>' +
            '</div>' +
          '</div>' +
        '</details>'
      );
    }

    /* ---------- 고정값 (접이식) ---------- */

    _settingsToggle() {
      const s = this.settings || {};

      return (
        '<details class="lu-po-toggle" id="lu-po-settings-toggle">' +
          '<summary class="lu-po-toggle__summary">' +
            '<i class="fa-solid fa-thumbtack lu-po-toggle__icon" aria-hidden="true"></i>' +
            '<span class="lu-po-toggle__title">고정값</span>' +
            '<span class="lu-po-toggle__hint">송화인명 · 전번 · 주소 · 우편번호</span>' +
            '<i class="fa-solid fa-chevron-down lu-po-toggle__arrow" aria-hidden="true"></i>' +
          '</summary>' +
          '<div class="lu-po-toggle__body">' +
            '<div class="lu-po-fields">' +
              '<label class="lu-form__field"><span class="lu-form__label">송화인명</span>' +
                '<input type="text" id="lu-po-sender-name" class="lu-form__input" autocomplete="off" value="' +
                  escapeHtml(s.senderName) + '"></label>' +
              '<label class="lu-form__field"><span class="lu-form__label">송화인전번</span>' +
                '<input type="text" id="lu-po-sender-phone" class="lu-form__input" autocomplete="off" value="' +
                  escapeHtml(s.senderPhone) + '"></label>' +
              '<label class="lu-form__field"><span class="lu-form__label">보내는 사람 주소</span>' +
                '<input type="text" id="lu-po-sender-address" class="lu-form__input" autocomplete="off" value="' +
                  escapeHtml(s.senderAddress) + '"></label>' +
              '<label class="lu-form__field"><span class="lu-form__label">보내는 사람 우편번호</span>' +
                '<input type="text" id="lu-po-sender-zip" class="lu-form__input" autocomplete="off" value="' +
                  escapeHtml(s.senderZip) + '"></label>' +
            '</div>' +
          '</div>' +
        '</details>'
      );
    }

    _resultPanel() {
      return (
        '<div class="lu-panel lu-po-result">' +
          '<div class="lu-panel__toolbar">' +
            '<button type="button" class="lu-btn lu-btn--danger" id="lu-po-delete-selected">' +
              '<i class="fa-solid fa-trash" aria-hidden="true"></i>삭제</button>' +
            '<div class="lu-panel__search">' +
              '<i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>' +
              '<input type="text" id="lu-po-search" placeholder="수취인명 · 상품명 · 도매상품명 · 주소 검색" aria-label="검색">' +
            '</div>' +
            '<div class="lu-po-stats">' +
              '<span class="lu-po-stat is-merge">합배송 <b id="lu-po-stat-merge">0</b>건</span>' +
              '<span class="lu-po-stat is-keep">킵 <b id="lu-po-stat-keep">0</b>건</span>' +
              '<span class="lu-po-stat is-ok">매칭 <b id="lu-po-stat-matched">0</b>건</span>' +
              '<span class="lu-po-stat is-miss">미매칭 <b id="lu-po-stat-missed">0</b>건</span>' +
            '</div>' +
            '<span class="lu-panel__count" id="lu-po-count">총 0건</span>' +
            '<button type="button" class="lu-btn" id="lu-po-delete-cond">' +
              '<i class="fa-solid fa-filter-circle-xmark" aria-hidden="true"></i>조건 삭제</button>' +
            '<button type="button" class="lu-btn" id="lu-po-summary">' +
              '<i class="fa-solid fa-clipboard-list" aria-hidden="true"></i>발주정보</button>' +
            '<button type="button" class="lu-btn lu-btn--primary" id="lu-po-download" disabled>' +
              '<i class="fa-solid fa-download" aria-hidden="true"></i>다운로드</button>' +
          '</div>' +
          '<div class="lu-panel__body">' +
            '<p class="lu-panel__empty" id="lu-po-empty">' +
              '<i class="fa-solid fa-table-cells" aria-hidden="true"></i>' +
              '파일을 등록하고 [변환]을 누르면 발주서 내용이 여기에 표시됩니다.</p>' +
            '<div class="lu-po-table-wrap" id="lu-po-table-wrap" hidden></div>' +
          '</div>' +
        '</div>'
      );
    }

    bind(mountEl) {
      this.mountEl = mountEl;

      this.templateInput = mountEl.querySelector('#lu-po-template-input');
      this.ableyInput = mountEl.querySelector('#lu-po-abley-input');
      this.templateStatusEl = mountEl.querySelector('#lu-po-template-status');
      this.folderStatusEl = mountEl.querySelector('#lu-po-folder-status');
      this.ableyStatusEl = mountEl.querySelector('#lu-po-abley-status');
      this.noticeEl = mountEl.querySelector('#lu-po-notice');
      this.tableWrapEl = mountEl.querySelector('#lu-po-table-wrap');
      this.emptyEl = mountEl.querySelector('#lu-po-empty');
      this.countEl = mountEl.querySelector('#lu-po-count');
      this.convertBtn = mountEl.querySelector('#lu-po-convert');
      this.downloadBtn = mountEl.querySelector('#lu-po-download');
      this.searchEl = mountEl.querySelector('#lu-po-search');
      this.conditionBtn = mountEl.querySelector('#lu-po-delete-cond');
      this.summaryBtn = mountEl.querySelector('#lu-po-summary');
      this.deleteSelectedBtn = mountEl.querySelector('#lu-po-delete-selected');
      this.statMergeEl = mountEl.querySelector('#lu-po-stat-merge');
      this.statKeepEl = mountEl.querySelector('#lu-po-stat-keep');
      this.statMatchedEl = mountEl.querySelector('#lu-po-stat-matched');
      this.statMissedEl = mountEl.querySelector('#lu-po-stat-missed');

      mountEl.querySelector('#lu-po-folder-pick')
        .addEventListener('click', () => this._onFolderPick());
      mountEl.querySelector('#lu-po-folder-clear')
        .addEventListener('click', () => this._onFolderClear());

      mountEl.querySelector('#lu-po-template-pick')
        .addEventListener('click', () => this.templateInput.click());
      this.templateInput.addEventListener('change', () => this._onTemplatePicked());

      mountEl.querySelector('#lu-po-template-clear')
        .addEventListener('click', () => this._onTemplateClear());

      mountEl.querySelector('#lu-po-abley-pick')
        .addEventListener('click', () => this.ableyInput.click());
      this.ableyInput.addEventListener('change', () => this._onAbleyPicked());

      this._settingFields().forEach((field) => {
        field.el.addEventListener('input', () => this._saveSettings());
      });

      this.convertBtn.addEventListener('click', () => this._convert());
      this.downloadBtn.addEventListener('click', () => this._download());

      this.searchEl.addEventListener('input', () => {
        this.keyword = this.searchEl.value.trim();
        this._applyFilter();
      });

      this.deleteSelectedBtn.addEventListener('click', () => this._deleteChecked());
      this.conditionBtn.addEventListener('click', () => this._openConditionDelete());
      this.summaryBtn.addEventListener('click', () => this._openSummary());

      /* 표 헤더 전체 선택 체크박스 */
      this.tableWrapEl.addEventListener('change', (event) => {
        if (event.target.id === 'lu-po-check-all') this._toggleAllChecks(event.target.checked);
      });

      /* 다른 탭으로 이동했다 돌아와도 이전 데이터·검색어·파일 상태를 그대로 복원 */
      if (this.ableyFile) this.ableyStatusEl.textContent = this.ableyFile.name;
      this.searchEl.value = this.keyword;
      if (this.orderRows.length) this._renderRows();
    }

    _settingFields() {
      return [
        { key: 'senderName', el: this.mountEl.querySelector('#lu-po-sender-name') },
        { key: 'senderPhone', el: this.mountEl.querySelector('#lu-po-sender-phone') },
        { key: 'senderAddress', el: this.mountEl.querySelector('#lu-po-sender-address') },
        { key: 'senderZip', el: this.mountEl.querySelector('#lu-po-sender-zip') }
      ];
    }

    _saveSettings() {
      const settings = {};

      this._settingFields().forEach((field) => {
        settings[field.key] = field.el ? field.el.value.trim() : '';
      });

      this.settings = Store.saveSettings(settings);
    }

    _notice(message) {
      if (!this.noticeEl) return;
      this.noticeEl.textContent = message;
      this.noticeEl.hidden = false;
    }

    _clearNotice() {
      if (!this.noticeEl) return;
      this.noticeEl.textContent = '';
      this.noticeEl.hidden = true;
    }

    _renderFolderStatus() {
      if (!this.folderStatusEl) return;
      const hint = this.saveDir || '설정 안 됨 — 기본 다운로드';
      this.folderStatusEl.textContent = hint;
      this.folderStatusEl.title = hint;
    }

    async _onFolderPick() {
      const bridge = window.AppBridge;
      if (!bridge || !bridge.pickOrderFolder) {
        this._notice('저장 폴더는 데스크톱 앱에서만 설정할 수 있습니다.');
        return;
      }

      try {
        const dir = await bridge.pickOrderFolder();
        if (!dir) return;
        this.saveDir = Store.saveSaveDir(dir);
        this._renderFolderStatus();
        this._clearNotice();
      } catch (error) {
        this._notice('저장 폴더를 설정하지 못했습니다: ' + ((error && error.message) || ''));
      }
    }

    _onFolderClear() {
      this.saveDir = '';
      Store.saveSaveDir('');
      this._renderFolderStatus();
    }

    async _onTemplatePicked() {
      const file = this.templateInput.files[0];
      this.templateInput.value = '';
      if (!file) return;

      try {
        this.templateInfo = await Store.saveTemplate(file);
        this.templateStatusEl.textContent = this.templateInfo.name;
        this._clearNotice();
      } catch (error) {
        this._notice('발주서 파일을 저장하지 못했습니다: ' + ((error && error.message) || ''));
      }
    }

    _onTemplateClear() {
      if (!this.templateInfo) return;

      new window.LuviniAdmin.AdminConfirmModal().open(this.mountEl.closest('.lu-admin'), {
        title: '발주서 파일 해제',
        message: '등록된 거래처 발주서 파일을 해제할까요?',
        confirmLabel: '해제',
        onConfirm: async () => {
          await Store.clearTemplate();
          this.templateInfo = null;
          this.templateStatusEl.textContent = '등록된 파일 없음';
        }
      });
    }

    _onAbleyPicked() {
      const file = this.ableyInput.files[0];
      if (!file) return;

      this.ableyFile = file;
      this.ableyStatusEl.textContent = file.name;
      this._resetResult();
    }

    /* ---------- 변환 ---------- */

    async _convert() {
      if (!this.templateInfo) {
        this._notice('거래처 발주서 파일을 먼저 등록하세요.');
        return;
      }

      if (!this.ableyFile) {
        this._notice('에이블리 주문 내역 파일을 선택하세요.');
        return;
      }

      const label = this.convertBtn.innerHTML;
      this.convertBtn.disabled = true;
      this.convertBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>변환 중…';

      try {
        const buffer = await this.ableyFile.arrayBuffer();
        const orders = Service.parseAbley(buffer);

        if (!orders.length) {
          this._notice('에이블리 파일에서 주문 데이터를 찾지 못했습니다.');
          return;
        }

        const [productData, inventory] = await Promise.all([
          window.LuviniAdmin.AdminRepository.getProductInfo(),
          window.LuviniAdmin.AdminRepository.getInventory()
        ]);

        this.stockGroups = inventory.groups || [];
        this.orderRows = Service.buildOrderRows(orders, Store.getSettings(), productData.rows || []);
        this.keyword = '';
        if (this.searchEl) this.searchEl.value = '';
        this._renderRows();
        this._clearNotice();
      } catch (error) {
        this._notice('변환에 실패했습니다: ' + ((error && error.message) || ''));
      } finally {
        this.convertBtn.disabled = false;
        this.convertBtn.innerHTML = label;
      }
    }

    /* ---------- 결과 표 ---------- */

    /** 현재 데이터(this.orderRows)로 표를 다시 그린다 */
    _renderRows() {
      /* 배송지 주소가 같은 주문은 "(합)", 재고가 남아 있는 주문은 "(킵)" 표시 + 재고 소모 계획 계산 */
      Service.applyStockPlan(this.orderRows, this.stockGroups);

      const hasRows = this.orderRows.length > 0;

      this.emptyEl.hidden = hasRows;
      this.tableWrapEl.hidden = !hasRows;
      this.downloadBtn.disabled = !hasRows;

      if (hasRows) {
        this.tableWrapEl.innerHTML = this._tableTemplate(this.orderRows);
        this._enableColumnResize();
      } else {
        this.tableWrapEl.innerHTML = '';
      }

      this._applyFilter();
    }

    /** 기본 열 너비 (px) — COLUMNS.width 기준 */
    _defaultWidths() {
      const widths = {};
      COLUMNS.forEach(function (col) { widths[col.key] = col.width; });
      return widths;
    }

    _tableTemplate(rows) {
      /* 저장된 너비가 있으면 우선 적용 (없으면 기본값) */
      const widths = Object.assign(this._defaultWidths(), Store.getColumnWidths());

      const colWidth = function (col) {
        return Number(widths[col.key] || col.width);
      };

      const total = COLUMNS.reduce(function (sum, col) { return sum + colWidth(col); }, 0);

      const colgroup = '<colgroup>' +
        COLUMNS.map(function (col) {
          return '<col data-col="' + col.key + '" style="width:' + colWidth(col) + 'px">';
        }).join('') +
      '</colgroup>';

      const head = '<tr>' +
        COLUMNS.map(function (col, index) {
          let cls = '';
          let inner = escapeHtml(col.label);

          if (col.key === 'check') {
            cls = ' class="lu-po-table__check"';
            inner = '<input type="checkbox" id="lu-po-check-all" title="전체 선택" aria-label="전체 선택">';
          } else if (col.key === 'no') {
            cls = ' class="lu-table__no"';
          } else if (col.key === 'status') {
            cls = ' class="lu-po-table__status"';
          }

          /* 첫 열(체크)과 마지막 열을 제외한 각 헤더 오른쪽에 너비 조절 손잡이 */
          const handle = index > 0 && index < COLUMNS.length - 1
            ? '<span class="lu-po-col-resize" data-col="' + col.key + '" title="드래그하여 너비 조절"></span>'
            : '';

          return '<th' + cls + '>' + inner + handle + '</th>';
        }).join('') +
      '</tr>';

      /* 상품 블록별 교차 행 배경 (A상품 → B상품 → C상품 … 순서로 배경이 번갈아 바뀜) */
      let blockIndex = -1;
      let lastProductKey = null;

      const body = rows.map((row, index) => {
        const productKey = row.productCode || row.productName || '';

        if (productKey !== lastProductKey) {
          blockIndex += 1;
          lastProductKey = productKey;
        }

        const classes = [];

        if (row.insufficient) classes.push('is-insufficient');
        else if (!row.matched) classes.push('is-miss');
        if (blockIndex % 2 === 1) classes.push('is-stripe');

        const cells = COLUMNS.map(function (col) {
          if (col.key === 'check') {
            return '<td class="lu-po-table__check">' +
              '<input type="checkbox" class="lu-po-row-check" data-index="' + index + '" aria-label="선택"></td>';
          }

          if (col.key === 'no') return '<td class="lu-table__no">' + (index + 1) + '</td>';

          if (col.key === 'status') {
            let badge = row.matched
              ? '<span class="lu-po-badge is-ok">매칭</span>'
              : '<span class="lu-po-badge is-miss">미매칭</span>';

            if (row.optionMismatch) badge = '<span class="lu-po-badge is-miss">옵션미매칭</span>';
            else if (row.insufficient) badge = '<span class="lu-po-badge is-insufficient">재고없음</span>';

            return '<td class="lu-po-table__status">' + badge + '</td>';
          }

          return '<td contenteditable="true" data-col="' + col.key + '">' +
            escapeHtml(row.values[col.key]) + '</td>';
        }).join('');

        return '<tr data-index="' + index + '"' +
          ' data-matched="' + (row.matched ? '1' : '0') + '"' +
          ' data-color="' + escapeHtml(row.color || '') + '"' +
          ' data-product="' + escapeHtml(row.productName || '') + '"' +
          ' data-option="' + escapeHtml(row.optionText || '') + '"' +
          ' data-code="' + escapeHtml(row.productCode || '') + '"' +
          ' data-order="' + escapeHtml(row.orderNo || '') + '"' +
          ' data-clearance="' + (row.clearance ? '1' : '0') + '"' +
          ' data-option-mismatch="' + (row.optionMismatch ? '1' : '0') + '"' +
          ' data-insufficient="' + (row.insufficient ? '1' : '0') + '"' +
          ' data-stock-applied="' + (row.stockApplied ? '1' : '0') + '"' +
          ' data-source-code="' + escapeHtml((row.stockSource && row.stockSource.productCode) || '') + '"' +
          ' data-source-option="' + escapeHtml((row.stockSource && row.stockSource.option) || '') + '"' +
          ' data-source-label="' + escapeHtml(row.sourceLabel || '') + '"' +
          (classes.length ? ' class="' + classes.join(' ') + '"' : '') + '>' + cells + '</tr>';
      }).join('');

      return (
        '<table class="lu-table lu-table--po" style="width:' + total + 'px">' +
          colgroup +
          '<thead>' + head + '</thead>' +
          '<tbody>' + body + '</tbody>' +
        '</table>'
      );
    }

    /** 열 너비 드래그 조절 → localStorage에 저장 (다음에도 유지) */
    _enableColumnResize() {
      const table = this.tableWrapEl.querySelector('table');
      if (!table) return;

      const cols = Array.prototype.slice.call(table.querySelectorAll('colgroup col'));

      this.tableWrapEl.querySelectorAll('.lu-po-col-resize').forEach(function (handle) {
        handle.addEventListener('mousedown', function (event) {
          event.preventDefault();
          event.stopPropagation();

          const key = handle.dataset.col;
          const col = cols.filter(function (c) { return c.dataset.col === key; })[0];
          if (!col) return;

          const startX = event.clientX;
          const startWidth = col.getBoundingClientRect().width;
          const startTableWidth = table.getBoundingClientRect().width;
          let lastWidth = startWidth;

          function onMove(moveEvent) {
            lastWidth = Math.max(48, startWidth + (moveEvent.clientX - startX));
            col.style.width = lastWidth + 'px';
            table.style.width = (startTableWidth + (lastWidth - startWidth)) + 'px';
          }

          function onUp() {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);

            const widths = Store.getColumnWidths();
            widths[key] = Math.round(lastWidth);
            Store.saveColumnWidths(widths);
          }

          document.addEventListener('mousemove', onMove);
          document.addEventListener('mouseup', onUp);
        });
      });
    }

    /** 표에서 편집된 값 수집 */
    _collectRows() {
      const rows = [];

      this.tableWrapEl.querySelectorAll('tbody tr').forEach(function (tr) {
        const values = {};

        tr.querySelectorAll('td[data-col]').forEach(function (td) {
          values[td.dataset.col] = td.textContent.trim();
        });

        rows.push({
          index: Number(tr.dataset.index),
          values: values,
          matched: tr.dataset.matched === '1',
          color: tr.dataset.color || '',
          productName: tr.dataset.product || '',
          optionText: tr.dataset.option || '',
          productCode: tr.dataset.code || '',
          orderNo: tr.dataset.order || '',
          clearance: tr.dataset.clearance === '1',
          optionMismatch: tr.dataset.optionMismatch === '1',
          insufficient: tr.dataset.insufficient === '1',
          stockApplied: tr.dataset.stockApplied === '1',
          stockSource: tr.dataset.sourceCode
            ? { productCode: tr.dataset.sourceCode, option: tr.dataset.sourceOption || '' }
            : null,
          sourceLabel: tr.dataset.sourceLabel || ''
        });
      });

      return rows;
    }

    /* ---------- 검색 · 삭제 · 발주정보 ---------- */

    /** 편집된 표 값을 상태(this.orderRows)에 반영 */
    _syncRows() {
      const rows = this.orderRows;

      this.tableWrapEl.querySelectorAll('tbody tr').forEach(function (tr) {
        const row = rows[Number(tr.dataset.index)];
        if (!row) return;

        tr.querySelectorAll('td[data-col]').forEach(function (td) {
          row.values[td.dataset.col] = td.textContent.trim();
        });
      });
    }

    /** 검색어로 행 필터링 (일치하지 않는 행은 숨김) + 상태 요약 갱신 */
    _applyFilter() {
      const keyword = (this.keyword || '').toLowerCase();
      let visible = 0;
      let merged = 0;
      let matched = 0;
      let missed = 0;
      let kept = 0;

      this.tableWrapEl.querySelectorAll('tbody tr').forEach(function (tr) {
        let match = true;

        if (keyword) {
          let text = '';
          tr.querySelectorAll('td[data-col]').forEach(function (td) { text += ' ' + td.textContent; });
          match = text.toLowerCase().indexOf(keyword) !== -1;
        }

        tr.classList.toggle('is-hidden', !match);
        if (!match) return;

        visible += 1;

        if (tr.dataset.matched === '1') matched += 1;
        else missed += 1;

        /* 합배송: 상품명이 "(합)"으로 시작하는 행 · 킵: "(킵)" 이 표시된 행 */
        const specCell = tr.querySelector('td[data-col="E"]');
        const specText = specCell ? specCell.textContent : '';

        if (specText.indexOf('(합)') === 0) merged += 1;
        if (specText.indexOf('(킵)') !== -1) kept += 1;
      });

      const total = this.orderRows.length;
      this.countEl.textContent = this.keyword
        ? '검색 ' + visible + '건 / 전체 ' + total + '건'
        : '총 ' + total + '건';

      /* 상태 요약 (검색으로 화면에 보이는 행 기준) */
      this.statMergeEl.textContent = merged;
      this.statKeepEl.textContent = kept;
      this.statMatchedEl.textContent = matched;
      this.statMissedEl.textContent = missed;
    }

    /** 체크된 행 삭제 (개별 / 다중 선택) */
    _deleteChecked() {
      const indices = [];

      this.tableWrapEl.querySelectorAll('input.lu-po-row-check:checked').forEach(function (checkbox) {
        indices.push(Number(checkbox.dataset.index));
      });

      if (!indices.length) {
        this._notice('삭제할 주문건을 선택하세요.');
        return;
      }

      new window.LuviniAdmin.AdminConfirmModal().open(this.mountEl.closest('.lu-admin'), {
        title: '선택 삭제',
        message: '선택한 ' + indices.length + '건의 주문건을 삭제할까요?',
        confirmLabel: '삭제',
        onConfirm: () => {
          this._syncRows();
          this.orderRows = this.orderRows.filter(function (row, index) {
            return indices.indexOf(index) === -1;
          });
          this._renderRows();
        }
      });
    }

    /** 헤더 전체 선택 (검색으로 숨겨진 행은 제외) */
    _toggleAllChecks(checked) {
      this.tableWrapEl.querySelectorAll('tbody tr').forEach(function (tr) {
        if (tr.classList.contains('is-hidden')) return;

        const checkbox = tr.querySelector('input.lu-po-row-check');
        if (checkbox) checkbox.checked = checked;
      });
    }

    /** 조건 삭제 모달 — 상품 선택 → 옵션 선택 → 삭제할 목록에 추가 → 최종 삭제 */
    _openConditionDelete() {
      if (!this.orderRows.length) {
        this._notice('삭제할 데이터가 없습니다.');
        return;
      }

      /* 상품 / 옵션별 건수 집계 (삽입 순서 유지) */
      const products = [];
      const productMap = {};

      this.orderRows.forEach(function (row) {
        const product = row.productName || '(상품명 없음)';
        const color = row.color || '(옵션 없음)';

        if (!productMap[product]) {
          productMap[product] = { name: product, count: 0, colorOrder: [], colors: {} };
          products.push(productMap[product]);
        }

        const info = productMap[product];

        info.count += 1;

        if (!Object.prototype.hasOwnProperty.call(info.colors, color)) {
          info.colors[color] = 0;
          info.colorOrder.push(color);
        }

        info.colors[color] += 1;
      });

      const modal = document.createElement('div');
      modal.className = 'lu-modal';
      modal.innerHTML = this._conditionDeleteTemplate();
      this.mountEl.closest('.lu-admin').appendChild(modal);

      const productsEl = modal.querySelector('#lu-del-products');
      const optionsEl = modal.querySelector('#lu-del-options');
      const optionsTitleEl = modal.querySelector('#lu-del-options-title');
      const listEl = modal.querySelector('#lu-del-list');
      const errorEl = modal.querySelector('.lu-form__error');

      let selectedProduct = null;
      let deletionList = [];   /* [{ product, color }] — color '' 이면 상품 전체 */

      const findProduct = function (name) {
        return products.filter(function (p) { return p.name === name; })[0];
      };

      /* 상품 목록 (클릭하여 선택) */
      productsEl.innerHTML = products.map(function (product) {
        return '<button type="button" class="lu-del-product" data-product="' + escapeHtml(product.name) + '">' +
          '<span class="lu-del-product__name">' + escapeHtml(product.name) + '</span>' +
          '<span class="lu-del-count">' + product.count + '건</span></button>';
      }).join('');

      /* 옵션 목록 다시 그리기 (이미 추가된 옵션은 선택 불가로 표시) */
      const renderOptions = function () {
        const product = selectedProduct ? findProduct(selectedProduct) : null;

        optionsTitleEl.textContent = product ? '옵션 · ' + product.name : '옵션';

        if (!product) {
          optionsEl.innerHTML = '<p class="lu-del-hint">상품을 선택하면 옵션이 표시됩니다.</p>';
          return;
        }

        optionsEl.innerHTML = product.colorOrder.map(function (color) {
          const added = deletionList.some(function (item) {
            return item.product === product.name && (item.color === color || item.color === '');
          });

          return '<label class="lu-del-option"><input type="checkbox" value="' + escapeHtml(color) + '"' +
            (added ? ' checked disabled' : '') + '>' +
            escapeHtml(color) + ' <span class="lu-del-count">' + product.colors[color] + '건</span></label>';
        }).join('');
      };

      /* 삭제할 목록 다시 그리기 */
      const renderList = function () {
        if (!deletionList.length) {
          listEl.innerHTML = '<p class="lu-del-hint">아직 추가된 항목이 없습니다.</p>';
          return;
        }

        listEl.innerHTML = deletionList.map(function (item, index) {
          return '<div class="lu-del-item">' +
            '<span class="lu-del-item__text">' + escapeHtml(item.product) + ' · ' +
              escapeHtml(item.color || '전체') + '</span>' +
            '<button type="button" class="lu-del-item__remove" data-index="' + index + '" title="목록에서 제거">' +
              '<i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>';
        }).join('');
      };

      renderOptions();
      renderList();

      /* 상품 선택 */
      productsEl.addEventListener('click', function (event) {
        const button = event.target.closest('.lu-del-product');
        if (!button) return;

        selectedProduct = button.dataset.product;

        productsEl.querySelectorAll('.lu-del-product').forEach(function (el) {
          el.classList.toggle('is-active', el === button);
        });

        errorEl.hidden = true;
        renderOptions();
      });

      /* 목록에서 제거 */
      listEl.addEventListener('click', function (event) {
        const button = event.target.closest('.lu-del-item__remove');
        if (!button) return;

        deletionList.splice(Number(button.dataset.index), 1);
        renderList();
        renderOptions();
      });

      /* 옵션 → 삭제할 목록에 추가 (옵션 미선택 시 상품 전체 추가) */
      modal.querySelector('#lu-del-add').addEventListener('click', () => {
        if (!selectedProduct) {
          errorEl.textContent = '상품을 선택하세요.';
          errorEl.hidden = false;
          return;
        }

        const checked = Array.prototype.slice.call(
          optionsEl.querySelectorAll('input:checked:not(:disabled)')
        ).map(function (input) { return input.value; });

        const items = checked.length
          ? checked.map(function (color) { return { product: selectedProduct, color: color }; })
          : [{ product: selectedProduct, color: '' }];

        /* 기존 항목 정리 — 특정 옵션 추가 시 '전체' 제거, 전체 추가 시 기존 항목 제거 */
        deletionList = deletionList.filter(function (entry) {
          if (entry.product !== selectedProduct) return true;
          return checked.length ? entry.color !== '' : false;
        });

        items.forEach(function (item) {
          const exists = deletionList.some(function (entry) {
            return entry.product === item.product && entry.color === item.color;
          });

          if (!exists) deletionList.push(item);
        });

        errorEl.hidden = true;
        renderList();
        renderOptions();
      });

      const close = function () { modal.remove(); };
      modal.querySelector('[data-action="cancel"]').addEventListener('click', close);
      modal.addEventListener('mousedown', function (event) {
        if (event.target === modal) close();
      });

      modal.querySelector('[data-action="confirm"]').addEventListener('click', () => {
        if (!deletionList.length) {
          errorEl.textContent = '삭제할 항목을 목록에 추가하세요.';
          errorEl.hidden = false;
          return;
        }

        /* { 상품명: [옵션...] } 형태로 변환 (옵션 배열이 비면 상품 전체) */
        const selection = {};
        deletionList.forEach(function (item) {
          if (!selection[item.product]) selection[item.product] = [];
          if (item.color) selection[item.product].push(item.color);
        });

        close();
        this._applyConditionDelete(selection);
      });
    }

    _conditionDeleteTemplate() {
      return (
        '<div class="lu-modal__dialog lu-del-dialog" role="dialog" aria-modal="true" aria-label="조건 삭제">' +
          '<h2 class="lu-modal__title">조건 삭제</h2>' +
          '<p class="lu-modal__message">상품을 선택하고 옵션을 고른 뒤 [목록에 추가]하세요. ' +
            '여러 상품을 추가한 뒤 [삭제]를 누르면 한 번에 삭제됩니다.</p>' +

          '<p class="lu-del-label">상품</p>' +
          '<div class="lu-del-scroll" id="lu-del-products"></div>' +

          '<p class="lu-del-label" id="lu-del-options-title">옵션</p>' +
          '<div class="lu-del-scroll" id="lu-del-options">' +
            '<p class="lu-del-hint">상품을 선택하면 옵션이 표시됩니다.</p>' +
          '</div>' +
          '<div class="lu-del-addrow">' +
            '<span class="lu-del-note">옵션을 선택하지 않으면 상품 전체가 추가됩니다.</span>' +
            '<button type="button" class="lu-btn" id="lu-del-add">' +
              '<i class="fa-solid fa-plus" aria-hidden="true"></i>목록에 추가</button>' +
          '</div>' +

          '<p class="lu-del-label">삭제할 목록</p>' +
          '<div class="lu-del-scroll lu-del-scroll--list" id="lu-del-list">' +
            '<p class="lu-del-hint">아직 추가된 항목이 없습니다.</p>' +
          '</div>' +

          '<p class="lu-form__error" hidden></p>' +
          '<div class="lu-modal__actions">' +
            '<button type="button" class="lu-btn" data-action="cancel">취소</button>' +
            '<button type="button" class="lu-btn lu-btn--danger" data-action="confirm">삭제</button>' +
          '</div>' +
        '</div>'
      );
    }

    /** 선택 결과 적용 — { 상품명: [옵션...] } (옵션 배열이 비면 상품 전체 삭제) */
    _applyConditionDelete(selection) {
      this._syncRows();

      this.orderRows = this.orderRows.filter(function (row) {
        const product = row.productName || '(상품명 없음)';

        if (!Object.prototype.hasOwnProperty.call(selection, product)) return true;   /* 선택 안 된 상품 → 유지 */

        const colors = selection[product];
        if (!colors.length) return false;                                             /* 옵션 미선택 → 상품 전체 삭제 */

        return colors.indexOf(row.color || '(옵션 없음)') === -1;                      /* 선택된 옵션만 삭제 */
      });

      this._renderRows();
    }

    /** 발주정보 팝업 열기 (오늘 픽업 예정인 교환건 반영) */
    async _openSummary() {
      this._syncRows();

      const rows = this._collectRows();
      let exchanges = [];

      try {
        const data = await window.LuviniAdmin.AdminRepository.getExchange();
        exchanges = (data && data.rows) || [];
      } catch (error) {
        exchanges = [];   /* 교환 정보를 못 받아도 발주정보는 그대로 표시 */
      }

      const todayKey = window.LuviniAdmin.DateUtil.toKey(new Date());
      const pickups = window.LuviniAdmin.PurchaseOrderService.pickPickupRows(exchanges, todayKey);

      /* 발주 주문이 없어도 오늘 픽업 교환건이 있으면 팝업을 엽니다 */
      if (!rows.length && !pickups.length) {
        this._notice('발주정보로 만들 데이터가 없습니다.');
        return;
      }

      this.summaryModal.open(this.mountEl.closest('.lu-admin'), rows, exchanges);
    }

    _resetResult() {
      this.orderRows = [];
      this.keyword = '';
      if (this.searchEl) this.searchEl.value = '';
      this.countEl.textContent = '총 0건';
      this.tableWrapEl.innerHTML = '';
      this.tableWrapEl.hidden = true;
      this.emptyEl.hidden = false;
      this.downloadBtn.disabled = true;
    }

    /* ---------- 다운로드 ---------- */

    async _download() {
      if (!this.templateInfo) {
        this._notice('거래처 발주서 파일을 먼저 등록하세요.');
        return;
      }

      const rows = this._collectRows();
      if (!rows.length) {
        this._notice('변환된 데이터가 없습니다.');
        return;
      }

      /* 현재 표 기준 재고 소모 계획 계산 — 실제 반영은 확인 후 */
      const plan = Service.applyStockPlan(rows, this.stockGroups);

      /* 재고정리 상품은 남은 재고 안에서만 판매 → 재고가 부족한 주문은 발주서에서 제외 */
      const insufficient = rows.filter(function (row) { return row.insufficient; });
      const targets = rows.filter(function (row) { return !row.insufficient; });

      const excludedNotice = insufficient.length
        ? '재고 부족 ' + insufficient.length + '건은 발주서에서 제외되었습니다: ' +
          insufficient.map(function (row) {
            return (row.productName || '상품명 없음') + ' / ' + (row.optionText || '옵션 없음');
          }).join(', ')
        : '';

      if (excludedNotice) this._notice(excludedNotice);

      if (!targets.length) return;

      if (!plan.length) {
        try {
          await this._downloadFile(targets);
          if (excludedNotice) this._notice(excludedNotice);
        } catch (error) {
          /* 오류 안내는 _downloadFile 에서 표시 */
        }
        return;
      }

      this.stockModal.open(this.mountEl.closest('.lu-admin'), {
        plan: plan,
        onConfirm: async () => {
          await this._applyStockChanges(plan);
          await this._downloadFile(targets);
          this._markStockApplied(targets);
          await this._refreshStockGroups();

          /* 반영된 재고 기준으로 표를 다시 그림 (재고 반영 표시 유지 · 중복 차감 방지) */
          this._renderRows();

          if (excludedNotice) this._notice(excludedNotice);
        }
      });
    }

    /** 현재 행 값으로 발주서 파일 생성 · 다운로드 */
    async _downloadFile(rows) {
      const label = this.downloadBtn.innerHTML;
      this.downloadBtn.disabled = true;
      this.downloadBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>생성 중…';

      try {
        const template = await Store.getTemplate();
        if (!template) throw new Error('등록된 발주서 파일을 불러올 수 없습니다.');

        const blob = await Service.writeToTemplate(template.buffer, rows);
        const fileName = buildOrderFileName();
        const bridge = window.AppBridge;

        if (this.saveDir && bridge && bridge.saveOrderFile) {
          /* 지정 폴더에 바로 저장 → 저장된 파일이 보이도록 폴더 열기 */
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const saved = await bridge.saveOrderFile(this.saveDir, fileName, bytes);
          if (!saved || !saved.ok) {
            throw new Error((saved && saved.error) || '파일을 저장하지 못했습니다.');
          }
          if (bridge.revealOrderFile) await bridge.revealOrderFile(saved.path);
          this._clearNotice();
          window.LuviniAdmin.AdminToast.show('저장 완료', {
            container: this.mountEl.closest('.lu-admin'),
            detail: saved.path
          });
        } else {
          this._saveBlob(blob, fileName);
          this._clearNotice();
        }
      } catch (error) {
        this._notice('다운로드에 실패했습니다: ' + ((error && error.message) || ''));
        throw error;
      } finally {
        this.downloadBtn.disabled = false;
        this.downloadBtn.innerHTML = label;
      }
    }

    /** 재고 반영 — 일반 재고 차감 · 반품 재고 차감(모두 소진되면 반품건 삭제) */
    async _applyStockChanges(plan) {
      const Repo = window.LuviniAdmin.AdminRepository;

      /* 일반 재고: 상품별로 모아 옵션 수량 일괄 반영 */
      const byProduct = {};

      plan.forEach(function (item) {
        if (item.type !== 'general') return;

        if (!byProduct[item.productCode]) {
          byProduct[item.productCode] = {
            product: { code: item.productCode, name: item.productName },
            entries: []
          };
        }

        byProduct[item.productCode].entries.push({ option: item.option, quantity: item.after });
      });

      const codes = Object.keys(byProduct);

      for (let i = 0; i < codes.length; i += 1) {
        await Repo.saveStock(byProduct[codes[i]].product, byProduct[codes[i]].entries);
      }

      /* 반품 재고: 반품건별 수량 차감, 0이 되면 반품건 삭제 */
      for (let i = 0; i < plan.length; i += 1) {
        const item = plan[i];
        if (item.type !== 'return') continue;

        if (item.after > 0) {
          await Repo.updateReturn(item.returnId, {
            product: { code: item.productCode, name: item.productName },
            customerName: item.customerName,
            option: item.option,
            quantity: item.after
          });
        } else {
          await Repo.deleteReturn(item.returnId);
        }
      }
    }

    /** 재고 반영이 끝난 행 표시 — 같은 주문을 다시 다운로드해도 재고가 중복 차감되지 않도록 */
    _markStockApplied(rows) {
      const list = this.orderRows;

      rows.forEach(function (row) {
        if (!row.stockUsed) return;
        if (list[row.index]) list[row.index].stockApplied = true;
      });
    }

    /** 반영된 재고 잔여 다시 읽기 (같은 주문으로 재고가 두 번 차감되지 않도록) */
    async _refreshStockGroups() {
      const data = await window.LuviniAdmin.AdminRepository.getInventory();
      this.stockGroups = data.groups || [];
    }

    _saveBlob(blob, fileName) {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');

      anchor.href = url;
      anchor.download = fileName || '거래처 발주서.xlsx';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();

      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }
  }

  window.LuviniAdmin.pages['purchase-order'] = new PurchaseOrderPage();
})();
