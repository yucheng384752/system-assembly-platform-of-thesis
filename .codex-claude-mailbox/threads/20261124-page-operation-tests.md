# Kit 組合後的頁面操作測試（D219）

日期：2026-11-24
分支：`feature/page-operation-tests`（從 main c76102a 分出），工作樹 `C:\Users\gslab\Desktop\composer-refactor-pagetest-wt`
決議：D219
狀態：五個組合實測完成，a4 組合因 VM 空間不足沒有部署成功。未推送、未併入 main。

## 1. 目的與 user 的決定

- 部署後的檢查（`vertical-slice`、`kit-matrix`）只以 HTTP 呼叫後端，畫面操作全靠人工，而且只做過七個必要 Kit 的組合。
- user 於 2026-11-24 核准：用 Playwright、在 VM 跑、所有組合都做。
- 分工：account2（session `aov-exception-return-steps`）寫部署腳本 `deploy.sh`、`accounts.py`、`configs.json`，並對 `vertical-slice/up.sh`、`make_input.py` 做最小參數化（專案名稱與網段可由環境變數指定，沒設定時行為不變）；協調者寫 Playwright 設定、測試、`run.sh`、`matrix.sh`、`summary.mjs`。

## 2. 內容

- `services/package/e2e/pages/`，說明在該資料夾的 `README.md`。
- Playwright 1.65.1，放在該資料夾自己的 `package.json`，不是產品或 `npm test` 的依賴；用本機 Chrome，不下載瀏覽器。
- 10 個測試檔、40 項。沒有該頁的組合會略過對應的測試。
- 帳號：`pt_admin`（內建 admin 角色，不限範圍）、`pt_line_a`（只有 line-a，不能改表單定義）。密碼在部署時產生，只在 VM 的 `~/pt-<組合>/private/`（0600），執行時取到 repo 外的暫存資料夾，跑完刪除。

## 3. 實測結果（2026-11-24，main c76102a 的程式，VM 192.168.200.63）

| 組合 | Kit 數 | 部署秒數 | 通過 | 預期失敗 | 略過 | 失敗 |
|---|---|---|---|---|---|---|
| base | 7 | 48（映像有快取） | 26 | 2 | 12 | 0 |
| query | 8 | 173 | 28 | 3 | 9 | 0 |
| analytics | 8 | 218 | 28 | 4 | 8 | 0 |
| logs | 8 | 291 | 29 | 2 | 9 | 0 |
| all | 10 | 212 | 33 | 5 | 2 | 0 |
| a4 | 9 | 部署失敗（475 秒後） | 未跑 | | | |

- a4：建置映像時安裝 torch 等套件把 VM 磁碟寫滿（`failed to write compressed diff`），可用空間由約 5G 降到 722M。留下的三個建置容器（共 5.6G）與無標籤映像已清除，可用空間回到 6.3G。`09-analytical-four.spec.mjs` 的兩項因此沒有對實機跑過。
- 每個組合拆除後 VM 上沒有 `pt-` 的容器、資料卷、網路、映像或資料夾。

## 4. 測試抓到的產品問題（以 `test.fail` 標記，共 5 項）

同一個根因：畫面上建立的表單發布後紀錄存在各自的資料表（D209），以下三頁仍讀舊的 `generic_records`。

| 頁面 | 使用者看到的 | 程式位置 |
|---|---|---|
| 檔案上傳（基礎外殼 `UploadPage.tsx`） | 選單列出已發布的表單（D218 延伸），但預覽與匯入對每一張都回「此表單已發布，紀錄請在「上傳資料」頁上傳」 | `/api/forms/{code}/import/preview`、`/commit` |
| 資料查詢 | 剛上傳到已發布表單的批號回「查無資料」 | `routes_query_v2.py` 的 `_records_by_station_for_lot` 只查 `GenericRecord` |
| 資料分析 | 有紀錄的已發布表單顯示 0 筆，沒有錯誤訊息 | `AnalyticsPage.tsx` 讀 `GET /api/forms/{code}/records`，得到 409 後把該表單略過 |

五項都以 `summary.mjs` 核對過，確實在上表所說的那一步失敗。

較小的觀察（沒有寫成測試）：通用表格的欄位定義錯誤區塊與全站提示訊息沒有 `role`；資料流管理的站別選單列出只有草稿的表單；資料流頁對已發布表單的連結回拒絕訊息（契約第 11 節第 3 點的既定行為）。

user 於 2026-11-24 決定：檔案上傳頁搬進 Kit 並能寫入已發布表單，上傳時自動識別表單也做在 Kit 內；修的順序為檔案上傳、資料查詢、資料分析。這些另開分支，各取決議編號，不在本分支。

## 5. 部署腳本的修正（協調者）

- `down` 在暫存資料夾不存在時失敗、記錄檔名取到動作名稱：已修。
- 拆除後仍留下無標籤映像（依名稱刪除碰不到）：`up` 時記下 VM 上既有的映像，`down` 只刪這之後新出現的無標籤映像。base 之後各輪沒有再留下。
- 已知缺口：建置失敗時（a4）留下的建置容器 `down` 不會清，這次以手動清除。

## 6. 沒有驗證

- a4 組合整個沒有跑。需要更大的 VM 磁碟，或把 a4 的映像建在別處再載入。
- 執行分析（製造數據分析）、內附 P2 表單的明細畫面、英文文字（分頁名稱以外）、窄螢幕、Chrome 以外的瀏覽器。
- 授權只驗到兩個合成帳號的範圍。
- 分頁順序沒有斷言（組裝時決定，之後要改成可設定）。
