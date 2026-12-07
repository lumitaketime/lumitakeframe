// Short guided tours: a few tips that point at the parts of the screen a first-time user needs,
// one at a time. Each tour shows once (remembered on this device) and can be watched again from
// Help. Tips whose target is not on screen are skipped.
const KEY = 'album-coach';

export interface CoachStep {
 /** CSS selector of the element the tip points at. */
 target: string;
 zh: string; en: string;
 /** Short title. */
 tzh: string; ten: string;
}

export const TOURS: Record<string, CoachStep[]> = {
 start: [
  {target: '[data-coach=photos]', tzh: '先匯入照片', ten: 'Import photos first', zh: '按下方「匯入資料夾」或把照片拖進來。照片只在這台裝置處理，不會上傳。', en: 'Use Import folder below or drop photos here. Photos stay on this device.'},
  {target: '[data-coach=make]', tzh: '再選要做什麼', ten: 'Then choose what to make', zh: '點一個開始：相簿、IG 貼文、卡片、掛畫或幻燈片，會先自動排好，再慢慢微調。', en: 'Pick one: an album, Instagram post, card, wall art or slideshow. It is laid out for you first; refine after.'},
  {target: '[data-coach=steps]', tzh: '四個步驟', ten: 'Four steps', zh: '整理照片 → 排版設計 → 客戶校稿 → 輸出。照順序做就好，右上角的「下一步」會帶你往前。', en: 'Photos → Design → Proofing → Export. Work through them in order; Next at the top right moves you along.'},
  {target: '[data-coach=items]', tzh: '切換或新增作品', ten: 'Switch or add items', zh: '同一批照片可以做好幾個作品，在這裡切換或新增。', en: 'The same photos can make several items; switch between them or add one here.'},
  {target: '[data-coach=help]', tzh: '隨時找說明', ten: 'Help any time', zh: '按這裡或鍵盤上的 ?，看步驟、快捷鍵，也能重看這段導覽。', en: 'Press here or ? for steps and shortcuts, and to watch this tour again.'},
 ],
 strip: [
  {target: '[data-coach=strip-bar]', tzh: '先選版型', ten: 'Start with a layout', zh: '「加一張」挑一個版型加在後面，「版型」換掉這一張的排法。空框裡點 +，選照片放進去。', en: 'Slide adds a new slide from a layout; Layout changes this slide’s. Tap + in an empty frame to pick its photo.'},
  {target: '[data-testid=strip]', tzh: '整篇是一長條', ten: 'The post is one long strip', zh: '每一張並排在一起。把照片拖過兩張之間的接縫，就會跨頁，在 IG 滑動時接成一整幅。', en: 'Slides sit side by side. Drag a photo across the seam between two and it spans them, joining up when swiped.'},
  {target: '[data-testid=slide-menu-btn]', tzh: '每一張的選項', ten: 'Options for each slide', zh: '每張下面的 ⋯：換版型、前後移動、連成跨頁，或存成「我的版型」下次再用。', en: 'The ⋯ under each slide: change its layout, move it, link it with the next, or save it as your own layout.'},
  {target: '[data-coach=post-panel]', tzh: '適合的版型', ten: 'Layouts that fit', zh: '右側列出適合這張照片的版型，滑過預覽、點一下套用；「整篇貼文」可以改風格、張數與比例。', en: 'On the right: layouts that suit this slide’s photos; hover to preview, click to apply. Whole post changes style, count and ratio.'},
  {target: '[data-coach=preview]', tzh: '滑滑看再輸出', ten: 'Swipe, then export', zh: '按「預覽」用手機畫面滑一次，滿意了再到「輸出」存成 IG 圖片。', en: 'Preview swipes through it as on a phone; then Export saves the Instagram images.'},
 ],
};

function load(): Record<string, number> {
 try {const v = JSON.parse(localStorage.getItem(KEY) ?? '{}'); return v && typeof v === 'object' ? v : {};} catch {return {};}
}
let seen = load();
function save() { try {localStorage.setItem(KEY, JSON.stringify(seen));} catch {/* shown again next time */} }

export const coach = $state<{tour: string | null; step: number}>({tour: null, step: 0});

export const hasSeen = (id: string) => !!seen[id];
/** Starts a tour unless it was seen (or another one is showing); force shows it again. */
export function startTour(id: string, force = false) {
 if (!TOURS[id] || (!force && (seen[id] || coach.tour))) return;
 coach.tour = id; coach.step = 0;
}
/** Ends the tour showing now and remembers it. */
export function endTour() {
 if (coach.tour) {seen[coach.tour] = 1; save();}
 coach.tour = null; coach.step = 0;
}
/** Forgets every tour, so each shows again where it belongs. */
export function resetTours() { seen = {}; save(); }
