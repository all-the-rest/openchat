import { defineConfig } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PWA_ORIGIN, PWA_PORT } from './e2e/pwa-fixture.ts'

const WEB_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(WEB_DIR, '../..')
// One isolated fake production-build server; never use a real backend.
export default defineConfig({
  testDir: './perf',
  workers: 1,
  timeout: 240_000,
  retries: 0,
  expect: { timeout: 30_000 },
  reporter: [['list']],
  use: { baseURL: PWA_ORIGIN, trace: 'off' },
  webServer: {
    command: 'pnpm --filter @openchat/web build && pnpm --filter @openchat/server start',
    cwd: REPO_ROOT,
    url: `${PWA_ORIGIN}/healthz`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      PORT: String(PWA_PORT), WEB_DIST_DIR: join(WEB_DIR, 'dist'),
      BACKEND_MODE: 'fake', OPENCHAT_PASSWORD: 'test-password',
      SESSION_SECRET: 'test-secret', WORKSPACE_DIR: mkdtempSync(join(tmpdir(), 'openchat-benchmark-')),
    },
  },
})
