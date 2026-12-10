import { defineConfig, devices } from '@playwright/test';
import { resolve } from 'node:path';
import firebaseConfig from '../playwright.firebase.config.js';

export default defineConfig({
  ...firebaseConfig,
  testDir: resolve('tests/firebase-e2e'),
  testMatch: 'photo-camera.spec.js',
  use: {
    ...firebaseConfig.use,
    ...devices['iPhone 13'],
    browserName: 'webkit',
    channel: undefined,
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
  webServer: { ...firebaseConfig.webServer, cwd: process.cwd() },
});
