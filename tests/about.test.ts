import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {CREDITS} from '../src/album/about.ts';

const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const notices = readFileSync(new URL('../public/THIRD-PARTY-NOTICES.txt', import.meta.url), 'utf8');

test('the About sheet credits every package the app ships, at the version and license installed', () => {
 const app = json('../package.json'), mac = json('../desktop/package.json');
 const shipped = [...Object.keys(app.dependencies), 'electron'];
 for (const name of shipped) {
  const c = CREDITS.find(x => x.pkg === name);
  assert.ok(c, `${name} is credited`);
  const at = name === 'electron' ? '../desktop/node_modules/electron/package.json' : `../node_modules/${name}/package.json`;
  if (!existsSync(new URL(at, import.meta.url))) continue;
  const got = json(at);
  assert.equal(c.version, got.version, `${name} version`);
  assert.equal(c.license, got.license, `${name} license`);
 }
 assert.equal(CREDITS.find(c => c.pkg === 'electron')?.version, mac.devDependencies.electron);
});

test('the third-party notices name each credit, its version and license; the license texts are there', () => {
 for (const c of CREDITS) {
  assert.ok(notices.includes(c.name), `notices name ${c.name}`);
  if (c.version) assert.ok(notices.includes(`${c.name} ${c.version}`) || notices.includes(`(${c.pkg}) ${c.version}`), `notices give ${c.name} ${c.version}`);
 }
 for (const m of notices.matchAll(/License: (licenses\/[\w.-]+\.txt)/g)) assert.ok(existsSync(new URL(`../public/${m[1]}`, import.meta.url)), m[1]);
 assert.ok(!/mp4-muxer/.test(notices), 'no longer lists a package the app dropped');
});
