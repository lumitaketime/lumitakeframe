// Fonts that ship with macOS, iPadOS and Windows, plus imported font files.
import type {TextItem} from './model.ts';

export const FONTS: {name: string; css: string}[] = [
 {name: 'Serif · 明體', css: 'Georgia, "Noto Serif TC", "Songti TC", "PMingLiU", serif'},
 {name: 'Sans · 黑體', css: '-apple-system, "Helvetica Neue", "PingFang TC", "Microsoft JhengHei", "Noto Sans TC", sans-serif'},
 {name: 'Didot', css: 'Didot, "Bodoni 72", "Bodoni MT", Georgia, serif'},
 {name: 'Baskerville', css: 'Baskerville, "Baskerville Old Face", "Libre Baskerville", Georgia, serif'},
 {name: 'Garamond', css: '"EB Garamond", Garamond, "Adobe Garamond Pro", Georgia, serif'},
 {name: 'Times', css: '"Times New Roman", Times, serif'},
 {name: 'Avenir', css: '"Avenir Next", Avenir, "Segoe UI", sans-serif'},
 {name: 'Futura', css: 'Futura, "Century Gothic", "Trebuchet MS", sans-serif'},
 {name: 'Gill Sans', css: '"Gill Sans", "Gill Sans MT", Calibri, sans-serif'},
 {name: 'Optima', css: 'Optima, Candara, "Segoe UI", sans-serif'},
 {name: 'Script', css: '"Snell Roundhand", "Segoe Script", "Brush Script MT", cursive'},
 {name: 'Mono', css: '"SF Mono", Menlo, Consolas, monospace'},
 {name: '楷體 Kai', css: '"Kaiti TC", "BiauKai", "DFKai-SB", "STKaiti", serif'},
];

export const TEXT_STYLES: {id: string; zh: string; en: string; style: Partial<TextItem>}[] = [
 {id: 'title', zh: '大標題', en: 'Title', style: {font: FONTS[2].css, size: 54, bold: false, italic: false, tracking: .02, leading: 1.1, align: 'center'}},
 {id: 'script', zh: '手寫', en: 'Script', style: {font: FONTS[10].css, size: 40, bold: false, italic: false, tracking: 0, leading: 1.2, align: 'center'}},
 {id: 'subtitle', zh: '副標', en: 'Subtitle', style: {font: FONTS[6].css, size: 14, bold: false, italic: false, tracking: .3, leading: 1.3, align: 'center'}},
 {id: 'body', zh: '內文', en: 'Body', style: {font: FONTS[0].css, size: 11, bold: false, italic: false, tracking: 0, leading: 1.5, align: 'left'}},
 {id: 'date', zh: '日期', en: 'Date', style: {font: FONTS[3].css, size: 12, bold: false, italic: true, tracking: .1, leading: 1.2, align: 'center'}},
];

/** Registers an imported font file so canvas and exports can use it. */
export async function registerFont(family: string, data: ArrayBuffer): Promise<boolean> {
 try {
  const face = new FontFace(family, data);
  await face.load();
  document.fonts.add(face);
  return true;
 } catch {return false;}
}
export function fontFamilyFromName(name: string) {
 return name.replace(/\.(ttf|otf|woff2?)$/i, '').replace(/[-_]+/g, ' ').trim() || 'Custom font';
}
