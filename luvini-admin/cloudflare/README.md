# 러비니 어드민 — Cloudflare D1 연동 가이드 (처음 하는 분용)

이 문서만 순서대로 따라 하면 됩니다. **이미지 제작에 쓰는 R2와 같은 Cloudflare 계정**에서 그대로 진행하면 되고, 추가 요금은 없습니다(무료 한도 안에서 충분).

전체 순서는 6단계입니다.

| 단계 | 하는 일 | 걸리는 시간 |
|---|---|---|
| 1 | Cloudflare 에서 D1 데이터베이스(표를 담을 그릇) 만들기 | 1분 |
| 2 | 표(테이블) 만들기 — `schema.sql` 붙여넣고 실행 | 2분 |
| 3 | Worker 에 D1 을 연결(바인딩 `DB_ADMIN`) | 1분 |
| 4 | 어드민 비밀번호 만들기(시크릿 `ADMIN_API_TOKEN`) | 1분 |
| 5 | Worker 코드 다시 올리기(기존 R2 · Replicate 설정은 그대로 유지) | 2분 |
| 6 | 앱에서 [러비니 어드민 → 설정]에 주소 + 토큰 입력 → [연결 테스트] | 1분 |

---

## 1단계 — D1 데이터베이스 만들기

1. <https://dash.cloudflare.com> 에 로그인합니다 (R2 를 쓰던 그 계정).
2. 왼쪽 메뉴에서 **Workers & Pages** 를 클릭합니다.
3. 위쪽 탭에서 **D1 SQL Database** (또는 **D1**) 를 클릭합니다.
4. **Create database** (또는 **Create**) 버튼을 누릅니다.
5. 이름에 `luvini-admin` 이라고 입력하고 **Create** 를 누릅니다.
   - 이름은 아무거나 괜찮지만, 문서와 똑같이 하면 헷갈리지 않습니다.
   - 리전(위치)을 물어보면 가까운 곳(Asia Pacific 등)을 고르면 됩니다.

> 무료 플랜에서도 D1 을 만들 수 있고, 카드 등록은 필요 없습니다.

---

## 2단계 — 표(테이블) 만들기

1. 방금 만든 `luvini-admin` 데이터베이스를 클릭합니다.
2. **Console** 탭을 클릭합니다 (SQL 을 직접 실행하는 화면입니다).
3. 이 프로젝트의 `luvini-admin/cloudflare/schema.sql` 파일을 메모장으로 열어 **전체 복사**한 뒤, Console 입력창에 **붙여넣기** 합니다.
4. **Execute** (또는 Run / 실행) 버튼을 누릅니다.
5. `Tables` 탭으로 가서 아래 8개 표가 생겼는지 확인합니다.

```
products         상품정보
product_options  상품 옵션
schedules        상품별 일정
issues           상품별 이슈
issue_tasks      이슈 추가 처리 사항
inventory        재고
returns          반품
exchanges        교환
```

> `schema.sql` 은 "없으면 만들기" 방식(`IF NOT EXISTS`)이라 실수로 두 번 실행해도 안전합니다.

> **이미 예전 버전으로 표를 만든 경우**, `schedules` 표에 아래 컬럼을 1회만 추가하면 됩니다:
> ```sql
> ALTER TABLE schedules ADD COLUMN option_name TEXT NOT NULL DEFAULT '';
> ALTER TABLE schedules ADD COLUMN arrival_end_date TEXT NOT NULL DEFAULT '';
> ```

---

## 3단계 — Worker 에 D1 연결하기

1. **Workers & Pages** → 지금 쓰고 있는 Worker(이미지 제작에 쓰는 그 Worker)를 클릭합니다.
2. **Settings** → **Bindings** (또는 **Variables and Secrets**) 로 들어갑니다.
3. **Add** → **D1 database** 를 선택합니다.
4. 아래 두 칸을 이렇게 채웁니다.
   - **Variable name (변수 이름)**: `DB_ADMIN`  ← 철자가 정확해야 합니다
   - **D1 database**: 위에서 만든 `luvini-admin` 선택
5. 저장(Save / Deploy)합니다.

---

## 4단계 — 어드민 토큰(비밀번호) 만들기

1. 같은 Worker 의 **Settings** → **Variables and Secrets** 로 갑니다.
2. **Add** → **Secret** (비밀값) 을 선택합니다.
3. 아래처럼 입력합니다.
   - **Name**: `ADMIN_API_TOKEN`
   - **Value**: 아무 긴 문자열 (예: 32자리 정도의 아무 글자/숫자 조합)
4. 저장합니다. **이 값을 어딘가에 메모해 두세요.** 6단계에서 앱에 입력해야 합니다.

> 이 값이 없으면 어드민 API 는 아예 동작하지 않습니다(안전장치). 인터넷에 공개된 Worker 주소를 알아도 토큰이 없으면 데이터에 접근할 수 없습니다.

---

## 5단계 — Worker 코드 다시 올리기

