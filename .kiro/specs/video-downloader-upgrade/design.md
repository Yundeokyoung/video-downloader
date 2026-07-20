# 설계 문서 (Design Document)

## Overview

본 설계는 기존 단순 영상 다운로더(Express + yt-dlp + 정적 프론트엔드)를 실시간 진행률, 포맷/화질 선택, 메타데이터 미리보기, 동시 다운로드 큐, 이력 관리, 보안 강화, 개선된 오류 처리, 다크모드 반응형 UI를 갖춘 완성도 높은 도구로 업그레이드하기 위한 청사진이다.

핵심 설계 목표는 다음과 같다.

- **보안 우선**: 현재 코드는 사용자 URL을 셸 명령에 직접 문자열 보간(`...${url}`)하여 셸 인젝션에 취약하다. 새 설계는 `exec`(셸 경유) 대신 `spawn`(인자 배열 전달)으로 전환하고, 실행 전 엄격한 URL 검증을 수행한다.
- **관심사 분리**: 단일 `server.js`를 명확한 책임을 가진 모듈(URL 검증기, 메타데이터 조회기, 진행률 트래커, 다운로드 큐, 이력 관리자)로 분해한다.
- **실시간성**: SSE(Server-Sent Events)를 통해 다운로드 진행률을 클라이언트로 단방향 스트리밍한다.
- **테스트 가능성**: 순수 로직(검증, 파싱, 큐 상태 전이, 이력 직렬화, 파일명 정제)을 부수효과(프로세스 실행, 파일 I/O)와 분리하여 속성 기반 테스트가 가능하도록 한다.

### 기술 스택 결정

| 영역 | 선택 | 근거 |
| --- | --- | --- |
| 백엔드 | Express 5 (기존 유지) | 이미 도입됨. 추가 의존성 최소화 |
| 프로세스 실행 | `child_process.spawn` | 셸을 거치지 않아 인젝션 방지, 스트림 기반 진행률 파싱 가능 |
| 실시간 통신 | SSE (`text/event-stream`) | 단방향 진행률 스트리밍에 적합, WebSocket보다 단순하고 자동 재연결 내장 |
| 메타데이터/다운로드 | `yt-dlp` (기존 유지) | 멀티 플랫폼 지원, `--dump-json`으로 메타데이터 조회 |
| 이력 저장 | JSON 파일 (`history.json`) | 요구사항 명시(JSON 기반). 경량, 외부 DB 불필요 |
| 프론트엔드 | Vanilla JS (기존 확장) | 기존 구조 유지, 빌드 도구 불필요 |
| 테스트 | Vitest + fast-check | JS 생태계 표준 PBT 라이브러리, 100+ 반복 지원 |

### 연구 노트 (Research Findings)

- **yt-dlp 진행률 출력**: `yt-dlp`는 기본적으로 `[download]  45.2% of 10.00MiB at 1.20MiB/s ETA 00:05` 형태의 진행률 라인을 stdout으로 출력한다. `--newline` 옵션을 주면 진행률을 캐리지 리턴(`\r`) 대신 줄 단위로 출력하여 라인 단위 파싱이 안정적이다. 더 견고한 방법으로 `--progress-template`을 사용해 `%(progress._percent_str)s` 등 구조화된 토큰을 출력하도록 강제할 수 있다. 본 설계는 `--newline`과 정규식 파싱을 기본으로 하되, 파싱 실패 시 마지막 성공 값을 유지한다(요구사항 4.7).
- **메타데이터 조회**: `yt-dlp --dump-json --no-playlist <url>`은 영상의 제목, 썸네일, 길이(초), `formats` 배열(각 포맷의 `format_id`, `ext`, `resolution`, `filesize`/`filesize_approx`)을 단일 JSON으로 반환한다. 다운로드 없이 메타데이터만 가져온다.
- **셸 인젝션 방지**: `exec(command)`는 명령 문자열을 셸(`/bin/sh -c` 또는 `cmd.exe`)로 해석하므로 `;`, `|`, `$()` 등 메타문자가 위험하다. `spawn('yt-dlp', [args...], { shell: false })`는 인자를 셸 해석 없이 그대로 전달하므로 인젝션을 원천 차단한다. URL 검증은 이에 더한 심층 방어(defense-in-depth)다.
- **SSE 자동 재연결**: 브라우저 `EventSource`는 연결 끊김 시 자동 재연결하나, 요구사항 4.6의 "3초 간격 최대 5회" 정책을 정밀 제어하려면 커스텀 재연결 로직이 필요하다.

