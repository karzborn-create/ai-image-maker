# AI Image Maker — 협업 가이드 (다른 AI 담당자용)

> 이 문서는 **AI Image Maker 프로젝트에 새로 투입되는 AI 개발자가 반드시 먼저 읽어야 하는 규칙서**입니다.
> 이미지 최적화 · Cloudflare R2 최적화와 관련해 지금까지 확정된 아키텍처와 규칙을 정리했습니다.
> 다른 영역을 수정하기 전에 반드시 이 문서를 읽고, 아래 규칙을 위반하지 마세요.

---

## 1. 프로젝트 개요

AI 의류 쇼핑몰 운영을 위한 **이미지 제작·관리 데스크톱 앱**입니다.
- **현재 개발 단계**: 웹 환경(브라우저 + Electron)에서 UI/기능을 구현한 상태
- **핵심 기능**: fal.ai / Replicate API 선택 기반 이미지 생성 → Cloudflare R2에 저장 → 생성/다운로드 관리
  (상품명·프롬프트 생성은 기존 Replicate API를 그대로 사용)
- **기술 스택**: HTML5 · CSS3 · Vanilla JavaScript · Electron · Cloudflare R2 · fal.ai API · Replicate API · Font Awesome
- **핵심 운영 원칙**:
  - 사용자의 **컴퓨터 저장 공간을 최소로 사용** → 생성 이미지는 **R2에만 저장**하는 것이 기본 (R2 전용 모드)
  - 이미지가 수년간 누적되어도 **성능이 유지**되도록 증분 로딩(30장 단위) 사용
  - R2 **무료 티어 한도**(저장 10GB / 읽기 100만 회 / 쓰기 1,000만 회 / 전송 무제한)를 전제로 설계

---

## 2. 실행 방법

```bash
npm install        # 최초 1회
npm start          # Electron 실행 (package.json: "start": "electron .")
```

- `main.js`가 Electron 메인 프로세스, `index.html`이 렌더러 진입점입니다.
- 렌더러는 `file://` 프로토콜로 로드되며, `preload.js`가 노출하는 `window.AppBridge`만으로 메인 프로세스 기능(R2 업로드 등)에 접근합니다.

---

## 3. 파일 구조

```
├── index.html                        # 화면 골격 + CSS/JS 로드 순서
├── main.js                           # Electron 메인: R2 업로드, 설정 저장, 이미지 저장 IPC
├── preload.js                        # AppBridge (contextBridge)
├── cloudflare-worker/worker.js       # Replicate · fal.ai 프록시 + R2 이미지 서빙
├── js/
│   ├── app.js                        # 앱 초기화, 화면 전환(showScreen)
│   ├── config/schemas.js             # 이미지 모델 스키마 (fal: fal / Replicate: replicate,replicateFields) + 프롬프트 모델 스키마 (Replicate)
│   ├── services/storage.js           # localStorage + IndexedDB 래퍼
│   ├── services/fal.js               # fal.ai Queue API 클라이언트 (이미지 생성)
│   ├── services/replicate-image.js   # Replicate Predictions API 클라이언트 (이미지 생성)
│   ├── services/gpt-prompt.js        # Replicate 기반 프롬프트 생성
│   └── components/
│       ├── Sidebar.js                # 사이드바 메뉴/화면 분기
│       ├── ThemeManager.js           # 다크/라이트 테마 전환
│       ├── WorkspaceManager.js       # 작업영역 목록·생성·진입, 저장 폴더 설정
│       ├── ImageMaker.js             # [이미지 제작] 탭/생성/결과 그리드/라이트박스/다운로드/편집 연결
│       ├── ImageEditor.js            # 이미지 편집 모달 (Canvas 보정 — 비파괴)
│       └── ImageManage.js            # [이미지 관리] 전체 이미지 그리드/라이트박스/다운로드
└── css/
    ├── base.css                      # 리셋, 레이아웃, 화면(.screen) 표시 규칙
    ├── theme.css                     # 디자인 토큰(색상/여백/모서리) — 여기서만 테마 값 관리
    └── components/*.css              # 화면별 스타일 (sidebar/workspaces/image-maker/image-editor/image-manage)
```