1. Worker 를 클릭하고 **Edit code** (코드 편집) 를 누릅니다.
2. 편집기 안의 내용을 **전부 지우고**, 이 프로젝트의 `cloudflare-worker/worker.js` 파일 내용을 **전체 복사해서 붙여넣기** 합니다.
3. **Deploy** 를 누릅니다.

> 기존에 설정한 R2 버킷 바인딩, `REPLICATE_API_TOKEN`, R2 이미지 키 등은 **설정값으로 따로 저장**되어 있으므로 그대로 유지됩니다. 이미지 제작 기능은 이전과 동일하게 동작합니다.
> 이번 작업으로 Worker 에 `/admin/...` 경로가 추가된 것입니다(관리 화면 전용).

---

## 6단계 — 앱에서 연결하기

1. 앱을 실행하고 메인 사이드바에서 **[러비니 어드민]** 을 클릭합니다.
2. 어드민 왼쪽 아래의 **[설정]** (⚙️) 버튼을 누릅니다.
3. 두 칸을 입력합니다.
   - **Worker 주소**: 이미지 제작에 쓰는 Worker 주소 (예: `https://ai-image-maker.xxxx.workers.dev`)
     - 이미 AI Image Maker 에 주소를 입력해 두었다면 자동으로 채워집니다.
   - **어드민 토큰**: 4단계에서 만든 `ADMIN_API_TOKEN` 값
4. **[연결 테스트]** 를 누르면 `연결 성공 — D1 데이터베이스에 정상 연결되었습니다.` 라고 나옵니다.
5. **[저장]** 을 누릅니다.

사이드바 아래 배지가 **D1 연결됨**(라임색) 으로 바뀌면 완료입니다. 이제 등록하는 상품 · 일정 · 이슈 · 재고 · 반품이 Cloudflare D1 에 저장됩니다.

---

## mock 데이터 모드와 D1 모드

| 배지 | 상태 | 동작 |
|---|---|---|
| **Mock 데이터** (회색) | 설정을 비워 둔 경우 | 화면 확인용 임시 데이터로 동작합니다. 새로고침하면 초기화되고, **저장한 내용은 남지 않습니다.** |
| **D1 연결됨** (라임) | 주소 + 토큰을 입력한 경우 | 실제 Cloudflare D1 에 저장됩니다. |

설정을 지우고 **[저장]** 을 누르면 다시 mock 모드로 돌아갑니다(연습용으로 편합니다).

---

## 연결이 안 될 때

| 화면 메시지 | 원인과 해결 |
|---|---|
| `Worker 에 ADMIN_API_TOKEN 시크릿이 설정되지 않았습니다.` | 4단계를 건너뛰었습니다. 시크릿을 추가한 뒤 Worker 를 다시 Deploy 하세요. |
| `어드민 토큰이 올바르지 않습니다.` | 앱에 입력한 토큰과 Worker 의 `ADMIN_API_TOKEN` 값이 다릅니다. 대소문자·공백까지 확인하세요. |
| `Worker 에 D1 바인딩(DB_ADMIN)이 없습니다.` | 3단계에서 변수 이름을 `DB_ADMIN` 으로 넣었는지 확인하세요. |
| `어드민 API에 연결할 수 없습니다.` | Worker 주소가 틀렸거나 인터넷이 끊겼습니다. 주소에 `https://` 를 붙여 다시 시도하세요. |
| `요청이 실패했습니다. (HTTP 404)` | 5단계(Worker 코드 교체)를 하지 않았습니다. 최신 `worker.js` 를 붙여넣고 Deploy 하세요. |
| 화면이 `데이터를 불러오지 못했습니다` 로 바뀜 | 위 메시지를 확인하고 **[API 설정]** → **[연결 테스트]** 로 다시 점검하세요. |

---

## 무료 한도 (2026년 기준)

| 항목 | 무료 한도 | 이 앱의 사용량(상품 300 · SKU 900 · 하루 200회 저장 기준) |
|---|---|---|
| 읽기 | 하루 5,000,000 행 | 약 40만 행 (8%) |
| 쓰기 | 하루 100,000 행 | 약 1,400 행 (1.4%) |
| 저장 용량 | 계정 5GB (DB 1개당 500MB) | 수십 MB |
| 데이터베이스 개수 | 계정당 소량 | 1개만 사용 |
| 자동 백업(Time Travel) | 7일 | 실수로 지워도 7일 내 복구 가능 |

- 한도는 **계정 전체 합산**입니다. 같은 계정의 다른 프로젝트가 D1 을 쓰면 합쳐서 계산됩니다.
- 사용량은 Cloudflare 대시보드 → D1 → (데이터베이스) → **Metrics** 에서 확인할 수 있습니다.

---

## (선택) wrangler 로 명령어 실행하기

대시보드 대신 명령어로 하고 싶다면 아래를 사용할 수 있습니다. 처음 하는 분은 위 대시보드 방법을 권장합니다.

```bash
npx wrangler login                                                  # 브라우저 인증
npx wrangler d1 create luvini-admin                                 # DB 생성
npx wrangler d1 execute luvini-admin --remote --file=luvini-admin/cloudflare/schema.sql
```

`wrangler d1 execute` 는 대시보드 Console 과 같은 역할(SQL 실행)입니다.
