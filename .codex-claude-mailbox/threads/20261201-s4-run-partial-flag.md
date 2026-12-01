---
id: 20261201-s4-run-partial-flag
title: S4 執行端如實標記部分結果，補跑不重複追加情境
status: ready_for_review
owner: claude
reviewer: coordinator
updated: 2026-12-01
---

# S4 執行端如實標記部分結果，補跑不重複追加情境

來源：`20261201-s4-compare-completeness` 的待確認項（user 已決定修執行端）。分支 `fix/s4-run-partial-flag`（自 `main` be579ee），worktree `composer-refactor-worktrees/s4-run`。沒有配決議編號。

## 目的

`tools/thesis-s4/run.mjs` 只在用 `--only` 時把 `meta.partial` 設為 true：只跑主階段（缺 T6 重啟後情境）的結果檔自稱完整。另外以 `--phase after-restart` 補跑時直接把結果接在 `--previous` 後面，若 `--previous` 已是補跑過的檔案，同一情境會被追加第二筆。比對端（`assertCompleteRun`）已會擋下，但結果檔本身應如實記錄。

## 做法

- `lib/runner.mjs`
  - `buildRunOutput({ runMeta, previous, results, frozen, only })`：組出結果檔；只有情境正好涵蓋凍結清單的每一個情境（含重啟後階段）且沒有用 `--only` 時，`partial` 才是 false。補跑時保留主階段 meta，重新計算 `partial`。
  - `assertMainPhaseOnly(previous, frozen)`：補跑前核對 `--previous` 沒有任何重啟後情境、也沒有 `meta.afterRestart`，否則拒絕。
- `run.mjs`：讀入 `--previous` 後立即呼叫 `assertMainPhaseOnly`（在連線服務之前），結束碼 2；結果檔改由 `buildRunOutput` 產生。
- `compare.mjs`：partial 的錯誤訊息改為「用了 --only，或沒有涵蓋全部階段」。

選「拒絕」而非「取代」：重啟後情境必須在主階段鎖住後 55 秒內執行，舊檔的鎖住時間早已過期，事後重跑的結果不能與舊的主階段結果拼成一份基準；要重來就從主階段重新執行。

## 檔案

- `tools/thesis-s4/lib/runner.mjs`
- `tools/thesis-s4/run.mjs`
- `tools/thesis-s4/compare.mjs`
- `tools/thesis-s4/tests/thesis-s4.test.mjs`（新增 3 項；一行既有註解配合更新）

## 驗證（2026-12-01）

沒有對真實系統執行 S4 情境；測試用凍結基準檔與由凍結情境清單產生的假結果。

| 項目 | 結果 |
|---|---|
| `node --test tools/thesis-s4/tests/thesis-s4.test.mjs` | 22 項通過（原 19 項） |
| 新測試：`buildRunOutput` | 只有主階段為 partial；補跑後合成完整結果為 false 且通過 `assertCompleteRun`；`--only` 或主階段本來就缺情境時仍為 partial |
| 新測試：`assertMainPhaseOnly` | 只有主階段的結果通過；已補跑過的結果被拒並指出 `T6-重啟後-計數是否清空` |
| 新測試：以子程序執行 `run.mjs --phase after-restart --previous <凍結基準>` | 結束碼非 0、訊息指出已含重啟後結果、沒有寫出結果檔（`--base-url` 指向沒有服務的埠） |
| 還原兩個原始檔 | 測試檔載入失敗（缺少匯出） |
| 只還原判斷邏輯（partial 只看 --only、拒絕條件關閉） | 3 項失敗 |
| 只拿掉 run.mjs 的補跑前檢查 | 1 項失敗（CLI 測試） |
| `npm.cmd run typecheck` | 通過 |
| `npm.cmd test` | Vitest 88 檔 1230 通過、1 略過（既有的授權未涵蓋項）；其餘 node 測試段全部通過 |

## 待確認

- 既有凍結基準 `docs/thesis-case/s4-baseline-source.json` 的 `partial` 為 false、含完整 57 個情境，與新規則一致，未改動。
