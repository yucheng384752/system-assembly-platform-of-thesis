---
id: 20261201-step-confirm-invalidation
title: 已確認的步驟在內容變成無效後立即取消「已確認」
status: ready_for_review
owner: claude
reviewer: codex
updated: 2026-12-01
---

# 已確認的步驟在內容變成無效後立即取消「已確認」

來源：`Claude outputs/codex-full-scan-20261201.md` 第 7 項。分支 `fix/step-confirm-invalidation`（自 `main` 47b31a6），worktree `composer-refactor-worktrees/step-confirm`。未配決議編號。

## 目的

步驟條的「已確認」只會增加。先確認流程、再刪掉必要連線，頁尾已顯示錯誤，步驟條仍標示已確認。

## 修改

- `StepShell.tsx`：每次繪製時對五個步驟呼叫 `stepError`；有錯誤的步驟立即不算已確認（同一次繪製就生效），並從確認紀錄中移除。錯誤修好後仍是「待確認」，必須再按一次確認。

## 下游步驟的取捨

只取消「本身有錯誤」的步驟，不額外連帶取消下游。理由（讀 `App.tsx` 的 `stepError`）：

- 依賴流程內容的下游步驟，其檢查本身就讀流程：02 節點細項（`nodeDetailsError(details, graph)`）、04 參數設定（`productionBindings(..., graph)`）、05 輸出（含 `workflowProblems`）。流程壞掉時 05 輸出一定同時失效，02、04 在其內容受影響時也會失效。
- 03 功能選配的檢查只看場域衝突；流程變無效時它仍維持已確認。若要連帶取消，需要定義「哪個步驟依賴哪個步驟」的規則，屬於行為取捨，這次不做，留待決定。

這是最小改動：沒有改 `StepShell` 的介面，也沒有改呼叫者。

## 測試（`StepShell.test.tsx`）

新增「確認後變無效」：確認 01 後讓其錯誤變為非空，步驟條立即變回「待確認」；錯誤修好後仍為「待確認」，頁尾不顯示「已確認本步驟」。

變異檢查：還原 `StepShell.tsx`，新測試失敗。

## 結果（2026-12-01）

- `npm.cmd run typecheck` 通過。
- `npm.cmd test`：88 檔，1218 項通過、1 項略過（既有的「未涵蓋」授權測試）。
- 未做瀏覽器驗證：步驟條的樣式與版面沒有改，只改哪些步驟顯示已確認。
