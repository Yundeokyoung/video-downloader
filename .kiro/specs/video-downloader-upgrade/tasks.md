# Implementation Plan: Video Downloader Upgrade

## Overview

기존 단순 영상 다운로더(`server.js` 단일 파일 + 정적 프론트엔드)를 설계 문서의 모듈 구조로 분해하며 점진적으로 업그레이드한다. 구현 언어는 설계에 명시된 대로 **JavaScript(Node.js + Express)** 이며, 테스트는 **Vitest + fast-check**를 사용한다.

순수 로직 모듈(검증, 파싱, 상태 전이, 직렬화, 정렬, 정제)을 먼저 구현하고 속성 기반 테스트로 검증한 뒤, 부수효과 계층(프로세스 실행, 파일 I/O, SSE)과 라우터, 프론트엔드를 순서대로 결합한다. 각 단계는 이전 단계 위에 쌓이며 마지막에 전체를 통합한다.

`*`로 표시된 테스트 하위 작업은 선택 사항이다.

## Tasks

- [ ] 1. 프로젝트 구조 및 공통 기반 구축
  - [-] 1.1 프로젝트 구조 및 테스트 프레임워크 설정
    - `src/` 디렉터리 생성, `package.json`에 Vitest + fast-check 의존성 및 `test` 스크립트(`vitest --run`) 추가
    - 테스트 디렉터리(`src/__tests__` 또는 `test/`) 구성 및 빈 모듈 스텁 파일 생성
    - _Requirements: 설계 모듈 구조 기반_

  - [~] 1.2 통합 오류 모듈 구현 (`src/errors.js`)
    - 허용 errorType 열거형(`empty`, `format`, `unsafe_chars`, `network`, `disk`, `access`, `dependency`, `queue_full`, `not_found`, `unknown`)과 `{ errorType, message }` 구조를 생성하는 팩토리 작성
    - 내부 진단 정보를 사용자 메시지에서 분리(로그 전용 필드)
    - _Requirements: 8.7, 1.6_

  - [~] 1.3 통합 오류 응답 구조 속성 테스트 작성
    - **Property 20: 통합 오류 응답 구조**
    - **Validates: Requirements 8.7**

- [ ] 2. URL 검증기 구현
  - [x] 2.1 `src/urlValidator.js`의 `validateUrl` 및 `detectPlatform` 구현
    - 빈/공백 → 길이 → 셸 메타문자 → 프로토콜/도메인 순의 단락 평가 검증 로직 작성
    - 지원 플랫폼(youtube.com, youtu.be, chzzk.naver.com, soop.co.kr) 판별 및 `mode: 'platform'|'generic'` 반환
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5_

  - [~] 2.2 URL 형식 검증 속성 테스트 작성
    - **Property 1: URL 형식 검증**
    - **Validates: Requirements 1.1, 1.3**

  - [~] 2.3 빈/공백 URL 거부 속성 테스트 작성
    - **Property 2: 빈/공백 URL 거부**
    - **Validates: Requirements 1.2**

  - [~] 2.4 셸 메타문자 거부 속성 테스트 작성
    - **Property 3: 셸 메타문자 거부**
    - **Validates: Requirements 1.4**

  - [~] 2.5 플랫폼 판별 속성 테스트 작성
    - **Property 4: 플랫폼 판별**
    - **Validates: Requirements 1.5, 7.6, 7.7**

- [ ] 3. 메타데이터 조회기 구현
  - [~] 3.1 영상 길이 포맷팅 및 제목 말줄임 유틸 구현 (`src/metadataFetcher.js`)
    - `formatDuration(seconds)` → "HH:MM:SS" 변환 함수 작성
    - 제목 말줄임 유틸(최대 200자, 초과 시 말줄임) 작성
    - _Requirements: 2.1, 2.2_

  - [~] 3.2 영상 길이 포맷팅 라운드트립 속성 테스트 작성
    - **Property 5: 영상 길이 포맷팅 라운드트립**
    - **Validates: Requirements 2.1**

  - [~] 3.3 제목 말줄임 속성 테스트 작성
    - **Property 6: 제목 말줄임**
    - **Validates: Requirements 2.2**

  - [~] 3.4 `normalizeFormats` 구현 (`src/metadataFetcher.js`)
    - yt-dlp `formats` 배열 → `FormatInfo` 정규화 + 해상도(height) 내림차순 정렬
    - _Requirements: 3.1, 3.2_

  - [~] 3.5 포맷 해상도 내림차순 정렬 속성 테스트 작성
    - **Property 7: 포맷 해상도 내림차순 정렬**
    - **Validates: Requirements 3.1, 3.2**

  - [~] 3.6 `fetchMetadata` 구현 (`src/metadataFetcher.js`)
    - `spawn('yt-dlp', ['--dump-json', '--no-playlist', url])` 실행, 15초 타임아웃 적용
    - 실패 유형 구분(NETWORK/ACCESS/PARSE/TIMEOUT) 후 통합 오류 반환, `VideoMetadata` 조립
    - _Requirements: 2.1, 2.3, 2.5_

  - [~] 3.7 메타데이터 실패 분류 단위 테스트 작성
    - stderr 키워드별 실패 유형 분류 및 타임아웃 동작 검증(모킹된 spawn)
    - _Requirements: 2.3, 2.5_

