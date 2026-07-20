'use strict';

/**
 * URL_검증기 (urlValidator)
 *
 * URL의 형식, 길이, 안전성을 검증하고 지원 플랫폼을 판별하는 순수 함수 모듈.
 * 부수효과(side effect) 없음.
 *
 * 검증 순서 (단락 평가 / short-circuit):
 *   1. 빈 문자열/공백 전용  → errorType 'empty'        (Req 1.2)
 *   2. 길이 > 2048          → errorType 'format'       (Req 1.1)
 *   3. 셸 메타문자 포함      → errorType 'unsafe_chars' (Req 1.4)
 *   4. 프로토콜/도메인 형식 → errorType 'format'       (Req 1.3)
 *   5. 통과 시 valid:true, 지원 플랫폼이면 mode:'platform', 아니면 'generic' (Req 1.5)
 */

// 최대 URL 길이 (요구사항 1.1)
const MAX_URL_LENGTH = 2048;

// 셸 메타문자 집합 (요구사항 1.4). 공백/줄바꿈(\s)도 포함된다.
// 집합: ; & | $ ` \ ( ) { } < > ! # ~ * ? 그리고 모든 공백문자
const SHELL_METACHARS = /[;&|$`\\(){}<>!#~*?\s]/;

// 유효한 도메인명 패턴: 하나 이상의 라벨 + 점 + 최상위 도메인(2자 이상)
// 예: youtube.com, www.youtube.com, chzzk.naver.com
const DOMAIN_NAME = /^([a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$/;

// 지원 플랫폼 도메인 → 플랫폼 식별자 (요구사항 1.5)
const SUPPORTED_PLATFORMS = ['youtube.com', 'youtu.be', 'chzzk.naver.com', 'soop.co.kr'];

// 통합 오류 메시지 (design.md Error Handling 표 참조)
const MESSAGES = {
  empty: 'URL을 입력해 주세요.',
  format: '올바른 형식의 URL이 아닙니다.',
  unsafe_chars: '허용되지 않는 문자가 포함되어 있습니다.',
};

/**
 * 통합 오류 응답 구조 생성 (design.md ErrorResponse 형태).
 * src/errors.js 가 존재하지 않으므로 인라인으로 구성한다.
 * @param {'empty'|'format'|'unsafe_chars'} errorType
 * @returns {{ valid: false, errorType: string, message: string }}
 */
function makeError(errorType) {
  return { valid: false, errorType, message: MESSAGES[errorType] };
}

/**
 * 호스트명에서 지원 플랫폼을 판별한다.
 * 정확히 일치하거나 서브도메인(예: www.youtube.com)인 경우 매칭한다.
 * @param {string} hostname - 소문자 호스트명
 * @returns {string|null}
 */
function matchPlatform(hostname) {
  const host = hostname.toLowerCase();
  for (const domain of SUPPORTED_PLATFORMS) {
    if (host === domain || host.endsWith('.' + domain)) {
      return domain;
    }
  }
  return null;
}

/**
 * 지원 플랫폼 판별.
 * @param {string} url - 검증된(또는 임의) URL 문자열
 * @returns {string|null} 지원 플랫폼 식별자 또는 null
 */
function detectPlatform(url) {
  if (typeof url !== 'string') {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch (_) {
    return null;
  }
  return matchPlatform(parsed.hostname);
}

/**
 * URL 검증.
 * @param {string} rawUrl
 * @returns {{ valid: boolean, errorType?: string, message?: string, platform?: string, mode?: 'platform'|'generic' }}
 */
function validateUrl(rawUrl) {
  // 1. 빈 문자열 / 공백 전용 (요구사항 1.2)
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    return makeError('empty');
  }

  // 2. 길이 초과 (요구사항 1.1)
  if (rawUrl.length > MAX_URL_LENGTH) {
    return makeError('format');
  }

  // 3. 셸 메타문자 포함 (요구사항 1.4)
  if (SHELL_METACHARS.test(rawUrl)) {
    return makeError('unsafe_chars');
  }

  // 4. 프로토콜 + 유효 도메인명 (요구사항 1.3)
  if (!/^https?:\/\//i.test(rawUrl)) {
    return makeError('format');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (_) {
    return makeError('format');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return makeError('format');
  }
  if (!DOMAIN_NAME.test(parsed.hostname)) {
    return makeError('format');
  }

  // 5. 통과: 플랫폼/일반 모드 결정 (요구사항 1.5)
  const platform = matchPlatform(parsed.hostname);
  if (platform) {
    return { valid: true, platform, mode: 'platform' };
  }
  return { valid: true, mode: 'generic' };
}

module.exports = {
  validateUrl,
  detectPlatform,
  MAX_URL_LENGTH,
  SHELL_METACHARS,
  SUPPORTED_PLATFORMS,
};