**중요**: HTML·CSS·JS는 화면별로 분리된 **컴포넌트식 구조**입니다. 하나의 파일에 몰아넣지 마세요.

---

## 4. 데이터 저장 구조 (반드시 지킬 것)

### IndexedDB (`ai-image-maker`, 버전 2)
- `state` 스토어 (메타데이터 JSON):
  - `ai-image-maker-workspaces` → 작업영역 배열 `[{ id, name, createdAt }]`
  - `ai-image-maker-state:{workspaceId}` → 작업영역 상태
    ```
    {
      version: 1,
      schemaApi: 'fal',   # 스키마 값의 API 기준 ('fal' | 'replicate' — 다르면 스키마 복원 생략)
      tabs: [{ id, title }],
      workspaces: {
        "{tabId}": {
          prompt, model, schema, schemaOpen, thumbSize,
          results: [{ id, prompt, model, provider, gradient, url, r2Key, thumbKey, schema, time, downloaded, edit }],
          # provider: 이미지 생성 API ('fal' | 'replicate', 없으면 fal)
          # edit: 비파괴 보정값 { exposure, contrast, highlights, shadows, saturation, temperature, tint, clarity } 또는 null
          attachments: [{ id, name, size, type }]
        }
      }
    }
    ```
- `files` 스토어 (바이너리):
  - `attachment:{workspaceId}:{tabId}:{attachmentId}` → 첨부 이미지 Blob
  - `ai-image-maker-save-dir` → 저장 폴더 `FileSystemDirectoryHandle` (전역 1개)

### localStorage
- `ai-image-maker-fal-key` — fal.ai API 키 (이미지 생성)
- `ai-image-maker-replicate-token` — Replicate API 키 (이미지 생성 · 상품명 · 프롬프트 생성)
- `ai-image-maker-replicate-url` — **Worker URL** (fal·Replicate 프록시 + R2 이미지 서빙 URL)
- `ai-image-maker-img-provider` — [이미지 제작] 이미지 생성 API 선택 (`fal` | `replicate`, 기본 fal)
- `ai-image-maker-schema-defaults:fal` — [이미지 제작] 모델별 스키마 기본값 (fal 기준)
- `ai-image-maker-schema-defaults:replicate` — [이미지 제작] 모델별 스키마 기본값 (Replicate 기준)
- `ai-image-maker-manage-thumb-size` — [이미지 관리] 드래그바 크기
- `ai-image-maker-prompt-schema:openai/gpt-5.6-sol` — [프롬프트 대량요청] 스키마 설정값
- `ai-image-maker-prompt-batch-system` — [프롬프트 대량요청] 시스템 프롬프트
- `ai-image-maker-prompt-batch-user` — [프롬프트 대량요청] 유저 프롬프트
- `ai-image-maker-prompt-concurrency` — [프롬프트 대량요청] 동시 요청 수 (기본 10)
- 테마 저장값 등

### ⚠️ 저장 위치 (Windows)
- Electron userData: `%APPDATA%\ai-image-maker\`
- IndexedDB: `...\IndexedDB\` / 로컬 이미지: `...\images\` / 설정: `...\config.json`

---

## 5. 핵심 아키텍처 규칙

1. **이미지 생성 시 로컬 저장 최소화 (최우선)**
   - R2 설정 + Worker URL(API 프록시 주소)이 입력된 상태 = **R2 전용 저장 모드**
   - 이 모드에서는 생성 이미지를 로컬(userData/images)에 **저장하지 않고** R2에만 업로드합니다.
   - 로컬 저장은 R2가 설정되지 않았거나 Worker URL이 없을 때의 **폴백**일 뿐입니다.

2. **화면 표시/다운로드는 R2 직결(서명 URL) — 기본**
   - 이미지 표시 URL = `main.js`의 `presignR2Get()`이 발급한 **R2 직결 서명 URL**
     (`https://{accountId}.r2.cloudflarestorage.com/{bucket}/{key}?X-Amz-...`)
   - IPC `r2:presign`(앱 코드에서는 `AppBridge.presignImages(keys)`)으로 필요한 키만 일괄 발급
   - 서명 날짜를 **UTC 자정으로 고정** → 하루 동안 같은 URL → 브라우저 캐시 재사용, 유효기간 7일
   - 화면 표시 시마다 필요분을 재발급하므로 만료 문제 없음 (`ImageMaker._signItems`, `ImageManage._signVisibleUrls`)
   - 서명 캐시는 **UTC 날짜가 바뀌면 자동 무효화**되어 재발급됨 (장시간 실행 시에도 만료 방지)
   - 직결 서명 발급이 실패하면 `r2:presign`이 돌려주는 **Worker 서빙 URL(만료 없음)로 자동 대체**
   - **Worker 경로(`{Worker URL}/img/{key}`)는 폴백** — 서명 실패 시에만 사용 (`Cache-Control` + `caches.default` 엣지 캐시 적용)
   - (참고) workers.dev 경로는 환경에 따라 초당 수백 KB 수준으로 매우 느릴 수 있어 기본 경로에서 제외함

