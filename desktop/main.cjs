// Lumitake Album for Mac. Serves the built album app from inside the bundle on the app:// scheme,
// so storage, workers and offline use work as in the browser, and adds what a desktop app needs:
// originals read straight from disk, a native menu, saving before quit and the client display
// on the second screen.
'use strict';
const {app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, net, protocol, screen, shell} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

const SCHEME = 'app', HOST = 'lumitake', ORIGIN = `${SCHEME}://${HOST}`;
const ROOT = path.join(__dirname, 'app');
const START = `${ORIGIN}/album.html`;
const ORIGINAL = '/__original/';
const IMAGE = /\.(jpe?g|png|webp|hei[cf]|avif|tiff?)$/i;
const TYPES = {
 '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
 '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
 '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
 '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
 '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.icc': 'application/vnd.iccprofile',
};

// The app's end-to-end test (desktop/test) starts each run from a fresh profile.
if (process.env.LUMITAKE_USER_DATA) app.setPath('userData', process.env.LUMITAKE_USER_DATA);
protocol.registerSchemesAsPrivileged([{scheme: SCHEME, privileges: {standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true}}]);
if (!app.requestSingleInstanceLock()) app.quit();

// Menu and dialog text follow the app's language; it starts from the system's.
let lang = /^zh/i.test(app.getPreferredSystemLanguages?.()[0] ?? app.getLocale()) ? 'zh' : 'en';
const t = (zh, en) => lang === 'zh' ? zh : en;

/** Serves the app's files, and originals by absolute path for full resolution export. */
async function serve(request) {
 const url = new URL(request.url);
 if (url.host !== HOST) return new Response('Not found', {status: 404});
 let name = decodeURIComponent(url.pathname);
 if (name.startsWith(ORIGINAL)) {
  const file = name.slice(ORIGINAL.length);
  if (!path.isAbsolute(file) || !IMAGE.test(file)) return new Response('Not found', {status: 404});
  try {
   await fs.promises.access(file, fs.constants.R_OK);
   return await net.fetch(pathToFileURL(file).toString());
  } catch {return new Response('Not found', {status: 404});}
 }
 if (name === '/' || name === '') name = '/index.html';
 const file = path.normalize(path.join(ROOT, name));
 if (!file.startsWith(ROOT + path.sep)) return new Response('Not found', {status: 404});
 try {
  const data = await fs.promises.readFile(file);
  return new Response(data, {headers: {'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-cache'}});
 } catch {return new Response('Not found', {status: 404});}
}

// Window size and position are kept between launches.
const STATE = () => path.join(app.getPath('userData'), 'window.json');
function savedBounds() {
 try {
  const b = JSON.parse(fs.readFileSync(STATE(), 'utf8'));
  const visible = screen.getAllDisplays().some(d => b.x < d.workArea.x + d.workArea.width - 80 && b.x + b.width > d.workArea.x + 80 && b.y >= d.workArea.y - 10 && b.y < d.workArea.y + d.workArea.height - 80);
  return visible ? b : {width: b.width, height: b.height, maximized: b.maximized};
 } catch {return null;}
}
function keepBounds(win) {
 try {fs.writeFileSync(STATE(), JSON.stringify({...win.getNormalBounds(), maximized: win.isMaximized()}));} catch {/* not important */}
}

let main = null, quitting = false;
const editors = new Set();
const external = url => /^(https?:|mailto:)/i.test(url);