- [ ] 4. yt-dlp 인자 매핑 구현
  - [~] 4.1 `src/ytdlpArgs.js`의 `buildArgs` 구현
    - 포맷/화질/오디오 선택 → 인자 배열 매핑(URL은 항상 별도 인자, 보간 없음)
    - 기본값(최고 해상도 mp4), `audioOnly`(mp3 추출 + 화질 인자 제외), 비호환 조합 식별
    - _Requirements: 3.3, 3.4, 3.7_

  - [~] 4.2 yt-dlp 인자 생성 속성 테스트 작성
    - **Property 8: yt-dlp 인자 생성**
    - **Validates: Requirements 3.3, 3.4**

- [ ] 5. 진행률 파싱 및 트래커 구현
  - [~] 5.1 `src/progressParser.js`의 `parseProgressLine` 구현
    - yt-dlp 진행률 라인 정규식 파싱(percent/speed/eta), 미인식 시 `null` 반환
    - _Requirements: 4.2_

  - [~] 5.2 진행률 파싱 라운드트립 속성 테스트 작성
    - **Property 9: 진행률 파싱 라운드트립**
    - **Validates: Requirements 4.2**

  - [~] 5.3 고유 다운로드 식별자 생성기 구현
    - 충돌 없는 다운로드 ID 생성 함수 작성
    - _Requirements: 4.8_

  - [~] 5.4 다운로드 식별자 고유성 속성 테스트 작성
    - **Property 11: 다운로드 식별자 고유성**
    - **Validates: Requirements 4.8**

  - [~] 5.5 `src/progressTracker.js`의 `startDownload` 구현
    - `spawn`으로 yt-dlp 실행, stdout 라인 단위 파싱, 1초 이내 throttle로 onProgress 방출
    - 파싱 불가 라인은 마지막 성공 진행률 유지, 종료 코드별 onComplete/onError, 중단 시 임시 파일 정리
    - _Requirements: 4.1, 4.2, 4.4, 4.5, 4.7, 5.6, 8.2, 8.6_

  - [~] 5.6 파싱 불가 시 마지막 진행률 유지 속성 테스트 작성
    - **Property 10: 파싱 불가 시 마지막 진행률 유지**
    - **Validates: Requirements 4.7**

  - [~] 5.7 완료/오류 이벤트 및 정리 단위 테스트 작성
    - 완료/오류 이벤트 방출과 중단 시 임시 파일 삭제 검증(모킹된 spawn/fs)
    - _Requirements: 4.4, 4.5, 5.6, 8.6_

- [~] 6. 체크포인트 - 핵심 순수 로직 검증
  - 모든 테스트가 통과하는지 확인하고, 의문이 생기면 사용자에게 문의한다.

- [ ] 7. 다운로드 큐 구현
  - [~] 7.1 `src/downloadQueue.js`의 `reduce`, `nextRunnable` 구현
    - 상태 전이(enqueue/complete/fail/cancel), 동시 실행 3 제한, FIFO 시작, 대기열 상한 20 거부
    - _Requirements: 5.1, 5.2, 5.3, 5.5, 5.7_

  - [~] 7.2 큐 동시성 및 FIFO 불변식 속성 테스트 작성
    - **Property 12: 큐 동시성 및 FIFO 불변식**
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.5**

  - [~] 7.3 큐 상한 거부 속성 테스트 작성
    - **Property 13: 큐 상한 거부**
    - **Validates: Requirements 5.7**

