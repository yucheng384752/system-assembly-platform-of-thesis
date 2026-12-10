# 整合測試產生器（testgen）

依所選 Kit 與使用者流程文件，產生整合測試計畫（`composer-test-plan` v1，schema 在 `schemas/composer-test-plan.schema.json`），再用靜態執行器對組裝出的系統樹執行。設計與核定紀錄見 `.codex-claude-mailbox/threads/20261210-generated-integration-tests.md`。

## 用法

```
node services/package/testgen/index.mjs generate --flow <workflow.aov.json> --recipe <system.recipe.json> --out <plan.json>
node services/package/testgen/index.mjs run-static --plan <plan.json> --system <assembleSystem 輸出的目錄> [--http-result <http-result.json>]
```

`generate` 讀流程文件（版本 5 至 9）、Recipe、`kits/*/kit.contract.json`、`config/registry/`、`config/actions.json`、`config/kits/pages.json`，不呼叫組裝程式。同樣的輸入產生逐位元相同的計畫。

`run-static` 對系統樹跑計畫中 `layer` 為 `static` 的案例，列出失敗的案例與「沒有案例的可測項目」，結束碼：0 表示全部靜態案例通過、可測項目覆蓋率 >= 95%，且沒有「只有 HTTP 案例而尚未執行」的項目；1 表示未通過；2 表示用法或輸入錯誤；3 表示未完成（RESULT incomplete：靜態案例通過，但仍有 HTTP 項目未執行，不能當作通過；加上 `--http-result` 把 HTTP 執行器 `run-http.py` 的結果檔交給報告後，所有 HTTP 項目都執行且通過才可能出現 0；結果檔有失敗案例為 1，有跳過或沒跑的案例仍是 3，並逐筆列出原因；結果檔必須是這份計畫、這個系統的結果（記計畫檔與系統樹的 sha256，不符就拒絕，結束碼 2；系統樹的校驗碼用 `index.mjs tree-hash --system <目錄>` 算），報告會印出結果檔記的位址、起訖時間與兩個校驗碼。用法見 `services/package/e2e/testgen-http/README.md`）；4 表示做不出交付包（RESULT undeliverable：計畫的 deliverable 為 false，不執行任何案例）。

## 涵蓋什麼

| 類別 | 項目 | 案例 |
|---|---|---|
| kit-set | Recipe 選入的每個 Kit、動作推導出的 Kit、整組集合 | 系統清單含該 Kit；集合與預期相同 |
| pages | 所選 Kit 的每個分頁、整組集合、分頁順序 | `frontend/src/App.tsx` 的分頁；順序 = Recipe 的 `frontendNavigation` 在前，其餘依 Kit 資料夾名稱與 `pages.json` 的順序 |
| entry-auth | 所選 Kit 契約的每個入口 | `permissions/entry_points.json` 的入口、角色、路由與契約相同 |
| entry-auth（公開路徑，D261） | 所選 Kit 契約 `publicRoutes` 的每條路由（靜態一項、HTTP 一項），加每個有公開路由的 Kit 一項對照（HTTP） | 靜態：`permissions/entry_points.json` 的 `publicPaths` 含該路徑。HTTP：送出光禿的請求（不帶 body、不帶任何憑證，包括 token 與 `X-Mod-Webhook-Secret`），預期依方法決定、不寫死路徑：GET 回 200，POST 回 422（缺 body 的驗證在處理函式之前，回 422 表示 token 檢查已放行；webhook 的秘密值檢查在處理函式裡，輪不到）；其他方法不產生案例，項目留著。對照：同一 Kit 入口中一條非公開路由（GET 優先、沒有路徑參數者優先），同樣的光禿請求回 401。兩個 Kit 宣告同一個 capability 時產生器報錯（項目編號會重複） |
| action-chain | 流程用到的動作與它需要的每個 capability 的配對 | 動作 → capability → 唯一的實作 Kit → 入口目錄的路由；契約只「提供」而不是入口的（login 等公開路徑）則驗 Kit 在系統內且系統內的契約提供它 |
| form | 每張表單，加每條宣告規則與行為各一項 | 靜態：系統的表單定義檔與流程文件相同。行為項目（`form:<id>:<欄位>:required`、`:type`、`:minimum`、`:maximum`、`:allowed`、`valid-file`、`item-layer-accept`、`item-layer-mismatch`、`duplicate-key`）只能由 HTTP 案例（合成 CSV）覆蓋；reject 案例的狀態碼與要回報的項目取自 registry 對 `forms.upload` 的 `outcomes` 宣告（D262）：重複的鍵用 key-taken（409，回報資料列號），其餘用 row-invalid（422，回報資料列號與違規欄位鍵）；找不到 `forms.upload` 或缺某個 case 時產生器報錯，不退回內建值 |
| forms:set、relations:set | 系統的表單定義檔與關聯的集合 | 反向檢查：多出一張定義檔或一條連結就失敗 |
| relation | 每條關聯 | 靜態：`form-links.json` 的連結與流程文件相同 |

