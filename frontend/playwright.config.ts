import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 12_000 },
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: process.env.BONDWORKS_UI_URL ?? 'http://localhost:5173',
    viewport: { width: 1440, height: 980 },
    locale: 'en-US',
    timezoneId: 'UTC',
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure'
  }
});
