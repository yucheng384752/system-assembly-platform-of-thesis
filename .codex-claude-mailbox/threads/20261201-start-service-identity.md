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

## 後續修正：埠占用檢查改看所有本機位址（2026-12-02，分支 `fix/start-port-check-all-addresses`）

問題：`Test-PortInUse` 只查 `-LocalAddress 127.0.0.1`，綁在 `0.0.0.0`、`::`、`::1` 或其他本機位址的監聽不算占用，腳本會把別的程式正在用的埠當成可用（Composer 埠與案例庫埠都受影響）。

做法：拿掉 `-LocalAddress 127.0.0.1`，改為 `Get-NetTCPConnection -LocalPort $p -State Listen`，IPv4 與 IPv6 任何位址上的監聽都算占用。只改這一個函式，六個呼叫點（Composer 埠掃描、案例庫埠掃描、沿用流程的案例庫埠判斷、兩處看管迴圈）不動。這個做法只讀取系統的監聽清單，不試著綁定，所以不受 Windows 保留埠範圍（`netsh interface ipv4 show excludedportrange protocol=tcp`）影響；反過來說，落在保留範圍內、沒人監聽的埠仍會被判為可用，之後由服務本身綁定失敗來報錯（既有行為，未修改）。

沿用流程：身分判斷（`Test-ComposerServer`、`Test-CaseStore`）仍連 `127.0.0.1`，未改。占用檢查變寬後，只綁在其他位址的程式會讓腳本往後找埠，而不是誤判為可用。

### 函式層級實測

從 `start.ps1` 取出 `Test-PortInUse` 的定義，在同一個 PowerShell 5.1 程序用 `System.Net.Sockets.TcpListener` 在埠 47613 依序開一個暫時監聽（每個不到 1 秒就關閉），比較修正前（main）與修正後：

| 情形 | 系統回報的監聽位址 | 修正前 | 修正後 |
|---|---|---|---|
| 埠空著 | 無 | False | False |
| 綁 0.0.0.0 | 0.0.0.0 | False | True |
| 綁 [::] | :: | False | True |
| 綁 127.0.0.1 | 127.0.0.1 | True | True |
| 綁 [::1] | ::1 | False | True |
| 監聽關閉後 | 無 | False | False |

每次呼叫約 0.2 秒，與修正前相同。

### 啟動腳本實測（修正後）

`CASE_STORE_DB` 指到暫存資料夾的檔案、`CASE_STORE_PORT=47640`，先以暫時監聽占住 `[::]:47620` 與 `0.0.0.0:47640`，再執行 `start.ps1 -Port 47620 -NoBrowser`：

```
[start] 連接埠 47620 已被占用，改用 47621。
[start] 案例庫連接埠 47640 已被占用，改用 47641。
[start] 啟動案例庫服務：127.0.0.1:47641
[start] 案例庫服務就緒（資料檔 <暫存資料夾>\e2e-case-store.sqlite3）。
[start] 啟動 dev server：http://127.0.0.1:47621/
[start] 就緒：http://127.0.0.1:47621/（按 Ctrl+C 停止）
```

接著在同一工作樹再執行 `start.ps1 -Port 47621 -NoBrowser`（沿用流程）：

```
[start] 本工作樹的 Composer 已在 http://127.0.0.1:47621/ 執行，直接沿用。
[start] 本工作樹的案例庫服務已在 127.0.0.1:47641 執行（資料檔 <暫存資料夾>\e2e-case-store.sqlite3），直接沿用。
```

結束碼 0。收尾：結束第一次啟動的程序樹後，47620、47621、47640、47641 都沒有監聽，沒有殘留程序；暫存資料檔與測試腳本已刪除；未碰 `data/case-store.sqlite3`。

### 驗證

`start.ps1` 開頭仍為 EF BB BF；`npm.cmd run typecheck` 通過；`npm.cmd test` 結束碼 0（Vitest 90 檔 1257 通過、1 略過；案例庫 45 與 18）。

### 待確認

- 沒有加自動化測試：`start.ps1` 沒有既有的測試位置，`Test-PortInUse` 也不是可獨立載入的模組；以上為手動實測。
- 沒有做修正前的整支腳本實測，修正前後的對照只在函式層級。
- 啟動腳本實測的測試程式有兩個缺失：等待條件沒有比對到輸出，暫時監聽持有了 40 秒才釋放；而且子程序繼承了監聽的 socket，系統在第一次啟動結束前仍回報這兩個監聽。兩者都只影響測試過程，不影響上面的結果，收尾後已確認全部釋放。
- 看管迴圈的兩處（沿用的案例庫是否還在、沿用流程中 dev server 是否還在）也用同一個函式：服務停止後若同一個埠上還有別的程式綁在其他位址，現在會被當成「還在」。修正前同一個埠上有別的程式綁在 127.0.0.1 時也是如此，只是範圍變寬。