- [ ] 8. 이력 관리자 구현
  - [~] 8.1 `src/historyManager.js`의 `addEntry` 및 JSON 직렬화 구현
    - 완료 다운로드 기록(파일명, 원본 URL, 다운로드 일시, 파일 크기, 포맷)을 `history.json`에 추가
    - _Requirements: 6.1_

  - [~] 8.2 이력 직렬화 라운드트립 속성 테스트 작성
    - **Property 14: 이력 직렬화 라운드트립**
    - **Validates: Requirements 6.1**

  - [~] 8.3 `getHistory`, `annotateFileStatus`, `deleteEntry` 구현 (`src/historyManager.js`)
    - 최신순 페이지네이션(페이지당 20개), 파일 존재 여부 상태 표시, 항목+파일 삭제
    - _Requirements: 6.2, 6.4, 6.5_

  - [~] 8.4 이력 페이지네이션 속성 테스트 작성
    - **Property 15: 이력 페이지네이션**
    - **Validates: Requirements 6.2**

  - [~] 8.5 파일 부재 상태 표시 속성 테스트 작성
    - **Property 16: 파일 부재 상태 표시**
    - **Validates: Requirements 6.5**

  - [~] 8.6 이력 삭제 단위 테스트 작성
    - 항목 및 연관 파일 삭제, 삭제 실패 시 오류 반환 검증(모킹된 fs)
    - _Requirements: 6.4_

- [ ] 9. 파일 서비스 및 파일명 정제기 구현
  - [~] 9.1 `src/filenameSanitizer.js`의 `sanitizeFilename` 구현
    - 파일 시스템 비허용 문자(`\ / : * ? " < > |`)를 `_`로 치환, UTF-8 유지, 최대 200자 제한
    - _Requirements: 9.3_

  - [~] 9.2 파일명 정제 속성 테스트 작성
    - **Property 18: 파일명 정제**
    - **Validates: Requirements 9.3**

  - [~] 9.3 `src/fileService.js`의 `contentTypeFor`, `listFiles` 구현
    - 확장자 기반 Content-Type 결정(미지정 시 `application/octet-stream`), downloads 폴더 목록 최신순 최대 100개
    - _Requirements: 9.2, 9.4_

  - [~] 9.4 Content-Type 매핑 속성 테스트 작성
    - **Property 17: Content-Type 매핑**
    - **Validates: Requirements 9.2**

  - [~] 9.5 파일 목록 정렬 및 상한 속성 테스트 작성
    - **Property 19: 파일 목록 정렬 및 상한**
    - **Validates: Requirements 9.4**

- [~] 10. 체크포인트 - 모든 순수/부수효과 모듈 검증
  - 모든 테스트가 통과하는지 확인하고, 의문이 생기면 사용자에게 문의한다.

- [ ] 11. REST/SSE 라우터 결합
  - [~] 11.1 REST 엔드포인트 구현 (`src/routes.js`)
    - `/preview`, `/download`, `/cancel/:id`, `/queue`, `/history`, `/history/:id/file`, `/history/:id`(DELETE), `/files`, `/files/:name` 구현
    - 검증기·메타데이터·큐·이력·파일서비스 연결, 다운로드 전 디스크 용량(100MB) 점검, 의존성 오류 반환, Content-Disposition/Content-Type 설정, 404 처리
    - _Requirements: 1.6, 2.6, 3.7, 5.4, 6.2, 6.3, 6.4, 8.1, 8.3, 9.1, 9.2, 9.5, 9.6_

  - [~] 11.2 SSE 진행률 스트림 엔드포인트 구현 (`src/routes.js`)
    - `GET /progress/:id`에서 트래커 onProgress/onComplete/onError를 `text/event-stream` 이벤트로 매핑, downloadId 포함
    - _Requirements: 4.1, 4.3, 4.4, 4.5, 4.8_

  - [~] 11.3 SSE throttle 및 메타데이터 타임아웃 통합 테스트 작성
    - SSE 진행률 1초 이내 간격 전송, 메타데이터 15초 타임아웃 동작 검증
    - _Requirements: 4.1, 2.5_

