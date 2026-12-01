---
id: 20261201-dual-account-lock-path
title: 雙帳號鎖檔名改用分支名稱的 hash，不同分支不再共用一把鎖
status: ready_for_review
owner: claude
reviewer: codex
updated: 2026-12-01
---

# 雙帳號鎖檔名改用分支名稱的 hash，不同分支不再共用一把鎖

來源：`Claude outputs/codex-full-scan-20261201.md` 第 11 項。分支 `fix/dual-account-lock-path`，**自 `fix/dual-account-lock-token`（890d203）開出、疊在第 2 項的修正上**（同一個 `lock.mjs`），worktree `composer-refactor-worktrees/lock-path`。合併時須先併 `fix/dual-account-lock-token` 或一起併。沒有配決議編號。

## 目的

鎖檔名是分支名稱把白名單外字元換成底線，映射不唯一：`feature/a` 與 `feature_a` 都是 `feature_a.json`，兩個 worktree 會互相阻擋，搭配第 2 項的問題還可能互相釋放。

## 做法（`tools/dual-account/lib/lock.mjs`）

- 檔名改為 `<可讀前綴，最多 60 字>.<完整分支名稱的 sha256>.json`。前綴只給人看，唯一性靠 hash。
- 新增內部 `findLock`：新檔名的內容 `branch` 必須等於要讀的分支，不符就報錯（不當成自己的鎖）。`readLock`、`release`、`transfer`、`unlock` 都經過它，寫回或刪除的是實際找到的那個檔案。
- `docs/dual-account.md` 補一行說明檔名、核對與舊檔處理。

## 舊鎖檔怎麼處理

舊檔名 `<slug>.json` 只有在新檔名不存在、且內容的 `branch` 正是本分支時才算本分支的鎖（`readLock` 回傳時加上 `legacy: true`，`status` 看得到）：

- 新的 `run`（`acquire`）被拒，訊息指出舊檔路徑，要人確認後 `unlock`。理由：舊鎖多半是出錯停下、等人檢查的，換檔名不應讓它失效。
- `unlock` 刪除該舊檔。
- 升級前就開始、仍在跑的執行（舊檔名、但已有第 2 項的 token），可用自己的 token 交棒與釋放；交棒寫回舊檔，不把 `legacy` 旗標寫進檔案。
- 舊檔內容是其他分支（例如 `feature_a.json` 內容是 `feature/a`，而現在讀的是 `feature_a`）就不理會，這正是要消除的碰撞。
- 舊檔損毀時照舊報「鎖檔損毀」。

## 檔案

- `tools/dual-account/lib/lock.mjs`、`docs/dual-account.md`
- `tools/dual-account/tests/dual-account.test.mjs`
  - 「損毀的鎖檔」改用 `lockPath` 取得檔名（原本寫死 `b.json`）。
  - 新增「分支名稱只差在被替換的字元時，鎖檔不同、互不影響」：`feature/a` 與 `feature_a` 路徑不同，可由不同帳號同時持有，用一邊的 token 釋放不到另一邊。
  - 新增「鎖檔內容的分支與要讀的分支不符就報錯」。
  - 新增「舊檔名的鎖仍會擋住新執行，unlock 可清除；其他分支碰撞過來的舊鎖不理會」，含升級前開始的執行可用 token 交棒與釋放舊檔。

## 驗證（2026-12-01）

| 項目 | 結果 |
|---|---|
| `node --test tools/dual-account/tests/dual-account.test.mjs` | 18 項通過（第 2 項分支 15 項，新增 3 項） |
| `npm.cmd run typecheck` | 通過 |
| `npm.cmd test` | 全部通過（exit 0；vitest 未改動，各 node 測試全數通過） |
| 換回第 2 項分支的 `lock.mjs`、保留測試 | 3 項失敗（上列新增三項） |
| 只把檔名改回 `<slug>.json` | 2 項失敗（含 `feature/a` 與 `feature_a` 碰撞） |
| 只拿掉內容 branch 核對 | 1 項失敗 |
| 只拿掉 `acquire` 的舊鎖檢查 | 1 項失敗 |

沒有啟動真實雙帳號代理，也沒有碰真實鎖目錄。

## 沒有處理的事

- Windows 檔案系統不分大小寫；hash 區分大小寫所以 `Feature/A` 與 `feature/a` 檔名不同，不受影響。
- 舊檔名相容只是過渡；等確認沒有舊鎖殘留後可移除 `legacyLockPath`（需另開分支）。

## Codex 掃描

2026-12-01：第一次送審時 commit 因 `git add` 對被忽略目錄的警告中斷而沒有建立，審查的是空差異，不算數。補 commit 後第 1 輪（`review --base fix/dual-account-lock-token --scope branch`）：沒有發現。Codex 在記憶體檔案系統替身下跑了 9 項鎖測試，未跑完整測試套件，未驗證真實檔案系統的並行行為。
