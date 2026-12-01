---
id: 20261201-preview-write-queue
title: 預覽 Recipe 的寫入佇列改為整頁共用，不隨步驟卸載而重建
status: ready_for_review
owner: claude
reviewer: codex
updated: 2026-12-01
---

# 預覽 Recipe 的寫入佇列改為整頁共用，不隨步驟卸載而重建

來源：`Claude outputs/codex-full-scan-20261201.md` 第 4 項。分支 `fix/preview-write-queue`（自 `main` 8b18219），worktree `composer-refactor-worktrees/preview-queue`。未配決議編號。

## 目的

`usePreviewBackend` 的寫入佇列放在 hook 的 ref 裡。離開功能選配步驟時元件卸載，已送出的 PUT 不會撤銷；回來時建立新佇列，新的 PUT 可能先到後端，舊的晚到把後端改回舊選配，畫面卻顯示新選配已套用。

## 修改

- `previewBackend.ts`：佇列（是否有寫入中、等待中的最新一份）移到模組層級，以 `WeakMap<Fetcher, ...>` 每個 fetcher 一份，整頁共用。舊畫面卸載後，它的 PUT 完成時仍會接著送出等待中的那一份。
- 畫面狀態改由訂閱取得：每個掛載中的畫面登記一個回呼，寫入結束且沒有下一份要送時通知；畫面只採用「正是自己想要的那份」的結果，卸載時取消登記。
- 原本「等待中的那份已不是畫面想要的就略過」的省略沒有保留：佇列跨畫面後無法由單一畫面判斷。結果最多多送一次舊的，但順序仍保證最新的最後送出，畫面也不會把舊結果當成套用成功。

## 未涵蓋

- 多分頁（或多個瀏覽器）同時寫入：後端以最後收到的內容取代全域 Recipe，沒有工作階段或版本檢查（`services/preview/app/preview_gate.py`）。這需要改後端契約，不在本次範圍。
- 若某次 PUT 永遠不回應，整頁的預覽寫入會一直排在它後面（修改前只影響當時掛載的畫面）。`applyRecipe` 目前沒有逾時，這次沒有加。

## 測試（`previewBackend.test.tsx`）

新增「卸載後重掛載」：第一個畫面送出 a 後卸載，第二個畫面要 b；a 未完成前 b 不送出；a 完成後才送 b，且此時第二個畫面仍是未套用；b 完成後才顯示已套用，後端最終為 b，同時最多一個寫入。

變異檢查：還原 `previewBackend.ts`，新測試失敗（a 未完成時 b 已送出）。

## 結果（2026-12-01）

- `npm.cmd run typecheck` 通過。
- `npm.cmd test`：88 檔，1220 項通過、1 項略過（既有的「未涵蓋」授權測試）。
- 未對真實預覽後端重現網路時序；未做瀏覽器驗證（沒有改畫面）。

## Codex 審查（2026-12-01）

第一次送審因 Codex 額度用完失敗；額度重置後補跑 1 輪，無發現（Codex 端只做讀碼與型別檢查，測試在其唯讀環境無法執行；本機全套測試結果見上）。

## User decision (2026-12-01)

No timeout on the PUT. If the preview backend never answers, the page's preview stays stuck until the page is reloaded; this was accepted as the trade-off against a stale PUT overwriting a newer Recipe. Merged into main at 3ac2572.
