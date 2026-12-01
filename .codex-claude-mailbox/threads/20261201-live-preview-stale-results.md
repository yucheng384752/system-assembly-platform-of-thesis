---
id: 20261201-live-preview-stale-results
title: 真實預覽切換資料後，結果只配給它所屬的表單或檔案
status: ready_for_review
owner: claude
reviewer: codex
updated: 2026-12-01
---

# 真實預覽切換資料後，結果只配給它所屬的表單或檔案

來源：`Claude outputs/codex-full-scan-20261201.md` 第 6 項。分支 `fix/live-preview-stale-results`（自 `main` 87eb287），worktree `composer-refactor-worktrees/live-stale`。沒有配決議編號。

## 目的

- 表單資料列：從表單 A 切到 B，B 還沒回應時，畫面已選 B、表格仍是 A。
- 上傳檢查：上傳 A 期間改選 B，A 完成後畫面同時顯示「已選擇：B」與 A 的檢查結果。

## 做法

- `LiveGenericForms.tsx`：資料列與錯誤一起存成 `{ code, page?, error? }`，只有 `code` 等於目前選擇才顯示；尚未回應時以 `role="status"` 顯示「正在讀取資料列…」。原本的 `current` 旗標保留，仍負責丟掉晚到的舊回應。
- `LiveUpload.tsx`：沿用 `LiveTrace` 已有的「只有最新請求能寫畫面」規則（`latest` ref）。改選檔案、開始新上傳、元件卸載都算較新的請求；舊請求的結果、處理狀態、錯誤與 busy 都不寫回。改選檔案時同時把 busy 設回 false，否則舊請求不再能解除 busy，按鈕會一直停用。

### 為什麼不用「上傳中停用檔案選擇器」

檔案選擇器是包著隱藏 input 的 label（`.file-button`），現有的停用樣式 `.file-input:disabled + .file-button` 套不上這個結構；停用 input 而 label 外觀不變，會變成看起來可按卻沒反應，要另加 CSS 才符合 DESIGN.md。忽略過期結果不改畫面與樣式，且與 `LiveTrace` 同一套規則，改動較小。

代價：上傳 A 期間改選 B 再按上傳，A 的請求仍會在預覽資料庫建立一筆檢查工作（本來就只寫預覽資料庫，測試用），只是不顯示。

## 檔案

- `apps/composer-gui/src/live/LiveGenericForms.tsx`
- `apps/composer-gui/src/live/LiveUpload.tsx`
- `apps/composer-gui/src/previewBackend.test.tsx`：新增 5 項，回應順序由可控 Promise 決定，不對真實資料庫發請求。

## 驗證（2026-12-01）

| 項目 | 結果 |
|---|---|
| `npm.cmd run typecheck` | 通過 |
| `npm.cmd test` | 88 檔，1222 通過、1 略過（略過的與 main 相同） |
| 還原兩個元件、保留測試 | 3 項失敗：切表單時仍顯示舊資料列、改選檔案後舊上傳結果寫回、較晚回應的舊上傳覆蓋新結果 |

「較舊的表單較晚回應時保留新表單」一項在修改前也通過（原本的 `current` 旗標已處理），保留作為回歸防護。

## 沒有驗證的事

- 沒有開瀏覽器實測；真實預覽需要預覽後端，本次只用元件測試控制回應順序。

## 2026-12-01 Codex 掃描

| 輪 | 發現 | 修法 | 測試 |
|---|---|---|---|
| 1 | [P2] 收起表單再打開同一張時，`rows.code` 仍相同，第二次讀取完成前會直接顯示上一次的資料列，也沒有讀取提示 | 每次選擇改變（含收起）都先清空結果 | 新增「收起後重開同一表單、延遲第二次回應」一項；拿掉清空那一行時這項失敗 |
| 2 | 無 | | |
