/**
 * 「關於」頁的資料。版本號由伺服器回報（跟著每次發佈自動更新）。
 * 介面文字都在語言檔（about.*）；這裡只放不需要翻譯的名稱、網址與授權代號。
 */
export const ABOUT = {
  name: "Re'memor",
  author: "Lumi taketime",
  year: "2026",
  email: "lumitaketime@gmail.com",
  license: {
    short: "CC BY-NC-SA 4.0",
    url: { "zh-Hant": "https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hant", en: "https://creativecommons.org/licenses/by-nc-sa/4.0/deed.en" },
    terms: ["by", "nc", "sa"], // 語言檔 about.term.by …
  },
};

// 內含或會下載的第三方元件與資料（各自依原授權）。key 有值的名稱需要翻譯（語言檔 about.tp.<key>），其他是專有名稱
export const THIRD_PARTY = [
  { name: "Svelte, Vite", license: "MIT" },
  { key: "tauri", license: "MIT / Apache-2.0" },
  { name: "Python, FastAPI, Uvicorn", license: "PSF / MIT / BSD" },
  { name: "Pillow, NumPy", license: "MIT-CMU / BSD" },
  { name: "ONNX Runtime", license: "MIT" },
  { name: "ExifTool (Phil Harvey)", license: "Artistic License / GPL" },
  { key: "geonames", license: "CC BY 4.0" },
  { key: "icons", license: "Apache-2.0" },
  { key: "manrope", license: "SIL Open Font License 1.1" },
  { key: "ollama", licenseKey: "ollama" },
  { key: "insightface", licenseKey: "insightface" },
  { key: "clip", licenseKey: "clip" },
];
