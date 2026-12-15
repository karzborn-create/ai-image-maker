/* ============================================================
   AI Image Maker — AttachmentCleanup 서비스
   작업영역 생성 후 N일(기본 15일) 지난 첨부 이미지를 자동 정리
   - 작업영역 상태에서 첨부 목록 제거 + 로컬 Blob 삭제
   - 생성 결과 이미지(R2)·설정·프롬프트 썸네일·에셋 이미지는 건드리지 않음
   - 앱 시작 시 하루 1회만 실행
   ============================================================ */
(function () {
  'use strict';

  window.App = window.App || {};

  const WS_KEY = 'ai-image-maker-workspaces';
  const STATE_KEY_PREFIX = 'ai-image-maker-state:';
  const PRODUCT_TAB_ID = 'tab-product';
  const ATTACHMENT_PREFIX = 'attachment:';
  const LAST_RUN_KEY = 'ai-image-maker-attachment-cleanup-at';
  const TTL_DAYS = 15; // 작업영역 생성 후 첨부 이미지 유지 기간(일)
  const DAY_MS = 24 * 60 * 60 * 1000;

  /** 작업영역 생성 시각 (createdAt → 없으면 id의 타임스탬프 → 추정 불가 시 null) */
  function createdTime(ws) {
    const fromField = ws && ws.createdAt ? new Date(ws.createdAt).getTime() : NaN;
    if (fromField && !isNaN(fromField)) return fromField;
    const m = String(ws && ws.id).match(/^ws-(\d{10,})$/);
    return m ? Number(m[1]) : null;
  }

  /** 작업영역 상태에서 첨부 Blob 키 목록 추출 (탭별 첨부 + 상품정보 탭 이미지) */
  function attachmentKeysOf(wsId, state) {
    const keys = [];
    Object.keys((state && state.workspaces) || {}).forEach((tabId) => {
      const tabState = state.workspaces[tabId];
      if (!tabState || !Array.isArray(tabState.attachments)) return;
      tabState.attachments.forEach((a) => {
        if (a && a.id) keys.push(ATTACHMENT_PREFIX + wsId + ':' + tabId + ':' + a.id);
      });
    });
    if (state && state.product && Array.isArray(state.product.images)) {
      state.product.images.forEach((img) => {
        if (img && img.id) keys.push(ATTACHMENT_PREFIX + wsId + ':' + PRODUCT_TAB_ID + ':' + img.id);
      });
    }
    return keys;
  }

  const AttachmentCleanup = {
    TTL_DAYS: TTL_DAYS,

    /** 오늘 이미 실행했는지 (하루 1회 제한) */
    _ranToday() {
      const last = Number(window.App.Storage.get(LAST_RUN_KEY, 0)) || 0;
      return Date.now() - last < DAY_MS;
    },

    /**
     * 만료 대상 수집 (삭제하지 않음)
     * @returns {Promise<Array>} [{ wsId, name, stateKey, keys, bytes, state }]
     */
    async collect() {
      const plans = [];
      const wsList = (await window.App.Storage.stateGet(WS_KEY)) || [];
      const now = Date.now();

      for (const ws of wsList) {
        const created = createdTime(ws);
        if (created === null) continue;                  // 나이 추정 불가 → 안전하게 건너뜀
        if (now - created < TTL_DAYS * DAY_MS) continue;  // 아직 유지 기간

        const stateKey = STATE_KEY_PREFIX + ws.id;
        const state = await window.App.Storage.stateGet(stateKey);
        if (!state) continue;

        const keys = attachmentKeysOf(ws.id, state);
        if (keys.length === 0) continue; // 삭제할 첨부가 없는 작업영역은 제외

        let bytes = 0;
        for (const key of keys) {
          const blob = await window.App.Storage.idbGet(key);
          bytes += blob && typeof blob.size === 'number' ? blob.size : 0;
        }

        plans.push({ wsId: ws.id, name: ws.name || ws.id, stateKey: stateKey, keys: keys, bytes: bytes, state: state });
      }

      return plans;
    },

    /* ---------- 특정 작업영역 정리 (작업영역 삭제 시 사용) ---------- */

    /** 작업영역의 첨부 이미지 개수·용량 (삭제하지 않음) */
    async summaryOfWorkspace(wsId) {
      const state = await window.App.Storage.stateGet(STATE_KEY_PREFIX + wsId);
      const keys = attachmentKeysOf(wsId, state);
      let bytes = 0;
      for (const key of keys) {
        const blob = await window.App.Storage.idbGet(key);
        bytes += blob && typeof blob.size === 'number' ? blob.size : 0;
      }
      return { count: keys.length, bytes: bytes };
    },

    /** 작업영역의 첨부 이미지 파일 삭제 (상태는 건드리지 않음) */
    async removeWorkspaceAttachments(wsId) {
      const state = await window.App.Storage.stateGet(STATE_KEY_PREFIX + wsId);
      const keys = attachmentKeysOf(wsId, state);
      for (const key of keys) {
        await window.App.Storage.idbDelete(key);
      }
      return keys.length;
    },

    /** 삭제 전 확인 팝업에 넘길 데이터 */
    _confirmOptions(plans) {
      const attCount = plans.reduce((s, p) => s + p.keys.length, 0);
      const bytes = plans.reduce((s, p) => s + p.bytes, 0);

      return {
        title: '오래된 작업영역 첨부 정리',
        message: '작업영역 생성 후 ' + TTL_DAYS + '일이 지난 첨부 이미지 ' + attCount + '개를 삭제합니다.',
        summary: [
          { label: '대상 작업영역', value: plans.length + '개' },
          { label: '삭제 첨부', value: attCount + '개' },
          { label: '회수 용량', value: (bytes / 1048576).toFixed(1) + ' MB' }
        ],
        list: plans.slice(0, 6).map((p) => p.name + ' (' + p.keys.length + '개)'),
        listMore: plans.length > 6 ? '외 ' + (plans.length - 6) + '개' : '',
        note: '· AI 생성 이미지(R2)·설정·프롬프트 썸네일은 삭제되지 않습니다.\n· 삭제 후 되돌릴 수 없습니다.',
        confirmText: '삭제',
        cancelText: '나중에',
        tone: 'danger'
      };
    },

    /**
     * 만료된 작업영역의 첨부 이미지 정리 (사용자 확인 후 실행)
     * @param {Object} [opts] { force: true → 하루 1회 제한 무시, confirm: false → 확인창 생략 }
     * @returns {Promise<Object>} { ran, canceled, workspaces, attachments, bytes }
     */
    async run(opts) {
      const result = { ran: false, canceled: false, workspaces: 0, attachments: 0, bytes: 0 };
      const options = opts || {};
      if (options.force !== true && this._ranToday()) return result;

      const plans = await this.collect();
      if (plans.length === 0) return result; // 정리할 첨부 없음

      // 삭제 전 확인: 테마가 적용된 팝업으로 대상/용량을 보여주고 동의를 받는다
      if (options.confirm !== false) {
        const ok = await window.App.ConfirmModal.confirm(this._confirmOptions(plans));
        if (!ok) {
          result.canceled = true; // 취소 시 기록을 남기지 않아 다음 실행 때 다시 물어본다
          return result;
        }
      }

      for (const plan of plans) {
        for (const key of plan.keys) {
          await window.App.Storage.idbDelete(key);
        }

        // 상태에서도 첨부 목록 제거 (탭별 첨부 + 상품정보 탭 이미지)
        const state = plan.state;
        Object.keys(state.workspaces || {}).forEach((tabId) => {
          const tabState = state.workspaces[tabId];
          if (tabState && Array.isArray(tabState.attachments)) tabState.attachments = [];
        });
        if (state.product && Array.isArray(state.product.images)) state.product.images = [];
        await window.App.Storage.statePut(plan.stateKey, state);

        result.workspaces += 1;
        result.attachments += plan.keys.length;
        result.bytes += plan.bytes;
        console.log('[첨부 정리] ' + plan.name + ' — 첨부 ' + plan.keys.length + '개 · '
          + (plan.bytes / 1048576).toFixed(1) + 'MB 삭제');
      }

      window.App.Storage.set(LAST_RUN_KEY, Date.now());
      result.ran = true;
      console.log(
        '[첨부 정리] 완료 — 작업영역 ' + result.workspaces + '개 · 첨부 ' + result.attachments + '개 · '
        + (result.bytes / 1048576).toFixed(1) + 'MB 삭제 (' + TTL_DAYS + '일 기준)'
      );

      // 정리 결과 안내 (확인 버튼만 있는 알림 팝업)
      if (options.notify !== false) {
        await window.App.ConfirmModal.confirm({
          title: '첨부 정리 완료',
          summary: [
            { label: '작업영역', value: result.workspaces + '개' },
            { label: '삭제 첨부', value: result.attachments + '개' },
            { label: '회수 용량', value: (result.bytes / 1048576).toFixed(1) + ' MB' }
          ],
          confirmText: '확인'
        });
      }
      return result;
    }
  };

  window.App.AttachmentCleanup = AttachmentCleanup;
})();
