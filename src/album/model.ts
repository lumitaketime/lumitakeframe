// Data model for Lumitake Album. Every length on a spread is in millimetres,
// measured from the top-left corner of the bleed edge.

export type Id = string;
export function uid(): Id {
 const c = (globalThis as {crypto?: Crypto}).crypto;
 if (c?.randomUUID) return c.randomUUID().replace(/-/g, '').slice(0, 16);
 return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export type Role = 'cover' | 'main' | 'panorama';
export interface Photo {
 id: Id; name: string; size: number; modified: number; type: string;
 /** Pixel size of the original after orientation is applied. */
 width: number; height: number;
 taken?: number; rating: number; favorite: boolean; role?: Role; group?: Id;
 tags: string[]; keywords: string[];
 /** Original bytes are copied into this device's storage. */
 stored: boolean;
 /** Where the original was imported from (Mac app), to read it again without relinking. */
 path?: string;
 order: number;
 /** Embedded colour profile name, when not plain sRGB. */
 profile?: string;
 /** Camera, lens and exposure from the file, read at import or when a wall label first needs them;
  *  empty when the file has none. */
 shot?: Shot;
}
export interface Shot { camera?: string; lens?: string; focal?: number; f?: number; exposure?: number; iso?: number }

export type Unit = 'mm' | 'cm' | 'in' | 'px';
export interface CoverSpec { w: number; h: number; spine: number; wrap: number; template?: Id }
export interface Spec {
 id: Id; name: string; lab?: string;
 /** Single page trim size. */
 pageW: number; pageH: number;
 /** Cut line distance from the bleed edge. */
 bleed: number;
 /** Safe line distance inside the trim edge. */
 safe: number;
 /** Width of the gutter band on each side of the fold that should hold no faces or text. */
 gutter: number;
 start: 'left' | 'right'; dpi: number; unit: Unit;
 spacing: number;
 /** Auto design keeps photos this far inside the trim edge. */
 buffer: number;
 cover?: CoverSpec;
}

export type Ratio = 'original' | 'mixed' | 'h32' | 'v32' | 'square';
export interface Leaf {
 t: 'leaf'; id: Id; photo: Id;
 /** Crop focus 0..1 when the photo overflows its cell. */
 cx: number; cy: number; zoom: number; flip: boolean;
 ratio?: Ratio;
 /** Photo scale inside its own cell, used to resize one photo without moving neighbours. */
 inset?: number;
}
export interface Split { t: 'split'; id: Id; dir: 'row' | 'col'; kids: Node[]; w: number[] }
export type Node = Leaf | Split;
export type HAlign = 'left' | 'center' | 'right';
export type VAlign = 'top' | 'middle' | 'bottom';
export interface Shadow { opacity: number; distance: number; blur: number; angle: number; color: string }
export interface Rect { x: number; y: number; w: number; h: number }
export interface Block extends Rect {
 t: 'block'; id: Id; root: Node;
 /** Fill crops photos to fill their cells; fit keeps whole photos and may leave space. */
 fill: boolean; ratio: Ratio; h: number; align: HAlign; valign: VAlign;
 spacing: number; stroke: number; strokeColor: string; shadow: Shadow; radius: number;
}
export interface TextItem extends Rect {
 t: 'text'; id: Id; text: string; font: string; size: number; bold: boolean; italic: boolean;
 underline: boolean; align: 'left' | 'center' | 'right' | 'justify'; color: string;
 rotate: 0 | 90 | 180 | 270; tracking: number; leading: number;
}
export interface Decor extends Rect { t: 'decor'; id: Id; asset: Id; opacity: number }
export type Item = Block | TextItem | Decor;
export interface Note { id: Id; x: number; y: number; text: string; from: 'client' | 'studio'; done: boolean; at: number }
export interface Background { color: string; left?: string; right?: string; asset?: Id }
export type SpreadKind = 'spread' | 'single' | 'cover';
/** Templates for Instagram carousel slides (see social.ts). */
export type SlideTemplate = 'single' | 'stagger' | 'tall' | 'bleed' | 'duo' | 'trio' | 'grid'
 /** Two-slide templates whose photos cross the seam between a slide and the next. */
 | 'pano' | 'bridge' | 'peek' | 'weave';
export interface SlideLayout {
 template: SlideTemplate;
 /** A two-slide template is remembered on both slides: the first starts the pair, the second ends it. */
 pair?: 'start' | 'end';
 /** Vertical place and horizontal side of a single photo. */
 pos?: 'low' | 'mid' | 'high'; align?: 'left' | 'center' | 'right';
 /** Mirrored stagger or trio; framed (not full height) tall photo; offset pair. */
 mirror?: boolean; framed?: boolean; offset?: boolean;
 /** A ready-made layout (presets.ts) the slide was laid out with; its frames may still wait for photos. */
 preset?: string;
 /** Photos were moved or resized by hand on the strip, so the slide no longer follows its template exactly. */
 free?: boolean;
}
export interface Spread {
 id: Id; kind: SpreadKind;
 /** Which side of the book a single page sits on. */
 side?: 'left' | 'right';
 items: Item[]; bg: Background; notes: Note[];
 /** Instagram slides remember their template so the panel can offer its variations. */
 slide?: SlideLayout;
}
export type DesignKind = 'album' | 'card' | 'social';
export type SocialRatio = '4:5' | '3:4' | '1:1';
export type SocialStyle = 'editorial' | 'bold' | 'collage';
/** How often the planner lets photos cross from one slide into the next. */
export type SocialSpan = 'off' | 'some' | 'more';
export interface SocialSettings {
 ratio: SocialRatio; count: number; style: SocialStyle; bg: string;
 /** Layouts that run across two slides; older posts have none set and get 'some'. */
 span?: SocialSpan;
 /** Which photos the picker may choose from. */
 source: 'all' | 'rated' | 'favorites' | 'selected'; minRating: number;
 /** 'ai' is the service chosen in Settings; posts from before other services were added say 'claude'. */
 brain: 'local' | 'ai' | 'claude'; seed: number;
 /** What the post is about, for the picker and the caption (optional). */
 brief: string;
 caption: string; hashtags: string[];
 /** Why each photo was chosen, from the last pick. */
 reasons: Record<Id, string>;
}
export interface Design {
 id: Id; kind: DesignKind; name: string; spec: Spec; spreads: Spread[];
 cover?: Spread; revision?: number; created: number;
 /** Instagram carousel settings and caption. */
 social?: SocialSettings;
}

export type FrameStyle = 'none' | 'canvas' | 'black' | 'white' | 'oak' | 'walnut' | 'gold' | 'silver';
export interface Frame { style: FrameStyle; width: number; mat: number; matColor: string; depth: number; edge: 'mirror' | 'color' }
export interface WallPrint extends Rect { id: Id; content: Leaf | null; frame: Frame }
export interface Wall { id: Id; name: string; room: Id; wallColor: string; prints: WallPrint[] }

export type BeatPattern = 'all' | 'skip4' | 'b13' | 'b24' | 'b12' | 'skip1';
export type Slide =
 | {id: Id; t: 'title'; title: string; sub: string}
 | {id: Id; t: 'photo'; photo: Id; fit: 'contain' | 'cover'; caption?: string}
 | {id: Id; t: 'spread'; design: Id; spread: Id}
 | {id: Id; t: 'wall'; wall: Id}
 | {id: Id; t: 'logo'};
export interface Show {
 id: Id; name: string; aspect: '16:9' | '9:16' | '1:1' | '4:3'; slides: Slide[]; music: Id[];
 mode: 'beat' | 'timed'; pattern: BeatPattern; speed: number; duration: number; match: boolean;
 transition: 'fade' | 'cut' | 'black'; fade: number; kenburns: boolean; bg: string; ink: string;
 /** Full-screen slides (the default), or framed prints on a wall. */
 style?: 'slides' | 'wall';
 wall?: PhotoWall;
 /** Video size: 1080p (the default) or 4K. */
 res?: '1080' | '4k';
}
/** Photo wall: the photos framed in a rendered room (public/walls); the camera slides along the
 *  wall, or stays still while photos change in their frames with a fade. Frames, mats, light and
 *  wall colour belong to each room: frames, mat, color, hang, light and furniture are kept from
 *  projects made before 1.7 but no longer used (arrange took hang's place in 1.8). */
export interface PhotoWall {
 motion: 'slide' | 'fade'; frames: string; mat: 'auto' | 'on' | 'off'; color: string;
 /** The room: a plain wall (the default), a home with sideboards, a gallery or a museum. */
 scene?: 'wall' | 'home' | 'gallery' | 'museum';
 hang?: 'line' | 'salon';
 light?: 'even' | 'soft' | 'spot';
 furniture?: 'walnut' | 'oak' | 'white' | 'black';
 /** Exhibition labels by the frames, in a gallery or a museum. */
 label?: WallLabel;
 /** Where the camera stands: at exhibition distance (the default), or close to the frames. */
 distance?: 'gallery' | 'close';
 /** The room's look (wallplan.ts WALL_LOOKS): the home's style, the gallery's white, the museum's
  *  wall colour. None: the room's first. */
 look?: string;
 /** Every kind of hanging (the default), only frames in one level row, or only staggered ones. */
 arrange?: 'mixed' | 'line' | 'salon';
 /** Another turn through the room's sections: 0 or none is the first. */
 seed?: number;
}
/** What a label shows: the slide's own caption first, then the file name, date, camera and lens,
 *  and exposure, as chosen. */
export interface WallLabel { on: boolean; name: boolean; date: boolean; camera: boolean; exposure: boolean }
export const wallLabel = (): WallLabel => ({on: false, name: true, date: true, camera: true, exposure: true});
export const photoWall = (): PhotoWall => ({motion: 'slide', frames: 'mixed', mat: 'auto', color: '#ece9e3'});

export type AssetKind = 'decor' | 'background' | 'room' | 'audio' | 'font' | 'template';
export interface Asset {
 id: Id; kind: AssetKind; name: string; type: string; width?: number; height?: number;
 /** Room photos: pixels per centimetre on the wall. */
 scale?: number;
 duration?: number; beats?: number[]; bpm?: number; family?: string;
}
export interface Project {
 id: Id; name: string; created: number; updated: number; photos: Photo[]; tags: string[];
 designs: Design[]; walls: Wall[]; shows: Show[]; assets: Asset[]; storeOriginals: boolean;
 /** Photo pool board: where each photo sits, as slot centres in board units. */
 board?: {pos: Record<Id, [number, number]>; groups?: {id: Id; name: string; ids: Id[]}[]; groupBy?: string};
 version: 1;
}

export interface Defaults { spacing: number; stroke: number; strokeColor: string; shadow: Shadow; radius: number }
export const defaultShadow = (): Shadow => ({opacity: 0, distance: 1.5, blur: 3, angle: 135, color: '#000000'});
export const baseDefaults = (): Defaults => ({spacing: 4, stroke: 0, strokeColor: '#ffffff', shadow: defaultShadow(), radius: 0});

export function leaf(photo: Id): Leaf { return {t: 'leaf', id: uid(), photo, cx: .5, cy: .5, zoom: 1, flip: false}; }
export function block(rect: Rect, root: Node, d: Defaults = baseDefaults(), fill = true): Block {
 return {t: 'block', id: uid(), ...rect, root, fill, ratio: 'original', align: 'center', valign: 'middle',
  spacing: d.spacing, stroke: d.stroke, strokeColor: d.strokeColor, shadow: {...d.shadow}, radius: d.radius};
}
export function text(rect: Rect, value: string, over: Partial<TextItem> = {}): TextItem {
 return {t: 'text', id: uid(), ...rect, text: value, font: 'Georgia, "Noto Serif TC", "Songti TC", serif', size: 24,
  bold: false, italic: false, underline: false, align: 'center', color: '#2b2b2b', rotate: 0, tracking: 0, leading: 1.25, ...over};
}
export function spread(kind: SpreadKind = 'spread', side?: 'left' | 'right'): Spread {
 return {id: uid(), kind, ...(side ? {side} : {}), items: [], bg: {color: '#ffffff'}, notes: []};
}
export function project(name: string): Project {
 const now = Date.now();
 return {id: uid(), name, created: now, updated: now, photos: [], tags: [], designs: [], walls: [], shows: [], assets: [], storeOriginals: false, version: 1};
}
export function frame(style: FrameStyle = 'black'): Frame {
 return {style, width: style === 'none' || style === 'canvas' ? 0 : 2.5, mat: 0, matColor: '#fbfaf6', depth: style === 'canvas' ? 3.8 : 0, edge: 'mirror'};
}
export function show(name: string): Show {
 return {id: uid(), name, aspect: '16:9', slides: [], music: [], mode: 'timed', pattern: 'all', speed: .25, duration: 4,
  match: false, transition: 'fade', fade: .8, kenburns: true, bg: '#0c0c0d', ink: '#f5f5f5'};
}

/** Deep copy with fresh ids, for duplicating designs, spreads and items. */
export function cloneFresh<T>(value: T): T {
 const copy = JSON.parse(JSON.stringify(value));
 const walk = (v: unknown) => {
  if (Array.isArray(v)) {v.forEach(walk); return;}
  if (v && typeof v === 'object') {
   const o = v as Record<string, unknown>;
   if (typeof o.id === 'string' && ('t' in o || 'kind' in o || 'items' in o || 'from' in o)) o.id = uid();
   Object.values(o).forEach(walk);
  }
 };
 walk(copy);
 return copy;
}