### Codex 審查第 1 輪（P2）：看管不該跟著變寬

問題：上面「待確認」最後一項。全位址檢查套到兩處看管後，沿用的服務停止、但同埠另有程式綁在 `::1` 或其他位址時，看管永遠不判定停止：案例庫不會重啟也沒有警告；沿用流程中 dev server 停止後視窗繼續等待、不清理案例庫。

修正：全位址的 `Test-PortInUse` 只留給選埠（三個呼叫點）；新增 `Test-ServiceListening`（限定 `127.0.0.1`），兩處看管改用它。

為什麼選「限定服務實際綁定的位址」而不是身分檢查：dev server（`vite --host 127.0.0.1`）與案例庫（`HOST = '127.0.0.1'`）都只綁這個位址，查監聽清單是確定的結果，也與 main 原本的看管行為完全相同。身分檢查要發 HTTP 請求（逾時 2 秒），服務忙碌時一次暫時失敗就會被當成停止：dev server 那處會直接結束並停掉案例庫，案例庫那處會在仍被占用的埠上重啟失敗後放棄看管。代價是服務改綁其他位址時這個函式要跟著改，已寫在註解。

實測（`CASE_STORE_DB` 指到暫存檔；暫時監聽是測試程式自己的 `TcpListener`，綁 `[::1]`）：

情境 A，沿用的案例庫停止：先獨立啟動案例庫（47740），再 `start.ps1 -Port 47720 -NoBrowser`（沿用案例庫、啟動 dev server 並看管）。占住 `[::1]:47740` 後結束獨立啟動的案例庫，當時監聽為 `::1:47740 127.0.0.1:47720`。start.ps1 接著輸出：

```
[start] 案例庫服務已停止（127.0.0.1:47740），重新啟動...
[start] 啟動案例庫服務：127.0.0.1:47740
[start] 案例庫服務就緒（資料檔 <暫存資料夾>\a.sqlite3）。
```

重啟完成時 `[::1]:47740` 仍被占用（監聽 `::1:47740 127.0.0.1:47740 127.0.0.1:47720`），暫時監聽共持有 6.3 秒。

情境 B，沿用的 dev server 停止：先獨立啟動 dev server（47721，代理指向 47741），再 `start.ps1 -Port 47721 -NoBrowser`（沿用 dev server、補啟動案例庫並留在前景）。占住 `[::1]:47721` 後結束 dev server，當時監聽為 `::1:47721 127.0.0.1:47741`。start.ps1 在 `[::1]` 仍被占用期間輸出下列訊息並結束，暫時監聽共持有 3.5 秒：

```
[start] http://127.0.0.1:47721/ 的 dev server 已停止。
[start] 停止案例庫服務...
```

正常沿用流程（情境 A 中、案例庫停止前，再執行一次 `start.ps1 -Port 47720 -NoBrowser`），結束碼 0：

```
[start] 本工作樹的 Composer 已在 http://127.0.0.1:47720/ 執行，直接沿用。
[start] 本工作樹的案例庫服務已在 127.0.0.1:47740 執行（資料檔 <暫存資料夾>\a.sqlite3），直接沿用。
```

收尾：兩個情境結束後 47720、47721、47740、47741 都沒有監聽，沒有本次實測留下的程序，暫存檔已刪除，未碰 `data/case-store.sqlite3`。

驗證：`start.ps1` 開頭仍為 EF BB BF；`npm.cmd run typecheck` 通過；`npm.cmd test` 結束碼 0（Vitest 90 檔 1257 通過、1 略過；案例庫 45 與 18）。

待確認：

- 沒有在修正前的提交上重現這兩個情境，對照只靠程式碼判讀。
- 情境 B 沒有取到 start.ps1 的結束碼（測試程式的限制），只確認程序已結束且印出清理訊息。
- 第一次跑這兩個情境時，測試程式的函式取名 `Kill`，被 PowerShell 內建別名（Stop-Process）蓋過，只結束了父程序：情境 B 的 dev server 其實沒停，結果無效，並留下四個 node 程序（兩個 vite、兩個案例庫，都在臨時埠與暫存資料檔上）約兩分鐘。已手動結束並確認埠釋放，改名後重跑，上面是重跑的結果。
- 修正後第一次 `npm.cmd test` 結束碼 1：案例庫 18 項那一段只跑過 7 項（3 檔中 2 檔通過），紀錄檔已被我刪掉，沒有留下失敗訊息；不改任何東西重跑一次全部通過。原因未查明。