## Architecture

### 시스템 구성도

```mermaid
graph TB
    subgraph Client["프론트엔드 (public/)"]
        UI[UI 레이어<br/>다크모드/반응형/토스트]
        SSEClient[SSE 클라이언트<br/>재연결 관리]
        APIClient[REST API 클라이언트]
    end

    subgraph Server["다운로드 서버 (Express)"]
        Router[라우터/컨트롤러]
        Validator[URL_검증기]
        MetaFetcher[메타데이터_조회기]
        Queue[다운로드_큐<br/>최대 3 동시]
        Tracker[진행률_트래커]
        History[이력_관리자]
        FileService[파일 서비스]
        ErrorHandler[오류 처리기<br/>통합 오류 구조]
    end

    subgraph External["외부/저장소"]
        YtDlp[(yt-dlp 프로세스)]
        Downloads[(downloads/ 폴더)]
        HistoryJSON[(history.json)]
    end

    APIClient -->|POST /preview, /download| Router
    SSEClient -->|GET /progress/:id| Router
    Router --> Validator
    Router --> MetaFetcher
    Router --> Queue
    Router --> History
    Router --> FileService
    Queue --> Tracker
    Tracker --> YtDlp
    MetaFetcher --> YtDlp
    Tracker -->|진행률 이벤트| SSEClient
    Queue --> Downloads
    History --> HistoryJSON
    History --> Downloads
    FileService --> Downloads
    Validator -.오류.-> ErrorHandler
    MetaFetcher -.오류.-> ErrorHandler
    Queue -.오류.-> ErrorHandler
    ErrorHandler -->|통합 오류 응답| Router
```

### 요청 처리 흐름 (다운로드 라이프사이클)

```mermaid
sequenceDiagram
    participant U as 사용자
    participant FE as 프론트엔드
    participant S as 다운로드_서버
    participant V as URL_검증기
    participant Q as 다운로드_큐
    participant T as 진행률_트래커
    participant Y as yt-dlp

    U->>FE: URL 입력 + 미리보기
    FE->>S: POST /preview {url}
    S->>V: validate(url)
    V-->>S: ok / 오류
    S->>Y: yt-dlp --dump-json
    Y-->>S: 메타데이터 JSON
    S-->>FE: {title, thumbnail, duration, formats}
    FE->>U: 미리보기 + 포맷/화질 선택 표시

    U->>FE: 포맷/화질 선택 + 다운로드
    FE->>S: POST /download {url, formatId, audioOnly}
    S->>V: validate(url)
    S->>Q: enqueue(job)
    Q-->>S: downloadId
    S-->>FE: {downloadId}
    FE->>S: GET /progress/:downloadId (SSE)
    Q->>T: 동시 실행 < 3 이면 시작
    T->>Y: spawn yt-dlp [args]
    loop 다운로드 진행
        Y-->>T: stdout 진행률 라인
        T->>T: parseProgress(line)
        T-->>FE: SSE event: progress {percent, speed, eta}
    end
    Y-->>T: 종료 코드
    alt 성공
        T-->>FE: SSE event: complete {filePath}
        T->>Q: 다음 대기 작업 시작
    else 실패
        T-->>FE: SSE event: error {errorType, message}
        T->>Q: 임시 파일 정리, 다음 작업 시작
    end
```

### 모듈 구조 (제안 디렉터리)

```
video-downloader/
├── server.js                  # 앱 부트스트랩, 라우트 등록, 서버 시작 시 yt-dlp 점검
├── src/
│   ├── routes.js              # REST + SSE 엔드포인트 컨트롤러
│   ├── urlValidator.js        # URL_검증기 (순수 함수)
│   ├── metadataFetcher.js     # 메타데이터_조회기
│   ├── progressParser.js      # 진행률 라인 파싱 (순수 함수)
│   ├── downloadQueue.js       # 다운로드_큐 (상태 머신)
│   ├── progressTracker.js     # yt-dlp 프로세스 관리 + 진행률 트래커
│   ├── historyManager.js      # 이력_관리자 (JSON CRUD)
│   ├── fileService.js         # 파일 목록/제공/정제
│   ├── filenameSanitizer.js   # 파일명 정제 (순수 함수)
│   ├── ytdlpArgs.js           # 포맷/화질 → yt-dlp 인자 매핑 (순수 함수)
│   └── errors.js              # 통합 오류 타입/구조
└── public/
    ├── index.html             # 다운로드 + 이력 페이지
    ├── script.js              # API/SSE 클라이언트 + UI 로직
    └── style.css              # 다크모드 반응형
```

