// How album pages change in the editor, theater mode and the preview window: a page curl, a
// slide, a fade or straight away. Kept per device, and shared with the preview window through
// localStorage.
export type TurnStyle = 'curl' | 'slide' | 'fade' | 'none';
export const TURN_STYLES: TurnStyle[] = ['curl', 'slide', 'fade', 'none'];
const KEY = 'album-turn';

function stored(): TurnStyle | undefined {
 try {
  const v = localStorage.getItem(KEY);
  return TURN_STYLES.includes(v as TurnStyle) ? v as TurnStyle : undefined;
 } catch {return undefined;}
}
/** style: what plays; chosen: the person picked it, rather than it being the default. */
export const turn = $state({style: stored() ?? 'curl', chosen: !!stored()});
if (typeof addEventListener === 'function') addEventListener('storage', e => {if (e.key === KEY) {const s = stored(); turn.style = s ?? 'curl'; turn.chosen = !!s;}});

export function setTurnStyle(s: TurnStyle) {
 turn.style = s; turn.chosen = true;
 try {localStorage.setItem(KEY, s);} catch {/* private mode */}
}
export const turnName = (s: TurnStyle, lang: 'zh' | 'en') =>
 lang === 'zh' ? {curl: '翻頁', slide: '滑動', fade: '淡入', none: '直接切換'}[s] : {curl: 'Page curl', slide: 'Slide', fade: 'Fade', none: 'Instant'}[s];

/** Whether the system asks for less motion. */
export const calmSystem = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/**
 * The style to play. With the system set to reduce motion, the default page curl becomes a fade;
 * a style the person picked in the app plays as picked.
 */
export function playedStyle(s: TurnStyle, chosen = turn.chosen): TurnStyle {
 return calmSystem() && !chosen && (s === 'curl' || s === 'slide') ? 'fade' : s;
}
