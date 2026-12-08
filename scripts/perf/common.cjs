// Shared steps for the performance scripts: a fresh browser on the preview server, a new project
// and an import of every photo in a folder.
const {chromium} = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const URL = process.env.PERF_URL || 'http://127.0.0.1:4174/album.html';
const DB = 'lumitake-album';

async function open({observe = []} = {}) {
 const browser = await chromium.launch();
 const ctx = await browser.newContext({viewport: {width: 1440, height: 900}, locale: 'zh-TW'});
 await ctx.addInitScript(() => {try {localStorage.setItem('album-coach', JSON.stringify({start: 1, strip: 1, pool: 1, album: 1}));} catch {}});
 if (process.env.NOWORKER) await ctx.addInitScript(() => {delete window.OffscreenCanvas;});
 await ctx.addInitScript(types => {
  window.__perf = {};
  for (const type of types) {
   window.__perf[type] = [];
   new PerformanceObserver(l => l.getEntries().forEach(e => window.__perf[type].push([e.name, e.duration]))).observe({type});
  }
 }, observe);
 const page = await ctx.newPage();
 const errors = [];
 page.on('pageerror', e => errors.push(e.message));
 await page.goto(URL);
 await page.getByRole('button', {name: '＋ 新增專案'}).first().click();
 await page.locator('.new-project input').first().fill('perf');
 await page.getByRole('button', {name: '建立並開啟'}).click();
 await page.waitForSelector('.workspace');
 return {browser, page, errors};
}
function photosIn(dir) {
 return fs.readdirSync(dir).filter(f => /\.(jpe?g|heic|png)$/i.test(f)).sort().map(f => fs.realpathSync(path.join(dir, f)));
}
async function importAll(page, files) {
 const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[aria-label="匯入照片檔"]').first().click()]);
 const t = Date.now();
 await chooser.setFiles(files);
 await page.waitForSelector(`.toast:has-text("已匯入 ${files.length} 張")`, {timeout: 900_000});
 const ms = Date.now() - t;
 await page.locator('.toast .icon-btn').click({timeout: 1200}).catch(() => {});
 return ms;
}
const take = (page, type) => page.evaluate(t => {const v = window.__perf[t]; window.__perf[t] = []; return v;}, type);
function stat(values) {
 const v = values.slice().sort((a, b) => a - b);
 return v.length ? {n: v.length, median: +v[Math.floor(v.length / 2)].toFixed(1), max: +v.at(-1).toFixed(1)} : null;
}
module.exports = {open, photosIn, importAll, take, stat, DB};