순수 함수 모듈(`urlValidator`, `progressParser`, `filenameSanitizer`, `ytdlpArgs`, 그리고 `downloadQueue`의 상태 전이 로직)은 부수효과와 분리되어 속성 기반 테스트의 핵심 대상이 된다.

## Components and Interfaces

### URL_검증기 (urlValidator.js)

URL의 형식, 길이, 안전성을 검증하고 지원 플랫폼을 판별하는 순수 함수 모듈.

```js
// 셸 메타문자 집합 (요구사항 1.4)
const SHELL_METACHARS = /[;&|$`\\(){}<>!#~*?\s]/;

/**
 * @returns {{ valid: boolean, errorType?: string, message?: string, platform?: string, mode?: 'platform'|'generic' }}
 */
function validateUrl(rawUrl) { /* ... */ }

/** 지원 플랫폼 판별: youtube.com | youtu.be | chzzk.naver.com | soop.co.kr | null */
function detectPlatform(url) { /* ... */ }
```

검증 순서 (단락 평가):
1. 빈 문자열/공백 전용 → `EMPTY` 오류 (요구사항 1.2)
2. 길이 > 2048 → `FORMAT` 오류 (요구사항 1.1)
3. 셸 메타문자 포함 → `UNSAFE_CHARS` 오류 (요구사항 1.4)
4. `http://` 또는 `https://`로 시작 + 유효 도메인 미포함 → `FORMAT` 오류 (요구사항 1.3)
5. 위 통과 시 `valid: true`, 지원 플랫폼이면 `mode: 'platform'`, 아니면 `mode: 'generic'` (요구사항 1.5)

> 참고: 공백은 메타문자 집합에 포함되므로 3단계에서 걸러진다. 정상 URL은 공백을 포함하지 않는다.

### 메타데이터_조회기 (metadataFetcher.js)

```js
/**
 * yt-dlp --dump-json 실행 후 정규화된 메타데이터 반환
 * 15초 타임아웃 (요구사항 2.5)
 * @returns {Promise<VideoMetadata>}  // 실패 시 MetadataError throw
 */
async function fetchMetadata(url) { /* spawn yt-dlp --dump-json --no-playlist */ }

/** 길이(초) → "HH:MM:SS" (요구사항 2.1) */
function formatDuration(seconds) { /* ... */ }

/** yt-dlp formats 배열 → 정규화 + 해상도 내림차순 정렬 (요구사항 3.1, 3.2) */
function normalizeFormats(rawFormats) { /* ... */ }
```

실패 유형 구분(요구사항 2.3): `NETWORK`(stderr에 연결/DNS 키워드), `ACCESS`(private/unavailable 키워드), `PARSE`(JSON 파싱 실패), `TIMEOUT`(15초 초과).

### 진행률 파서 (progressParser.js) 및 진행률_트래커 (progressTracker.js)

```js
// progressParser.js (순수 함수)
/**
 * yt-dlp 진행률 라인 파싱
 * 예: "[download]  45.2% of 10.00MiB at 1.20MiB/s ETA 00:05"
 * @returns {{ percent: number, speed: string, eta: string } | null}  // 미인식 시 null
 */
function parseProgressLine(line) { /* ... */ }

// progressTracker.js (부수효과)
/** spawn으로 yt-dlp 실행, stdout 라인 단위 파싱, 콜백으로 이벤트 방출 */
function startDownload(job, { onProgress, onComplete, onError }) { /* ... */ }
```

트래커는 라인이 파싱 불가(`null`)이면 마지막 성공 진행률을 유지한다(요구사항 4.7). 진행률 이벤트는 최소 1초 이내 간격으로 throttle하여 전송한다(요구사항 4.1).

### 다운로드_큐 (downloadQueue.js)

동시 실행 최대 3개, 초과 시 FIFO 대기, 대기열 상한 20개를 관리하는 상태 머신. 순수 상태 전이 함수와 부수효과(프로세스 시작)를 분리한다.