3. **컴포넌트식 화면 전환**
   - `window.App.showScreen(name)`으로 `.screen` 요소를 토글 (DOM을 파괴하지 않고 숨김/표시)
   - 화면 전환 시 **DOM 유지**가 전제 → 이미 로드된 이미지의 재요청이 없음

4. **R2 읽기 사용량 최소화 원칙**
   - 전체 이미지를 한 번에 로드하는 구현 **금지** → 증분 로딩(30장) + `loading="lazy"` 유지
   - 목록에는 **저장 시 함께 만든 썸네일**(`{파일명}_thumb.jpg`, 가로 480px JPEG)을 사용
   - 원본(PNG 등)은 라이트박스·다운로드에서만 사용 → 원본 무결점 유지
   - 라이트박스 "다른 이미지"는 현재 이미지 앞뒤 N장만 렌더링 (클릭 시 순서 고정, `loading="lazy"`로 보이는 썸네일만 로드)

---

## 6. 이미지 저장/표시 흐름 (R2 전용 모드)

```
[이미지 생성 완료]
   ↓ ImageMaker._generate → window.AppBridge.saveGeneratedImage(url, wsName, filename, workerUrl)
   ↓ main.js 'image:save' IPC
   ├─ R2 설정 → 원본 PutObject + 썸네일(_thumb.jpg) PutObject
   │            → { r2Url(직결 서명), r2Key, thumbUrl, thumbKey } 반환 (로컬 저장 안 함)
   ├─ R2 설정 + 직결 서명 실패 → 로컬 저장 + R2 업로드 → { localUrl, r2Key } 반환 (폴백)
   └─ R2 미설정 → 로컬만 → { localUrl } 반환
   ↓ result.url = r2Url (또는 localUrl) / result.thumbUrl = 목록 표시용 썸네일
```

- R2 객체 키: `{작업영역명(정제)}/{날짜}/{파일명}` (예: `홀터넥나시/2026-09-02/res-1.jpeg`)
- R2 접근 URL(기본): `main.js`의 `presignR2Get()`이 만든 직결 서명 URL
- R2 접근 URL(폴백): `{workerUrl}/img/{encodeURIComponent(r2Key)}`
- 목록 썸네일 키: `{원본 키(확장자 제외)}_thumb.jpg` (Electron `nativeImage`로 생성 — 추가 라이브러리 불필요)