function createWindow() {
 const b = savedBounds();
 const area = screen.getPrimaryDisplay().workAreaSize;
 const win = new BrowserWindow({
  width: b?.width ?? Math.min(1480, area.width), height: b?.height ?? Math.min(940, area.height), x: b?.x, y: b?.y,
  minWidth: 960, minHeight: 640, show: false, title: 'Lumitake Album', tabbingIdentifier: 'lumitake',
  backgroundColor: nativeTheme.shouldUseDarkColors ? '#141416' : '#f6f6f4',
  webPreferences: {preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false},
 });
 editors.add(win); main = win;
 if (b?.maximized) win.maximize();
 win.once('ready-to-show', () => win.show());
 win.on('focus', () => {main = win;});
 guard(win.webContents);

 // The client display opens on the other screen, full screen, when there is one.
 win.webContents.setWindowOpenHandler(({url}) => {
  if (url.startsWith(ORIGIN) && new URL(url).searchParams.has('display')) {
   return {action: 'allow', overrideBrowserWindowOptions: {width: 1280, height: 760, minWidth: 320, minHeight: 200, backgroundColor: '#000000', title: t('預覽視窗', 'Preview window'), autoHideMenuBar: true}};
  }
  if (url.startsWith(ORIGIN) || url.startsWith('blob:')) return {action: 'allow'};
  if (external(url)) void shell.openExternal(url);
  return {action: 'deny'};
 });
 win.webContents.on('did-create-window', (child, {url}) => {
  guard(child.webContents);
  if (!new URL(url).searchParams.has('display')) return;
  const here = screen.getDisplayMatching(win.getBounds());
  const other = screen.getAllDisplays().find(d => d.id !== here.id);
  if (other) {child.setBounds(other.bounds); child.setFullScreen(true);}
 });

 // Save pending edits before the window goes away.
 let flushed = false;
 win.on('close', e => {
  keepBounds(win);
  if (flushed || win.webContents.isDestroyed() || win.webContents.isCrashed()) return;
  e.preventDefault();
  // A window that waits to save cancels a quit in progress, so quit again once it has saved.
  const done = () => {if (flushed) return; flushed = true; ipcMain.removeListener('flushed', onFlushed); win.close(); if (quitting) app.quit();};
  const onFlushed = ev => {if (ev.sender === win.webContents) done();};
  ipcMain.on('flushed', onFlushed);
  win.webContents.send('menu', 'flush');
  setTimeout(done, 4000);
 });
 win.on('closed', () => {editors.delete(win); if (main === win) main = [...editors].pop() ?? null;});
 void win.loadURL(START);
 return win;
}

/** Keeps every window inside the app: other sites open in the default browser. */
function guard(contents) {
 contents.on('will-navigate', (e, url) => {
  if (url.startsWith(ORIGIN)) return;
  e.preventDefault();
  if (external(url)) void shell.openExternal(url);
 });
 contents.on('will-attach-webview', e => e.preventDefault());
}

