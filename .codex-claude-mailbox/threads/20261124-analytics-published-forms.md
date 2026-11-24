# 資料分析讀得到已發布表單的紀錄（D222）

日期：2026-11-24
分支：`fix/analytics-published-forms`（從 `fix/query-published-forms` 分出，含 D220、D221），工作樹 `C:\Users\gslab\Desktop\composer-refactor-analyticsfix-wt`
決議：D222
狀態：實作完成，all 組合在 VM 實測通過，等 Codex 掃描。未推送、未併入 main。

## 1. 起因

頁面操作測試（D219）發現：資料分析頁以 `GET /api/forms/{code}/records` 讀紀錄，這條路由對已發布的表單回 409；頁面把讀取失敗的表單當成沒有紀錄，顯示 0 筆而不報錯。動手後另外發現兩件同根因的事：趨勢（`GET /api/analytics/trend`）只數 `generic_records`，已發布的表單永遠是空的；頁面把空白的值算成 0，會拉低平均。這是 user 排定順序中的第三項。

## 2. 做了什麼

### 頁面（`kits/analytics-kit/src/frontend/src/pages/`）

- 已發布的表單（清單的 `published_version` 不為 `null`）改讀 `GET /api/form-records/{表單 id}`，取最新的 200 筆；值以紀錄清單的欄名呈現，停用的欄位不列。
- 這類表單只統計定義為整數或數值的欄位（批號即使全是數字也不是數量）。
- 空白的值不算數字，舊表單一併修正。
- 讀不到紀錄的表單不再顯示成 0 筆：頁面上方列出是哪幾張與原因，卡片顯示「讀不到紀錄」。
- 表單的總筆數超過載入的 200 筆時，卡片上寫明。
- 不需要畫面的規則抽到 `analyticsForms.ts`，可以單獨測試。

### 後端

- 共同資料入口（`kits/platform-core-kit/src/backend/app/form_data/entry.py`）新增 `count_by_day`：呼叫者看得到的紀錄依建立日（UTC）計數，起訖日都包含。
- 趨勢路由對已發布的表單改用它；無法判斷資料範圍時回 403。
- 對已發布的表單指定 `field`（數值欄位的總和與平均）回 422：那段計算讀舊表，回空的結果會是一張錯的圖。畫面不使用這個參數。

### 取捨

- 摘要仍是「載入的 200 筆」而不是全量。全量統計需要在共同資料入口加彙總（總和、最小、最大），這次沒有做；頁面與手冊寫明了範圍。
- 趨勢的數值欄位彙總沒有做，以 422 明確拒絕。

## 3. 測試

| 檢查 | 內容 |
|---|---|
| `kits/analytics-kit/tests/analytics-forms.test.mjs`（新檔，6 項，已加入 `npm test`） | 已發布的判斷、欄名對應與停用欄位、只統計數值欄位、空白不算 0、舊表單的統計、頁面不再把讀取失敗當成空表單 |
| `services/dbtests/test_analytics_published.py`（新檔，4 項，需以含分析 Kit 的系統組裝） | 趨勢只數呼叫者資料範圍內的紀錄（甲 2、乙 1、管理者 3）；日期區間兩端都包含、區間外不算、別的單位為空；指定數值欄位回 422；沒發布過的表單照舊 |
| `services/package/e2e/pages/specs/07-analytics.spec.mjs` | 拿掉兩處預期失敗的標記；摘要只有 `qty` 一列且數值逐格核對；趨勢圖有畫出來；頁面沒有任何被拒絕的請求 |

原本的頁面測試預期摘要格子是「40」「20」，頁面實際顯示兩位小數（`40.00`）。那項測試先前在更早的步驟就中止，這個預期從沒被執行過；這次依頁面實際格式改正。

## 4. 結果與沒有驗證的

| 檢查 | 結果 |
|---|---|
| 頁面規則測試（node） | 6 通過 |
| 五個相關 Kit 的 Python 測試 | 306 通過 |
| 頁面操作測試，all 組合（VM 實機，41 項） | 39 通過、0 預期失敗、2 略過（製造數據分析頁）、0 失敗（D220 之前是 32 通過、5 預期失敗） |
| 資料庫測試（VM 上單獨執行） | 整批 172 項中 171 通過，失敗的 1 項屬於資料查詢分支的測試（前提錯誤，已改，見該分支 thread 第 7 節）；本分支新增的 4 項在整批與之後的重跑中都通過 |

`07-analytics` 的兩項預期失敗已消失；頁面操作測試目前沒有任何預期失敗。query、analytics、logs 三個組合這次沒有單獨跑（all 組合涵蓋它們的頁面）。

沒有驗證的：

- 超過 200 筆時卡片上的說明沒有在瀏覽器裡看過。
- 讀不到紀錄的提示沒有在瀏覽器裡觸發過；只以原始碼比對確認頁面不再靜默略過。
- 舊資料表的表單在這一頁的行為沒有在瀏覽器裡操作過（測試環境沒有這種表單）；空白不算 0 的修正會改變它們的平均，由單元測試驗證。
- 這個分支還沒有請 Codex 掃描。

## 5. 文件

- `docs/form-table-data-contract.md` 第 17 節、`docs/decision-log.md` D222。
- `manuals/kits/analytics-kit/c4b2b7b-ui.1/user.md`、`mis.md`。
- `services/dbtests/README.md`、`services/package/e2e/pages/README.md`（目前沒有預期失敗的測試）。
