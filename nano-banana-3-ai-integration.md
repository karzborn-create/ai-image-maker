# AI 코딩 에이전트 작업 지시: fal.ai Nano Banana 3 모델 추가

## 1. 목표
기존 프로그램에 아래 두 모델을 추가하라. 먼저 저장소 지침과 기존 fal provider, 모델 레지스트리, 입력 UI, 파일 업로드, 작업 큐, 결과 저장 및 테스트 구조를 확인하고 기존 패턴을 재사용하라. 기존 모델을 교체하거나 불필요하게 리팩터링하지 말 것.

- Text to Image: `google/nano-banana-3`
- Edit: `google/nano-banana-3/edit`
- 공급자: fal.ai. Google 직접 API가 아니다.
- 확인일: 2026-12-10. 공식 API 페이지 및 모델별 OpenAPI를 직접 확인했다.
- 대상 프로그램 소스는 이 문서 작성 시 열람하지 않았다. 경로, 프레임워크, 함수명은 저장소에서 확인하라.
- 유료 생성은 실행하지 않았다. mock 테스트부터 수행하고 실제 과금 호출은 사용자 승인 후 수행하라.

## 2. 절대 규칙
1. 위 모델 ID를 정확히 사용하라. nano-banana-2/pro 등으로 치환하지 말 것.
2. 공통 필드와 Edit 전용 필드를 분리하라. Edit 전용 입력을 T2I 요청에 보내지 말 것.
3. `FAL_KEY`는 서버/신뢰되는 백엔드에만 보관하라. 브라우저 번들, 소스, 로그에 노출하지 말 것.
4. `false`, `seed=0`을 truthy 검사로 삭제하지 말 것. 미입력은 보통 omit하고 null은 nullable 필드에만 허용하라.
5. 스키마에 없는 `negative_prompt`, `steps`, `guidance_scale`, `image_size`, 생성 입력 `width/height`를 임의 추가하지 말 것.
6. 모델 소개에 SVG가 등장해도 아래 두 endpoint의 출력은 `images`와 `description`이다. SVG 출력 기능을 임의로 추가하지 말 것.
7. 공식 스키마 규칙과 아래 권장 앱 검증 정책을 구분하라.

## 3. 정확한 TypeScript 입력 계약
아래 타입은 공식 OpenAPI의 필수 여부, nullable, enum을 반영한다. 런타임 범위 검증은 4절을 함께 적용하라. 프로젝트가 다른 언어이면 동일 계약으로 변환하라.

```ts
type AspectRatio =
  | "auto" | "21:9" | "16:9" | "3:2" | "4:3" | "5:4"
  | "1:1" | "4:5" | "3:4" | "2:3" | "9:16"
  | "4:1" | "1:4" | "8:1" | "1:8";
type OutputFormat = "jpeg" | "png" | "webp";
type SafetyTolerance = "1" | "2" | "3" | "4" | "5" | "6";
type Resolution = "1K" | "2K" | "4K" | "8K";
type Background = "auto" | "transparent" | "opaque";
type ThinkingLevel = "minimal" | "medium" | "high";

interface NanoBanana3TextToImageInput {
  prompt: string;
  num_images?: number;
  seed?: number | null;
  aspect_ratio?: AspectRatio | null;
  output_format?: OutputFormat;
  safety_tolerance?: SafetyTolerance;
  sync_mode?: boolean;
  system_prompt?: string;
  resolution?: Resolution;
  background?: Background;
  limit_generations?: boolean;
  enable_web_search?: boolean;
  enable_image_search?: boolean;
  thinking_level?: ThinkingLevel | null;
}
interface NanoBanana3EditInput extends NanoBanana3TextToImageInput {
  image_urls?: string[];
  mask_url?: string | null;
  video_url?: string | null;
  pdf_url?: string | null;
}
```

## 4. 공통 필드: 제약·기본값·의미
표는 API 문서와 OpenAPI를 대조했다. 기본값은 서버 기본값이며, 무조건 모든 값을 명시해 전송할 필요는 없다.

