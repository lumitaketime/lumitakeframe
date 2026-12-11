// The small bridge the album app uses when it runs as the Mac app.
'use strict';
const {contextBridge, ipcRenderer, webUtils} = require('electron');

contextBridge.exposeInMainWorld('lumitakeDesktop', {
 platform: process.platform,
 /** Absolute path of a file chosen or dropped by the user, or '' when it has none. */
 pathFor: file => {try {return webUtils.getPathForFile(file);} catch {return '';}},
 /** Size and modification time of each path, or null where the file is gone. */
 stat: paths => ipcRenderer.invoke('stat', paths),
 /** Menu commands: undo, redo, selectAll, save, newProject and flush (before the window closes). */
 onMenu: fn => {
  const handler = (_e, cmd) => fn(cmd);
  ipcRenderer.on('menu', handler);
  return () => ipcRenderer.removeListener('menu', handler);
 },
 flushed: () => ipcRenderer.send('flushed'),
 setLang: lang => ipcRenderer.send('lang', lang),
 /** The appearance chosen in the app, so the title bar, scroll bars and menus match it. */
 setTheme: theme => ipcRenderer.send('theme', theme),
 setProgress: value => ipcRenderer.send('progress', Number(value)),
 attention: () => ipcRenderer.send('attention'),
 /** A request to the AI service chosen in Settings, sent by the app (see main.cjs): {status, text}. */
 aiFetch: req => ipcRenderer.invoke('ai-fetch', req),
 aiAbort: id => ipcRenderer.send('ai-abort', id),
});