### 6-1. 이미지 생성 API 선택 (fal / Replicate)
- 선택 UI: [이미지 제작 → API 연결 설정]의 `이미지 생성 API` (`ai-image-maker-img-provider`, 전역 1개)
- 모델 정의: `js/config/schemas.js` — `fal: { t2i, edit }` + `fields`(fal), `replicate: 'owner/name'` + `replicateFields`(Replicate)
- 조회는 `window.App.schemaFor(model, provider)` 하나로 통일 (`fields` / `endpoint(isEdit)` / `imageInputKey`)
- 요청: fal → `js/services/fal.js` (`/fal/*` Queue API), Replicate → `js/services/replicate-image.js` (`/v1/models/{owner}/{name}/predictions` → `/v1/predictions/{id}` 폴링)
- 참고 이미지 키: fal `image_urls`, Replicate `image_input`(Gemini·Seedream) / `input_images`(GPT Image)
- **Replicate는 모델 slug·입력 필드가 fal과 다르므로 fal 필드를 재사용하지 말 것** (공식 `replicate.com/{owner}/{name}/api/schema` 기준으로 `replicateFields` 유지)
- 비용 표시: `UNIT_PRICE_USD`(fal 이미지 1장 단가)를 사용합니다. 표에 없는 티어(예: 토큰 과금 모델)는 0으로 합계에서 제외됩니다. `nano-banana-3`는 해상도별 추정 단가로 즉시 표시한 뒤, 생성 직후 fal Platform API `billing-events`(요청별 실제 청구액 · `BILLING`/`FULL` 프리셋 키 권한 필요)로 보정합니다.

---

## 7. 이미지 최적화 규칙 (반드시 유지)

### 7-1. 30장 단위 증분 로딩
- [이미지 제작] 결과 그리드(`ImageMaker._renderResults`): `ws.visibleCount`로 처음 30장만 렌더링
- [이미지 관리] 그리드(`ImageManage._render`): `this.visibleCount`로 처음 30장만 렌더링
- 둘 다 `더 보기 (N장)` 버튼으로 30장씩 추가, **클릭 후 scrollTop 복원**
- 이미지 수정 시에도 이 구조를 유지해야 합니다.

### 7-2. 지연 로딩
- 그리드 카드의 `<img>`에 `loading="lazy"` 사용 (이미지 관리 화면 적용됨)

### 7-3. 스크롤 동작 조건 (높이 체인)
스크롤이 되려면 아래 체인의 **모든 요소**에 `display:flex` + `flex:1` + `min-height:0`이 있어야 합니다:
```
화면(.screen.is-active, flex column)
→ 마운트(.im-xxx-mount, flex column, flex:1, min-height:0)
→ 루트(.im-xxx-root, flex column, flex:1, min-height:0)
→ 그리드(.im-xxx-grid, flex:1, min-height:0, overflow-y:auto)
```
- `#screen-image-maker` / `#screen-image-manage` / `#screen-workspaces`는 `base.css`에서 flex 처리
- **모바일(iOS) 스타일 스크롤바**: `::-webkit-scrollbar` 6px + 반투명 + `border-radius:999px`, track 투명

### 7-4. 썸네일 크기 드래그바
- 이미지 제작 화면: `.im-results__size` (100~260px), 작업영역 상태에 저장(`thumbSize`)
- 이미지 관리 화면: `.im-manage-size` (160~320px), localStorage(`ai-image-maker-manage-thumb-size`) 저장
- 그리드에 CSS 변수 `--thumb-size`로 적용

---

## 8. 다운로드 규칙 (이미지 제작/관리 공통)

1. **파일명**: `{탭이름}-{탭 내 순번 1부터}.{확장자}` (예: `작업 1-3.png`)
   - `_sanitizeName()`: `\ / : * ? " < > |` 문자는 `_`로 치환
2. **저장 폴더 설정 시**: `{저장폴더}/{작업영역명(정제)}/{파일명}` 구조로 저장
   - 저장 폴더는 `window.showDirectoryPicker()`로 선택, 핸들을 `ai-image-maker-save-dir` 키로 IndexedDB에 보관
   - 폴더 미설정 시: 브라우저 기본 다운로드
3. **다운로드 성공 시**:
   - `result.downloaded = true` → IndexedDB 상태에 저장 (이미지 제작/관리 화면 양쪽 모두 반영)
   - 썸네일/라이트박스에 `✓ 다운로드됨` 배지 표시
   - 이미지 위에 `저장완료` 배지 2초 표시 후 자동 제거 (`im-saved-pop` 애니메이션)
4. **라이트박스 다운로드 버튼**: 아이콘 + "다운로드" 텍스트 버튼, 다운로드 후 "✓ 다운로드됨"으로 변경/비활성

