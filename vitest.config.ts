import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 900_000,
    hookTimeout: 30_000,
    pool: 'threads',
    poolOptions: {
      threads: { singleThread: true },
    },
  },
});
