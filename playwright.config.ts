// End-to-end tests: the built app (vite preview) in Chromium. Run `pnpm build` first, then
// `pnpm e2e`. Photos are synthetic (e2e/fixtures.ts).
import {defineConfig, devices} from '@playwright/test';

const port = 4174; // Vite 8 allows one preview server per project; local scripts share it.
export default defineConfig({
 testDir: 'e2e',
 timeout: 90_000,
 expect: {timeout: 15_000},
 fullyParallel: true,
 workers: process.env.CI ? 2 : undefined,
 retries: process.env.CI ? 1 : 0,
 reporter: process.env.CI ? [['list'], ['html', {open: 'never'}]] : 'list',
 use: {
  // A UTF-8 locale, or Chromium on Linux saves non-ASCII download names as "download".
  launchOptions: {env: {...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8'}},
  baseURL: `http://127.0.0.1:${port}/`,
  locale: 'zh-TW',
  viewport: {width: 1440, height: 900},
  trace: 'off',
  screenshot: 'only-on-failure',
 },
 projects: [{name: 'chromium', use: {...devices['Desktop Chrome'], viewport: {width: 1440, height: 900}, locale: 'zh-TW', launchOptions: {env: {...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8'}}}}],
 webServer: {command: `pnpm exec vite preview --host 127.0.0.1 --port ${port} --strictPort`, url: `http://127.0.0.1:${port}/album.html`, reuseExistingServer: !process.env.CI, timeout: 60_000},
});
