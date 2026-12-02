---
id: 20261202-start-always-starts-case-store
title: 啟動腳本連案例庫一起啟動（沿用既有 Composer 時也補啟動）
status: ready_for_review
owner: claude
reviewer: coordinator
updated: 2026-12-02
---

# 啟動腳本連案例庫一起啟動

來源：user 2026-12-02「改善啟動腳本，連案例庫也一起啟動」。分支 `fix/start-always-starts-case-store`（自 `main` 03a9ac4），worktree `composer-refactor-worktrees/start-case-store`。沒有配決議編號。

## 目的

`start.cmd` 平常會先啟動案例庫再啟動 dev server，但有三種「Composer 起來了、案例庫沒起來」的情況：

1. 本工作樹的 dev server 已在執行時，腳本只印提醒就結束，不啟動案例庫。
2. 上述檢查用的是「目前環境變數的 `CASE_STORE_PORT`（預設 18788）」，不是那個 dev server 實際代理的埠。dev server 當初若因 18788 被占用而改用 18789，之後再執行 start 會檢查錯的埠。
3. 腳本在前景期間只等 dev server，案例庫程序中途結束沒有任何處理，畫面只會顯示服務未啟動。

## 做法

- `vite.config.ts`：案例庫埠改成單一常數，代理目標與 `/__composer-instance` 的回報（新增 `caseStorePort`）共用同一個值。
- `scripts/start.ps1`
  - 啟動並等待就緒抽成 `Start-CaseStore`（失敗時說明原因並回傳 `$null`），全新啟動、補啟動、重新啟動三處共用。
  - 沿用既有 Composer 時：向 `/__composer-instance` 讀它代理的埠（舊版 dev server 沒回報時退回環境變數或預設值並說明）；該埠上已有本工作樹同資料檔的案例庫就照舊結束（結束碼 0）；沒有任何程式監聽就補啟動；被其他程式或另一份案例庫占用就以結束碼 1 說明原因與兩種處理方式。
  - 補啟動後腳本留在前景負責案例庫的生命週期：Ctrl+C 或關閉視窗只停案例庫，不動原本的 dev server；dev server 停止時腳本結束並停掉案例庫。選前景而不是背景脫離的理由：與全新啟動一致（視窗關了服務就停），不會留下沒人管的 node 程序。
  - 前景等待改為每 2 秒檢查一次（`Wait-WhileRunning`）：案例庫停止（自己啟動的程序結束，或沿用的服務不再監聽）就在同一個埠重新啟動；重新啟動失敗時以黃字說明並停止看管，Composer 繼續執行。
  - 案例庫埠因占用而往後改用時印出訊息（原本沒有說）。
  - Node 低於 22.13 的訊息補上「不啟動、請升級 Node 後重新執行」，沿用既有 Composer 的路徑也會顯示。`-NoCaseStore` 維持略過。
  - 檔案維持 UTF-8 with BOM（已確認開頭為 EF BB BF）。
- `README.md`、`docs/usage-flow-composer-aov-manage.md` 同步說明。

## 檔案

- `scripts/start.ps1`
- `vite.config.ts`
- `apps/composer-gui/src/viteConfig.test.ts`（新增 1 項）
- `README.md`、`docs/usage-flow-composer-aov-manage.md`

## 實測（2026-12-02，Windows PowerShell 5.1、Node 24.15.0）

共同條件：`-Port 5391 -NoBrowser`、`CASE_STORE_PORT=18891`、`CASE_STORE_DB` 指到暫存資料夾的檔案。

