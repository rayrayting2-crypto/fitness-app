/* 共用：鑰匙、資料庫呼叫、離線快取、推播訂閱、頁首導覽 */
(() => {
const SB_URL = "https://zakxgmsosxpnktwxpqyl.supabase.co";
const SB_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inpha3hnbXNvc3hwbmt0d3hwcXlsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ4MTM3NzIsImV4cCI6MjExMDM4OTc3Mn0.938J8lwYjLX9fMm_6j-gxIYMDQa3RQBXOJ8dNBzeXhA";
const VAPID = "BLGV_a_l0AkYXATecgBhHX3npQ3CHfEnMQqwqI1SqvLRmNeIgB4g-Gqy3V2H4wd0lExhNZ89aKMXUSrMlxfnxu0";
const KEY = "fa_key";

/* 第一次用專屬連結（…#k=xxxx）打開時把鑰匙存起來，網址列的鑰匙立刻拿掉 */
const m = /[#&]k=([0-9a-f]{32,})/.exec(location.hash);
if (m) { try { localStorage.setItem(KEY, m[1]); } catch {} history.replaceState(null, "", location.pathname + location.search); }
const key = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

async function rpc(fn, args) {
  let r;
  try {
    r = await fetch(SB_URL + "/rest/v1/rpc/app_rpc", {
      method: "POST",
      headers: { apikey: SB_ANON, Authorization: "Bearer " + SB_ANON, "Content-Type": "application/json" },
      body: JSON.stringify({ p_key: key(), p_fn: fn, p_args: args || [] }),
      signal: AbortSignal.timeout(15000), /* 訊號差時不要一直卡住，當成沒網路處理 */
    });
  } catch (e) { throw { code: "network", retryable: true, message: "網路連不上" }; }
  const t = await r.text();
  if (!r.ok) {
    let j = {}; try { j = JSON.parse(t); } catch {}
    if (j.code === "28000") throw { code: "bad_key", message: "鑰匙不對" };
    throw { code: r.status >= 500 || r.status === 0 ? "server_unavailable" : "db", retryable: r.status >= 500, message: j.message || ("HTTP " + r.status) };
  }
  return t ? JSON.parse(t) : null;
}
const NOKEY = "這支手機還沒有鑰匙：請用 Claude 給你的專屬連結打開一次（只要一次）。";
function errMsg(e) {
  switch (e && e.code) {
    case "bad_key": return "鑰匙失效了，請用 Claude 給你的最新專屬連結再打開一次。";
    case "network": return "現在沒有網路。訓練紀錄會先存在手機，有網路再自動上傳。";
    case "server_unavailable": return "資料庫暫時連不上（免費專案閒置可能被暫停），稍後再試。";
    default: return "讀取失敗：" + ((e && e.message) || "未知錯誤");
  }
}
const cacheSet = (k, v) => { try { localStorage.setItem("fa_c_" + k, JSON.stringify(v)); } catch {} };
const cacheGet = k => { try { return JSON.parse(localStorage.getItem("fa_c_" + k)); } catch { return null; } };

/* 推播 */
const b64u = s => { const p = "=".repeat((4 - s.length % 4) % 4), b = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, c => c.charCodeAt(0)); };
const swReady = "serviceWorker" in navigator ? navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready) : Promise.reject(new Error("no sw"));
swReady.catch(() => {});
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(what + "逾時")), ms))]);
const regReady = () => withTimeout(swReady, 8000, "背景程式（service worker）啟動");
async function pushState() {
  if (!("serviceWorker" in navigator)) return "unsupported";
  if (!("Notification" in window) || !("PushManager" in window)) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  try { const reg = await regReady(); const s = await reg.pushManager.getSubscription(); return s ? "on" : "off"; } catch { return "nosw"; }
}
/* 診斷：哪一步卡住，畫面上看得到 */
async function pushDiag() {
  const ua = navigator.userAgent, br = /SamsungBrowser\/([\d.]+)/.exec(ua) ? "Samsung 網際網路 " + RegExp.$1 : /Chrome\/([\d.]+)/.exec(ua) ? "Chrome " + RegExp.$1 : "其他瀏覽器";
  let sw = "無";
  try { const r = await navigator.serviceWorker.getRegistration(); sw = r ? (r.active ? "active" : r.installing ? "installing" : r.waiting ? "waiting" : "registered") : "未註冊"; } catch (e) { sw = "錯誤"; }
  const mode = matchMedia("(display-mode: standalone)").matches ? "主畫面 app" : "瀏覽器分頁";
  return `${br}｜${mode}｜通知權限 ${"Notification" in window ? Notification.permission : "不支援"}｜推播 ${"PushManager" in window ? "支援" : "不支援"}｜SW ${sw}`;
}
async function pushEnable(onStep) {
  const step = s => { try { onStep && onStep(s); } catch {} };
  step("詢問通知權限…");
  let p = Notification.permission;
  if (p !== "granted") p = await withTimeout(new Promise(res => { const r = Notification.requestPermission(res); if (r && r.then) r.then(res); }), 15000, "通知權限詢問").catch(() => "timeout");
  if (p !== "granted") return p;
  step("向手機登記推播…");
  const reg = await regReady();
  let s = await reg.pushManager.getSubscription();
  if (!s) s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(VAPID) });
  const j = s.toJSON();
  step("存到資料庫…");
  await rpc("push_subscribe", { endpoint: j.endpoint, keys: j.keys, ua: navigator.userAgent });
  return "on";
}
async function pushDisable() {
  const reg = await regReady(), s = await reg.pushManager.getSubscription();
  if (s) { await rpc("push_unsubscribe", { endpoint: s.endpoint }).catch(() => {}); await s.unsubscribe(); }
  return "off";
}
/* 每次開 app 都把訂閱再報一次（換機、瀏覽器更新訂閱時自動修復） */
pushState().then(async st => { if (st === "on" && key()) { try { const reg = await swReady, s = (await reg.pushManager.getSubscription()).toJSON(); await rpc("push_subscribe", { endpoint: s.endpoint, keys: s.keys, ua: navigator.userAgent }); } catch {} } });

