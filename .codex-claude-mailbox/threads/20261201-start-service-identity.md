---
id: 20261201-start-service-identity
title: 啟動腳本只沿用屬於目前工作樹的服務
status: ready_for_review
owner: claude
reviewer: coordinator
updated: 2026-12-01
---

# 啟動腳本只沿用屬於目前工作樹的服務

來源：`Claude outputs/codex-full-scan-20261201.md` 第 10 項。分支 `fix/start-service-identity`（自 `main` 4709f44），worktree `composer-refactor-worktrees/start-identity`。沒有配決議編號。

## 目的

`scripts/start.ps1` 判斷「本專案 dev server」只看首頁含 Composer，判斷案例庫只看 `GET /cases` 回 200。兩個工作樹各自執行 start 時，第二個會沿用第一個的 dev server 與案例庫（含另一份資料檔），畫面印出的卻是目前工作樹的分支與提交。案例庫有持久寫入，這個探測不能當成身分證明。

## 做法

- dev server：`vite.config.ts` 加一個只在開發伺服器生效的 middleware，`GET /__composer-instance` 回 `{ workspace }`（設定檔所在的工作樹絕對路徑）。
- 案例庫：`createApiServer(store, instance?)` 在有 instance 時回應 `GET /instance` 為 `{ workspace, db }`；`main.ts` 傳入工作樹（由 `start.mjs` 以 `CASE_STORE_WORKSPACE` 傳入）與實際資料檔路徑。
- `start.ps1`
  - 只有服務回報的工作樹與 `$root` 相同才沿用 dev server；案例庫另須資料檔與本次預期的資料檔（`CASE_STORE_DB` 或 `data/case-store.sqlite3`，相對於工作樹解析）相同。
  - 掃描被占用的埠時，遇到本工作樹的服務就沿用，遇到另一個工作樹的服務會印出它的工作樹（與資料檔）並說明不沿用，然後往後找可用埠；不回報身分的舊版服務或其他程式一律不沿用。
  - 就緒等待也改用身分判斷；「案例庫就緒」訊息改印實際資料檔。
  - 檔案維持 UTF-8 with BOM。
- `README.md`、`services/case-store/README.md` 同步說明。

選這個做法的理由：最小改動、不加依賴；工作樹路徑比亂數 instance ID 好比對（腳本本來就知道自己的路徑），訊息也能直接告訴使用者占用者是哪個工作樹。

## 檔案

- `scripts/start.ps1`
- `vite.config.ts`
- `services/case-store/src/server.ts`、`services/case-store/src/main.ts`、`services/case-store/start.mjs`
- `services/case-store/tests/service.test.ts`（新增 1 項）
- `README.md`、`services/case-store/README.md`

## 驗證（2026-12-01）

| 項目 | 結果 |
|---|---|
| 實測一：工作樹 A（本分支）`start.ps1 -NoBrowser -Port 5173`，`CASE_STORE_DB` 指到暫存檔 a | 案例庫 18788、dev server 5173 就緒；`/__composer-instance` 與 `/instance` 回報 A 的路徑與暫存檔 a |
| 實測二：暫時的第二個工作樹 B（同一提交，detached）`start.ps1 -NoBrowser -Port 5173`，`CASE_STORE_DB` 指到暫存檔 b | 印出「連接埠 5173 上是另一個 Composer（工作樹 A），不沿用」並改用 5174；案例庫印出 18788 屬於 A 與資料檔 a，不沿用，改在 18789 啟動；5174 的 `/case-store-api/instance` 回報 B 與暫存檔 b，5173 的仍是 A 與 a |
| 實測三：在 A 再執行一次 start | 印出「本工作樹的 Composer 已在 5173 執行，直接沿用」，結束碼 0 |
| 收尾 | 只結束本次啟動的兩個 start.ps1 程序樹；5173、5174、18788、18789 皆已釋放；暫時工作樹 B 與暫存資料檔已移除；未碰 `data/case-store.sqlite3` |
| 新測試 `GET /instance` | 通過；拿掉 server.ts 的路由後失敗 |
| Codex 審查第 1 輪 | P2：其他服務回報的 `workspace` 不是合法路徑時 `GetFullPath` 丟例外，會中止啟動。已改為無法解析就視為不相符（已以 `http://localhost/workspace` 確認回傳 False），併入同一個修正提交 |
| `npm.cmd run typecheck` | 通過 |
| `npm.cmd test` | Vitest 88 檔 1230 通過、1 略過（既有的授權未涵蓋項）；案例庫服務 16 項；其餘 node 測試段全部通過 |

## 待確認

- `start.ps1` 本身沒有自動化測試，以上為手動實測。
- 回報內容含本機絕對路徑；服務只綁 127.0.0.1，dev server 經代理也能讀到案例庫的 `/instance`。user 2026-12-02 決定維持現狀，不改成雜湊。
- 掃描從指定的 `-Port` 往後找，不會回頭找比它小的埠上本工作樹的服務。
- 新工作樹的 `package-lock.json` 修改時間比共用 `node_modules` 的安裝紀錄新時，start 會執行 `npm ci`；本次實測前把兩個工作樹 lock 檔的修改時間調早以免改動共用的 node_modules（既有行為，未修改）。