| 情境 | 步驟 | 結果 |
|---|---|---|
| a 全新啟動 | 執行 start | 案例庫 18891、dev server 5391 就緒；`/__composer-instance` 回 `caseStorePort: 18891`；經代理 `/case-store-api/instance` 回報本工作樹與暫存資料檔 |
| a2 執行中案例庫結束 | 在 a 執行期間結束案例庫的 node 程序 | 約 2 秒後印出「案例庫服務已停止，重新啟動」，同一個埠就緒，代理讀得到 |
| b 沿用 Composer 補啟動 | 只結束 a 的兩個 PowerShell 程序留下 dev server，再結束案例庫（代理回 500），然後執行 start | 印出沿用 Composer、「18891 上沒有案例庫服務，補上啟動」、就緒，腳本留在前景；代理 `/case-store-api/instance` 讀得到 |
| b2 環境變數與代理埠不一致 | 停止 b；以 `CASE_STORE_PORT=18895` 執行 start | 案例庫啟動在 dev server 回報的 18891，不是 18895；代理讀得到 |
| b3 案例庫已在執行 | b2 執行期間再執行一次 start | 印出兩者皆沿用，結束碼 0 |
| b4 補啟動後的看管 | b2 執行期間結束案例庫程序 | 自動在 18891 重新啟動，代理讀得到 |
| c1 沿用加 `-NoCaseStore` | Composer 在執行時以 `-NoCaseStore` 執行 | 印出略過，結束碼 0，沒有啟動案例庫 |
| c2 全新加 `-NoCaseStore` | 全部停止後以 `-NoCaseStore` 執行 | 只有 5391 在監聽，18891 沒有 |
| d 代理埠被占用 | Composer 在執行、18891 由一個臨時 node 監聽程式占住，執行 start | 印出失敗原因與兩種處理方式，結束碼 1 |
| e dev server 停止 | 補啟動後結束 dev server | 腳本印出 dev server 已停止、停止案例庫，結束碼 0，18891 釋放 |
| 收尾 | 只結束本次啟動的程序 | 5391、18891、18895 皆無監聽；沒有殘留的相關程序；暫存資料夾已刪除；未碰 `data/case-store.sqlite3`、未碰 18788 |

實測中的失誤（已處理）：第一次執行時包裝腳本沒有把 `-Port 5391` 傳進去，start 用了預設 5173。當時 5173 有另一個程式監聽在 `0.0.0.0`（PID 75560），腳本的占用檢查只看 127.0.0.1 所以沒發現，本次的 dev server 綁上了 `127.0.0.1:5173`，約 40 秒後由我結束整個程序樹；原本的 PID 75560 沒有被結束，事後仍在監聽。這段期間連 `127.0.0.1:5173` 的請求可能被導到本工作樹的 dev server。另外這次啟動讓共用的 `node_modules/.vite` 相依快取重新最佳化了一次（只是快取）。案例庫當時啟動在 18891 與暫存資料檔，沒有碰 18788。

## 自動化測試

| 項目 | 結果 |
|---|---|
| 新測試 `viteConfig.test.ts`：回報的埠與代理目標一致（自訂值與預設值） | 通過；把回報值改成固定 18788 後失敗（expected 18788 to be 18891），已還原 |
| `npm.cmd run typecheck` | 通過 |
| `npm.cmd test` | 結束碼 0。Vitest 89 檔 1238 通過、1 略過（既有的授權未涵蓋項）；libs/case-store 45 項；services/case-store 16 項；node 測試段 14、22、19、23、53、29 項全部通過、0 略過 |

完整測試是在註解改為中文之前跑的；之後只改了 `vite.config.ts` 的註解文字，並重跑新測試與 typecheck 通過。

## 未涵蓋

- `start.ps1` 本身沒有自動化測試，以上為手動實測。
- Node 低於 22.13 的路徑沒有實測（開發機是 24.15.0），只確認程式碼分支與訊息。
- 舊版 dev server（不回報 `caseStorePort`）的退回路徑沒有實測。
- 「重新啟動失敗後停止看管」與「60 秒未就緒」兩個分支沒有實測。
- 真正的 Ctrl+C 沒有實測，以結束程序樹代替；`finally` 的停止訊息只在情境 e 看到。
- 占用檢查（`Test-PortInUse`）只看綁在 127.0.0.1 的監聽，綁在 `0.0.0.0` 的程式不會被當成占用（既有行為，上面的失誤就是這樣發生的）。這次沒有改，建議另開一項處理。
- 補啟動的案例庫由第二個視窗負責；之後若關掉第二個視窗，原本 dev server 的視窗（若是這版腳本啟動的）會在 2 秒內發現並自己重新啟動案例庫；若 dev server 是舊版腳本或手動啟動的，就不會有人補。
- 沒有做瀏覽器畫面驗證，只以 HTTP 經代理讀 `/case-store-api/instance` 確認。
