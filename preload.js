/* ============================================================
   AI Image Maker — Preload (렌더러 ↔ 메인 프로세스 보안 브리지)
   contextBridge로 최소한의 API만 노출합니다.
   ============================================================ */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('AppBridge', {
  isElectron: true,

  /** Replicate API 요청 프록시 (메인 프로세스가 대신 호출) */
  replicate: (url, method, body, token) =>
    ipcRenderer.invoke('replicate:request', { url, method, body, token }),

  /** fal.ai Queue API 요청 프록시 (메인 프로세스가 대신 호출) */
  fal: (url, method, body, token) =>
    ipcRenderer.invoke('fal:request', { url, method, body, token }),

  /** fal.ai storage 업로드 (원본 바이너리 PUT · CORS 회피) */
  falUpload: (url, data, contentType) =>
    ipcRenderer.invoke('fal:upload', { url, data, contentType }),

  /** 앱 설정 조회/저장 (R2 자격증명 등) */
  getConfig: () => ipcRenderer.invoke('config:get'),
  setConfig: (config) => ipcRenderer.invoke('config:set', config),

  /** R2 연결 테스트 */
  testR2: (r2) => ipcRenderer.invoke('r2:test', r2),

  /** R2 버킷 이미지 목록 조회 (메인 프로세스 → ListObjectsV2) */
  listImages: () => ipcRenderer.invoke('r2:list'),

  /** 생성된 이미지 R2 전용 저장 (로컬 저장 없음) — Worker URL 포함 */
  saveGeneratedImage: (url, workspaceName, filename, workerUrl) =>
    ipcRenderer.invoke('image:save', { url, workspaceName, filename, workerUrl }),

  /** R2 객체 키 → 직결 서명 URL 발급 (Worker 경로 우회 · 무료) */
  presignImages: (keys) => ipcRenderer.invoke('r2:presign', { keys }),

  /** 프롬프트 대량요청 JSON 조회 (R2 우선 · 로컬 폴백) */
  loadPromptJson: () => ipcRenderer.invoke('prompts:load'),

  /** 프롬프트 대량요청 JSON 누적 저장 (id 기준 중복 병합) */
  appendPromptJson: (items) => ipcRenderer.invoke('prompts:append', { items }),

  /** 저장된 프롬프트 수정 */
  updatePromptJson: (id, prompt) => ipcRenderer.invoke('prompts:update', { id, prompt }),

  /** 저장된 프롬프트 삭제 (+ 연결된 썸네일) */
  deletePromptJson: (ids) => ipcRenderer.invoke('prompts:delete', { ids }),

  /** 공통 프롬프트 저장 */
  setCommonPromptJson: (commonPrompt) => ipcRenderer.invoke('prompts:set-common', { commonPrompt }),

  /** 프롬프트 썸네일 업로드 (160px JPEG · R2 필요) */
  uploadPromptThumb: (id, dataUrl) => ipcRenderer.invoke('prompts:upload-thumb', { id, dataUrl }),

  /** 발주서 저장 폴더 선택 (Electron 폴더 선택 창) */
  pickOrderFolder: () => ipcRenderer.invoke('order:pick-dir'),

  /** 발주서 파일을 지정 폴더에 저장 (다운로드 창 없음) */
  saveOrderFile: (dir, fileName, data) =>
    ipcRenderer.invoke('order:save-file', { dir, fileName, data }),

  /** 저장한 발주서 파일을 탐색기에서 선택 표시 (폴더 열기) */
  revealOrderFile: (filePath) => ipcRenderer.invoke('order:reveal', filePath),

  /** 업데이트: 현재 앱 버전 */
  getVersion: () => ipcRenderer.invoke('update:version'),

  /** 업데이트: 새 버전 확인 */
  checkForUpdates: () => ipcRenderer.invoke('update:check'),

  /** 업데이트: 다운로드 시작 */
  downloadUpdate: () => ipcRenderer.invoke('update:download'),

  /** 업데이트: 재시작 및 설치 */
  installUpdate: () => ipcRenderer.invoke('update:install'),

  /** 업데이트: 상태 이벤트 구독 (해제 함수 반환) */
  onUpdateStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('update:status', listener);
    return () => ipcRenderer.removeListener('update:status', listener);
  }
});
