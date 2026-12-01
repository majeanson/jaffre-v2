import { defineConfig, devices } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * Screenshot gallery: captures every notable table state across viewports and
 * skins into apps/web/shots-output/, then builds a contact-sheet index.html.
 * Purely for human eyes — no pixel assertions, layout problems are reported as
 * warnings in shots-output/report.txt. Run with `npm run shots` (never part of
 * the normal e2e suite: separate testDir).
 */
const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
// 8788 unless E2E_PORT says otherwise: an unattended DevHub job sets it to a
// free port, so two suites (or a dev server) never fight over 8788.
const PORT = Number(process.env['E2E_PORT']) || 8788;
const ORIGIN = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './e2e-shots',
  globalSetup: './e2e-shots/global-setup.ts',
  globalTeardown: './e2e-shots/global-teardown.ts',
  timeout: 240_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: ORIGIN,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npm run build -w apps/web && npx wrangler dev --config apps/server/wrangler.toml --port ${PORT}`,
    cwd: repoRoot,
    url: `${ORIGIN}/api/health`,
    reuseExistingServer: false,
    timeout: 240_000,
  },
});