| 필드 | 필수 | 기본값 | 제약 및 의미 |
|---|---|---|---|
| prompt | 예 | 없음 | 문자열, 길이 3~50000. 생성 프롬프트 또는 편집 지시 |
| num_images | 아니오 | 1 | 정수 1~4 |
| seed | 아니오 | 미지정 | 정수 또는 null. 범위는 확인 스키마에 명시되지 않음 |
| aspect_ratio | 아니오 | "auto" | 위 AspectRatio enum 또는 null. 총 15개 값 |
| output_format | 아니오 | "png" | "jpeg", "png", "webp". "jpg"가 아님 |
| safety_tolerance | 아니오 | "4" | 숫자가 아닌 문자열 enum "1"~"6". 1 가장 엄격, 6 가장 느슨. API 전용으로 표시됨 |
| sync_mode | 아니오 | false | true이면 미디어가 data URI로 반환되고 요청 기록에 출력 데이터가 남지 않음 |
| system_prompt | 아니오 | "" | 문자열 최대 50000자. 별도 시스템 지시로 persona/style 조정. 빈 문자열은 생략 효과 |
| resolution | 아니오 | "1K" | "1K", "2K", "4K", "8K" |
| background | 아니오 | "auto" | "auto", "transparent", "opaque" |
| limit_generations | 아니오 | true | 실험적. 각 프롬프팅 라운드 생성을 1로 제한하고 프롬프트의 이미지 수 지시 및 중간 이미지를 무시할 수 있음. 품질 영향 가능 |
| enable_web_search | 아니오 | false | 최신 웹 정보를 활용하는 검색 grounding |
| enable_image_search | 아니오 | false | Google Image Search grounding. 웹 검색과 함께 또는 대신 사용 |
| thinking_level | 아니오 | "medium" | "minimal", "medium", "high" 또는 null. 높은 수준은 복잡한 구성 개선 및 thinking token 증가 가능 |

### 공통 교차 검증 및 주의
- `background="transparent"`에는 `output_format="png"`가 필요하다. 실제 RGBA PNG를 생성한다. UI에서 PNG 전환을 명시하거나 오류를 표시하라.
- `sync_mode`는 HTTP 동기/비동기 선택 스위치가 아니다. 미디어 반환 형식 및 기록 동작에 관한 옵션이다.
- `limit_generations`와 `num_images`를 동일 옵션으로 합치지 말 것.
- 해상도는 픽셀 면적 기반 등급이다. 8K를 무조건 가로 8192px로 계산하지 말 것. 공식 예: 8K 16:9는 10880×6120.
- 문서 안내: 8K PNG는 약 100MB, JPEG는 대략 절반이며 더 빨리 반환될 수 있다. 이는 고정 용량 보장이 아니다.
- 4K/8K + high는 수분 걸릴 수 있다. 짧은 고정 타임아웃을 피하고 큐 상태를 유지하라.
- seed 고정이 완전한 재현성을 보장한다고 표시하지 말 것.

## 5. Edit 전용 필드 및 조건부 검증
| 필드 | 타입 | 기본값 | 의미 |
|---|---|---|---|
| image_urls | string[] | 미지정 | 참조 이미지 URL 배열. mask_url 사용 시 첫 번째가 BASE_IMAGE |
| mask_url | string 또는 null | 미지정 | 선택적 무손실 이진 PNG 마스크 |
| video_url | string 또는 null | 미지정 | 영상 파일 http(s)/data URL 또는 YouTube URL |
| pdf_url | string 또는 null | 미지정 | PDF http(s)/data URL |

- 공식 OpenAPI의 Edit required 배열은 `prompt`만 포함한다. `image_urls`를 무조건 필수로 선언하지 말 것.
- 문서상 `video_url` 또는 `pdf_url`이 있으면 `image_urls`를 생략할 수 있다.
- 권장 앱 정책: 이미지/영상/PDF 중 최소 한 개의 컨텍스트를 요구한다. 이 정책은 OpenAPI required 규칙 자체가 아니라 앱 측 보수적 검증이다.
- `mask_url`이 있으면 `image_urls[0]`을 요구하라. 이미지 순서를 바꾸지 말 것.
- 마스크는 EXIF 방향 보정 후 원본과 동일한 크기의 무손실 이진 PNG이다. 흰색 >127은 편집, 검정 <=127은 보존이다.
- 일반 영상 파일은 다운로드 후 inline으로 전달되며 최대 15MB. YouTube URL은 다운로드 없이 모델에 전달된다.
- PDF도 다운로드 후 inline으로 전달되며 최대 15MB. MB의 정확한 바이트 환산 기준은 확인 문서에 명시되지 않았다.
- 이미지 입력 개수/크기 상한은 확인한 image_urls 스키마에 명시되지 않았다. 다른 모델의 제한을 복사하지 말 것.

## 6. 인증 및 SDK 호출
권장 패키지: `@fal-ai/client`. `@fal-ai/serverless-client`는 deprecated다. 기존 저장소가 다른 언어나 HTTP adapter를 사용하면 기존 구조를 존중하라.

```sh
npm install @fal-ai/client
```

서버 런타임의 환경변수 `FAL_KEY`를 사용한다. 직접 HTTP 요청 시 인증 헤더는 `Authorization: Key <FAL_KEY>`, Content-Type은 application/json이다. 실제 키를 문서/로그에 기록하지 말 것.

### 기본 호출 예시
아래 URL은 실행 전에 실제 업로드 URL로 바꿔야 한다. 코드는 서버 측 예시이며 실제 실행 시 과금될 수 있다.