- [ ] 12. 서버 부트스트랩 결합
  - [~] 12.1 `server.js` 부트스트랩 갱신
    - 라우터 등록, 시작 시 `yt-dlp --version` 점검 및 실패 시 경고 로깅, downloads 폴더 존재/권한 점검, 통합 오류 로깅 형식(errorType/ISO 8601/요청 URL) 적용
    - _Requirements: 8.1, 8.5, 9.6_

  - [~] 12.2 yt-dlp 의존성 점검 스모크 테스트 작성
    - 서버 시작 시 yt-dlp 미설치 경고 및 다운로드 요청 시 `dependency` 오류 반환 검증
    - _Requirements: 8.1_

- [ ] 13. 프론트엔드 구현
  - [~] 13.1 HTML 구조 및 다크모드 반응형 CSS 구현 (`public/index.html`, `public/style.css`)
    - 상단 네비게이션(다운로드/이력 페이지), 카드 레이아웃(8px 이상 간격), 모바일/태블릿/데스크탑 브레이크포인트 반응형
    - _Requirements: 7.1, 7.2, 7.4_

  - [~] 13.2 API 클라이언트 및 미리보기/포맷 선택 UI 구현 (`public/script.js`)
    - `/preview` 호출, 제목/썸네일/길이 표시, 포맷·화질 드롭다운(내림차순), 오디오 추출 토글, 예상 크기 표시, 플랫폼 아이콘 표시, 로딩 스피너
    - _Requirements: 2.2, 2.4, 2.6, 3.1, 3.2, 3.4, 3.5, 3.6, 7.6, 7.7_

  - [~] 13.3 SSE 클라이언트(재연결)·진행률·큐 목록 UI 구현 (`public/script.js`)
    - `/progress/:id` 구독, 3초 간격 최대 5회 재연결 후 끊김 표시, 진행률 바/퍼센트/속도/ETA, 큐 항목 목록(제목/상태/퍼센트) 및 취소 버튼
    - _Requirements: 4.3, 4.6, 5.4_

  - [~] 13.4 토스트·버튼 상태·이력 페이지·다운로드 링크 UI 구현 (`public/script.js`)
    - 토스트 알림(5초 자동/닫기), 다운로드 버튼 로딩·중복 방지(30초 타임아웃), 이력 페이지(페이지네이션/다운로드/삭제), 완료 파일 다운로드 링크
    - _Requirements: 2.4, 6.2, 6.3, 7.3, 7.5, 9.1_

  - [~] 13.5 프론트엔드 UI 상호작용 단위/DOM 테스트 작성
    - 버튼 로딩·중복 방지, 토스트 표시/해제, 네비게이션 활성 표시 등 DOM 상호작용 검증
    - _Requirements: 7.3, 7.4, 7.5_

- [~] 14. 최종 체크포인트 - 전체 통합 및 테스트 검증
  - 모든 테스트가 통과하는지 확인하고, 의문이 생기면 사용자에게 문의한다.

## Notes

- `*`로 표시된 작업은 선택 사항이며 빠른 MVP를 위해 건너뛸 수 있다.
- 각 작업은 추적성을 위해 특정 요구사항 절을 참조한다.
- 체크포인트는 점진적 검증을 보장한다.
- 속성 테스트(Property 1~20)는 설계 문서의 Correctness Properties를 검증하며, 단위/통합/UI 테스트와 상호 보완적이다.
- 각 속성 테스트는 fast-check로 최소 100회 반복 실행하며, `// Feature: video-downloader-upgrade, Property {번호}: ...` 주석으로 설계 속성을 참조한다.
- `spawn`/파일 I/O는 테스트에서 모킹하여 순수 로직을 외부 호출과 분리한다.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1", "3.1", "4.1", "5.1", "5.3", "7.1", "8.1", "9.1"] },
    { "id": 2, "tasks": ["1.3", "2.2", "2.3", "2.4", "2.5", "3.2", "3.3", "3.4", "4.2", "5.2", "5.4", "5.5", "7.2", "7.3", "8.3", "9.2", "9.3"] },
    { "id": 3, "tasks": ["3.5", "3.6", "5.6", "5.7", "8.2", "8.4", "8.5", "8.6", "9.4", "9.5"] },
    { "id": 4, "tasks": ["3.7", "11.1"] },
    { "id": 5, "tasks": ["11.2", "13.1"] },
    { "id": 6, "tasks": ["11.3", "12.1", "13.2"] },
    { "id": 7, "tasks": ["12.2", "13.3"] },
    { "id": 8, "tasks": ["13.4"] },
    { "id": 9, "tasks": ["13.5"] }
  ]
}
```
