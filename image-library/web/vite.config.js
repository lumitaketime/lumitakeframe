import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// 建置結果放進 Python 套件，安裝時不需要 Node.js
export default defineConfig({
  plugins: [svelte()],
  build: {
    outDir: "../lumilib/web",
    emptyOutDir: true,
    chunkSizeWarningLimit: 800,
    // 每一頁分開下載（打開才載入），但太小的共用片段合併起來：
    // 本機連線時「檔案個數」比「大小」更影響速度，合併後第一次打開只要下載十幾個檔案
    rollupOptions: {
      output: {
        experimentalMinChunkSize: 40_000,
        // 每一頁都會用到的基本零件（按鈕、清單、資料、外框、Svelte 本身）放成一個檔案
        manualChunks(id) {
          // 起點（main.js）用的幾個小檔案自成一塊：不必等基本零件下載完，就能同時開始下載其他東西
          if (/\/src\/(lib\/(pageLoaders|stale)|i18n\/detect)\.js$/.test(id) || id.includes("vite/preload-helper")) return "start";
          if (id.includes("/node_modules/svelte/")) return "shell";
          if (/\/src\/(ui|lib|data|shell)\//.test(id) || id.endsWith("/src/i18n/index.svelte.js")) return "shell";
        },
      },
    },
  },
  server: {
    proxy: { "/api": "http://127.0.0.1:8766" },
  },
});
