# 輸出頁「下載設定交付包」按鈕不被錯誤訊息推動（D239 修正）

- 協調者：composer-refactor-28
- 分支：fix/output-button-stays（worktree `C:\Users\gslab\Desktop\composer-refactor-worktrees\output-button-stays`），提交 1d25b5d、e407429（審查兩輪，第二輪可併入）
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

## account2-c5 量測結果（2026-12-10，量 1d25b5d；e407429 只移動按鈕下方的提示，不影響按鈕位置）

無頭 chromium 1920x911，mock 資料，按鈕 getBoundingClientRect().top，scrollY 0。

| # | 結果 |
|---|---|
| 1 | 參數設定錯誤 0／4／13 則：731.531，差 0，通過 |
| 2 | 待修正 0／3 項：731.531，差 0，通過 |
| 3 | 無衝突 731.531／有衝突 799.531，+68；差值全來自按鈕上方的「場域設定」區（SiteTransfer 在有場域參照時多出文字），site-conflict 本身在按鈕下方。UI 無法單獨製造衝突，無法隔離。屬既有、本次範圍外 |
| 4 | 全部同時出現：731.531，按鈕寬 174、容器寬 793 不變，無水平捲軸，通過 |
| 5 | 客戶代稱已填 731.531／空白 773.125，+41.594（client-error，既有） |
| 6 | 匯入場域前 731.531／後 841.125，+109.594（SiteTransfer，既有） |

aria-describedby 六個 id 都存在；錯誤出現時有文字的四個都有文字。第 5、6 項與第 3 項的 +68 待 user 決定是否處理。

## 2026-12-11 派給 account2：三處既有位移移到按鈕下方（協調者 composer-refactor-79）

user 2026-12-11 決定：上表第 3、5、6 項三處既有位移要處理，做法「移到按鈕下方」（client-error 與 SiteTransfer 在匯入後或有場域參照時多出的文字，移到「下載設定交付包」按鈕下方，或改為按鈕下方的框內固定高度內容，讓按鈕永不位移）。依 D239：只用抽屜、疊層、框內捲動或下移，不可推動或擠壓主要操作區。

1. 從本機 main 0b1e674 開分支 `fix/output-button-above-shifts`，worktree 放 `C:\Users\gslab\Desktop\composer-refactor-worktrees\output-button-above`（node_modules 用 junction，結束前先解除）。
2. 改動只限 05 輸出頁：客戶代稱錯誤（client-error）與場域設定區（SiteTransfer）在匯入後、有場域參照時多出的文字移到按鈕下方；客戶代稱輸入框與匯入按鈕本身留在原位。aria-describedby 仍要指到存在且有文字的元素。補元件測試：上述三種情況按鈕前的 DOM 結構不變（或錯誤元素在按鈕之後）。
3. 瀏覽器量測（無頭、1920x911、mock 資料，按鈕 getBoundingClientRect().top，scrollY 0）重跑本 thread 上表第 1 至 6 項，第 3、5、6 項預期差 0；第 4 項全部同時出現時按鈕寬、容器寬不變，無水平捲軸。另確認匯入場域後使用者仍看得到結果（文字在畫面內或可捲到）。
4. typecheck 與 npm.cmd test 全過；提交用約定式提交，不含 co-authored、claude、anthropic 字樣；不 merge、不 push；結束關掉 dev server。
5. 回報：提交雜湊、量測表（改前、改後 top 與差值）、測試數字，寫回本 thread 並 SendMessage 通知 composer-refactor-79。

## account2 執行結果（2026-12-11，分支 fix/output-button-above-shifts，從 44262bf 起）

改動：`SiteTransfer` 改為 `useSiteTransfer`，回傳固定高度的 importer（說明、檔案輸入、匯入按鈕，留在按鈕前）與會變高的 result（目前場域、待確認語意、移除場域、匯入錯誤與詳情，放在按鈕下方，容器 id `site-result`）；`client-error` 移到按鈕下方。按鈕前只剩客戶代稱輸入框、client-note、importer、manual-status。aria-describedby 的 id 都仍存在，`site-import-error` 仍被檔案輸入指到。

量測（無頭 chromium 1920x911，mock 資料，按鈕 top，scrollY 0；改前取自上一節）：

| # | 改前 | 改後 | 差值 |
|---|---|---|---|
| 1 參數設定錯誤 0／4／13 則 | 731.531 | 681.938／681.938／681.938 | 0 |
| 2 待修正 0／3 項 | 731.531 | 681.938／681.938 | 0 |
| 3 無衝突／有衝突 | 731.531／799.531（+68） | 681.938／681.938 | 0 |
| 4 全部同時出現 | 731.531，寬 174，容器 793 | 681.938，寬 174，容器 793 不變，scrollWidth 1905 < clientWidth 1920，無水平捲軸 | 0 |
| 5 客戶代稱已填／空白 | 731.531／773.125（+41.594） | 681.938／681.938 | 0 |
| 6 匯入場域前／後 | 731.531／841.125（+109.594） | 681.938／681.938 | 0 |

絕對值比改前少約 49.6px，是 importer 之外的場域狀態一行與 client-error 空段落不再佔位。匯入場域後結果區 top 741.9、bottom 869.1，在 911 高的畫面內，不需捲動即可看到。aria-describedby 六個 id 皆存在，錯誤出現時有文字的都有文字。

測試：新增元件測試（客戶代稱空白、場域載入含三則待確認語意與場域參照、匯入失敗三種情況按鈕前 DOM 不變，結果元素在按鈕之後）；typecheck 通過；`npm.cmd test` 結束碼 0（vitest 96 檔 1423 通過 1 略過，test:testgen 46 與 18 項通過）。dev server 已關閉。

### 審查修正（2026-12-11）

- P2：DESIGN.md 的輸出按鈕段落改成新的放置規則（client-error 與 `#site-result` 在按鈕下方；按鈕前只剩客戶代稱輸入框、說明、場域匯入控制、manual-status，manual-status 文字隨已選 Kit 與手冊狀態變動、本頁操作不會改到它），新量測 top 681.9、六種情況差值 0。
- P3：`#site-result` 離開 fieldset 後失去 `fieldset > * + *` 的 margin-top。量改前（44262bf）與改後的場域結果區各部分間距：改前 p 到清單 16、清單到移除按鈕 24、按鈕到錯誤段落 8；補規則前改後為 16、16、16（按鈕前後間距變了）。補一條只作用於 `#site-result` 的規則（`#site-result > * + * { margin-top: var(--space-sm); }`）後為 16、24、8，與改前相同；六種情況按鈕 top 仍都是 681.938。截圖在 scratchpad，不提交。
- 驗證：typecheck 通過，`npm.cmd test` 結束碼 0（vitest 96 檔 1423 通過 1 略過）；dev server 已關閉。