/* 備份：資料庫每週一凌晨做一份，手機上的比較舊就自動抓一份存著 */
const BK = "fa-backup", BKURL = "backup.json";
async function backupLocal() { try { const r = await (await caches.open(BK)).match(BKURL); return r ? await r.json() : null; } catch { return null; } }
async function backupSync(force) {
  const have = cacheGet("bk_at");
  if (!force && have && Date.now() - cacheGet("bk_chk") < 864e5) return have;
  const m = await rpc("backup_meta", {}); cacheSet("bk_chk", Date.now());
  if (!m || !m.taken_at || (!force && have === m.taken_at)) return have;
  const d = await rpc("backup_get", {});
  await (await caches.open(BK)).put(BKURL, new Response(JSON.stringify(d), { headers: { "Content-Type": "application/json" } }));
  cacheSet("bk_at", d.taken_at); return d.taken_at;
}
if (key()) setTimeout(() => backupSync().catch(() => {}), 4000);

/* 底部分頁列（拇指區）：看板／訓練／提醒 */
const ICON = {
  "index.html": '<path d="M4 13h6V4H4zm0 7h6v-5H4zm10 0h6v-9h-6zm0-16v5h6V4z"/>',
  "train.html": '<path d="M2 10h2V8h2v8H4v-2H2zm18-2h2v2h0v4h-2v2h-2V8zM7 6h3v12H7zm7 0h3v12h-3zm-4 5h4v2h-4z"/>',
  "settings.html": '<path d="M12 22a2.5 2.5 0 0 0 2.4-2h-4.8a2.5 2.5 0 0 0 2.4 2m7-6V11a7 7 0 0 0-5.5-6.8V3.5a1.5 1.5 0 0 0-3 0v.7A7 7 0 0 0 5 11v5l-2 2v1h18v-1z"/>',
};
function nav() {
  const here = (location.pathname.split("/").pop() || "index.html");
  const items = [["index.html", "看板"], ["train.html", "訓練"], ["settings.html", "提醒"]];
  const n = document.createElement("nav");
  n.className = "tabbar"; n.setAttribute("aria-label", "頁面");
  n.innerHTML = `<div class="tb-in">${items.map(([h, t]) => `<a href="${h}"${h === here ? ' aria-current="page"' : ""}><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[h]}</svg><span>${t}</span></a>`).join("")}</div>`;
  const st = document.createElement("style");
  st.textContent = `:root{--tabh:64px}
body{padding-bottom:calc(var(--tabh) + 24px + env(safe-area-inset-bottom,0px))!important}
.wrap{padding-top:calc(12px + env(safe-area-inset-top,0px))!important}
.tabbar{position:fixed;left:0;right:0;bottom:0;z-index:20;background:var(--card);border-top:1px solid var(--line);padding:0 8px env(safe-area-inset-bottom,0px)}
.tb-in{max-width:560px;margin:0 auto;height:var(--tabh);display:grid;grid-template-columns:repeat(3,1fr)}
.tabbar a{display:grid;justify-items:center;align-content:center;gap:2px;text-decoration:none;color:var(--muted);font:500 12px/1.2 "Noto Sans TC",system-ui,sans-serif;-webkit-tap-highlight-color:transparent}
.tabbar svg{width:26px;height:26px;fill:currentColor;padding:2px 14px;box-sizing:content-box;border-radius:999px;transition:background .15s}
.tabbar a[aria-current]{color:var(--ink);font-weight:700}
.tabbar a[aria-current] svg{background:var(--goSoft);color:var(--go)}
.tabbar a:active svg{transform:scale(.92)}
.dock{bottom:calc(var(--tabh) + env(safe-area-inset-bottom,0px))!important;padding-bottom:10px!important}
body:has(.dock:not([hidden])){padding-bottom:calc(var(--tabh) + 170px + env(safe-area-inset-bottom,0px))!important}`;
  document.head.appendChild(st);
  document.body.appendChild(n);
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", nav); else nav();

window.App = { rpc, key, errMsg, NOKEY, cacheGet, cacheSet, pushState, pushEnable, pushDisable, pushDiag, backupSync, backupLocal };
})();
