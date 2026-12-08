/** 資料層：設定 → 照片（AI 描述、人臉、圖像搜尋、整理）用到的引擎呼叫。全部在這台電腦上運算，不上傳。 */
import { api } from "../lib/api.js";

/** 開始一項背景工作（analyze、index、scan、faces、cluster、clip、stacks、pull…）；extra 是額外的選項 */
export const startJob = (kind, extra = {}) => api("/api/jobs", { body: { kind, ...extra } });

/** 人臉模型、圖像搜尋（CLIP）模型：有沒有下載、正在用哪一個 */
export const loadFaceModels = () => api("/api/faces/models", { quiet: true });
export const loadClipModels = () => api("/api/clip/models", { quiet: true });
/** 刪除人臉或圖像搜尋的模型檔案（kind 是 faces 或 clip）；已建立的資料保留 */
export const deleteExtraModel = (kind, name) => api(`/api/${kind}/models/delete`, { body: { name } });
/** 從 Ollama 移除一個模型以釋放空間；已完成的分析結果不受影響 */
export const deleteOllamaModel = (name) => api("/api/models/delete", { body: { name } });
/** 刪除所有人臉資料（照片本身不受影響，之後可以重新偵測） */
export const clearFaces = () => api("/api/faces/clear", { body: {} });

/** 分析時機：排程的內容、現在可不可以分析（code：window、battery、low、busy） */
export const loadSchedule = () => api("/api/analysis/schedule", { quiet: true });

/** 用一張照片試試看目前的模型 */
export const testPhotoAi = () => api("/api/ai/test", { body: {} });
/** 試試看能不能連上某個 Ollama 位址 */
export const testOllama = (url) => api("/api/ollama/test", { body: { url } });
