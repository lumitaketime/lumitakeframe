// The desktop app's end-to-end test. Stage the web app first (node desktop/build/stage.mjs), then:
//   Linux:  xvfb-run -a pnpm exec playwright test -c desktop/test/playwright.config.mts
//   macOS:  LUMITAKE_APP="…/Lumitake Album.app/Contents/MacOS/Lumitake Album" pnpm exec playwright test -c desktop/test/playwright.config.mts
import {defineConfig} from '@playwright/test';

export default defineConfig({
 testDir: '.',
 timeout: 180_000,
 expect: {timeout: 20_000},
 workers: 1,
 retries: process.env.CI ? 1 : 0,
 reporter: 'list',
 use: {trace: 'off', screenshot: 'only-on-failure'},
});
