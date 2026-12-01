# 雙帳號訊息被擋：協調者這一端的資料（2026-11-18）

寫給處理 `fix/dual-account-messaging` 的工作階段。由協調者（工作階段清單上的名稱先前是 composer-refactor-81，現在顯示為「專案下一步方向與任務分派」）提供。這個檔沒有提交，要不要收進分支、改寫或刪除由你決定。

分兩部分：協調者這一端實際觀察到的事，以及一個子代理查官方文件的結果。文件部分我沒有逐項對照原文，請當成線索，動手前自己再讀一次原文。

## 一、協調者這一端的觀察（事實）

- 協調者的設定資料夾是 `~/.claude`，`settings.json` 的 `permissions.defaultMode` 是 `auto`。協調者沒有查過自己的 `crossSessionInbound`。
- account2 的工作階段是 `composer-refactor-dual-wt-5e`，由 `tools/dual-account` 以另一個設定資料夾（`CLAUDE_ACCOUNT_B_DIR`）啟動。協調者的 shell 沒有這個環境變數，讀不到 account2 的設定。
- 2026-11-16 至 11-17，協調者以 SendMessage 發給 `composer-refactor-dual-wt-5e` 的訊息**每一則都被扣住**，至少六則。系統通知的文字是「held by that session… The usual cause is that the two sessions run in different permission modes…A session can also be set to hold every message」。
- 2026-11-17 user 在 account2 的視窗把模式切到 auto 之後，接下來的兩則仍然被扣住。
- 被扣住的訊息沒有任何一則事後送達，也沒有收到「released」的通知。
- 反方向：協調者從未收到 account2 發來的任何跨工作階段訊息。account2 的回覆都是 user 轉貼的。協調者不確定 account2 是否真的發過。
- `ListAgents` 一直看得到 `composer-refactor-dual-wt-5e`（互動式、閒置），所以探索與連線本身沒有問題。協調者的清單裡看不到叫 `dual-comm-01` 的工作階段。
- 對同一個工作階段內的子代理，SendMessage 一直正常。

## 二、官方文件查到的規則（子代理轉述，來源 code.claude.com/docs/en/cross-session-messaging 與 settings-reference）

- 收件端有一個設定 `crossSessionInbound`，值為 `accept`（直接送達）、`hold`（只通知不送達，之後變成 accept 才放行）、`refuse`（丟棄）。在 `/config` 裡叫「Messages from your other sessions」，寫進使用者層設定。
- 這個設定沒有設時，才依每一則訊息、依兩端的權限模式「類別」判斷。類別只有兩種：會略過權限提示的一類，其他模式一類。`default`、`auto`、`acceptEdits`、`dontAsk` 都屬於後者。規則是：收件端屬於「其他」這一類時直接送達；收件端屬於「略過權限提示」這一類時扣住，除非寄件端也是那一類。
- 讀取順序：受管設定、`--settings` 旗標、使用者設定，取第一個有值的。專案或本機設定裡較嚴格的值（`hold`、`refuse`）也會生效。任何一處出現無法辨識的值，會扣住全部訊息。
- 被扣住時，互動式終端機會跳出核准對話框，核准只放行那一則；VS Code 與桌面應用程式不會顯示對話框。對話框預設 5 分鐘後過期並丟棄訊息（`dialogExpiry`）。明確設成 `hold` 而扣住的訊息不會過期。
- 在收件端按 Ctrl+O 可以看到「Waiting to be delivered」的清單。
- 文件沒有提到不同帳號或不同 `CLAUDE_CONFIG_DIR` 會被特別對待。文件只說收件用的管道限同一個作業系統使用者。
- `notify_when_idle` 的通知也受兩端各自的收件設定影響。

## 三、把兩部分放在一起看（推論，未驗證）

1. 依文件的規則，兩端都是 `auto` 時應該直接送達。切到 auto 後仍被扣住，表示 account2 那一端多半不是靠「模式類別」在判斷，而是有一個明確的 `crossSessionInbound` 值（`hold` 或無法辨識的值），可能在 account2 的使用者設定、`dual-wt` 的專案或本機設定，或啟動時的 `--settings`。
2. 另一個可能：account2 是以略過權限提示的方式啟動的，Shift+Tab 切換後的實際類別與畫面顯示不同。這可以從 `tools/dual-account/cli.mjs` 怎麼啟動它來確認。
3. 訊息沒有事後送達，與「對話框 5 分鐘過期就丟棄」相符。

## 四、建議先查的三件事

- 在 account2 的視窗開 `/config`，看「Messages from your other sessions」目前是什麼；這一列若不見了，表示被受管設定或 `--settings` 蓋住。
- 在 account2 的視窗按 Ctrl+O，看有沒有「Waiting to be delivered」。
- 看 `tools/dual-account` 啟動 account2 時帶了哪些旗標與設定檔。

改任何一端的設定都是 user 的決定。協調者不會自己改設定，也沒有動過這個分支的任何既有檔案。

## 五、協調者可以配合的事

要測試雙向收發時，請 user 告訴協調者；協調者可以當對手端，照你指定的內容發訊息、回報收到什麼與系統通知的原文。
