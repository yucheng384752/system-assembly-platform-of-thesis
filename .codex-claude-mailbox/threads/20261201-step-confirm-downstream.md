---
id: 20261201-step-confirm-downstream
title: 已確認的步驟變無效時，後面已確認的步驟一併取消
status: ready_for_review
owner: claude
reviewer: codex
updated: 2026-12-01
---

# 已確認的步驟變無效時，後面已確認的步驟一併取消

接續 [已確認步驟在內容變無效後立即取消](20261201-step-confirm-invalidation.md)（掃描第 7 項）。user 決定：流程變無效時，「03 功能選配」也要取消確認。分支 `fix/step-confirm-downstream`（自 `main` c425f8b），worktree `composer-refactor-worktrees/step-downstream`。未配決議編號。

## 兩種做法與選擇

1. 讓 03 的檢查納入流程問題（App.tsx 一行）。流程不合法時 03 的確認按鈕停用。試做後 `siteUi.test.tsx`「既有選項及新輸入超限時顯示限制並阻擋輸出」失敗：該測試在沒有流程時檢查 03 的確認按鈕只受場域限制控制。這個做法會改變「哪些步驟可以確認」，不只是確認標誌，所以放棄。
2. 採用：在 `StepShell.tsx` 中，已確認的步驟一旦出錯，它和它之後所有已確認的步驟都取消；之前的步驟不受影響。錯誤修好後仍是待確認，須重新確認。不改任何步驟的確認條件，也不改 App.tsx。

理由：後面的步驟是在前面的內容上確認的（03 由 01 的流程推導、02 與 04 讀流程、05 含流程檢查），前面的內容被改壞，後面的確認就失去依據。只在「已確認的步驟變無效」時觸發；本來就沒確認的步驟有錯時，不影響之後的確認。

影響範圍：02 節點細項在已確認後變無效，03 至 05 的確認也會取消，不只是 01。

## 測試

- `StepShell.test.tsx`：確認 01 至 03，讓 02 出錯，01 保留、02 與 03 變待確認；錯誤修好後 03 仍待確認。
- `aov.test.tsx`（真實 App）：建立合法流程，確認 01 至 03；回到畫布取消節點與開始的連線，01 與 03 立即變待確認；把連線接回後，01 可再確認，02、03 仍待確認。

變異檢查：還原 `StepShell.tsx`，兩項新測試都失敗。

## 結果（2026-12-01）

- `npm.cmd run typecheck` 通過。
- `npm.cmd test`：88 檔，1229 項通過、1 項略過（既有的「未涵蓋」授權測試）。
- 未做瀏覽器驗證：步驟條樣式與版面沒有改。

## User decision (2026-12-01)

Accepted as is: only a confirmed step that turns invalid clears the confirmations after it. If 01 was never confirmed, 03 can still be confirmed while the flow is invalid; the download check still validates every step's content.
