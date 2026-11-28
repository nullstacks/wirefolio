import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.spec.ts',
  timeout: 60_000,
  workers: 1, // one persistent context with the extension loaded
  fullyParallel: false,
  reporter: [['list']],
});
