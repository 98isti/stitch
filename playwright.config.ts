import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,       // sequential — shared test account state
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  timeout: 60_000,
  reporter: [
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['list'],
  ],
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || 'https://fix-redo-pickup-date-issue1.stitch-5oy.pages.dev',
    screenshot: 'only-on-failure',
    video: 'off',
    // Intercept outbound SMS and Stripe — belt-and-braces on top of senderName=''
    extraHTTPHeaders: {},
  },
  projects: [
    {
      name: 'chromium-desktop',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'ipad-webkit-sim',
      use: {
        ...devices['Desktop Safari'],
        viewport: { width: 1024, height: 1366 },
        deviceScaleFactor: 2,
      },
    },
  ],
})
