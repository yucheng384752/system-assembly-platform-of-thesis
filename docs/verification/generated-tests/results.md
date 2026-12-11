# 消融驗證的靜態結果（本機，模式 A 與模式 B）

日期：2026-12-10。預期檔 `expect.json` 在跑任何案例之前先提交（fc507fd）。結果檔 `results.json` 由 `run-ablation.mjs` 產生（命令見該檔檔頭）。只跑靜態案例，沒有用測試機、沒有跑 HTTP 案例；HTTP 案例（含 CSV）尚未執行，不在這份結果裡。

變體系統取自 `docs/verification/aov-ablation/run.mjs --only <全部 29 個>` 在 repo 外的工作目錄做出的 `delivery/` 與 `system/`（加 `--only` 時該腳本只印結果，不改寫自己的 `results/`，工作樹乾淨可證）。

## 1. 模式 A：基準計畫跑變體系統（偏差偵測）

做了 27 個變體（v19、v21 沒有系統包，不適用）。

| 指標 | 結果 |
|---|---|
| 真陽性（預期被偵測、全部 mustFail 案例都失敗、沒有允許以外的失敗） | 16：v07 至 v18、v20、v22、v23、v29 |
| 偽陽性（系統逐檔相同的變體卻有失敗案例） | 0 |
| 漏掉（mustFail 案例沒有失敗） | 0 |
| 失敗落在允許清單以外 | 0 |
| 預期零失敗而且確實零失敗 | 11：v01 至 v06、v24 至 v28 |

16 個真陽性各自是哪一類案例抓到：Kit 變體（v07 至 v11）由 `kit-set:exact`（v07、v09 另有該 Kit 的 `kit-set:present` 與分頁、入口、動作鏈案例），表單變體（v12 至 v18）由對應表單的定義案例，v20 由 `forms:set`，v22 由 `forms:set` 與 `form:definition:form-13`，v23 由 `relations:set`，v29 由 `pages:order`。

判讀：偵測力主要來自模式 A；11 個逐檔相同的變體零失敗，表示這批案例在這些變體上沒有誤報。已知盲點（預期檔記載）仍在：加 Kit 的入口沒有集合案例、依賴與資料庫版本沒有案例。v09 少 7 行 Python 依賴只靠 Kit 集合偵測到，這一項沒有因為本次結果而改變。

## 2. 模式 B：變體自己的計畫跑變體系統（一致性）

| 結果 | 變體 |
|---|---|
| 全部靜態案例通過 | 27 個：v01 至 v18、v20、v22 至 v29（不含 v19、v21） |
| 做不出交付包（`deliverable` 為 false） | v19：拒絕的宣告是 form-7 field-24 的最大長度，與預期相符 |
| 不適用 | v21：Composer 先擋下 |

模式 B 的「全過」是一致性，不是系統正確；兩個模式分開讀。

模式 B 列出的未帶入設定（`setting-not-carried`）：

- 基準有 41 筆子功能選擇。
- v26 只少 `recipe.selectedSubfeatures[logs-ops-kit::cleanup-and-download]` 一筆。
- v27 多 `recipe.selectedSubfeatureOptions[...lot-query]` 與 `recipe.uiOverrides[...lot-query]` 兩筆。
- v28 多生產設定的格式、產品與預設格式三筆。
- v24、v25 的 `action-params`：基準 9 筆、v24 9 筆（節點本來就有參數，改的是值，所以筆數不變，只看得到「這個節點有參數」，看不到值改了）、v25 10 筆（這個節點本來沒有參數）。

另外每個計畫都用「依來源雜湊重新列出項目、與計畫的項目清單比對」檢查（`itemListProblems`），27 個可交付的計畫都沒有差異。

## 3. 預期檔的一處不準確（不改檔，記在這裡）

`expect.json` 寫「子功能選擇的未帶入項目，除 v26 外每個變體都和基準相同」。實際上 v07、v08、v09、v11 也不同：這幾個變體改了所選的 Kit，`selectedSubfeatures` 跟著 Kit 增減。這是預期寫錯，不是系統行為出乎意料；每個變體的未帶入項目都與它自己的 Recipe 一致（逐項檢查通過）。`run-ablation.mjs` 的對應檢查因此回報失敗，這個失敗就是在標這一點。另外預期檔把案例 id 的比對寫成「前綴」，實作上以冒號結尾的項目是前綴，其餘是完整 id（否則 `form:definition:form-1` 會誤中 form-10 至 form-15）；結果沒有因此改變。

