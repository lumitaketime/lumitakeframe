// What one edit costs as a project grows (docs/ENGINEERING.md, "Saving"): imports the photos,
// auto-designs an album, mirrors a spread ten times and reads the app's own timings.
//   node scripts/perf/edit.cjs /tmp/photos-3000
const {open, photosIn, importAll, take, stat, DB} = require('./common.cjs');
(async () => {
 const files = photosIn(process.argv[2]);
 const {browser, page, errors} = await open({observe: ['measure', 'longtask']});
 await importAll(page, files);
 await page.locator('.choice', {hasText: '相簿'}).first().click();
 await page.getByRole('button', {name: '建立'}).click();
 await page.waitForSelector('.wiz-num', {timeout: 120_000});
 await page.locator('[data-testid=wiz-run]').click();
 await page.waitForSelector('.planner canvas', {timeout: 300_000});
 await page.locator('.toast .icon-btn').click({timeout: 1200}).catch(() => {});
 await page.locator('.planner canvas').nth(1).dblclick();
 await page.waitForSelector('.spread-stage');
 await page.waitForTimeout(2000);
 await take(page, 'measure'); await take(page, 'longtask');
 for (let i = 0; i < 10; i++) {await page.keyboard.press('m'); await page.waitForTimeout(1200);}
 const measures = await take(page, 'measure'), long = (await take(page, 'longtask')).map(x => x[1]);
 const size = await page.evaluate(db => new Promise(res => {
  const r = indexedDB.open(db);
  r.onsuccess = () => {const q = r.result.transaction('projects').objectStore('projects').getAll(); q.onsuccess = () => res(JSON.stringify(q.result[0]).length);};
 }), DB);
 const of = name => stat(measures.filter(m => m[0] === name).map(m => m[1]));
 console.log(JSON.stringify({photos: files.length, projectKB: Math.round(size / 1024),
  undoStep: of('album:undo-step'), saveCopy: of('album:save-copy'), save: of('album:save'), longTasks: long.length, longest: stat(long)?.max ?? 0, errors}));
 await browser.close();
})();
