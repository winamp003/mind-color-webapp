import { defineConfig } from '@playwright/test';
if (
  !process.env.FIRESTORE_EMULATOR_HOST ||
  !process.env.FIREBASE_AUTH_EMULATOR_HOST ||
  !process.env.MIND_COLOR_TEST_PASSWORD
)
  throw new Error('Run npm run test:firebase. Emulator credentials must never target production.');
export default defineConfig({
  outputDir: './test-results/firebase',
  testDir: './tests/firebase-e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 45000,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:5174', channel: 'chrome', headless: true, trace: 'off' },
  webServer: {
    command: 'npm run dev -- --mode test --port 5174 --strictPort',
    url: 'http://127.0.0.1:5174',
    reuseExistingServer: false,
    timeout: 30000,
    env: {
      VITE_FIREBASE_API_KEY: 'emulator-only-not-a-real-key',
      VITE_FIREBASE_AUTH_DOMAIN: 'demo-mind-color.firebaseapp.com',
      VITE_FIREBASE_PROJECT_ID: 'demo-mind-color',
      VITE_FIREBASE_APP_ID: 'emulator-only-not-a-real-app',
      // This Vite process is limited to the synthetic Auth and Firestore emulators.
      VITE_ACCOUNT_MANAGEMENT_ENABLED: 'true',
      ACCOUNT_MANAGEMENT_ENABLED: 'true',
      VITE_CLASS_MANAGEMENT_ENABLED: 'true',
      CLASS_MANAGEMENT_ENABLED: 'true',
      VITE_FIREBASE_USE_EMULATORS: 'true',
      VITE_FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1',
      VITE_FIREBASE_AUTH_EMULATOR_PORT: '9099',
      VITE_FIREBASE_FIRESTORE_EMULATOR_HOST: '127.0.0.1',
      VITE_FIREBASE_FIRESTORE_EMULATOR_PORT: '8080',
    },
  },
});
