import process from 'node:process'
import { defineConfig, devices } from '@playwright/test'

// The journeys of docs/plans/2026-12-10-stories-build-design.md §3.6: one real browser at phone and
// at PC width, against a production build served by `vite preview`. Not in the gate (design §3.6).
// The browser is the installed Google Chrome (`channel: 'chrome'`): the Chromium revision that
// Playwright 1.58.2 wants downloaded on 2026-12-10 only as far as its first archive, and its
// extraction never finished. With that revision installed, the channel lines can go.
// The baselines are Chrome's rendering on macOS: a Chrome update can change them with no code
// change; regenerate them then (`npx playwright test --update-snapshots`) and look at them.
const PORT = 4317

export default defineConfig({
  testDir: './e2e',
  timeout: 60 * 1000,
  expect: { timeout: 5000 },
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'list',
  snapshotPathTemplate: '{testDir}/__screenshots__/{platform}/{projectName}/{testFilePath}/{arg}{ext}',
  use: {
    baseURL: `http://localhost:${PORT}`,
    timezoneId: 'Europe/Berlin',
    locale: 'en-GB',
    headless: true,
    serviceWorkers: 'block',
  },
  projects: [
    {
      name: 'phone',
      use: {
        ...devices['Desktop Chrome'],
        channel: 'chrome',
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      },
    },
    {
      name: 'pc',
      use: {
        ...devices['Desktop Chrome'],
        channel: 'chrome',
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
  webServer: {
    command: `npm run build-only && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 240 * 1000,
  },
})