驗證的是組裝出的入口權限設定，不是 Composer 的授權：Composer 沒有身分機制。後端路由是否存在、公開或任一登入角色等狀態碼性質、表單、關聯，在後續各段（HTTP 案例在第 3 段）。

## 兩個 95% 門檻

1. 可測項目覆蓋率：計畫檔存可測項目清單；分母、分子、比例、沒有案例的項目、是否通過都由 `recompute`（`plan.mjs`）重算。先天測不到的列在 `uncovered`，每項有 `reasonCode` 與理由，不計入分母。
2. 產生器程式碼覆蓋率（行與分支）：`npm.cmd run test:testgen`，用 Node 內建覆蓋率與門檻參數。需要 Node 22.8 以上；`engines` 的 20.x 不支援這個參數。

## 目前的結果與已知邊界

- 項目與案例分兩步：`items.mjs` 從宣告資料逐項列出規格項目，不判斷能不能測；`rules.mjs` 產生案例。推不出案例的項目留在項目清單，報告以「沒有案例的可測項目」列出，`uncovered` 只放不在項目清單內的宣告。
- 基準（15 張表單、無關聯）：項目 443，全部有案例；靜態 123 案例全過，只有 HTTP 案例的項目 320 項（表單行為 316、公開路徑與對照 4）「有案例但尚未執行」，不計入已驗證（報告另列）；不帶 `--http-result` 的 `run-static` 一律是這個狀態。對測試機的執行結果見下面「目前狀態與重現」。D261 之前是 437、121、316。uncovered 53（其中 41 筆是未帶入的子功能選擇）。
- 交付器會拒絕的宣告（最大長度、最早與最晚日期、下限大於上限等，見計畫第 5 節）：交付器對整包作用（D229），只要有一項被拒絕就沒有系統可測：`generate` 輸出「這份流程做不出交付包」警告，計畫的 `deliverable` 為 false，拒絕的宣告列入 `uncovered`（`refused-at-delivery`），不列表單與關聯項目、不產生這兩類案例（其他表單也不產生）。拒絕條件寫在 `refusals.mjs`（先用 `schemas/aov.schema.json` 驗流程，再逐條：保留字、重複的表單代碼與欄位鍵、可選值含空白或重複、與所選 Kit 內附表單同代碼、沒有欄位、型別或層不合法、關聯自連、兩端型別不同、同一對表單兩條關聯、循環、關聯端點不存在或在明細層等），不 import 交付器；測試用一批變形流程對照「產生器拒絕」與「交付器丟錯」。所選 Kit 沒有 station-data-link-kit 時，關聯不被交付，預期關聯檔不存在（D256）。
- 報告把只證明契約副本的案例（capability-provided）標為宣告層：它證明契約複製進了系統，不證明後端真的有這條路由。
- 「公開或任一登入角色」這類狀態碼性質要 HTTP 層才測得到；其中公開路徑與未帶憑證的 401 已由第 3 段的執行器測過，各角色的 403 或通過沒有案例，仍未涵蓋。公開路徑的預期取自所選 Kit 契約的 `publicRoutes`（D261），產生器自己讀契約，不 import `deployment.mjs`；組裝程式另以 D128 的固定集合為上限。因為每個計畫都有公開路徑的 HTTP 項目，不帶 HTTP 結果檔的 `run-static` 對任何真實計畫都是結束碼 3。
- 預設分頁順序規則（Kit 依資料夾名稱排序、Kit 內照 `pages.json`）由產生器在 `kits.mjs` 自己重寫，跟組裝程式的規則要保持一致；一致性由對基準系統的跑測與 configs.json 的 12 組比對保證。
- 流程文件第 9 版的產線、各產線子流程、通過條件與動作參數一律列入 `uncovered`。
- 方法界線：`forms.mjs` 是照同一份規格（D229、D255、D256 與流程文件 schema）獨立重寫的，抓得到組裝程式偏離規格，抓不到「規格本身讀錯」，兩邊讀錯同一處時不會失敗；這是論文要寫明的限制。
- 基準的 CSV 表頭取自 repo 內交付包的欄名（欄位名稱或 `sourceName`）；把案例輸出到 repo 以外時要注意不要帶出非去識別化的欄名。
- 設定欄位：Recipe 的 `selectedSubfeatures`（每個 Kit 的每個子功能）、`selectedSubfeatureOptions`、`uiOverrides`、`productionSettings`（格式、產品、預設格式）組裝程式與交付器都不讀；有宣告的每一項各列一筆 `uncovered`（`setting-not-carried`），不產生案例，避免這些設定被靜默略過。
- 判斷依據：是否有「關聯功能」（station-data-link-kit）與所選 Kit 內附哪些表單，產生器讀的是 Kit 閉包與各 Kit 原始碼目錄；交付器看的是組裝出來的系統檔（`form_link.py`、`app/form_definitions`）。組裝程式把所選 Kit 的檔案整份帶入時兩者一致；不是這樣組出來的系統，兩者可能判斷不同。
- 「表單代碼和所選 Kit 內附的表單相同」這條拒絕，現實中不會碰上（Kit 內附表單的代碼是大寫，流程文件的識別碼只能是小寫），只能用人工注入觸發；論文不把它算成實證。

