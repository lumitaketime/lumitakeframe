export const ui = $state({lang: 'zh' as 'zh' | 'en', dark: false, theme: 'auto' as 'auto' | 'light' | 'dark', workspace: false});
export const t = (zh: string, en: string) => ui.lang === 'zh' ? zh : en;

const THEME = 'album-theme';
let watching = false;
export function loadPrefs() {
 if (!watching) {
  watching = true;
  try {matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyPrefs);} catch {/* no media queries */}
 }
 try {
  ui.lang = (localStorage.getItem('exif-lang') ?? (navigator.language.startsWith('zh') ? 'zh' : 'en')) === 'en' ? 'en' : 'zh';
  const theme = localStorage.getItem(THEME);
  ui.theme = theme === 'light' || theme === 'dark' ? theme : 'auto';
 } catch {/* Preferences are optional. */}
 applyPrefs();
}
/** "Auto" keeps the design workspace dark, as photo work wants, and lets the home screen follow the system. */
export function applyPrefs() {
 let system = false;
 try {system = matchMedia('(prefers-color-scheme: dark)').matches;} catch {/* no media queries */}
 ui.dark = ui.theme === 'dark' || (ui.theme === 'auto' && (ui.workspace || system));
 document.documentElement.lang = ui.lang === 'zh' ? 'zh-Hant' : 'en';
 document.documentElement.dataset.theme = ui.dark ? 'dark' : 'light';
}
/** The workspace opened or closed: in "auto" the theme follows. */
export function setWorkspace(on: boolean) { if (ui.workspace !== on) {ui.workspace = on; applyPrefs();} }
export function toggleLang() { ui.lang = ui.lang === 'zh' ? 'en' : 'zh'; try {localStorage.setItem('exif-lang', ui.lang);} catch {/* optional */} applyPrefs(); }
export function toggleTheme() { setTheme(ui.dark ? 'light' : 'dark'); }
export function setTheme(theme: 'auto' | 'light' | 'dark') { ui.theme = theme; try {localStorage.setItem(THEME, theme);} catch {/* optional */} applyPrefs(); }
