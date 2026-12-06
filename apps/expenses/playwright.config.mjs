import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './test', testMatch: '*.spec.mjs', outputDir: '../../.local/expense-browser-results', reporter: 'list',
  use: { baseURL: 'http://localhost:8788' },
  webServer: { command: 'npm run dev -- --local', url: 'http://localhost:8788', reuseExistingServer: false, timeout: 60000 },
});
