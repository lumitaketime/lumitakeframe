// Puts the built web app into desktop/app, where the desktop app serves it from (no service
// worker: the app is local already). Builds it first unless --no-build is given.
//
//   node desktop/build/stage.mjs [--no-build]
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const desk = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(desk, '..');
export function stageWebApp({build = true} = {}) {
 if (build) execFileSync(path.join(root, 'node_modules/.bin/vite'), ['build'], {cwd: root, stdio: 'inherit'});
 const app = path.join(desk, 'app');
 fs.rmSync(app, {recursive: true, force: true});
 fs.cpSync(path.join(root, 'dist'), app, {recursive: true});
 fs.rmSync(path.join(app, 'sw.js'), {force: true});
 return app;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) stageWebApp({build: !process.argv.includes('--no-build')});
