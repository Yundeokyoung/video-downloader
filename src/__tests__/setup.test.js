'use strict';

/**
 * 테스트 프레임워크 설정 검증용 플레이스홀더 테스트 (Task 1.1).
 * Vitest + fast-check 구성이 정상 동작하는지 확인한다.
 * 실제 모듈 테스트는 이후 작업(Task 1.3, 2.2 ...)에서 추가된다.
 */

const { describe, it, expect } = require('vitest');
const fc = require('fast-check');

describe('test framework setup', () => {
  it('runs a basic Vitest assertion', () => {
    expect(1 + 1).toBe(2);
  });

  it('runs a basic fast-check property', () => {
    fc.assert(
      fc.property(fc.integer(), fc.integer(), (a, b) => {
        return a + b === b + a;
      }),
      { numRuns: 100 }
    );
  });
});