### 8-1. 이미지 편집 (비파괴 보정) 규칙

- 편집은 **비파괴**입니다: `result.edit`(보정값 JSON)만 저장하고 **원본 `url`/`r2Key` 는 절대 변경하지 않습니다.**
- 보정 항목: 노출 · 대비 · 하이라이트 · 그림자 · 채도 · 온도 · 색조 · 명료도 (각 −100~100, 0 = 원본).
- 편집 엔진은 `js/components/ImageEditor.js` 의 **Canvas 2D 단일 파이프라인** — 미리보기(축소)와 편집본 다운로드(원본 해상도)가 **같은 함수**를 씁니다(WYSIWYG).
- **R2 쓰기 없음**: 편집본은 "편집본 다운로드" 시에만 로컬에 생성됩니다 (`{원본파일명}_edited.png`).
- 이미지 로드는 `fetch → blob → objectURL` (canvas taint 방지 — 기존 다운로드와 동일).
- 진입점: 결과 썸네일 편집 버튼 · 라이트박스 [편집] · 선택 모드 [편집 (N)] 일괄.
- 편집값은 `_saveState`/`_restoreState` 로 복원됩니다. **필드명·구조를 변경하면 마이그레이션을 고려하세요.**

---

## 9. Cloudflare R2 + Worker 설정

### 9-1. Worker 배포 시 (사용자 수동 작업)
- `cloudflare-worker/worker.js`를 Worker에 배포
- **R2 버킷 바인딩** 추가: 변수 이름 `AI_IMAGE_MAKER_R2` (사용 중인 버킷 연결)
- 시크릿 `REPLICATE_API_TOKEN` (Replicate 이미지 생성 · 상품명 · 프롬프트 생성에 필요)
- 시크릿 `FAL_KEY` (fal.ai 키 — 이미지 생성에 필요, 형식 `key_id:key_secret`)
- 앱의 [이미지 제작 → API 연결 설정]에 Worker URL 입력 → R2 전용 저장 모드 + 프록시 활성화

### 9-2. Worker 경로
- `/fal/{fal 경로}` → fal.ai Queue API 프록시 (`https://queue.fal.run`) — 이미지 생성(fal)
- `/v1/models/{owner}/{name}/predictions`, `/v1/predictions/{id}` → Replicate 프록시 — 이미지 생성(Replicate)
- `/{그 외 Replicate API 경로}` → Replicate 프록시 — 상품명·프롬프트 생성
- `/img/{R2 객체 키}` → R2에서 읽어 이미지 반환 (`GET`만, CORS + 캐시 1시간)

### 9-3. R2 과금 구조 참고
- 업로드(PutObject) = 쓰기 요청 / 읽기(GetObject) = 읽기 요청 / 저장 용량 = 월간 GB
- 이미지 표시·다운로드 시 읽기 요청 발생, 브라우저 캐시(30일)로 반복 요청 감소
- 무료 티어로 혼자 쓰기에는 충분한 구조로 설계됨

---

## 10. 다른 AI가 수정할 때 반드시 지켜야 할 규칙

1. **로컬 저장을 "기본"으로 되돌리지 말 것** — R2 전용 저장이 기본 모드입니다.
2. **증분 로딩(30장)을 제거하지 말 것** — 이미지가 수천 장이 쌓여도 화면이 즉시 뜨는 핵심 장치입니다.
3. **전체 이미지를 한 번에 렌더링/로드하는 구현을 추가하지 말 것** (R2 요청 폭증 + 성능 저하).
4. **R2 읽기 요청을 늘리는 코드를 추가하지 말 것** (예: 이미지 로드 시마다 원본 재다운로드, 썸네일용 추가 요청 등).
5. **IndexedDB 키/구조를 변경할 때는 마이그레이션을 고려** — 기존 사용자 데이터를 깨지 않아야 합니다.
6. **테마 색상은 `css/theme.css`에서만 관리** — 하드코딩 색상을 피하고 CSS 변수 사용.
7. **컴포넌트식 구조 유지** — 화면별 HTML/CSS/JS 분리, 공통 UI는 별도 파일.
8. **API 연동(fal.ai · Replicate) / Electron 빌드 관련은 사용자가 명시적으로 요청한 경우에만** 진행.
9. **다운로드 상태(`downloaded:true`)는 이미지 제작·관리 화면 양쪽이 일관성을 유지**해야 합니다 (`_markDownloaded`로 IndexedDB에 반영).
10. **수정 후 검증** — `node --check` 문법 검증, CSS 중괄호 균형 확인, Electron 실행 시 렌더러 오류 없음 확인.

