import { defineConfig } from '@playwright/test';

export default defineConfig({
  testMatch: 'page.spec.mjs',
  outputDir: '../../.local/playwright-results',
  reporter: 'list',
});
