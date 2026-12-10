# 輸出頁「下載設定交付包」按鈕不被錯誤訊息推動（D239 修正）

- 協調者：composer-refactor-28
- 分支：fix/output-button-stays（worktree `C:\Users\gslab\Desktop\composer-refactor-worktrees\output-button-stays`），提交 1d25b5d
- 起因：production-no-item 瀏覽器量測第 5 項失敗，按鈕每多一行錯誤下移 25.6px（既有問題）。user 2026-12-10 指示開修正分支。

## 改動

參數設定錯誤（新 id `settings-errors`）、site-conflict、workflow-error、待修正流程清單移到按鈕下方。按鈕前只剩客戶代稱輸入框、client-note、client-error、SiteTransfer、manual-status。aria-describedby 補上 settings-errors 與 client-error。

## 派給 account2-c5：瀏覽器量測（2026-12-10）

在上述 worktree 啟動 dev server（`npm.cmd run dev`，用沒被占用的埠，不要動既有容器），用無頭瀏覽器、視窗 1920x911，進「05 輸出」量「下載設定交付包」按鈕的 getBoundingClientRect().top。只用 mock 資料，不讀 `Desktop\侑特資料*`。

| # | 比較 | 預期 |
|---|---|---|
| 1 | 0 則參數設定錯誤 vs 1 則 vs 3 則以上 | top 相同 |
| 2 | 流程無待修正 vs 有 3 項以上待修正 | top 相同 |
| 3 | 無場域衝突 vs 有場域衝突 | top 相同 |
| 4 | 以上全部同時出現 | top 與全無時相同；主要操作區不被擠壓、頁面不出現新的水平捲軸 |
| 5 | 客戶代稱空白 vs 已填 | 只記錄差值（client-error 是既有、本次未處理） |
| 6 | 匯入場域設定前 vs 後 | 只記錄差值（SiteTransfer 是既有、本次未處理） |

另確認：錯誤出現時按鈕的 aria-describedby 指向的元素都存在且有文字。

回報：每項的 top 數值與差值、通過或不通過；第 5、6 項的差值。不要改檔、不要提交；結束後關掉 dev server。
