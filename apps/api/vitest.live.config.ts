import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/integration/*.live.ts'],
    testTimeout: 20000,
  },
});
