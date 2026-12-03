import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    ...devices['Desktop Chrome'],
    locale: 'ru-RU',
    viewport: { width: 1440, height: 1000 },
    baseURL: process.env.TEST_URL ?? 'http://127.0.0.1:4180',
    trace: 'retain-on-failure',
  },
});
