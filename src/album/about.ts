// What the About sheet says: who made the app, the terms it comes under, and the parts of
// others it is built with. tests/about.test.ts checks the list against the installed packages
// and public/THIRD-PARTY-NOTICES.txt, so a version bump that forgets them fails.

export const AUTHOR = 'Lumi taketime';
export const CONTACT = 'lumitaketime@gmail.com';
export const SOURCE = 'https://github.com/lumitaketime/lumitakeframe';
export const YEAR = 2026;

/** One line of the terms, as a short title and what it means. */
export interface Term { zh: [string, string]; en: [string, string] }
export const TERMS: Term[] = [
 {zh: ['授權', '程式：非商用、須署名軟體授權 1.0 · 文字與視覺設計：CC BY-NC 4.0'], en: ['License', 'Code: Noncommercial Attribution Software License 1.0 · Text and visual design: CC BY-NC 4.0']},
 {zh: ['姓名標示', '轉載、分享或改作時，必須標示「Lumitake Frame by Lumi taketime」，附上專案連結並註明修改之處。'], en: ['Attribution', 'When you share, redistribute or adapt it, credit “Lumitake Frame by Lumi taketime”, link the project and say what you changed.']},
 {zh: ['非商業性', '不得用於商業目的。付費客戶工作、販售與廣告等商業用途，需另取得書面許可。'], en: ['NonCommercial', 'Not for commercial purposes. Paid client work, sales, advertising and other commercial use need written permission.']},
 {zh: ['你的照片', '照片的著作權仍屬原權利人，只在你的裝置內處理，不會上傳。'], en: ['Your photos', 'Your photos stay yours. They are processed on your device and never uploaded.']},
];

/** A part of others the app is built with or ships. */
export interface Credit {
 name: string;
 /** The npm package it comes from, when it is one: the test reads its installed version and license. */
 pkg?: string;
 version?: string;
 license: string;
 url: string;
 zh: string; en: string;
}
export const CREDITS: Credit[] = [
 {name: 'Svelte', pkg: 'svelte', version: '5.60.2', license: 'MIT', url: 'https://github.com/sveltejs/svelte', zh: '介面框架', en: 'Interface framework'},
 {name: 'exifr', pkg: 'exifr', version: '7.1.3', license: 'MIT', url: 'https://github.com/MikeKovarik/exifr', zh: '讀取照片的拍攝資料（EXIF）', en: 'Reads the camera data in photos (EXIF)'},
 {name: 'heic-to', pkg: 'heic-to', version: '1.6.7', license: 'LGPL-3.0', url: 'https://github.com/hoppergee/heic-to', zh: '系統無法開啟 HEIC 照片時才載入的解碼器', en: 'HEIC decoder, loaded only when the system cannot open a HEIC photo'},
 {name: 'libheif', version: '1.23.7', license: 'LGPL-3.0', url: 'https://github.com/strukturag/libheif', zh: 'heic-to 內含的 HEIF 解碼程式庫', en: 'HEIF library inside heic-to'},
 {name: 'libde265', license: 'LGPL-3.0', url: 'https://github.com/strukturag/libde265', zh: 'heic-to 內含的 HEVC 解碼程式庫', en: 'HEVC library inside heic-to'},
 {name: 'Mediabunny', pkg: 'mediabunny', version: '1.66.5', license: 'MPL-2.0', url: 'https://github.com/Vanilagy/mediabunny', zh: '輸出幻燈片與相片牆的 MP4 影片', en: 'Writes slideshow and photo wall videos (MP4)'},
 {name: 'Anthropic TypeScript SDK', pkg: '@anthropic-ai/sdk', version: '1.17.0', license: 'Apache-2.0', url: 'https://github.com/anthropics/anthropic-sdk-typescript', zh: '只在你用自己的金鑰開啟 Claude 選片時載入', en: 'Loaded only when you turn on Claude photo picking with your own key'},
 {name: 'OpenTelemetry API', pkg: '@opentelemetry/api', version: '1.10.0', license: 'Apache-2.0', url: 'https://github.com/open-telemetry/opentelemetry-js', zh: 'Anthropic SDK 附帶的相依元件', en: 'A dependency of the Anthropic SDK'},
 {name: 'Electron', pkg: 'electron', version: '45.6.1', license: 'MIT', url: 'https://github.com/electron/electron', zh: 'Mac App 的執行環境', en: 'Runs the Mac app'},
 {name: 'Chromium', license: 'BSD-3-Clause 等', url: 'https://www.chromium.org', zh: 'Electron 內含的瀏覽器引擎與其元件，各依其授權', en: 'The browser engine inside Electron, each part under its own license'},
 {name: 'Poly Haven', license: 'CC0 1.0', url: 'https://polyhaven.com', zh: '相片牆房間的木紋、牆面與地板材質掃描', en: 'Wood, wall and floor scans in the photo wall rooms'},
 {name: 'Blender', license: 'GPL-2.0-or-later', url: 'https://www.blender.org', zh: '相片牆房間的算圖工具（只用來製作圖片，不隨 App 附帶）', en: 'Renders the photo wall rooms (used to make the pictures, not shipped)'},
];
