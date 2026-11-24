# 檔案上傳頁搬進 Kit 並能寫入已發布的表單（D220）

日期：2026-11-24
分支：`feature/upload-page-in-kit`（從 main ac00bae 分出），工作樹 `C:\Users\gslab\Desktop\composer-refactor-uploadkit-wt`
決議：D220
狀態：實作完成，base 與 all 兩個組合在 VM 實測通過。未推送、未併入 main。

## 1. 起因與 user 的決定

- 頁面操作測試（D219）發現：檔案上傳頁的選單列出已發布的表單，預覽與匯入卻走 `import/preview`、`import/commit`。這兩條路由只讀寫 `generic_records`，對已發布的表單一律回 409「此表單已發布」。畫面上建立的表單都發布到自己的表（D209），所以在新系統上這一頁什麼都傳不進去。
- user 於 2026-11-24 決定（原話）：「上傳表單要做在kit內，順序按照建議」，並確認：「指檔案上傳頁本身搬進 kit，上傳時自動識別表單要做在kit內」。順序：檔案上傳、資料查詢、資料分析，之後分頁順序可調與上傳自動識別表單。本 thread 只做第一項；自動識別表單是另一個分支。

## 2. 做了什麼

### 頁面的位置

- `services/frontend/base/src/pages/UploadPage.tsx`、`UploadPageForms.ts`、`src/styles/upload-import.css` 搬到 `kits/upload-validation-kit/src/frontend/src/` 之下同名位置（以 `git mv` 搬，保留歷史）。基礎外殼的 `pages/` 只剩登入頁。
- `services/package/frontend.mjs` 拿掉 `UPLOAD_ONLY` 例外清單：頁面現在是 Kit 的檔案，沒選這個 Kit 就不會被組進去，與其他 Kit 的頁面相同。
- 頁面文字仍在基礎外殼的語系檔（`uploadImport.*`）。其他 Kit 的頁面文字也都在那裡，組裝沒有合併各 Kit 語系檔的機制；這次不新增。

### 已發布的表單怎麼寫入

- 後端：`POST /api/forms/{code}/upload` 多一個表單欄位 `dry_run`。對已發布的表單，照上傳的每一步判斷，最後復原而不提交，也不留操作紀錄；回應與上傳相同。對紀錄仍在 `generic_records` 的表單帶 `dry_run` 回 422，不寫入。
- 頁面：清單的 `published_version` 不為 `null` 的表單，預覽送 `dry_run=true`，匯入送同一條路由；其餘表單照舊走 `import/preview`、`import/commit`。帳號可寫入不只一個資料範圍時先問「資料範圍」，沒選之前「預覽檢查」不能按。
- 預覽通過：顯示列數與會寫入的紀錄筆數、因表單修改而只保存不讀入的欄（`stored_only`），以及「匯入 N 筆」。預覽不通過：顯示列號與原因，沒有匯入按鈕。

### 為什麼這樣做

- 不新增第二個寫入入口，也不另寫一套預覽用的判斷：預覽與匯入是同一段程式，對同一份檔案不會給出不同的答案。另寫預覽邏輯的話，欄名、必填、型別、限制、鍵、資料範圍、明細分組都要再實作一次，之後每次改上傳都要記得改兩處。
- 預覽不保留鍵。預覽通過之後、匯入之前別人寫入相同的鍵時，匯入照原有規則整份拒絕並說明（D216），頁面顯示同一種拒絕畫面。

## 3. 與原先測試的衝突（已依契約處理）

`03-upload.spec.mjs` 原本寫的是「預覽算出正確與錯誤的列，匯入只寫正確的列」與「重複的列略過」。這是舊資料表那條路徑的規則，與已發布表單的規則衝突：D209 決定 7 與 D216 規定一份檔案整份寫入，有任何一列不能寫就一筆都不寫，不略過、不覆蓋。

處理：以契約為準，測試改寫為整份寫入的行為。沒有在已發布的表單上做「只匯入正確的列」。若 user 要這個功能，等於修改決定 7，需要另外決定。

## 4. 測試

| 檢查 | 內容 | 結果 |
|---|---|---|
| `services/package/tests/*.test.mjs` | 組裝與頁面規則；新增：基礎外殼只剩登入頁、上傳頁在 Kit 內、已發布表單走上傳路由並在預覽時帶 `dry_run`、`writesWhole`、`refusedRows`、頁面用到的每個文字鍵在兩個語系都存在 | 120 通過 |
| `services/dbtests`（VM 上的 PostgreSQL 16.6） | 新增 2 項：`dry_run` 的回應與正式上傳完全相同（通過與兩種拒絕），不寫入、不留操作紀錄、不占用鍵；舊資料表的表單帶 `dry_run` 回 422 且不寫入 | 161 通過（原 159） |
| `kits/generic-forms-kit/tests`、`kits/upload-validation-kit/tests`（Python） | 既有測試 | 52 通過 |
| `kits/generic-forms-kit/tests/*.test.mjs` | 既有測試 | 22 通過 |
| `manualFiles.test.ts`、`manual.test.ts` | 手冊的來源檔存在 | 14 通過 |
| `npm.cmd run typecheck` | | 通過 |
| 頁面操作測試，base 組合（VM 實機） | `03-upload` 三項改寫；其餘不變 | 27 通過、0 預期失敗、12 略過（原 25 通過、2 預期失敗） |
| 頁面操作測試，all 組合（VM 實機） | 同上 | 34 通過、3 預期失敗、2 略過（原 32 通過、5 預期失敗） |

`03-upload` 的三項：選單列出已發布的表單、不列只有草稿的；預覽通過時說明會寫入幾筆且沒有寫入（紀錄仍是 0 筆），沒選資料範圍不能預覽，確認後寫入所選的資料範圍並逐欄核對；含一列鍵已存在與一列型別錯誤的檔案在預覽就整份拒絕，列號與原因逐字核對，沒有匯入按鈕，紀錄筆數不變。

## 5. 結果與沒有驗證的

all 組合剩下的 3 項預期失敗是資料查詢 1 項與資料分析 2 項，是接下來兩個分支要修的；略過的 2 項是製造數據分析頁（這個組合沒有該 Kit）。上傳頁的預期失敗在兩個組合都已消失，沒有其他測試因這次修改而失敗。拆除後 VM 上沒有留下 `pt-` 的容器、資料夾或無標籤映像。

沒有驗證的：

- 舊資料表那條路徑（`import/preview`、`import/commit`）在瀏覽器裡沒有操作過。頁面測試建立的表單都是已發布的，沒有紀錄仍在 `generic_records` 的表單可選。程式上這條路徑的請求與畫面沒有改，只是改由 `published_version` 決定走哪一條。
- 有明細的表單（P2 這類）在這一頁的預覽與匯入沒有在瀏覽器裡操作過；`dry_run` 與上傳共用程式，資料庫測試只對沒有明細的表單驗證了 `dry_run`。
- 大檔案沒有測。已發布的表單在這一頁沒有背景匯入（舊路徑超過門檻會排入背景），整份檔案在一個請求內判斷與寫入。
- a4 組合照 user 指示沒有跑。
- 英文介面的新文字只檢查了鍵存在，沒有在畫面上看過。

## 6. 文件

- `docs/form-table-data-contract.md` 新增第 15 節；第 14 節提到頁面位置的一句改為新位置。
- `docs/decision-log.md` 新增 D220。
- `manuals/kits/upload-validation-kit/c4b2b7b-ui.1/user.md`、`mis.md`：來源檔路徑、兩種表單的規則、資料範圍、驗收步驟、路由。
- `services/package/e2e/pages/README.md`：`03-upload` 一列。
