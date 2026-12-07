import './helpers/env.js';
import { defineConfig, devices } from '@playwright/test';
import { authFile } from './helpers/settings.js';

// Live sign-in and journeys depend on IMS and a deployed preview: retry once in CI.
// The summary reports a journey that passes on retry as FLAKY.
const liveRetries = process.env.CI ? 1 : 0;

export default defineConfig({
  testDir: './tests',
  globalSetup: './global-setup.js',
  outputDir: './test-results',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 90000,
  expect: { timeout: 15000 },
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: './playwright-report' }],
    ['./summary-reporter.js'],
  ],
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1280, height: 1024 },
    colorScheme: 'light',
    serviceWorkers: 'block',
    // CI artifacts are public and traces contain authentication tokens.
    trace: process.env.CI ? 'off' : 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'fixtures', testMatch: '**/*.fixture.spec.js' },
    {
      name: 'authentication',
      testMatch: '**/auth.setup.js',
      // Never capture password-entry pages in screenshots or traces.
      use: { trace: 'off', screenshot: 'off' },
      retries: liveRetries,
    },
    {
      name: 'application',
      testMatch: '**/*.live.spec.js',
      dependencies: ['authentication'],
      use: { storageState: authFile },
      retries: liveRetries,
    },
  ],
});
