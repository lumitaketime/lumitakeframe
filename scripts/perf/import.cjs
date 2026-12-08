// Main-thread cost of importing photos (docs/ENGINEERING.md, "Import").
//   pnpm build && pnpm preview --port 4174 &
//   node scripts/perf/import.cjs /tmp/photos-big          # NOWORKER=1 for the page fallback
const {open, photosIn, importAll, take, stat} = require('./common.cjs');
(async () => {
 const files = photosIn(process.argv[2]);
 const {browser, page, errors} = await open({observe: ['longtask']});
 await take(page, 'longtask');
 const importMs = await importAll(page, files);
 const long = (await take(page, 'longtask')).map(x => x[1]);
 console.log(JSON.stringify({photos: files.length, importMs, perPhotoMs: Math.round(importMs / files.length),
  longTasks: long.length, longTaskMs: Math.round(long.reduce((a, b) => a + b, 0)),
  blockingMs: Math.round(long.reduce((a, b) => a + Math.max(0, b - 50), 0)), longest: stat(long)?.max ?? 0, errors}));
 await browser.close();
})();
