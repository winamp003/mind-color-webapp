import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/production',
  outputDir: './test-results/production',
  workers: 1,
  timeout: 30000,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5176',
    channel: 'chrome',
    headless: true,
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
  webServer: {
    command: 'npm run preview -- --port 5176 --strictPort',
    url: 'http://127.0.0.1:5176',
    reuseExistingServer: false,
    timeout: 30000,
  },
});
