'use strict';

const { defineConfig } = require('vitest/config');

module.exports = defineConfig({
  test: {
    // 테스트 파일 위치: src 옆 *.test.js 및 src/__tests__ 하위
    include: ['src/**/*.test.js', 'src/__tests__/**/*.test.js'],
    environment: 'node',
  },
});
