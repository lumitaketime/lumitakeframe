// The desktop app end to end: the built web app inside Electron on the app:// scheme, where
// workers, IndexedDB and saving before quit must work as in a browser. CI runs it on Linux against
// desktop/ and on macOS against the packaged app (LUMITAKE_APP). Photos are synthetic.
import {_electron as electron, expect, test, type ElectronApplication, type Page} from '@playwright/test';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {makePhotos, storedProjects, watchErrors} from '../../e2e/fixtures.ts';

const desk = fileURLToPath(new URL('..', import.meta.url));

function launch(profile: string): Promise<ElectronApplication> {
 const env = {...process.env, LUMITAKE_USER_DATA: profile, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8'} as Record<string, string>;
 // Chromium's setuid sandbox needs root-owned helpers that a package install does not make.
 const sandbox = process.platform === 'linux' ? ['--no-sandbox'] : [];
 if (process.env.LUMITAKE_APP) return electron.launch({executablePath: process.env.LUMITAKE_APP, args: sandbox, env});
 const binary = createRequire(path.join(desk, 'package.json'))('electron') as unknown as string;
 return electron.launch({executablePath: binary, args: [...sandbox, desk], env});
}
async function window(app: ElectronApplication): Promise<{page: Page; errors: string[]}> {
 const page = await app.firstWindow();
 const errors = watchErrors(page);
 await page.waitForLoadState('domcontentloaded');
 return {page, errors};
}

test('the desktop app opens, imports photos in its workers and keeps them after a restart', async () => {
 const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lumitake-app-'));
 try {
  let app = await launch(profile);
  let {page, errors} = await window(app);
  expect(page.url()).toBe('app://lumitake/album.html');
  // Chinese, whatever the system's language, and no first-run tours over the controls.
  await page.evaluate(() => {localStorage.setItem('exif-lang', 'zh'); localStorage.setItem('album-coach', JSON.stringify({start: 1, strip: 1, pool: 1, album: 1}));});
  await page.reload();
  await expect(page.locator('.home')).toBeVisible();
  await expect(page.getByText(/^v\d+\.\d+\.\d+/).first()).toBeVisible();
  // CI checks that the installer recorded the version and commit it built ("v1.2.0 · 1a2b3c4").
  if (process.env.LUMITAKE_EXPECT_BUILD) await expect(page.getByText(process.env.LUMITAKE_EXPECT_BUILD).first()).toBeVisible();
  // The appearance chosen in the app reaches the window's own title bar and menus; "auto" hands them back to the system.
  await page.getByRole('button', {name: '設定'}).first().click();
  await page.locator('.home-settings .seg button', {hasText: '深色'}).click();
  await expect.poll(() => app.evaluate(({nativeTheme}) => nativeTheme.themeSource)).toBe('dark');
  await page.locator('.home-settings .seg button', {hasText: '自動'}).click();
  await expect.poll(() => app.evaluate(({nativeTheme}) => nativeTheme.themeSource)).toBe('system');
  await page.keyboard.press('Escape');
  // The app menu's About opens the app's own About sheet.
  await app.evaluate(({Menu}) => {(Menu.getApplicationMenu()!.items[0].submenu!.items[0].click as () => void)();});
  await expect(page.getByTestId('about')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('about')).toHaveCount(0);
  // Export progress reaches the Dock icon's bar, and goes away after.
  await app.evaluate(({BrowserWindow}) => {
   const w = BrowserWindow.getAllWindows()[0], g = globalThis as unknown as {bars: number[]};
   g.bars = []; const set = w.setProgressBar.bind(w);
   w.setProgressBar = (v: number, o?: Electron.ProgressBarOptions) => {g.bars.push(v); set(v, o);};
  });
  await page.evaluate(() => {const d = (window as unknown as {lumitakeDesktop: {setProgress(v: number): void}}).lumitakeDesktop; d.setProgress(.4); d.setProgress(-1);});
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as {bars: number[]}).bars)).toEqual([.4, -1]);

  await page.getByRole('button', {name: '＋ 新增專案'}).first().click();
  await page.locator('.new-project input').first().fill('Desktop test');
  await page.getByRole('button', {name: '建立並開啟'}).click();
  await expect(page.locator('.workspace')).toBeVisible();
  const workers: string[] = [];
  page.on('worker', w => workers.push(w.url()));
  const files = await makePhotos(page, 4, [1]);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[aria-label="匯入照片檔"]').first().click()]);
  await chooser.setFiles(files);
  await expect(page.locator('.toast', {hasText: '已匯入 4 張'})).toBeVisible({timeout: 60_000});
  await expect(page.locator('.photos-panel img').first()).toBeVisible();
  // The previews were made in the import worker, served from inside the app.
  expect(workers.some(u => u.startsWith('app://lumitake/assets/preview.worker')), workers.join('\n')).toBe(true);
  await expect.poll(async () => (await storedProjects(page))[0]?.photos.length).toBe(4);
  // File › New Project works from inside a project: it saves, goes home and opens the dialog.
  // Typed by hand: the verify job type-checks without the desktop app's packages.
  type Item = {label: string; accelerator?: string; submenu?: {items: Item[]} | null};
  const item = await app.evaluate(({Menu}) => (Menu.getApplicationMenu()?.items as Item[] | undefined)?.flatMap((m: Item) => m.submenu?.items ?? []).find((i: Item) => i.accelerator === 'Shift+CmdOrCtrl+N')?.label);
  expect(item).toBe('新增專案…');
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].webContents.send('menu', 'newProject'));
  await expect(page.getByRole('dialog', {name: '新增專案'})).toBeVisible();
  await expect(page.locator('.resume')).toContainText('Desktop test');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', {name: '新增專案'})).toHaveCount(0);
  expect(errors, errors.join('\n')).toEqual([]);
  await app.close();

  // A restart finds the project and its photos.
  app = await launch(profile);
  ({page, errors} = await window(app));
  await expect(page.getByText('Desktop test').first()).toBeVisible();
  const [project] = await storedProjects(page);
  expect(project.photos).toHaveLength(4);
  const sizes = (project.photos as {name: string; width: number; height: number}[]).map(p => `${p.name} ${p.width}×${p.height}`);
  expect(sizes).toContain('TEST_0002.jpg 1000×1500'); // turned by its EXIF orientation
  expect(errors, errors.join('\n')).toEqual([]);
  await app.close();
 } finally {fs.rmSync(profile, {recursive: true, force: true});}
});