```js
// 작업 상태: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
const MAX_CONCURRENT = 3;
const MAX_QUEUE = 20;

/** 순수 상태 전이: 큐 상태 + 액션 → 새 큐 상태 + 시작할 작업 목록 */
function reduce(queueState, action) { /* enqueue | complete | fail | cancel */ }

/** 현재 실행 < 3 이고 대기 항목 있으면 시작 대상 반환 */
function nextRunnable(queueState) { /* ... */ }
```

- `enqueue`: 전체 항목(running+queued) ≥ 20이면 `QUEUE_FULL` 거부(요구사항 5.7). 아니면 추가 후 실행 슬롯이 비면 즉시 running 전이(요구사항 5.1, 5.2).
- `complete`/`fail`/`cancel(running)`: 슬롯 해제 후 가장 오래된 queued 항목 자동 시작(요구사항 5.3).
- `cancel(queued)`: 대기열에서 제거, 목록에서 삭제(요구사항 5.5).
- `cancel(running)`: 프로세스 종료 + 임시 파일 정리(요구사항 5.6, 부수효과는 트래커가 수행).

### 이력_관리자 (historyManager.js)

```js
/** 완료 다운로드 기록 추가 (요구사항 6.1) */
async function addEntry(entry) { /* history.json append */ }

/** 최신순 페이지네이션, 페이지당 20개 (요구사항 6.2) */
async function getHistory(page) { /* ... */ }

/** 항목 + 연관 파일 삭제 (요구사항 6.4) */
async function deleteEntry(id) { /* ... */ }

/** 파일 존재 여부로 'available' | 'missing' 표시 (요구사항 6.5) */
function annotateFileStatus(entries) { /* ... */ }
```

### 파일 서비스 (fileService.js) 및 파일명 정제기 (filenameSanitizer.js)

```js
// filenameSanitizer.js (순수 함수)
/**
 * 파일 시스템 비허용 문자(\ / : * ? " < > |)를 '_'로 치환,
 * UTF-8 유지, 최대 200자 제한 (요구사항 9.3)
 */
function sanitizeFilename(title) { /* ... */ }

// fileService.js
/** 확장자 기반 Content-Type 결정 (요구사항 9.2) */
function contentTypeFor(ext) { /* ... */ }

/** downloads 폴더 목록 최신순 최대 100개 (요구사항 9.4) */
async function listFiles() { /* ... */ }
```

### yt-dlp 인자 매핑 (ytdlpArgs.js)

```js
/**
 * 포맷/화질/오디오 선택 → yt-dlp 인자 배열 (셸 미경유)
 * 기본값: 최고 해상도 mp4 (요구사항 3.3)
 * audioOnly: -x --audio-format mp3 (요구사항 3.4)
 * @returns {string[]}  // 항상 URL은 별도 인자, 보간 없음
 */
function buildArgs({ url, formatId, audioOnly, outputPath }) { /* ... */ }
```

### REST / SSE 엔드포인트

| 메서드 | 경로 | 설명 | 관련 요구사항 |
| --- | --- | --- | --- |
| POST | `/preview` | URL 검증 후 메타데이터 반환 | 1, 2, 3.1 |
| POST | `/download` | 검증 후 큐 등록, `downloadId` 반환 | 1, 4.8, 5 |
| GET | `/progress/:id` | SSE 진행률 스트림 | 4 |
| POST | `/cancel/:id` | 다운로드 취소 | 5.5, 5.6 |
| GET | `/queue` | 현재 큐 상태 목록 | 5.4 |
| GET | `/history?page=n` | 이력 페이지네이션 | 6.2 |
| GET | `/history/:id/file` | 이력 파일 다운로드 | 6.3, 9.2, 9.3 |
| DELETE | `/history/:id` | 이력 + 파일 삭제 | 6.4 |
| GET | `/files` | downloads 폴더 파일 목록 | 9.4 |
| GET | `/files/:name` | 파일 제공(404 처리 포함) | 9.5 |

## Data Models

### VideoMetadata (메타데이터 조회 결과)

```js
{
  title: string,              // 영상 제목
  thumbnail: string,          // 썸네일 URL
  durationSeconds: number,    // 영상 길이(초)
  durationFormatted: string,  // "HH:MM:SS" (요구사항 2.1)
  formats: FormatInfo[]       // 해상도 내림차순 정렬
}
```

### FormatInfo (포맷 항목)