## 目前狀態與重現（收尾）

| 段 | 內容 | 狀態 |
|---|---|---|
| 0、1 | 計畫 schema、項目與規則兩步產生、靜態執行器 | 完成，已併入 main |
| 2 | 表單定義、關聯、合成 CSV 案例、拒絕條件、設定未帶入 | 完成，已併入 main |
| 3 | HTTP 執行器 `run-http.py`（測試機）、login 預期值、Python 覆蓋率 | 完成：執行器、報告端的結果合併、使用說明、Python 覆蓋率（行與分支各 100%，coverage.py 7.18.0，只在測試用環境）、D262 的上傳失敗宣告；測試機對消融基準系統的執行（只這一個系統、最後一次）：HTTP 案例 320 全過，報告 `RESULT pass`、結束碼 0；之前一次因計畫的 duplicate-key 預期與已決議的設計不一致而 318 通過 2 失敗，見 `docs/verification/generated-tests/thesis-numbers.md` 第 6 節 |
| 4 | 消融驗證的本機靜態部分（模式 A、B）與 S4 分類 | 完成，已併入 main；測試機部分等 user |
| 5 | 文件收尾與論文數字表 | `docs/verification/generated-tests/thesis-numbers.md` |

重現：

```
npm.cmd run test:testgen
PREVIEW_PYTHON=<有 jsonschema 的 Python> node docs/verification/aov-ablation/run.mjs <工作目錄> --only <29 個變體識別碼>
node docs/verification/generated-tests/run-ablation.mjs <工作目錄> [--write]
```

`run-ablation.mjs` 不寫入也不刪除工作目錄內任何東西；D261 的「公開路徑寫錯」變體建在每次執行新建的暫存目錄（`public-path-variant.mjs`），結束後只清掉那個暫存目錄。`--write` 只控制是否改寫 `results.json`。

與基線版（Form System Kit Composer）的差異，論文可以這樣寫：我在基線版副本（`kits/`）沒有找到依所選 Kit 自動產生整合測試的機制（未逐檔查證，協調者會在論文定稿前請 user 確認）；這個產生器只讀宣告資料（流程文件、Recipe、Kit 契約、registry），預期值在 `forms.mjs`、`kits.mjs`、`refusals.mjs` 獨立寫成，不 import 組裝程式與交付器（只共用讀檔與 schema），兩個門檻（項目覆蓋率、產生器程式碼覆蓋率）都在報告裡重算，不信任計畫檔內存的數字。

尚未涵蓋、論文要如實寫明：

- 「有案例」不是「已驗證」：沒有 HTTP 結果檔的報告，HTTP 項目一律未驗證，結束碼 3 就是這個意思。HTTP 層只在消融基準系統、於測試機有效執行三次（318 通過 2 失敗、318 通過 2 失敗、320 通過 0 失敗；前兩次的兩個失敗是計畫的 duplicate-key 預期與已決議的設計不一致，D262 改由 registry 宣告後第三次 320 全過，最後一次是目前的結果）；另有第一輪因執行器讀錯 `upload-scopes` 的回應而作廢；其他變體沒有跑。
- CSV 案例只用上傳路由的 `dry_run`（只檢查模式），只證明「判斷」，不證明「寫入」：真正的提交、寫入的值、明細編號、同時寫入時的 409、操作紀錄都沒有驗證。
- 授權測的是部署後的入口權限設定，不是 Composer 的授權（Composer 沒有身分機制）；「角色只是提示」。
- 公開路徑（login、healthz、webhook）的預期取自契約 `publicRoutes`（D261），靜態層只證明入口目錄把它列為公開；不帶 token 能不能呼叫要 HTTP 層才證明（第 3 段已在測試機對 login、healthz、webhook 各跑一次）。
- 契約漏宣告公開路由時，產生器與組裝程式同時漏掉，靜態與消融都抓不到；目前只靠 package.test.mjs:193 對兩個組合寫死的下限。
- 預期照同一份規格獨立重寫，抓不到「規格本身讀錯」；規格以外的偏離（Python 依賴、資料庫結構版本、Kit 後端檔案內容）沒有案例。
- capability 的後端路由是否存在，靜態層只證明契約副本在系統裡（宣告層）；HTTP 層只對公開路徑與各 Kit 一條對照路由有案例，其餘路由是否存在沒有案例。
- 流程文件第 9 版的產線與動作參數、子功能選項、生產設定只列為 uncovered，不產生案例。
