# Composer 接上分頁順序（D225）

日期：2026-11-25
分支：`feature/tab-order-composer`（從 main 3de833f 分出），工作樹 `C:\Users\gslab\Desktop\composer-refactor-tabgui-wt`
決議：D225（接續 D224，見 `20261125-tab-order.md`）
狀態：完成，未推送。

## 1. 起因

D224 只做了組裝端：分頁順序要直接編輯 Recipe 檔才用得到，Composer 匯入時還會把 `frontendNavigation` 丟掉。user 於 2026-11-25 決定接上，並採用「頁面清單搬到 `config/` 讓兩邊共用」。

## 2. 做了什麼

| 項目 | 內容 |
|---|---|
| 頁面清單 | `services/package/frontend.mjs` 的 `KIT_PAGES` 內容搬到 `config/kits/pages.json`。組裝程式仍匯出 `KIT_PAGES`（改為讀這個檔），Kit 檢查（D223）的訊息改指這個檔 |
| 規則只有一份 | 排序與拒絕的規則搬到 `libs/ui-runtime/navigation.ts`（`orderPages`、`navigationOf`、`assemblyOrder`）。這個檔不匯入任何東西；`frontend.mjs` 載入時以 esbuild 的 `transformSync` 轉譯它來用。esbuild 原本就是組裝端的依賴（`assemble-system.mjs` 經 `forms.mjs` 匯入它），repo 沒有新增依賴；差別是 `forms.mjs` 用到時才打包，這裡是模組載入時就轉譯（頂層 await），所以單獨匯入 `frontend.mjs` 也需要 esbuild，而且它不能以 `require` 載入 |
| Recipe 匯入匯出 | `libs/ui-runtime/types.ts` 的 `Recipe` 加上 `frontendNavigation`；`recipe.ts` 匯入時保留並以 `orderPages` 檢查，匯出時只帶仍被選用的功能的分頁。`Catalog` 多一個 `pages`（選填） |
| 畫面 | `apps/composer-gui/src/TabOrder.tsx`，放在輸出步驟「選配摘要」欄最後。名稱取自產出系統的語系檔（`services/frontend/base/src/locales/zh-TW/common.json` 的 `tabs`），不另抄一份 |

### 取捨

- **匯入時拒絕而不是略過**：清單指到不是所選功能的頁面、Kit 不符、名稱鍵不符或重複時，整份匯入被拒絕、原設定保留。與組裝端一致；若在這裡略過，使用者會以為順序已套用。基線版的 Recipe 帶有基線的分頁清單，本來就會因為含有已廢除的 Kit 而無法匯入，這次沒有改變這件事。
- **沒有調整時不寫清單**：匯出的檔案與以前相同。調整一次之後寫入完整順序，不依賴「沒列的排在後面」。
- **未調整時的顯示順序**：組裝依 Kit 資料夾名稱排序，不依 Recipe 所列順序。Composer 用 `assemblyOrder` 排出同樣的順序；`tabOrderAssembly.test.mjs` 以組裝程式自己的結果核對兩邊相同。
- **功能被取消選用後**：它的分頁項目留在工作階段裡但不顯示、不匯出；重新選用會回到原位置。
- **`visibleWhen`**：沒有作用，匯入時不保留並顯示提示。

## 3. 沒有做的

- 不能隱藏分頁或改名稱。
- 功能選配步驟的預覽仍不呈現產出系統的分頁。
- 安裝後直接調整順序沒有提供。
- 頁面操作測試（VM）沒有重跑：組裝的輸出沒有改變（同一條規則、同一份清單），由組裝端的測試涵蓋。

## 4. 另外發現（不在這個分支修）

輸出步驟在桌面寬度（64rem 以上、高度 40rem 以上）下，前兩欄被壓成約 50px 高：`style.css` 把輸出頁設成兩欄，第三欄「檔案內容」（D114 恢復）換到第二列並占去全部高度。main 上就是這樣（以 main 的開發伺服器量測確認）。修正在另一個分支 `fix/output-columns-layout`（一行 CSS，改為三欄）。本分支的瀏覽器實測是在套用同一行 CSS 的情況下做的。

