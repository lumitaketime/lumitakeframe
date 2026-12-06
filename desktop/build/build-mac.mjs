// Builds the Mac app and its installer: the web app → desktop/app → Lumitake Album.app for Apple
// silicon (arm64) and Intel (x64) → ad-hoc signature → .dmg in desktop/out.
//
//   cd desktop && pnpm install && pnpm run dist          (ARCH=arm64 for one architecture)
//
// On a Mac it signs with codesign and makes the .dmg with hdiutil. On Linux it signs with rcodesign
// (https://github.com/indygreg/apple-platform-rs; set RCODESIGN or put it on PATH) and makes the
// .dmg with xorriso and udif.py.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {packager} from '@electron/packager';

const desk = path.resolve(import.meta.dirname, '..');
const root = path.resolve(desk, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(desk, 'package.json'), 'utf8'));
const NAME = pkg.productName, VERSION = pkg.version;
const archs = (process.env.ARCH ?? 'arm64,x64').split(',').map(s => s.trim()).filter(Boolean);
const mac = process.platform === 'darwin';
const out = path.join(desk, 'out');
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, {stdio: 'inherit', ...opts});
const step = text => console.log(`\n▸ ${text}`);

function tool(env, name) {
 const found = process.env[env] || execFileSync('sh', ['-c', `command -v ${name} || true`], {encoding: 'utf8'}).trim();
 if (!found) throw new Error(`${name} is needed to build the Mac app on ${process.platform}; set ${env} or put it on PATH.`);
 return found;
}

// 1. The web app, served from inside the Mac app (no service worker needed there).
step('Building the web app');
run(path.join(root, 'node_modules/.bin/vite'), ['build'], {cwd: root});
const app = path.join(desk, 'app');
fs.rmSync(app, {recursive: true, force: true});
fs.cpSync(path.join(root, 'dist'), app, {recursive: true});
fs.rmSync(path.join(app, 'sw.js'), {force: true});

fs.mkdirSync(out, {recursive: true});
const made = [];
for (const arch of archs) {
 // 2. The .app bundle.
 step(`Packaging ${NAME} for ${arch}`);
 const [dir] = await packager({
  dir: desk, out, platform: 'darwin', arch, overwrite: true, quiet: true,
  electronVersion: pkg.devDependencies.electron,
  appVersion: VERSION, buildVersion: VERSION,
  appBundleId: 'app.lumitake.album', helperBundleId: 'app.lumitake.album.helper',
  appCategoryType: 'public.app-category.photography', appCopyright: '© Lumitake',
  icon: path.join(desk, 'build/icon.icns'), darwinDarkModeSupport: true,
  asar: true, prune: false,
  ignore: [/^\/node_modules($|\/)/, /^\/out($|\/)/, /^\/build($|\/)/, /^\/pnpm-/, /^\/\.gitignore$/],
  extendInfo: {CFBundleDevelopmentRegion: 'zh_TW', CFBundleLocalizations: ['zh_TW', 'en'], LSMinimumSystemVersion: '12.0'},
 });
 const bundle = path.join(dir, `${NAME}.app`);
 // Licences of Electron and Chromium, and of the app, travel inside the bundle.
 const licenses = path.join(bundle, 'Contents/Resources/licenses');
 fs.mkdirSync(licenses, {recursive: true});
 for (const f of ['LICENSE', 'LICENSES.chromium.html']) if (fs.existsSync(path.join(dir, f))) fs.renameSync(path.join(dir, f), path.join(licenses, f === 'LICENSE' ? 'Electron-LICENSE.txt' : f));
 fs.copyFileSync(path.join(root, 'LICENSE'), path.join(licenses, 'Lumitake-LICENSE.txt'));

 // 3. Ad-hoc signature: required on Apple silicon; there is no Developer ID, so the first launch
 // needs "Open Anyway" (see the README in the .dmg).
 step('Signing (ad hoc)');
 if (mac) {
  // Extended attributes (Finder info and the like) make codesign refuse a bundle.
  try {execFileSync('xattr', ['-cr', bundle]);} catch {/* nothing to clear */}
  run('codesign', ['--force', '--deep', '--sign', '-', bundle]);
  // A strict check can object to an ad-hoc signature the system still accepts, so only warn.
  try {execFileSync('codesign', ['--verify', '--deep', '--strict', bundle], {stdio: 'pipe'});}
  catch (e) {console.warn(`  codesign --verify warned: ${String(e.stderr ?? e).trim()}`);}
 } else {
  const rcodesign = tool('RCODESIGN', 'rcodesign');
  run(rcodesign, ['sign', bundle], {stdio: 'pipe'});
  // rcodesign verifies single binaries: the app, the framework and every helper.
  const helpers = fs.readdirSync(path.join(bundle, 'Contents/Frameworks')).filter(f => f.endsWith('.app'));
  const binaries = [`Contents/MacOS/${NAME}`, 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework',
   ...helpers.map(h => `Contents/Frameworks/${h}/Contents/MacOS/${h.slice(0, -4)}`)];
  // Its verify command cannot check ad-hoc signatures, so check what they seal instead.
  const sha = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  for (const b of binaries) {
   const info = execFileSync(rcodesign, ['print-signature-info', path.join(bundle, b)], {encoding: 'utf8'});
   const contents = b.startsWith('Contents/MacOS') ? path.join(bundle, 'Contents') : path.join(bundle, path.dirname(path.dirname(b)));
   const sealed = !b.includes('.framework') ? [`Info (1): ${sha(path.join(contents, 'Info.plist'))}`, `Resources (3): ${sha(path.join(contents, '_CodeSignature/CodeResources'))}`] : [];
   if (!info.includes('CodeSignatureFlags(ADHOC)') || sealed.some(s => !info.includes(s))) throw new Error(`${b}: signature does not match the bundle`);
  }
  console.log(`  checked ${binaries.length} signed binaries`);
 }

 // 4. The installer: the app, a link to Applications and how to open it the first time.
 step('Making the .dmg');
 const stage = path.join(out, `dmg-${arch}`);
 fs.rmSync(stage, {recursive: true, force: true});
 fs.mkdirSync(stage);
 fs.renameSync(bundle, path.join(stage, `${NAME}.app`));
 fs.symlinkSync('/Applications', path.join(stage, 'Applications'));
 fs.copyFileSync(path.join(desk, 'build/README.txt'), path.join(stage, 'README.txt'));
 fs.rmSync(dir, {recursive: true, force: true});
 const dmg = path.join(out, `Lumitake-Album-${VERSION}-${arch}.dmg`);
 fs.rmSync(dmg, {force: true});
 if (mac) {
  run('hdiutil', ['create', '-volname', NAME, '-srcfolder', stage, '-fs', 'HFS+', '-format', 'UDZO', '-imagekey', 'zlib-level=9', '-ov', dmg]);
 } else {
  const iso = path.join(out, `dmg-${arch}.iso`);
  run(tool('XORRISO', 'xorriso'), ['-as', 'mkisofs', '-D', '-l', '-V', NAME, '-no-pad', '-r', '-dir-mode', '0755', '-quiet', '-o', iso, stage]);
  run('python3', ['-I', path.join(desk, 'build/udif.py'), iso, dmg]);
  fs.rmSync(iso);
 }
 fs.rmSync(stage, {recursive: true, force: true});
 made.push(dmg);
}
step('Done');
for (const f of made) console.log(`  ${path.relative(root, f)}  ${(fs.statSync(f).size / 1048576).toFixed(1)} MB`);
