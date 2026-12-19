import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://test:test@localhost:5432/mcp_catalog_test',
      JWT_SECRET: 'test-only-jwt-secret-with-at-least-32-characters',
    },
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    exclude: ['dist/**', 'node_modules/**', 'test/integration/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules',
        'test/**',
        'dist/**',
        '**/*.d.ts',
        '**/*.config.ts',
        'src/index.ts',
        'src/db/seed.ts',
        'src/db/schema.ts',
        'src/db/index.ts',
        'src/config.ts',
        'src/utils/logger.ts',
      ],
      thresholds: {
        branches: 65,
        functions: 80,
        lines: 80,
        statements: 75,
      },
    },
  },
});