```js
{
  formatId: string,           // yt-dlp format_id
  ext: string,                // mp4 | webm | mp3 ...
  resolution: string,         // "1920x1080" | "audio only"
  height: number | null,      // 정렬 키 (해상도 내림차순)
  estimatedSize: number | null // 바이트, filesize ?? filesize_approx
}
```

### DownloadJob (큐 작업)

```js
{
  id: string,                 // 고유 다운로드 식별자 (요구사항 4.8)
  url: string,
  title: string,
  formatId: string | null,
  audioOnly: boolean,
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled',  // 요구사항 5.4
  percent: number,            // 0~100
  speed: string,
  eta: string,
  filePath: string | null,    // 완료 시 (요구사항 4.4)
  errorType: string | null,
  enqueuedAt: number          // FIFO 정렬 키 (요구사항 5.2)
}
```

### QueueState (큐 상태)

```js
{
  jobs: DownloadJob[],        // running + queued + 최근 종료 항목
  maxConcurrent: 3,
  maxQueue: 20
}
```

### HistoryEntry (이력 항목)

```js
{
  id: string,
  fileName: string,           // 요구사항 6.1
  sourceUrl: string,
  downloadedAt: string,       // ISO 8601
  fileSize: number,           // 바이트
  format: string,
  fileStatus: 'available' | 'missing'  // 요구사항 6.5 (조회 시 계산)
}
```

### SSE 이벤트 모델 (요구사항 4)

```
event: progress
data: { "id": "...", "percent": 45.2, "speed": "1.20MiB/s", "eta": "00:05" }

event: complete
data: { "id": "...", "filePath": "downloads/video_123.mp4" }

event: error
data: { "id": "...", "errorType": "network|access|format", "message": "..." }
```

### ErrorResponse (통합 오류 구조 — 요구사항 8.7)

모든 오류 응답은 동일한 구조를 가진다.

```js
{
  errorType: 'empty' | 'format' | 'unsafe_chars' | 'network' | 'disk'
           | 'access' | 'dependency' | 'queue_full' | 'not_found' | 'unknown',
  message: string             // 사용자 안내 메시지 (내부 정보 미노출, 요구사항 1.6)
}
```

서버 로그에는 별도로 `errorType`, ISO 8601 발생 시각, 요청 URL을 기록한다(요구사항 8.5).

## Correctness Properties

*속성(property)이란 시스템의 모든 유효한 실행에 걸쳐 참이어야 하는 특성 또는 동작으로, 시스템이 무엇을 해야 하는지에 대한 형식적 진술이다. 속성은 사람이 읽는 명세와 기계가 검증 가능한 정확성 보장 사이의 다리 역할을 한다.*

아래 속성들은 위 prework 분석을 기반으로 도출되었으며, 중복 제거(reflection)를 거쳐 각 속성이 고유한 검증 가치를 갖도록 통합되었다. 모든 속성은 순수 로직 계층(검증, 파싱, 상태 전이, 직렬화, 정렬, 정제)을 대상으로 하므로 부수효과 없이 100회 이상 반복 실행이 가능하다.

### Property 1: URL 형식 검증

*For any* 문자열 입력에 대해, `validateUrl`은 (a) http:// 또는 https://로 시작하고 (b) 유효한 도메인명을 포함하며 (c) 길이가 2048자 이하인 경우에만 형식 검증을 통과시켜야 한다. 이 세 조건 중 하나라도 위반하면 `format` 오류를 반환해야 한다.

**Validates: Requirements 1.1, 1.3**

### Property 2: 빈/공백 URL 거부

*For any* 공백 문자(스페이스, 탭, 줄바꿈)로만 구성된 문자열에 대해, `validateUrl`은 항상 `empty` 오류를 반환해야 한다.

**Validates: Requirements 1.2**

### Property 3: 셸 메타문자 거부

