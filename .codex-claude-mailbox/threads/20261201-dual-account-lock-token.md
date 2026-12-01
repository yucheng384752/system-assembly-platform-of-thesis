---
id: 20261201-dual-account-lock-token
title: 雙帳號鎖改以本次執行的 token 識別，同帳號的第二個執行也會被擋
status: ready_for_review
owner: claude
reviewer: codex
updated: 2026-12-01
---

# 雙帳號鎖改以本次執行的 token 識別，同帳號的第二個執行也會被擋

來源：`Claude outputs/codex-full-scan-20261201.md` 第 2 項。分支 `fix/dual-account-lock-token`（自 `main` 5ddb6d0），worktree `composer-refactor-worktrees/lock-token`。沒有配決議編號。

## 目的

原本鎖只記帳號（A 或 B）。鎖已存在時只拒絕不同帳號；同帳號再取得會用 `w` 覆寫並成功，釋放與交棒也只核對帳號。對同一分支開兩個從 A 開始的 `run`，兩個代理會同時改同一個工作樹；第一個 A 結束釋放後 B 進來，第二個 A 仍在寫。

## 做法（`tools/dual-account/`）

- `lib/lock.mjs`
  - `acquire` 一律排他建立（`wx`），鎖已存在就失敗，不論持有帳號；鎖內加入 `token`（`randomUUID`），`since` 與 `turns` 從新執行開始算。
  - `transfer(lockDir, branch, token, to)`、`release(lockDir, branch, token)` 改核對 token（第三個參數由帳號改成 token）；token 為空或不符一律拒絕。交棒後 token 保留，因為是同一個執行換帳號繼續。
  - 新增 `unlock(lockDir, branch)`：不核對 token 的人工清除，只給 cli 的 `unlock` 用。
- `lib/runner.mjs`：保存 `acquire` 回傳的 token，交棒與釋放都用它。
- `cli.mjs`：`unlock` 改呼叫 `unlock()`（原本借用 `release` 傳入現任帳號）。
- `docs/dual-account.md`：規則段補一行說明鎖的身分與接續方式。

## 接續

原本「同帳號再跑一次會覆寫鎖」等於隱含的接續。現在接續只有一條明確路徑：人確認上一個執行已停止，`unlock` 清除，再 `run`。這和既有文件「出錯後鎖保留，人確認後 unlock」一致，沒有新增指令。若人誤在執行中 `unlock`，原執行之後的交棒會因 token 不符失敗（不再默默把別人的鎖轉走）。

## 舊鎖檔

舊格式沒有 `token`。新程式遇到舊鎖檔：`acquire` 因檔案已存在而拒絕；`release` 與 `transfer` 因 token 不符而拒絕；`unlock` 可清除。也就是升級時若還有殘留的舊鎖，要先確認後 `unlock`。

## 檔案

- `tools/dual-account/lib/lock.mjs`、`lib/runner.mjs`、`cli.mjs`、`docs/dual-account.md`
- `tools/dual-account/tests/dual-account.test.mjs`
  - 改寫「非持有者不能取得、交棒或釋放」：交棒與釋放改用錯誤 token。
  - 新增「同一個帳號的第二個執行也取不到鎖」。
  - 新增「拿舊 token 的執行（即使同帳號）不能釋放或交棒現任執行的鎖」：第一個 A 的鎖被 unlock 後第二個 A 取得，第一個 A 的 token 釋放、交棒都被拒，鎖內容不變。
  - 新增「交棒後 token 不變，同一個執行可繼續交棒與釋放」。
  - 新增「同一分支同時開兩個從 A 開始的執行，第二個被拒且不呼叫代理」：第一個 `runLoop` 卡在工作中時開第二個，第二個 reject 且沒呼叫代理；第一個正常完成並釋放鎖。

## 驗證（2026-12-01）

| 項目 | 結果 |
|---|---|
| `node --test tools/dual-account/tests/dual-account.test.mjs` | 15 項通過（原 11 項，新增 4 項） |
| `npm.cmd run typecheck` | 通過 |
| `npm.cmd test` | vitest 88 檔 1228 通過、1 略過（既有的身分授權「未涵蓋」）；其後各 node 測試全數通過 |
| 換回 main 的 `lock.mjs` 與 `runner.mjs`、保留測試 | 5 項失敗（上列改寫與新增的鎖測試、兩個 A 並行） |
| 只把 `acquire` 的 `wx` 改回 `w` | 3 項失敗（含兩個 A 並行） |
| 只拿掉 token 比對 | 2 項失敗（含舊 token 釋放） |

沒有啟動真實雙帳號代理，也沒有碰 git common dir 下的真實鎖目錄；測試都在暫存資料夾。

## 沒有處理的事

- `release` 在鎖已不存在時仍靜默返回（與原行為相同）；這代表執行中有人 `unlock` 過，目前沒有報錯。
- `transfer` 是讀、核對、改名寫入三步，不是原子操作；與人工 `unlock` 加另一個 `acquire` 剛好交錯時仍有極小窗口。沒有程序存活檢查（鎖內沒有 pid）。
- 分支名稱到鎖檔名的碰撞（第 11 項）在 `fix/dual-account-lock-path` 處理，該分支疊在本分支上。
- 另有分支 `fix/dual-account-messaging` 也改了 `cli.mjs` 與測試檔（`sync --watch`），區塊不同，合併時留意。

## Codex 掃描

2026-12-01 第 1 輪（`review --base main --scope branch`）：沒有發現。Codex 因唯讀沙箱未跑會寫暫存檔的測試，只做語法檢查與 `git diff --check`，結論是靜態審查。
