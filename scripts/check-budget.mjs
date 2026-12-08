// Bundle budget: what each page must download before it can show anything (its entry script,
// the modules Vite preloads with it, and its CSS), gzipped. Run after `pnpm build`; exits 1 when
// a budget is exceeded. Budgets are in docs/ENGINEERING.md; raise one only on purpose.
import {readFileSync, readdirSync} from 'node:fs';
import {gzipSync} from 'node:zlib';

const KB = 1024;
const budgets = {
 'album.html': {js: 110 * KB, css: 20 * KB},
 'index.html': {js: 80 * KB, css: 8 * KB},
};
/** Lazy chunks larger than this need a line in docs/ENGINEERING.md (gzipped). */
const lazyLimit = 120 * KB;
const knownLarge = [/^heic-to-/, /^sdk-/, /^index-/];

const gz = file => gzipSync(readFileSync(`dist/${file}`), {level: 9}).length;
const kb = n => `${(n / KB).toFixed(1)} KB`;
let failed = false;
const report = [];
for (const [page, budget] of Object.entries(budgets)) {
 const html = readFileSync(`dist/${page}`, 'utf8');
 const js = [...html.matchAll(/<script[^>]+src="\.\/([^"]+)"|<link rel="modulepreload"[^>]+href="\.\/([^"]+)"/g)].map(m => m[1] ?? m[2]);
 const css = [...html.matchAll(/<link rel="stylesheet"[^>]+href="\.\/([^"]+)"/g)].map(m => m[1]);
 const jsSize = js.reduce((a, f) => a + gz(f), 0), cssSize = css.reduce((a, f) => a + gz(f), 0);
 const over = jsSize > budget.js || cssSize > budget.css;
 failed ||= over;
 report.push(`${over ? '✗' : '✓'} ${page}: JS ${kb(jsSize)} / ${kb(budget.js)} (${js.length} files), CSS ${kb(cssSize)} / ${kb(budget.css)}`);
}
for (const f of readdirSync('dist/assets').filter(f => f.endsWith('.js'))) {
 const size = gz(`assets/${f}`);
 if (size > lazyLimit && !knownLarge.some(r => r.test(f))) {failed = true; report.push(`✗ assets/${f}: ${kb(size)} is over the ${kb(lazyLimit)} chunk limit`);}
}
console.log(report.join('\n'));
if (failed) {console.error('Bundle budget exceeded.'); process.exit(1);}
