# 丁丁減脂 PWA

可裝到 Android 主畫面的減脂 app：看板（index.html）、訓練記錄（train.html）、提醒設定（settings.html）。

- 資料在 Supabase 專案 `fitness`，前端只透過 `public.app_rpc(鑰匙, 函式, 參數)` 呼叫白名單函式；鑰匙存在手機 localStorage，不在程式碼裡。
- 推播：pg_cron 每分鐘跑 `private.push_tick()`，到點的 `push_reminders` 交給 Edge Function `push-send`（Web Push / VAPID）送出。
- 原始碼來自 Claude Artifact「丁丁訓練記錄」與「丁丁訓練儀表板」，只把資料連線改成 app_rpc。
