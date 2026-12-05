export const ui = $state({lang: 'zh' as 'zh' | 'en', dark: false});
export const t = (zh: string, en: string) => ui.lang === 'zh' ? zh : en;

export function loadPrefs() {
 try {
  ui.lang = (localStorage.getItem('exif-lang') ?? (navigator.language.startsWith('zh') ? 'zh' : 'en')) === 'en' ? 'en' : 'zh';
  const theme = localStorage.getItem('exif-theme');
  ui.dark = theme ? theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
 } catch {/* Preferences are optional. */}
 applyPrefs();
}
export function applyPrefs() {
 document.documentElement.lang = ui.lang === 'zh' ? 'zh-Hant' : 'en';
 document.documentElement.dataset.theme = ui.dark ? 'dark' : 'light';
}
export function toggleLang() { ui.lang = ui.lang === 'zh' ? 'en' : 'zh'; try {localStorage.setItem('exif-lang', ui.lang);} catch {/* optional */} applyPrefs(); }
export function toggleTheme() { ui.dark = !ui.dark; try {localStorage.setItem('exif-theme', ui.dark ? 'dark' : 'light');} catch {/* optional */} applyPrefs(); }
