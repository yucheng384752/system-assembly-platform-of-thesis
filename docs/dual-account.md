# 雙帳號輪流工作（tools/dual-account）

目的：同一個專案由兩個 Claude 帳號輪流做。A 的用量用完，自動交給 B 接手；兩邊的 session 可互相發現並派工。決議 D206。

## 設定

兩個帳號各用自己的設定資料夾（`CLAUDE_CONFIG_DIR`）。路徑只放環境變數，不進 repo：

- `CLAUDE_ACCOUNT_B_DIR`：account2 的設定資料夾（必填）。
- `CLAUDE_ACCOUNT_A_DIR`：預設 `~/.claude`。
- `CLAUDE_LIMIT_PATTERN`：覆寫「用量上限」的判斷樣式（正規表示式）。
- `CLAUDE_BIN`：預設 `claude`。

## 指令

| 指令 | 作用 |
| --- | --- |
| `node tools/dual-account/cli.mjs sync` | 只列計畫：把還活著的 session 登記檔鏡像到對方資料夾 |
| `node tools/dual-account/cli.mjs sync --apply` | 實際寫入對方的 `sessions/` |
| `node tools/dual-account/cli.mjs sync --watch [秒]` | 持續同步（預設 60 秒一輪，等同 `--apply`）；只在有 session 新增、結束或衝突時印一行，單輪失敗會印出並在下一輪重試。兩個帳號互相傳訊期間請在一個終端機開著它 |
| `node tools/dual-account/cli.mjs status` | 看本分支目前由哪個帳號持有 |
| `node tools/dual-account/cli.mjs unlock` | 出錯後鎖會保留，人確認過後清除本分支的鎖 |
| `node tools/dual-account/cli.mjs run --thread <thread 檔> --task <文字或 @檔案> [--start A\|B] [--max-switches 4] [--no-sync] [-- claude 額外參數]` | 用 `claude -p` 跑任務，到上限自動交棒；啟動前先自動 `sync --apply` 一次，`--no-sync` 可略過 |

## 規則

- 嚴格輪流：同一分支同一時間只有持有者能寫；鎖放在 git common dir 的 `dual-account/`，不進版控。不同分支（worktree）各有各的鎖，可並行。
- 鎖的身分是「本次執行」而不是帳號：`run` 開始時以排他建立取得鎖，鎖內含唯一 token；交棒與釋放都要核對 token。同一分支已有鎖時，不論持有帳號是誰，新的 `run` 都會被拒（同帳號開兩個 `run` 也一樣）。要接續出錯停下的執行，先確認它已停止，用 `unlock` 清除後再重跑。
- 鎖檔名是「分支名稱的可讀前綴 + 完整分支名稱的 sha256」，所以 `feature/a` 與 `feature_a` 各有一把鎖；讀鎖時會核對內容的 `branch`，不符就報錯。升級前的舊檔名（只有前綴，`feature_a.json`）若內容正是本分支，仍視為本分支的鎖：新的 `run` 會被拒，`status` 顯示 `legacy: true`，確認後用 `unlock` 清除；內容是其他分支的舊檔不理會。
- 交接寫進既有 mailbox thread 的新段落（Handoff），含原因、分支、工作樹、不可做的事、交出方最後訊息、`git status --short`。thread 不存在會報錯，不自動建立。
- 鏡像只動自己建立的檔案（記在對方 `sessions/.mirrored-from-<A|B>.json`）；同名但非本工具建立的檔案不覆蓋。`.key` 檔不讀內容，只複製位元組。
- 未知錯誤（非用量上限）不自動換人，鎖保留給人檢查；兩個帳號都立刻碰到上限則停止。「立刻」指本輪不到 60 秒。

## 跨帳號傳訊的限制（2026-11-18 排查）

- 鏡像是快照。只在執行 `sync --apply` 或 `run` 時更新；之後才開的 session（包括把對話移到背景工作後產生的新 session）對方看不到。2026-11-12 之後沒有再同步，account2 在 2026-11-16 把對話移到背景工作，新 session 只登記在 account2 的資料夾，account1 的 `ListAgents` 列不出它。改用 `sync --watch`。
- 對話移到背景工作後，原本的互動視窗（舊名稱）仍在登記檔裡，但它的對話已移交。送給舊名稱的訊息會被該視窗扣住（Claude Code 的跨工作階段送達通知：held，NOT delivered）。2026-11-16 起送給 account2 舊視窗的 6 則訊息全部被扣住，之前全部送達。要送給接手工作的新 session 名稱，不是舊視窗。已查兩個帳號的使用者設定、`~/Desktop/.claude` 與兩個工作樹的專案設定，都沒有 `crossSessionInbound`；account2 的使用者設定沒有 `defaultMode`。所以「設成一律扣住」不是原因；舊視窗為何扣住而非送達，Claude Code 沒有說明，只能確定與對話移交的時間點完全吻合。
- 扣住訊息是 Claude Code 的設計：收件方權限模式與寄件方不同時，終端機會請收件方的使用者核准；桌面應用程式與非互動的工作階段無法詢問，訊息會過期。本工具不繞過這個機制。兩邊要能直接收訊息，權限模式須一致，或由收件方的使用者核准。
- 都不可行時，退回「寫成檔案、請 user 在對方視窗貼一句」。

## 尚未驗證

- 用量上限的實際訊息文字沒有在本機觸發過，預設樣式是推測；第一次真的碰到上限時要確認，必要時用 `CLAUDE_LIMIT_PATTERN` 修正。判斷不出時會當成一般錯誤停止，不會誤換人。
- 2026-11-12 已實跑 `sync --apply`（A 的 12 個登記檔鏡像到 B，並修正回音問題）。`run --start B` 第一次因 account2 登入過期失敗（判為一般錯誤、未換人、保留鎖，符合設計），重新登入後第二次成功完成唯讀任務並釋放鎖。尚未驗證：用量上限的實際訊息文字、交棒（A 到 B）的真實流程。
- 2026-11-12 已驗證跨帳號 SendMessage：account2 開互動 session 後執行 `sync --apply`，A 側 `ListAgents` 看得到它，送訊息後收到回覆。反方向（account2 側呼叫 A）未測，但 A 的登記檔已鏡像到 E 槽，預期可通。
- `claude -p` 的 stream-json 事件格式（`result`、`assistant`）依 CLI 說明與既有慣例撰寫，單元測試用假事件。
- 互動中的 session 不會自動交棒；互動模式仍靠 `SendMessage` 手動派工（記憶 feedback-handoff-to-account2-agent）。

- 2026-11-12 交棒實測：A 用包裝程式（`CLAUDE_BIN` 指向 `.mjs`）模擬上限訊息，B 用真的 `claude`。結果：Handoff 寫進 thread、鎖由 A 轉 B、B 讀了 Handoff 並正確回報誰交給誰、原因與 A 的進度、鎖釋放。這證明流程可行，但上限訊息文字仍是模擬的，不能代表真實上限。