---

## 11. 알려진 이슈 / 참고

- **Electron의 `fetch(file://)` 제한**: 과거 생성되어 로컬 경로(`file://`)로 저장된 이미지는 다운로드 버튼으로 fetch가 실패할 수 있음. 새 이미지(R2 전용)는 정상 동작.
- **IndexedDB 리셋 위험**: Electron을 동시에 여러 개 실행하거나 강제 종료 시 `quota_database` 리셋으로 데이터가 소실될 수 있음. 테스트 시 앱을 완전히 닫은 후 실행.
- **R2 전용 모드 활성 조건**: R2 설정(config.json) + Worker URL(로컬스토리지) 둘 다 있어야 R2 전용 저장. Worker/버킷 설정이 없으면 로컬 폴백 모드가 됨.
---

## 12. 러비니 어드민 (`luvini-admin/`) — Cloudflare D1 연동

관리 화면(상품정보 · 상품별 일정 · 상품별 이슈 · 재고 · 반품 · 교환 · 정산)은 `luvini-admin/` 폴더에서 완전히 분리해 관리합니다.
절차 안내: `luvini-admin/cloudflare/README.md`

- **[교환] 화면도 D1 로 연동되었습니다.** `exchanges` 테이블 · Worker `/admin/exchanges` (조회·등록·수정·삭제) · `bootstrap` 응답(`exchanges`)에 포함되어 있습니다. API 설정이 없으면 기존처럼 mock 데이터로 동작합니다.

### 12-1. 데이터 흐름

```
luvini-admin/js/pages/*  →  AdminRepository (luvini-admin/js/services/admin-repository.js)
                             ├─ AdminApi (luvini-admin/js/services/admin-api.js) → Worker /admin/* → Cloudflare D1
                             └─ 설정이 없으면 luvini-admin/js/data/mock-data.js (UI 확인용)
```

- 페이지 · 컴포넌트는 **반드시 `AdminRepository` 만 호출**합니다 (직접 fetch 금지).
- 저장된 API 설정이 없으면 자동으로 mock 데이터로 동작합니다(사이드바 배지로 표시).
- DB 행(snake_case) → 화면 행(camelCase) 변환은 `admin-repository.js` 안에서만 처리합니다.
- Worker 쪽 SQL 은 `cloudflare-worker/worker.js` 의 **"러비니 어드민 API"** 섹션에 모아 두었습니다.

### 12-2. D1 규칙

- D1 바인딩 이름은 `DB_ADMIN`, 시크릿은 `ADMIN_API_TOKEN` (미설정 시 `/admin/*` 는 503 으로 차단 = 실패 시 차단)
- 스키마: `luvini-admin/cloudflare/schema.sql` (컬럼을 바꾸면 이 파일도 반드시 함께 갱신)
- id 규격: 일정 `SCH-{id}` · 이슈 `ISS-{id}` · 이슈 항목 `T-{id}` · 재고 `STK-{id}` · 반품 `RET-{id}` · 교환 `EXC-{id}` (프론트와 동일하게 Worker 가 내려줌)
- 상품 삭제 시: 일정 · 옵션 · 재고 · 반품 · 교환은 함께 삭제, **이슈는 이력 보존**(`product_id` NULL + `product_name` 스냅샷)
- 검색 · 필터 · KPI 계산은 **클라이언트에서** 처리합니다(D1 읽기 절감). 키 입력마다 조회하는 서버 검색 API 를 새로 만들지 마세요.
- **조회는 진입 시 1회 일괄 로드(`GET /admin/bootstrap`)** 로 끝냅니다. 화면(탭) 전환은 캐시를 사용하므로 추가 요청이 없어야 합니다.
  - 쓰기가 발생하면 `admin-repository.js` 의 `patch()` / `invalidate()` 로 해당 자원만 갱신합니다. 새 조회 API 를 추가해 화면 전환마다 호출하는 구조로 되돌리지 마세요.
  - 쓰기 응답은 갱신된 행(`row` / `rows`)을 함께 반환해, 저장 후 목록 전체를 다시 받지 않아도 되게 합니다.