const send = cmd => () => {const w = BrowserWindow.getFocusedWindow() ?? main; w?.webContents.send('menu', cmd);};
function buildMenu() {
 const name = app.name;
 const template = [
  {label: name, submenu: [
   // The app's own About sheet, in the main window: version, contact, terms and third-party credits.
   {label: t(`關於 ${name}`, `About ${name}`), click: () => {if (!main) return; main.show(); main.focus(); main.webContents.send('menu', 'about');}},
   {type: 'separator'},
   {role: 'services', label: t('服務', 'Services')},
   {type: 'separator'},
   {role: 'hide', label: t(`隱藏 ${name}`, `Hide ${name}`)},
   {role: 'hideOthers', label: t('隱藏其他', 'Hide Others')},
   {role: 'unhide', label: t('顯示全部', 'Show All')},
   {type: 'separator'},
   {role: 'quit', label: t(`結束 ${name}`, `Quit ${name}`)},
  ]},
  {label: t('檔案', 'File'), submenu: [
   {label: t('新增專案…', 'New Project…'), accelerator: 'Shift+CmdOrCtrl+N', click: send('newProject')},
   {label: t('新視窗', 'New Window'), accelerator: 'CmdOrCtrl+N', click: () => createWindow()},
   {label: t('立即儲存', 'Save Now'), accelerator: 'CmdOrCtrl+S', click: send('save')},
   {type: 'separator'},
   {role: 'close', label: t('關閉視窗', 'Close Window')},
  ]},
  {label: t('編輯', 'Edit'), submenu: [
   // Undo and select all act on text while typing, and on the album otherwise.
   {label: t('還原', 'Undo'), accelerator: 'CmdOrCtrl+Z', click: send('undo')},
   {label: t('重做', 'Redo'), accelerator: 'Shift+CmdOrCtrl+Z', click: send('redo')},
   {type: 'separator'},
   {role: 'cut', label: t('剪下', 'Cut')},
   {role: 'copy', label: t('拷貝', 'Copy')},
   {role: 'paste', label: t('貼上', 'Paste')},
   {label: t('全選', 'Select All'), accelerator: 'CmdOrCtrl+A', click: send('selectAll')},
  ]},
  {label: t('顯示方式', 'View'), submenu: [
   {role: 'resetZoom', label: t('實際大小', 'Actual Size')},
   {role: 'zoomIn', label: t('放大', 'Zoom In')},
   {role: 'zoomOut', label: t('縮小', 'Zoom Out')},
   {type: 'separator'},
   {role: 'togglefullscreen', label: t('進入全螢幕', 'Toggle Full Screen')},
   {type: 'separator'},
   {role: 'reload', label: t('重新載入', 'Reload')},
   {role: 'toggleDevTools', label: t('開發者工具', 'Developer Tools')},
  ]},
  {role: 'windowMenu', label: t('視窗', 'Window')},
  {role: 'help', label: t('輔助說明', 'Help'), submenu: [
   {label: t('資料存放位置', 'Show Data Folder'), click: () => void shell.openPath(app.getPath('userData'))},
  ]},
 ];
 Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

ipcMain.handle('stat', async (_e, paths) => {
 if (!Array.isArray(paths)) return [];
 return Promise.all(paths.map(p => typeof p === 'string' && path.isAbsolute(p)
  ? fs.promises.stat(p).then(s => s.isFile() ? {size: s.size, modified: s.mtimeMs} : null, () => null)
  : null));
});
// Requests to the AI service the user chose in Settings (their own key) are sent from here, so
// services that do not accept requests from web pages (no CORS) work too. Only the app's own page
// may ask, and only for https addresses or http on this computer (Ollama, LM Studio).
const aiRequests = new Map();
ipcMain.handle('ai-fetch', async (e, req) => {
 if (!e.senderFrame?.url.startsWith(`${ORIGIN}/`)) throw new Error('Not allowed');
 const url = new URL(String(req?.url));
 const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
 if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error('Only https addresses, or http on this computer, are allowed');
 const id = String(req.id), controller = new AbortController();
 aiRequests.set(id, controller);
 try {
  const res = await net.fetch(url.toString(), {method: req.method === 'POST' ? 'POST' : 'GET', headers: req.headers ?? {}, body: typeof req.body === 'string' ? req.body : undefined, signal: controller.signal});
  return {status: res.status, text: await res.text()};
 } finally {aiRequests.delete(id);}
});
ipcMain.on('ai-abort', (_e, id) => aiRequests.get(String(id))?.abort());
// "Auto" leaves the window to the system, so the page can still tell what the system wants.
// Export progress on the Dock icon (and the window's taskbar entry elsewhere); -1 takes it away.
ipcMain.on('progress', (e, value) => {
 const win = BrowserWindow.fromWebContents(e.sender);
 if (!win || win.isDestroyed()) return;
 win.setProgressBar(Number.isFinite(value) && value >= 0 ? Math.min(1, value) : -1);
});
// An export finished while the app is in the background: one bounce of the Dock icon.
ipcMain.on('attention', () => { if (!BrowserWindow.getFocusedWindow()) app.dock?.bounce('informational'); });
ipcMain.on('theme', (_e, value) => {
 nativeTheme.themeSource = value === 'dark' || value === 'light' ? value : 'system';
});
ipcMain.on('lang', (_e, value) => {
 const next = value === 'en' ? 'en' : 'zh';
 if (next !== lang) {lang = next; buildMenu();}
});

app.on('second-instance', () => {
 const w = main ?? createWindow();
 if (w.isMinimized()) w.restore();
 w.focus();
});

app.whenReady().then(() => {
 protocol.handle(SCHEME, serve);
 app.setAboutPanelOptions({applicationName: 'Lumitake Album', applicationVersion: app.getVersion(), copyright: 'Lumitake',
  credits: t('內含 Electron 與 Chromium，授權條款見 App 內的 licenses 資料夾。', 'Includes Electron and Chromium; see the licenses folder inside the app.')});
 // Downloads (ZIP and PDF exports) go straight to the Downloads folder, like in a browser.
 const {session} = require('electron');
 session.defaultSession.on('will-download', (_e, item) => {
  const dir = app.getPath('downloads');
  const ext = path.extname(item.getFilename()), base = path.basename(item.getFilename(), ext) || 'export';
  let target = path.join(dir, base + ext);
  for (let i = 2; fs.existsSync(target); i++) target = path.join(dir, `${base} ${i}${ext}`);
  item.setSavePath(target);
  item.once('done', (_ev, state) => {
   if (state === 'completed') app.dock?.downloadFinished(target);
   else if (state === 'interrupted') void dialog.showMessageBox({type: 'warning', message: t('下載未完成', 'Download failed'), detail: target});
  });
 });
 buildMenu();
 createWindow();
 app.on('activate', () => {if (!editors.size) createWindow();});
});
app.on('before-quit', () => {quitting = true;});
app.on('window-all-closed', () => {if (process.platform !== 'darwin') app.quit();});
