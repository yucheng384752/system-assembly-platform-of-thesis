---
id: 20261201-s4-compare-completeness
title: S4 比對器拒絕漏跑必要情境的結果，不再判成全部相同
status: ready_for_review
owner: claude
reviewer: coordinator
updated: 2026-12-01
---

# S4 比對器拒絕漏跑必要情境的結果，不再判成全部相同

來源：`Claude outputs/codex-full-scan-20261201.md` 第 3 項。分支 `fix/s4-compare-completeness`（自 `main` 87eb287），worktree `composer-refactor-worktrees/s4-complete`。沒有配決議編號。

## 目的

`tools/thesis-s4` 是論文 S4（行為等價）的證據工具。原本比對器以基準檔內已有的情境為全集，沒有核對凍結情境清單：

- 兩邊都漏跑 T6 重啟後階段（只跑 main 階段時 `partial` 仍是 false），其餘相同時 CLI 結束碼 0。
- 兩份空清單得到 `total=0, same=0`，也滿足成功條件。
- 候選結果的重複情境編號被 Map 蓋掉，只比到最後一筆。

誤判會直接變成「全部相同」的論文結論。

## 做法

- `lib/compare.mjs`
  - `assertCompleteRun(run, label, frozen = SCENARIOS)`：對照凍結情境清單 `lib/scenarios.mjs`，核對每個情境都在（含 `after-restart` 階段）、沒有清單外的編號、編號不重複、對應步驟一致、每筆只有 `observed` 或 `error` 其中之一。問題全部列出後丟錯。
  - `compareRuns` 一開始拒絕任一邊的重複編號（不再被 Map 蓋掉）。
  - `allSame(report)`：至少比了一個情境且全部相同才算成功。
- `compare.mjs`（正式比對入口）：在 `assertSameInputs` 之後對兩份結果呼叫 `assertCompleteRun`，不完整時結束碼 2；成功判定改用 `allSame`。
- 只跑錯（只有 `error`）的情境仍算完整，交給比對判為「執行錯誤」，結束碼 1。

沒有改 `run.mjs`：補跑重複追加會產生重複編號，現在比對時會被拒絕；只跑 main 階段會因缺少 T6 重啟後情境被拒絕。沒有新增依賴。

## 檔案

- `tools/thesis-s4/lib/compare.mjs`
- `tools/thesis-s4/compare.mjs`
- `tools/thesis-s4/tests/thesis-s4.test.mjs`（新增 3 項；既有的凍結基準測試加一行確認凍結基準本身是完整結果）

## 驗證（2026-12-01）

| 項目 | 結果 |
|---|---|
| `node --test tools/thesis-s4/tests/thesis-s4.test.mjs` | 19 項通過（原 16 項） |
| 新測試：以子程序執行 CLI | 完整基準與自己比結束碼 0；兩邊共同缺 `T6-重啟後-計數是否清空`、兩份空清單、比對對象重複一筆，結束碼皆非 0，訊息指出缺少或重複的情境 |
| 移除修正後重跑（拿掉 CLI 的兩個 `assertCompleteRun`、成功判定改回 `same === total`、拿掉 `assertUniqueIds`） | 2 項失敗（CLI 測試、比對器重複編號測試），恢復後 19 項通過 |
| 凍結基準 `docs/thesis-case/s4-baseline-source.json` | 57 個情境，與凍結清單一致，通過完整性檢查 |
| `npm.cmd run typecheck` | 通過 |
| `npm.cmd test` | Vitest 88 檔 1217 通過、1 略過；其餘 node 測試段全部通過 |
| Codex 審查（`review --base main --scope branch`） | 第 1 輪：未發現缺陷 |

## 待確認

- `run.mjs` 只跑 main 階段時 `meta.partial` 仍為 false；比對端已擋下，未改執行端的標記。
