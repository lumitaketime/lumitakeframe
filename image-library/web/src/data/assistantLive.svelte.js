/**
 * 助理正在進行的回答（整個 App 共用，不跟著助理頁面）：
 * 換到別的頁面再回來，回答照樣在背景繼續，回來時看到的是同一份、持續更新的內容。
 * 引擎那邊也在背景回答（lumilib/answering.py）：重新整理頁面、重開視窗後，用 resumeLive() 接上還沒答完的回答。
 * 只有本人按「停止」才會停（stopLive）。
 */
import { api } from "../lib/api.js";

/** chatId → 回答（{role, content, steps, thinking, phase, sources, actions, error, busy, started, seconds, stopped, review}） */
export const live = $state({ runs: {} });

/** 正在回答的對話數（側邊欄的「助理」顯示轉圈用） */
export function liveCount() {
  return Object.values(live.runs).filter((r) => r.busy).length;
}

function newReply() {
  return { role: "assistant", content: "", steps: [], thinking: "", phase: "plan", sources: [], actions: [], error: "", busy: true,
    started: Date.now(), seconds: null, stopped: false, review: false };
}

/** 把一個事件套用到回答上 */
function apply(r, ev) {
  switch (ev.type) {
    case "status": r.phase = ev.phase; break;
    case "step":
      if (ev.tool === "classify_folders") r.review = true;
      r.steps.push({ tool: ev.tool, args: ev.args || {}, found: null });
      r.phase = "search";
      break;
    case "step_done": if (r.steps.length) r.steps[r.steps.length - 1].found = ev.found ?? 0; break;
    case "thinking": r.thinking += ev.text; r.phase = "think"; break;
    case "token": r.content += ev.text; r.phase = "write"; break;
    case "action": {
      const i = r.actions.findIndex((a) => a.id === ev.action.id);
      if (i >= 0) r.actions[i] = ev.action;
      else r.actions.push(ev.action);
      break;
    }
    case "done": r.sources = ev.sources || []; break;
    case "error": r.error = ev.message || ""; break;
    case "end":
      r.busy = false;
      r.seconds = ev.seconds ?? Math.round((Date.now() - r.started) / 1000);
      r.stopped = !!ev.stopped;
      if (r.stopped && r.content) r.content += "…";
      break;
  }
}

/** 讀一行一個 JSON 的事件串流 */
async function read(res, onEvent) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line) onEvent(JSON.parse(line));
    }
  }
}

/**
 * 問一個問題。回傳回答物件（之後會一直更新）；onChat(id) 在知道是哪一段對話時呼叫。
 * 連線斷掉（例如電腦睡著）時會自動接回引擎那邊還在進行的回答。
 */
export function startAsk({ question, history, context, lang, chatId }, onChat = () => {}) {
  const holder = $state({ reply: newReply() });
  const r = holder.reply;
  let id = chatId || null;
  (async () => {
    try {
      const res = await fetch("/api/assistant/ask", {
        method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
        body: JSON.stringify({ question, history, context, lang, chat_id: chatId || undefined }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        apply(r, { type: "error", message: data.detail || data.error || res.statusText });
        apply(r, { type: "end" });
        return;
      }
      await read(res, (ev) => {
        if (ev.type === "chat") {
          id = ev.id;
          live.runs[id] = r;
          onChat(id);
        } else apply(r, ev);
      });
      if (r.busy && id) await follow(id, r); // 串流提早斷了：接回引擎那邊的回答
    } catch (e) {
      if (id) await follow(id, r).catch(() => {});
      if (r.busy) { apply(r, { type: "error", message: e.message }); apply(r, { type: "end" }); }
    }
  })();
  return r;
}

/** 接上引擎那邊的回答（從頭重播，所以回答物件先清空） */
async function follow(id, r) {
  const res = await fetch(`/api/assistant/live/${id}`, { credentials: "same-origin" });
  if (!res.ok) { if (r.busy) apply(r, { type: "end" }); return; }
  Object.assign(r, { ...newReply(), started: r.started });
  await read(res, (ev) => { if (ev.type !== "chat") apply(r, ev); });
  if (r.busy) apply(r, { type: "end" });
}

/** 打開 App 或回到助理時：找出引擎那邊還在進行的回答，接上（回傳 [{chat_id, question}]） */
export async function resumeLive() {
  let runs = [];
  try {
    runs = (await api("/api/assistant/live", { quiet: true })).runs || [];
  } catch {
    return [];
  }
  for (const run of runs) {
    if (live.runs[run.chat_id]?.busy) continue;
    const holder = $state({ reply: newReply() });
    const r = holder.reply;
    r.started = Date.now() - (run.seconds || 0) * 1000;
    live.runs[run.chat_id] = r;
    follow(run.chat_id, r).catch(() => {});
  }
  return runs;
}

/** 這段對話正在進行（或剛結束、還沒重新讀取）的回答 */
export const liveReply = (chatId) => (chatId ? live.runs[chatId] || null : null);

/** 回答結束、對話紀錄已經存好之後就不用再留著 */
export function forget(chatId) {
  if (live.runs[chatId] && !live.runs[chatId].busy) delete live.runs[chatId];
}

/** 本人按「停止」 */
export const stopLive = (chatId) => api("/api/assistant/stop", { body: { chat_id: chatId } });