*For any* 셸 메타문자(`;`, `&`, `|`, `$`, `` ` ``, `\`, `(`, `)`, `{`, `}`, `<`, `>`, `!`, `#`, `~`, `*`, `?`, 줄바꿈, 공백) 중 하나 이상을 포함하는 문자열에 대해, `validateUrl`은 항상 `unsafe_chars` 오류를 반환하여 요청을 거부해야 한다.

**Validates: Requirements 1.4**

### Property 4: 플랫폼 판별

*For any* 유효한 URL에 대해, `detectPlatform`은 호스트가 지원 도메인(youtube.com, youtu.be, chzzk.naver.com, soop.co.kr)에 속하면 해당 플랫폼을 반환하고, 그렇지 않으면 null을 반환하여 일반 모드로 처리되도록 해야 한다.

**Validates: Requirements 1.5, 7.6, 7.7**

### Property 5: 영상 길이 포맷팅 라운드트립

*For any* 0 이상의 정수 초 값에 대해, `formatDuration`이 생성한 "HH:MM:SS" 문자열을 다시 초로 환산하면 원래 초 값과 동일해야 하며, 결과 문자열은 항상 HH:MM:SS 형식을 만족해야 한다.

**Validates: Requirements 2.1**

### Property 6: 제목 말줄임

*For any* 문자열 제목에 대해, 말줄임 처리 결과의 길이는 항상 200자 이하여야 하며, 원본 길이가 200자 이하이면 변형 없이 그대로 유지되어야 한다.

**Validates: Requirements 2.2**

### Property 7: 포맷 해상도 내림차순 정렬

*For any* 포맷 목록에 대해, `normalizeFormats`의 출력은 (a) 해상도(height) 기준 비증가(내림차순) 순서를 만족하고 (b) 입력 원소들의 순열이어야 한다(원소의 추가/손실 없음).

**Validates: Requirements 3.1, 3.2**

### Property 8: yt-dlp 인자 생성

*For any* 다운로드 선택 입력에 대해, `buildArgs`는 URL을 항상 별도의 단일 인자로(문자열 보간 없이) 배치해야 하며, `audioOnly`가 true이면 mp3 오디오 추출 인자를 포함하고 화질 인자를 제외해야 하고, formatId가 미지정이면 최고 해상도 mp4 포맷 셀렉터를 기본값으로 포함해야 한다.

**Validates: Requirements 3.3, 3.4**

### Property 9: 진행률 파싱 라운드트립

*For any* 유효 범위의 퍼센트(0~100), 속도, ETA 값으로 구성한 yt-dlp 진행률 라인에 대해, `parseProgressLine`으로 파싱한 결과는 원래의 퍼센트/속도/ETA 값을 복원해야 하며, 파싱된 퍼센트는 항상 0 이상 100 이하여야 한다.

**Validates: Requirements 4.2**

### Property 10: 파싱 불가 시 마지막 진행률 유지

*For any* 유효/무효 진행률 라인이 임의로 섞인 시퀀스에 대해, 트래커가 노출하는 최종 진행률 값은 시퀀스 내 마지막으로 성공적으로 파싱된 라인의 값과 같아야 한다(유효 라인이 하나도 없으면 초기값을 유지).

**Validates: Requirements 4.7**

### Property 11: 다운로드 식별자 고유성

*For any* 연속해서 생성된 다운로드 작업 집합에 대해, 생성된 식별자들은 모두 서로 달라야 한다(식별자 집합의 크기 = 작업 수).

**Validates: Requirements 4.8**

### Property 12: 큐 동시성 및 FIFO 불변식

*For any* enqueue/complete/fail/cancel 액션의 임의 시퀀스에 대해, 큐 상태 머신은 모든 중간 상태에서 다음 불변식을 유지해야 한다: (a) running 상태 작업 수는 항상 3 이하이고, (b) 실행 슬롯이 비고 대기 작업이 존재하면 enqueuedAt이 가장 오래된 queued 작업이 다음으로 시작되며, (c) 취소된 queued 작업은 작업 목록에서 제거된다.

**Validates: Requirements 5.1, 5.2, 5.3, 5.5**

### Property 13: 큐 상한 거부

*For any* enqueue 액션의 임의 시퀀스에 대해, 활성 항목(running + queued) 수는 절대 20을 초과하지 않으며, 20개가 찬 상태에서의 추가 enqueue는 항상 `queue_full` 오류를 반환해야 한다.

**Validates: Requirements 5.7**

### Property 14: 이력 직렬화 라운드트립

*For any* 유효한 이력 항목에 대해, JSON 파일에 저장한 뒤 다시 로드하면 원래 항목(파일명, 원본 URL, 다운로드 일시, 파일 크기, 포맷)과 동일한 값을 복원해야 한다.

**Validates: Requirements 6.1**

### Property 15: 이력 페이지네이션

*For any* 이력 항목 목록과 페이지 번호에 대해, `getHistory`는 (a) 각 페이지에 최대 20개 항목을 반환하고 (b) downloadedAt 기준 최신순(내림차순)을 유지하며 (c) 모든 페이지를 순서대로 연결하면 정렬된 전체 목록과 동일해야 한다(항목의 손실/중복 없음).

**Validates: Requirements 6.2**

### Property 16: 파일 부재 상태 표시

*For any* 이력 항목 목록과 파일 존재 여부 맵에 대해, `annotateFileStatus`는 서버에 존재하지 않는 파일을 가진 항목을 항상 `missing`으로, 존재하는 항목을 `available`로 표시해야 한다.

**Validates: Requirements 6.5**

### Property 17: Content-Type 매핑

*For any* 파일 확장자에 대해, `contentTypeFor`는 알려진 미디어 확장자(mp4, webm, mp3 등)에는 올바른 MIME 타입을 반환하고, 알 수 없는 확장자에는 `application/octet-stream`을 반환해야 한다.

**Validates: Requirements 9.2**

### Property 18: 파일명 정제

*For any* 문자열 제목에 대해, `sanitizeFilename`의 결과는 (a) 파일 시스템 비허용 특수문자(`\`, `/`, `:`, `*`, `?`, `"`, `<`, `>`, `|`)를 포함하지 않으며 (b) 길이가 200자 이하여야 한다.

**Validates: Requirements 9.3**

### Property 19: 파일 목록 정렬 및 상한

*For any* downloads 폴더의 파일 항목 목록에 대해, `listFiles`의 출력은 최대 100개 항목을 가지며 생성 일시 기준 최신순(내림차순)을 유지해야 한다.

**Validates: Requirements 9.4**

### Property 20: 통합 오류 응답 구조

*For any* 오류 생성 경로(검증 실패, 네트워크, 디스크, 접근, 의존성, 큐 가득참 등)에 대해, 생성된 오류 응답은 항상 허용된 errorType 집합 중 하나인 `errorType` 필드와 비어있지 않은 사용자 안내 `message` 필드를 갖는 동일한 구조를 만족해야 한다.

**Validates: Requirements 8.7**

## Error Handling

### 오류 분류 체계

모든 오류는 단일 `errorType` 열거형으로 분류되며, 사용자에게는 내부 정보를 노출하지 않는 안내 메시지를, 서버 로그에는 진단 정보를 기록한다(요구사항 1.6, 8.5, 8.7).

| errorType | 발생 지점 | 사용자 메시지(예) | 처리 |
| --- | --- | --- | --- |
| `empty` | URL 검증 | "URL을 입력해 주세요." | 400 응답 |
| `format` | URL 검증 | "올바른 형식의 URL이 아닙니다." | 400 응답 |
| `unsafe_chars` | URL 검증 | "허용되지 않는 문자가 포함되어 있습니다." | 400 응답 |
| `network` | 메타데이터/다운로드 | "네트워크 연결에 문제가 있습니다." | 임시 파일 삭제(8.2) |
| `disk` | 다운로드 사전 점검 | "디스크 여유 공간이 부족합니다." | 다운로드 미시작(8.3) |
| `access` | 메타데이터/다운로드 | "영상에 접근할 수 없습니다." | 8.4 |
| `dependency` | 서버 시작/다운로드 | "yt-dlp 설치가 필요합니다." | 시작 시 경고 로깅(8.1) |
| `queue_full` | 큐 등록 | "대기열이 가득 찼습니다." | 추가 요청 거부(5.7) |
| `not_found` | 파일 제공 | "파일을 찾을 수 없습니다." | 404 응답(9.5) |
| `unknown` | 기타 | "처리 중 오류가 발생했습니다." | 일반 안내(1.6) |

### 오류 로깅 형식 (요구사항 8.5)

```js
// 모든 오류 발생 시
logger.error({
  errorType,                       // 위 열거형
  timestamp: new Date().toISOString(),  // ISO 8601
  requestUrl,                      // 요청 URL
  detail                           // 내부 진단(stderr 등, 사용자 미노출)
});
```

### 다운로드 중단 시 정리 (요구사항 8.2, 8.6)

다운로드 프로세스가 오류 또는 사용자 취소로 중단되면, 트래커는 생성된 불완전 임시 파일(`.part`, 부분 출력)을 삭제한 뒤 오류 이벤트를 SSE로 전송한다.

### 서버 시작 시 의존성 점검 (요구사항 8.1)

`server.js` 부트스트랩 시 `yt-dlp --version`을 실행하여 설치 여부를 확인한다. 실패 시 경고를 로깅하고, 이후 다운로드 요청에는 `dependency` 오류를 반환한다.

### 디스크 용량 사전 점검 (요구사항 8.3)

다운로드 시작 전 downloads 대상 경로의 가용 용량을 확인하여 100MB 미만이면 `disk` 오류를 반환하고 다운로드를 시작하지 않는다.

## Testing Strategy

### 이중 테스트 접근법

- **단위 테스트(Unit/Example)**: 구체적 예시, 엣지 케이스, 오류 조건, UI 상호작용, 외부 서비스 분류 로직을 검증한다.
- **속성 기반 테스트(Property-based)**: 위 Correctness Properties의 보편 속성을 다양한 무작위 입력에 걸쳐 검증한다.

두 접근은 상호 보완적이다. 속성 테스트가 광범위한 입력 공간의 일반 정확성을 보장하고, 단위 테스트가 구체적 시나리오와 부수효과/통합 지점을 검증한다.

### 도구 및 구성

- **테스트 러너**: Vitest (`vitest --run`으로 단발 실행 — watch 모드 미사용)
- **PBT 라이브러리**: fast-check (직접 구현하지 않음)
- **속성 테스트 반복**: 각 속성 테스트는 최소 100회 반복(`{ numRuns: 100 }`)
- **태그 형식**: 각 속성 테스트는 다음 주석으로 설계 속성을 참조한다.
  `// Feature: video-downloader-upgrade, Property {번호}: {속성 텍스트}`
- 각 Correctness Property는 **단일** 속성 기반 테스트로 구현한다.

### 속성 → 테스트 대상 모듈 매핑

| 속성 | 대상 모듈/함수 | 패턴 |
| --- | --- | --- |
| P1, P2, P3, P4 | `urlValidator` | 검증 규칙/분류 |
| P5 | `metadataFetcher.formatDuration` | 라운드트립 |
| P6 | 제목 truncate 유틸 | 불변식 |
| P7 | `metadataFetcher.normalizeFormats` | 정렬 불변식/순열 |
| P8 | `ytdlpArgs.buildArgs` | 인자 생성 규칙 |
| P9 | `progressParser.parseProgressLine` | 라운드트립 |
| P10 | `progressTracker`(순수 상태 부분) | 상태 유지 불변식 |
| P11 | ID 생성기 | 고유성 |
| P12, P13 | `downloadQueue.reduce` | 상태 머신 불변식 |
| P14 | `historyManager` 직렬화 | 라운드트립 |
| P15 | `historyManager.getHistory` | 페이지네이션 불변식 |
| P16 | `historyManager.annotateFileStatus` | 매핑 불변식 |
| P17 | `fileService.contentTypeFor` | 매핑 |
| P18 | `filenameSanitizer.sanitizeFilename` | 불변식 |
| P19 | `fileService.listFiles`(순수 정렬/상한 부분) | 정렬/상한 불변식 |
| P20 | `errors` 생성기 | 구조 불변식 |

### 단위/통합/스모크 테스트 (PBT 비대상)

- **EXAMPLE 단위 테스트**: 메타데이터 실패 유형 분류(2.3), 비호환 조합 오류(3.7), 완료/오류 SSE 이벤트(4.4, 4.5), 진행 다운로드 취소 정리(5.6), 이력 삭제(6.4), 네트워크/디스크/접근 오류(8.2~8.4, 8.6), 404(9.5), 폴더 부재(9.6), 오류 로그 구조(8.5).
- **UI 테스트**: 다크모드/카드 레이아웃(7.1), 반응형 브레이크포인트(7.2), 버튼 로딩/중복 방지(7.3), 네비게이션(7.4), 토스트(7.5), 진행률 바 표시(4.3), 스피너(2.4, 2.6), 다운로드 링크(9.1), 큐 목록(5.4) — 스냅샷/DOM 상호작용 테스트.
- **INTEGRATION 테스트(1~3 예시)**: SSE 진행률 throttle 간격(4.1), SSE 재연결 정책(4.6), 메타데이터 15초 타임아웃(2.5).
- **SMOKE 테스트(단일 실행)**: yt-dlp 설치 점검(8.1).

### 외부 의존성 격리

`spawn`/파일 I/O는 테스트에서 모킹하여 순수 로직(파싱, 상태 전이, 검증, 직렬화)을 외부 호출과 분리해 검증한다. 이를 통해 속성 테스트를 비용 없이 100회 이상 반복할 수 있다.
