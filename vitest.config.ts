import { defineConfig } from 'vitest/config';

// Tests import the workspace packages by name, which resolve to their compiled dist/ output:
// run `npm run build` first (`npm test` does this).
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    pool: 'forks',
  },
});
