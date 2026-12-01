---
id: 20261201-kit-changelog-input-check
title: CHANGELOG 寫入前先驗證 workflow 與完整紀錄，缺 kitVersion 不再寫入
status: ready_for_review
owner: claude
reviewer: coordinator
updated: 2026-12-01
---

# CHANGELOG 寫入前先驗證 workflow 與完整紀錄，缺 kitVersion 不再寫入

來源：`Claude outputs/codex-full-scan-20261201.md` 第 9 項。分支 `fix/kit-changelog-input-check`（自 `main` c425f8b），worktree `composer-refactor-worktrees/changelog-check`。沒有配決議編號。

## 目的

`scripts/kit-changelog.mjs` 把 `workflow.aov.json` 的 `JSON.parse` 結果直接當 `any` 使用，取出 `kitVersion` 組成紀錄。`applyEntry` 只驗證圖變更與 hash，不驗證版本等中繼資料。誤刪 `kitVersion` 但節點與連線有變更時，`add` 會寫入一筆沒有版本的紀錄（文字為 undefined、JSON 省略該欄）。

## 做法

- `scripts/kit-changelog.mjs`
  - 讀入的 workflow 先當 `unknown`，以既有的 `schemas/kit-workflow.schema.json` 與既有依賴 Ajv（draft 2020-12，與 `docs/aov-compare/validate.mjs` 相同用法）驗證，通過後才當明確型別 `Workflow` 使用；不符時結束碼 1 並列出 schema 錯誤。`backfill` 從 git 歷史讀出的每個版本也走同一個檢查。
  - `write` 在寫檔前對全部紀錄執行 `entryProblems`，有問題就不寫入、結束碼 1。
  - 移除 `entryFrom` 參數上的 `any`。
  - 新增環境變數 `KIT_CHANGELOG_KITS_DIR`，讓測試對暫存資料夾執行真正的 CLI，不碰 repo 內的 CHANGELOG。
- `libs/kit-changelog/index.ts`
  - 把 `verifyKit` 內的逐筆檢查抽成 `entryProblems`（CLI 寫入前與 `verifyKit` 讀取時共用），並新增「Kit 版本不可空白」。

沒有新增依賴；沒有新寫驗證器（沿用 schema 與 Ajv）。

## 檔案

- `scripts/kit-changelog.mjs`
- `libs/kit-changelog/index.ts`
- `apps/composer-gui/src/kitChangelog.test.ts`（新增 4 項）

## 驗證（2026-12-01）

| 項目 | 結果 |
|---|---|
| `kitChangelog.test.ts` | 39 項通過（原 35 項） |
| 新測試：以子程序對暫存 kits 資料夾執行 CLI | 有效 workflow 可新增第 2 筆且 `check` 通過；缺 `kitVersion` 的 workflow 結束碼非 0、CHANGELOG 內容不變；缺 `format` 等欄位的檔案結束碼非 0、訊息指出 schema |
| 新測試：`verifyKit` 對沒有 Kit 版本的紀錄 | 回報「Kit 版本不可空白」 |
| 還原兩個原始檔後重跑 | 4 項失敗 |
| 只拿掉 schema 檢查 | 1 項失敗（非 workflow 檔案）；缺 kitVersion 仍由寫入前檢查擋下 |
| 同時拿掉 schema 與寫入前檢查 | 2 項失敗（兩個拒絕寫入的 CLI 測試） |
| `node scripts/kit-changelog.mjs check`（repo 內 13 個 Kit） | 全部一致，現有 workflow 都通過 schema |
| `npm.cmd run typecheck` | 通過 |
| `npm.cmd test` | Vitest 88 檔 1231 通過、1 略過（既有的授權未涵蓋項）；其餘 node 測試段全部通過 |

## 待確認

- `backfill --map` 讀入的對照檔仍只檢查 cause 是否在允許清單，未做完整 schema 驗證（不在本項範圍）。