## 5. 測試與結果

| 檢查 | 結果 |
|---|---|
| `apps/composer-gui/src/tabOrder.test.tsx`（新增 5 項） | 通過。每個頁面都有名稱且屬於可選的功能；預設順序、移動後寫入完整清單、焦點與狀態文字、恢復預設；後加的功能排最後、取消選用的不匯出；匯入保留清單、四種不能照寫的清單被拒絕；在整個 App 裡離開步驟再回來仍保留、匯入檔案後換成檔案的順序 |
| `apps/composer-gui/src/tabOrderAssembly.test.mjs`（新增 1 項） | 通過。Composer 的預設順序等於組裝程式的結果；組裝程式讀到的清單等於 `config/kits/pages.json` |
| `apps/composer-gui/src/output.test.tsx`（既有一項加三行） | 通過。在輸出步驟移動分頁後，下載的系統設定檔與設定交付包內的檔案都帶這個順序 |
| `services/package/tests/` 的 frontend、kit-check、analytical-four-frontend | 73 通過（規則搬家後組裝端的行為不變） |
| `npm.cmd run typecheck` | 通過 |
| `npm.cmd test`（整個 repo） | 通過：主測試 84 個檔 1146 通過、1 略過（既有的） |
| 瀏覽器（本機開發伺服器，Chrome） | 輸出步驟出現「分頁順序」；按「下移：編輯原因管理」後順序改變、狀態文字出現、焦點留在同一顆按鈕、按鈕高 44px、主控台沒有錯誤 |

沒有驗證的：以 Composer 下載的設定檔實際組裝並部署到 VM（組裝端對這個欄位的處理已由 D224 在 VM 驗證過，這次沒有改變組裝的輸出）。

## 6. Codex 審查（2026-11-25）與處理

Codex 唯讀審查提交 875bc86，四項發現，都已處理。

| # | 發現 | 處理 |
|---|---|---|
| 1 | 取消某功能後移動其他分頁，會把被取消功能的項目從清單刪掉；重新選用時它排到最後，不是原位置（與第 2 節的說法不符，Codex 已重現） | `TabOrder.tsx` 的 `withVisibleOrder`：移動時只改畫面上那些項目的相對順序，沒選用的功能的項目留在原來的位置 |
| 2 | 「後加的功能排最後」那項測試一開始就把該功能放進清單，沒有測到 | 測試改為同一個元件依序操作：先排序、再加選功能（排最後）、移到最前、取消選用（不顯示、不匯出）、移動別的分頁、重新選用（回到最前）。另加一項只列部分分頁的清單 |
| 3 | `Catalog.pages` 是選填，但 Recipe 有清單時沒有它就會被說成「分頁不存在」 | 沒有頁面清單而 Recipe 有分頁順序時，明講「功能目錄沒有頁面清單，無法檢查」；沒有分頁順序的 Recipe 不受影響。沒有改成必填：既有測試與呼叫端有多處自建目錄，全部要跟著改 |
| 4 | 移動後匯入另一份設定檔，狀態文字仍是上一次移動的訊息 | 訊息記下它描述的順序，順序被外部換掉（匯入、選配改變）就不再顯示 |

Codex 另外指出、已採納的：`navigation.ts` 不能有匯入這件事只寫在註解裡，加一項測試直接檢查並說明原因；第 2 節對 `forms.mjs` 的類比不精確，已改寫。

Codex 指出、沒有改的：
- 單獨匯入 `frontend.mjs` 現在需要 esbuild，而且不能以 `require` 載入（頂層 await）。repo 內沒有這樣的呼叫端；Node 20.19 沒有實跑。
- `orderPages` 在畫面繪製時丟錯會讓輸出頁壞掉。匯入先驗證過，沒有找到正常操作能造成這種狀態的路徑。

修正後：`tabOrder.test.tsx` 6 項、`tabOrderAssembly.test.mjs` 2 項通過；整個 repo 的結果見提交訊息。