## 4. 補記（審查後）

- **eff69cb 提交時的測試狀態**：提交前那次 `npm test` 的結束碼是 1，原因是 `services/case-store` 那一組的 vitest worker 異常結束（`Worker exited unexpectedly`），與這次改動無關；事後連跑三次結束碼都是 0（審查者與我各自重跑），判定為偶發。那個提交當時不是在綠燈下提交的。
- **允許清單寫得偏寬**：v07、v09 的 `allowFail` 用 `kit-set:`、`pages:`、`entry-auth:`、`action-chain:` 整類前綴，沒有寫到被拿掉的 Kit 那一層。這次逐條檢視了所有失敗的案例，與被拿掉的 Kit 無關的失敗是 0 件；下次的預期要寫到該 Kit 層級（例如 `entry-auth:` 只列該 Kit 的入口鍵）。預期檔不改。
- **v24、v25 的 action-params 檢查**：原本寫死成永遠通過，違反「測試要能失敗」；已改成真的比對（v25 比基準多 1 筆且是節點 u3，v24 筆數與基準相同且列出節點 q5），並重跑。

## 5. 沒做的事

- HTTP 案例與測試機：第 3 段。
- 「基準系統所有靜態案例通過」沒有做成自動化測試：它需要先用 Python（有 jsonschema）組裝出基準系統，測試環境不一定有；這次另用命令列對基準做了一次：計畫 437 個案例、437/437 個項目有案例、uncovered 53 筆（含 41 筆未帶入的子功能選擇），121 個靜態案例全過，`RESULT incomplete`（316 項 HTTP 未執行）、結束碼 3；這一次不在 `npm test` 裡，也沒有寫進 `results.json`。
- v29 的分頁順序目前在系統只由 `pages:order` 一個案例偵測。

## 6. D261 補做（事後加入，2026-12-10）

公開路徑改由 Kit 契約的 `publicRoutes` 宣告（D261），產生器跟著多出公開路徑的項目。這一節是 D261 新增、事後加入的，不屬於 `expect.json`（fc507fd）的預期；`expect.json` 沒有改。

- **新變體 `d261-public-path-wrong`**：預期另寫在 `expect-d261.json`，在跑這個變體之前先提交（2bd01cf）。做法是複製基準系統，把入口目錄 `publicPaths` 的 `/api/auth/login` 改成 `/api/auth/me`，模擬組裝程式彙整公開路徑時寫錯一條。結果：模式 A 只有 `entry-auth:public:auth.login` 失敗，與預期相符（`results.json` 的 `addedAfterD261`）。這不是盲測：同一種變形已先在產生器的單元測試跑過，這裡是對真實組裝出的基準系統再跑一次。多出的 `/api/auth/me` 本身沒有靜態案例抓得到（只查宣告的路徑在不在），要靠 HTTP 層的對照案例或執行期 `directory.py` 的上限檢查。
- **限制（審查後補記，`expect-d261.json` 已提交不改）**：契約漏宣告公開路由時，產生器與組裝程式同時漏掉，靜態與消融都抓不到；目前只靠 package.test.mjs:193 對兩個組合寫死的下限。
- **原 29 個變體重跑**：模式 A 的真陽性 16、零失敗 11、偽陽性 0、漏掉 0、允許清單以外 0，與第 1 節相同；模式 B 的判定也相同。改變的只有計畫的項目數：基準由 437 變 443（公開路徑靜態 2、HTTP 2、對照 2），只有 HTTP 案例的項目由 316 變 320；可交付變體的項目數為 421 至 454，v19 為 110。
- 工作目錄是重新跑 `docs/verification/aov-ablation/run.mjs --only <全部 29 個>` 做出的（在 repo 以外）。
- 寫入行為（審查後修正）：最初版本把這個變體建在工作目錄的 `d261-public-path-wrong/`，並先遞迴刪除同名目錄，即使不加 `--write` 也會改動工作目錄。已改為建在每次執行新建的暫存目錄（`public-path-variant.mjs`），結束（含丟錯）後只清掉它，工作目錄內既有的東西都不動；`--write` 只控制 `results.json`。改完重跑，結果與 `results.json` 相同。