- 무료 한도: 읽기 5M 행/일 · 쓰기 100k 행/일 · 저장 5GB(계정). 대시보드 D1 → Metrics 에서 확인합니다.
- 인증은 토큰 헤더(`X-Admin-Token`) 방식이며 사용자 계정 개념은 없습니다(1인 운영 관리 화면).

### 12-3. 설정 저장 위치

- localStorage: `luvini-admin-api-url`, `luvini-admin-api-token`
  (주소를 비워두면 AI Image Maker 에 입력한 Worker 주소를 기본값으로 사용합니다)
- 설정 UI: 어드민 사이드바 하단 **[설정]** → `luvini-admin/js/components/admin-settings-modal.js`
- 저장 실패를 조용히 넘기지 않습니다: 등록/수정/삭제 모달은 실패 시 닫히지 않고 오류 메시지를 표시합니다.

---

## 13. 프롬프트 대량요청 (`js/components/PromptBatch.js`)

- 사이드바 **[프롬프트 대량요청]** → 이미지를 다중 첨부하면 **이미지 1장당 1회** Replicate의 `openai/gpt-5.6-sol` 비전 모델을 호출합니다(동시 요청 수 기본 10개, 화면에서 1·2·3·5·10 조절).
- Replicate API 주소 · 키는 [이미지 제작] 화면의 **Replicate 연결 설정** 값을 그대로 사용합니다(별도 OpenAI 키 없음).
- `js/services/gpt-prompt.js`가 Replicate 공식 한도(**예측 생성 600/분 · 그 외 3000/분**)의 80%를 넘지 않도록 요청을 조절하고, 429(Throttled) 응답 시 안내된 시간만큼 대기한 뒤 최대 2회 자동 재시도합니다.
- 입력: 사용자가 편집한 `system_prompt` · `prompt` · `image_input[]` + 스키마 설정 `reasoning_effort` · `verbosity` · `max_completion_tokens` (`js/config/schemas.js`의 `PROMPT_SCHEMAS`).
- 응답은 `{"prompt": "..."}` 단일 필드로 파싱해 카드에 표시하며, **[JSON 저장]** 시 R2 `prompts/pose-prompts.json`에 `id` 기준으로 병합합니다(단일 파일 누적).
- R2 미설정 시 `userData/prompts/pose-prompts.json` 로컬 폴백 (`main.js`의 `prompts:load` / `prompts:append` IPC).
- **[저장된 프롬프트]** 탭에서 검색 · 수정 · 삭제와 **공통 프롬프트** 저장이 가능합니다 (`prompts:update` / `prompts:delete` / `prompts:set-common`).
- JSON 저장 시 완료 항목의 **160px JPEG 썸네일**을 `prompts/thumbs/{id}.jpg`로 R2에 업로드하고 항목에 `thumbKey`를 기록합니다. R2 미설정 시 썸네일은 생략됩니다 (`prompts:upload-thumb`, 장당 4~8KB).
- 이미지 제작 화면 프롬프트 영역의 **[랜덤]** 버튼은 이 JSON에서 1개를 무작위로 골라 `commonPrompt + "\n\n" + prompt`로 합성해 입력창에 적용하고, 참고 이미지 썸네일 칩을 표시합니다 (30초 캐시 · JSON 변경 시 자동 무효화, `js/services/pose-prompts.js`).
- 저장·조회는 메인 프로세스의 S3 API를 사용합니다. 이후 이 JSON을 Worker `/img/...` 경로로 읽을 경우 30일 캐시에 주의하세요.

