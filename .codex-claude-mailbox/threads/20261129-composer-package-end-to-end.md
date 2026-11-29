---
id: 20261129-composer-package-end-to-end
title: Composer 畫面產出的交付包原樣安裝並操作一次
status: ready_for_review
owner: claude
reviewer: codex
updated: 2026-11-29
---

# Composer 畫面產出的交付包原樣安裝並操作一次

user 2026-11-29 指示「先做交付包實走一次」。分支 `feat/composer-package-e2e`（自 `main` 420a414），worktree `composer-refactor-worktrees/package-e2e`。D229 的後續項目 4。沒有取決議編號。

## 目的

D229 在測試機上用的交付包是腳本組成的。這次由 Composer 的畫面產出交付包，不修改就安裝到測試機，確認表單自動發布、上傳與畫面都能用。

## 做了什麼

- `services/package/e2e/pages/deploy.sh`：`PT_DELIVERY` 多一種用法。`up <名稱>` 的名稱不是 `configs.json` 的組合時，系統就是交付包自己的：設定檔原樣組裝（不檢查名稱與 Kit），授權的系統名稱取自設定檔；`down <名稱>` 可拆除這種堆疊。名稱只收 a-z、0-9 與連字號。既定組合的行為不變。
- `docs/verification/composer-package-end-to-end/`：`walk.mjs`（在畫面上做出交付包）、`check.sh`（開轉埠、取帳號、檢查與上傳、看畫面，結束時清除）、`look.mjs`（瀏覽器看產出的系統）、`README.md`、結果與截圖。
- `services/package/e2e/pages/README.md`：補上新用法。

## 結果

見 `docs/verification/composer-package-end-to-end/README.md`。摘要：

- 畫面產出的交付包原樣組裝、併入、安裝成功（10 個 Kit，1284 秒）。
- 流程文件 15 張表單全部是系統裡使用中的版本，逐欄差異 0。
- 上傳 126 檔 628 筆（P1 14/14、P2 13/14、P3 99/100），與 D229 相同。
- 瀏覽器裡三張表單的紀錄數 14、260、354；頁面沒有錯誤。
- `deploy.sh` 的錯誤路徑：不存在的組合名稱（沒有 `PT_DELIVERY`）仍拒絕；含斜線的名稱拒絕；`down` 不存在的堆疊回報機器上沒有該資料夾。
- 既定組合加 `PT_DELIVERY` 的路徑（D229 用的那一條）這次沒有重跑，程式上只多了一個分支判斷。

## 沒有驗證的事與看到的事

列在 README 第 4、5 節。需要 user 決定的：

1. Composer 的系統名稱固定是 `my-system`，畫面不能改。
2. 設定檔的 `database.engine` 寫 `sqlite`，產出的系統用 PostgreSQL。

## 2026-11-29 Codex 掃描的修正（1 項 P1、2 項 P2）

| 項目 | 問題 | 修法 | 檢查 |
|---|---|---|---|
| P1 | `check.sh` 的名稱沒有檢查就放進 ssh 指令，遠端的 shell 會再解析一次 | 與 `deploy.sh` 相同的白名單（a-z、0-9、連字號），在建立暫存資料夾與任何 ssh 之前 | 名稱含 `$(id)` 時以結束碼 2 拒絕，沒有連線 |
| P2 | `look.mjs` 在紀錄清單不是 200、或頁面沒有顯示伺服器回覆的筆數時仍記為成功 | 不是 200、沒有筆數、或 10 秒內頁面沒有顯示該筆數，都失敗 | 只做了語法檢查；修正後沒有再對部署的系統執行（部署已拆除）。已記錄的結果裡，三張表單伺服器回覆的筆數與頁面顯示的相同 |
| P2 | `check.sh` 只看上傳腳本的結束碼，而該腳本只在表單定義不符時失敗；上傳全被拒絕也會通過 | 新增 `EXPECT`（預設 P1 14/14/14、P2 13/14/260、P3 99/100/354，即接受檔數、檔數、筆數），與 `results/upload.json` 不符就失敗 | 以這次的 `upload.json` 離線執行：相符時結束碼 0；改一個數字或少列一個資料夾時結束碼 1 並指出資料夾 |

Codex 靜態檢查認為沒有問題的部分：`deploy.sh` 的新分支、`OWN` 與 `RECIPE` 的初值、取自設定檔的值的引號、既定組合的行為、`check.sh` 的清除。