```ts
import { fal } from "@fal-ai/client";

const generated = await fal.subscribe("google/nano-banana-3", {
  input: {
    prompt: "A studio product photograph on a clean white background",
    num_images: 1,
    aspect_ratio: "1:1",
    resolution: "1K",
    output_format: "png",
    safety_tolerance: "4",
    thinking_level: "medium",
  },
  logs: true,
  onQueueUpdate(update) {
    if (update.status === "IN_PROGRESS") {
      // 필요한 진행 정보만 앱 상태로 전달. 민감 입력/키는 로깅하지 않는다.
    }
  },
});
// SDK 응답 wrapper와 모델 출력을 구분한다.
const images = generated.data.images;
const requestId = generated.requestId;

const edited = await fal.subscribe("google/nano-banana-3/edit", {
  input: {
    prompt: "Change only the background to a bright studio, preserve the subject",
    image_urls: ["https://YOUR-PUBLIC-HOST/base-image.png"],
    num_images: 1,
    resolution: "1K",
    output_format: "png",
  },
});
```

### Queue SDK 예시
장시간 작업 및 재접속 복원을 위해 제출 직후 endpoint와 request_id를 저장하는 방식을 권장한다.

```ts
const endpoint = "google/nano-banana-3/edit";
const submitted = await fal.queue.submit(endpoint, {
  input: {
    prompt: "Replace the background with a plain white studio",
    image_urls: [uploadedImageUrl], // 먼저 업로드하여 확보한 URL
  },
  // webhookUrl: "https://YOUR-SERVER/fal-webhook", // 필요할 때만
});
// 제출 응답: request_id. SDK 조회 옵션: requestId.
const status = await fal.queue.status(endpoint, {
  requestId: submitted.request_id,
  logs: true,
});
if (status.status === "COMPLETED") {
  const result = await fal.queue.result(endpoint, {
    requestId: submitted.request_id,
  });
  // 최종 모델 출력은 result.data
}
```

## 7. 직접 REST Queue 계약
Base URL: `https://queue.fal.run`
아래 경로는 이번에 받은 각 모델의 OpenAPI에 기재된 값이다. 실제 제출 응답의 `status_url`, `response_url`, `cancel_url`을 우선 재사용하면 경로 조립 오류를 줄일 수 있다.

- 제출: `POST /google/nano-banana-3` 또는 `POST /google/nano-banana-3/edit`
- 상태: `GET {모델경로}/requests/{request_id}/status?logs=1`
- 결과: `GET {모델경로}/requests/{request_id}`
- 취소: `PUT {모델경로}/requests/{request_id}/cancel`
- 제출 HTTP 200 응답은 최종 이미지가 아니라 QueueStatus다. 상태 및 결과 조회를 이어가라.

```ts
interface QueueStatus {
  status: "IN_QUEUE" | "IN_PROGRESS" | "COMPLETED";
  request_id: string;
  response_url?: string;
  status_url?: string;
  cancel_url?: string;
  logs?: Record<string, unknown>;
  metrics?: Record<string, unknown>;
  queue_position?: number; // integer
}
```

- 위 logs 타입은 REST OpenAPI 표기다. SDK 진행 이벤트는 SDK 타입에 맞춰 처리하고 무조건 같은 구조로 강제하지 말 것.
- 취소 HTTP 200: `{"status":"OK"}`.
- 취소 HTTP 202: `{"status":"CANCELLATION_REQUESTED"}`. 취소 신호 전송이며 즉시 취소 완료가 아니다.
- 취소 HTTP 400: `{"status":"ALREADY_COMPLETED"}`.
- 취소 HTTP 404: `{"status":"NOT_FOUND"}`. 요청 없음 또는 접근 권한 없음.
- HTTP/네트워크 오류는 별도 처리하라. 공식 QueueStatus enum에 임의로 FAILED를 추가하지 말 것. 앱 내부 실패 상태는 별도 타입으로 둘 수 있다.
- 제출 응답 유실 시 무조건 재제출하면 중복 과금 위험이 있다. request_id를 확보한 작업은 상태/결과 조회로 복원하라. 기존 재시도 정책을 검토하라.

## 8. 파일 업로드
- 공개 접근 가능한 URL 또는 base64 data URI를 파일 입력으로 사용할 수 있다. 로컬 파일 경로를 API에 전달하지 말 것.
- SDK 업로드: `const uploadedImageUrl = await fal.storage.upload(file);`
- 공식 문서는 File/Data 같은 바이너리 객체 자동 업로드도 안내한다. image_urls는 명시적 업로드 후 URL 배열로 만드는 편이 타입 및 작업 추적에 유리하다.
- 대용량 base64는 성능 비용이 있으므로 업로드 URL을 우선 사용하라.
- 로그인 필요 URL, 사설 URL, 교차 요청 차단 호스트를 사용하지 말 것.

