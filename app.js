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

/* 頁首導覽 */
function nav() {
  const here = (location.pathname.split("/").pop() || "index.html");
  const items = [["index.html", "看板"], ["train.html", "訓練"], ["settings.html", "提醒"]];
  const n = document.createElement("nav");
  n.className = "appnav"; n.setAttribute("aria-label", "頁面");
  n.innerHTML = items.map(([h, t]) => `<a href="${h}"${h === here ? ' aria-current="page"' : ""}>${t}</a>`).join("");
  const st = document.createElement("style");
  st.textContent = `.appnav{display:flex;gap:6px;max-width:560px;margin:0 auto;padding:calc(8px + env(safe-area-inset-top,0px)) 14px 0}
.appnav a{flex:1;text-align:center;min-height:40px;display:grid;place-items:center;border-radius:999px;text-decoration:none;font:500 15px/1 "Noto Sans TC",system-ui,sans-serif;color:inherit;opacity:.7;border:1.5px solid color-mix(in srgb,currentColor 18%,transparent)}
.appnav a[aria-current]{opacity:1;background:currentColor}.appnav a[aria-current]{color:inherit}
.appnav a[aria-current]{background:color-mix(in srgb,currentColor 12%,transparent);border-color:currentColor}`;
  document.head.appendChild(st);
  document.body.prepend(n);
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", nav); else nav();

window.App = { rpc, key, errMsg, NOKEY, cacheGet, cacheSet, pushState, pushEnable, pushDisable, pushDiag };
})();
