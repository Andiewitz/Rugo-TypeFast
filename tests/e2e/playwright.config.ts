import { defineConfig } from '@playwright/test'

const remote = process.env.SMOKE_WEB_URL
const local = 'http://127.0.0.1:4173'

export default defineConfig({
  testDir: '.',
  testMatch: remote ? ['guest.spec.ts', 'production.spec.ts'] : ['guest.spec.ts', 'lesson.spec.ts', 'coach.spec.ts'],
  forbidOnly: true,
  workers: 1,
  reporter: 'list',
  outputDir: '../../test-results',
  use: {
    baseURL: remote || local,
    launchOptions: { executablePath: process.env.SMOKE_CHROMIUM },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: remote ? undefined : {
    command: 'npm run preview --workspace @rugo/app -- --host 127.0.0.1 --port 4173 --strictPort --bypass-lock',
    cwd: '../..',
    url: local,
    timeout: 30_000,
  },
})
