// How album pages change in theater mode and the preview window: a page curl, a slide, a fade or
// straight away. Kept per device, and shared with the preview window through localStorage.
export type TurnStyle = 'curl' | 'slide' | 'fade' | 'none';
export const TURN_STYLES: TurnStyle[] = ['curl', 'slide', 'fade', 'none'];
const KEY = 'album-turn';

function read(): TurnStyle {
 try {
  const v = localStorage.getItem(KEY);
  return TURN_STYLES.includes(v as TurnStyle) ? v as TurnStyle : 'curl';
 } catch {return 'curl';}
}
export const turn = $state({style: read()});
if (typeof addEventListener === 'function') addEventListener('storage', e => {if (e.key === KEY) turn.style = read();});

export function setTurnStyle(s: TurnStyle) {
 turn.style = s;
 try {localStorage.setItem(KEY, s);} catch {/* private mode */}
}
export const turnName = (s: TurnStyle, lang: 'zh' | 'en') =>
 lang === 'zh' ? {curl: '翻頁', slide: '滑動', fade: '淡入', none: '直接切換'}[s] : {curl: 'Page curl', slide: 'Slide', fade: 'Fade', none: 'Instant'}[s];

/** The style to play: fades for people who asked for less motion. */
export function playedStyle(s: TurnStyle): TurnStyle {
 const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
 return calm && (s === 'curl' || s === 'slide') ? 'fade' : s;
}