## 9. 출력 스키마: 두 모델 공통
```ts
interface NanoBanana3Output {
  images: ImageFile[]; // required
  description: string; // required, 빈 문자열 가능
}
interface ImageFile {
  url: string; // required. sync_mode=true일 때 data URI도 처리
  content_type?: string | null;
  file_name?: string | null;
  file_size?: number | null; // integer, bytes
  width?: number | null;    // integer
  height?: number | null;   // integer
}
```

- 결과 배열 전체를 표시·저장하라. images[0]만 처리하지 말 것.
- 선택 메타데이터 누락/null에 안전하게 동작해야 한다.
- description은 생성 설명이며 prompt나 에러 메시지로 오인하지 말 것.
- SDK의 requestId는 wrapper 정보이며 모델 출력 필드가 아니다. REST 결과 조회 응답은 모델 출력 객체다.
- 공식 T2I 예시 이미지 파일명에 nano-banana-2가 포함되어 있어도 요청 모델 ID를 바꾸지 말 것. 예시 파일명은 모델 식별자가 아니다.

## 10. 구현 순서
1. 저장소 지침, 기존 모델 및 fal adapter 구조를 확인한다.
2. 두 모델을 레지스트리/선택 UI/타입에 추가한다.
3. 공통 입력 계약과 Edit 확장을 분리하고 serializer/검증을 구현한다.
4. 기존 인증, 업로드, queue, 결과 저장/표시 구조에 연결한다.
5. mock 테스트 및 기존 모델 회귀 테스트를 수행한다.
6. 변경 파일, 테스트 결과, 남은 제약, 실제 과금 호출 여부를 보고한다.

권장 UI: 기본 항목은 prompt/이미지 수/비율/해상도/포맷. 고급 항목은 seed/system_prompt/background/thinking_level/safety_tolerance/검색/limit_generations/sync_mode. Edit에 이미지와 선택적 mask/video/PDF 입력을 추가한다. 기존 UI 규칙을 우선 존중한다.

## 11. 완료 기준 및 필수 테스트
- [ ] 두 모델 endpoint가 정확하고 Edit 필드가 T2I 요청에 섞이지 않는다.
- [ ] prompt 길이 2/3/50000/50001 경계를 검증한다.
- [ ] num_images 0/1/4/5 및 정수 여부를 검증한다.
- [ ] seed=0, false, 미입력, 명시적 null을 구분한다.
- [ ] safety_tolerance가 문자열로 전송된다.
- [ ] transparent + jpeg/webp 충돌을 처리한다.
- [ ] 비율 15개, 해상도 4개를 모두 지원한다.
- [ ] Edit 이미지 단독, video 단독, PDF 단독 입력을 지원한다.
- [ ] mask + base image는 허용하고 mask만 있는 입력은 차단한다.
- [ ] image_urls 순서 및 BASE_IMAGE를 보존한다.
- [ ] 큐 대기/진행/완료, HTTP 오류, 네트워크 오류, 취소 202를 처리한다.
- [ ] 결과 여러 이미지, 빈 description, 메타데이터 누락/null, data URI를 처리한다.
- [ ] 장시간 작업 및 기존 작업 복원에 회귀가 없다.
- [ ] API 키가 프런트엔드/로그/에러에 노출되지 않는다.
- [ ] 기존 모델 동작이 유지된다.

## 12. 미확정 항목
가격, 계정별 rate limit, 이미지 입력 개수/크기 상한, seed 범위, 정확한 처리 시간, 완전한 재현성은 이 문서에서 확정하지 않았다. 임의 수치를 하드코딩하지 말 것. Webhook 서명 검증/재시도는 기존 보안 구현을 재사용하거나 공식 최신 문서를 별도로 확인하라.

## 13. 공식 출처 및 기계 판독 스키마
구현 시 아래 OpenAPI JSON을 다시 받아 타입/제약을 대조하라. 스키마가 변경되면 차이를 보고하고 현재 공식 계약에 맞춰 적용하라.

- Edit API: https://fal.ai/models/google/nano-banana-3/edit/api
- Text to Image API: https://fal.ai/models/google/nano-banana-3/api
- Edit OpenAPI: https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=google/nano-banana-3/edit
- Text to Image OpenAPI: https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=google/nano-banana-3

OpenAPI 주요 schema 이름:
- Edit 입력: `NanoBanana3EditInput`
- Edit 출력: `NanoBanana3EditOutput`
- T2I 입력: `NanoBanana3Input`
- 공통 파일: `ImageFile`
- 큐 상태: `QueueStatus`

최종 제출 시 추측한 항목이 있다면 명시하고, 확인하지 않은 실제 API 호출 성공을 주장하지 말 것.
