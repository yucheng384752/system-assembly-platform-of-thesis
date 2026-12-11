# 論文可以引用的數字（測試產生器，D260）

每個數字都附來源檔案與指令。數字在提交 80f462f 之後量得（模式 A、B 與門檻）；S4 的數字來自既有報告。標「手工」的是人讀報告做的分類，不是指令算出來的。

共同前提：

- 變體系統：`PREVIEW_PYTHON=<有 jsonschema 的 Python> node docs/verification/aov-ablation/run.mjs <工作目錄> --only <29 個變體識別碼，逗號分隔>`；加 `--only` 時該腳本只印結果，不改寫 `docs/verification/aov-ablation/results/`。下文記作「`<work>`」。
- 本機靜態部分，沒有用測試機，HTTP 案例都還沒執行。
- 所有指令在 `generated-integration-tests` 分支（併入 main 後在 main）的 repo 根目錄執行。

## 1. 兩個 95% 門檻現況

### 門檻 (a)：可測項目覆蓋率（基準系統）

| 數字 | 值 | 來源與指令 |
|---|---|---|
| 可測項目（分母） | 437 | `node services/package/testgen/index.mjs generate --flow <work>/baseline/delivery/aov/workflow.aov.json --recipe <work>/baseline/delivery/config/system.recipe.json --out <plan.json>`，印出 `items covered 437/437`；`<plan.json>` 的 `coverage.items` 長度 |
| 有案例的項目（分子） | 437（100%） | 同上；`run-static` 重算，不讀檔內存的比值 |
| 項目的層 | 靜態 121、HTTP 316 | `<plan.json>` 的 `coverage.items[].layer` 計數 |
| 項目的類別 | 表單 332、動作鏈 52、入口 32、Kit 集合 11、分頁 9、關聯 1 | `<plan.json>` 的 `coverage.items[].category` 計數 |
| 靜態案例結果 | 121 通過、0 失敗 | `node services/package/testgen/index.mjs run-static --plan <plan.json> --system <work>/baseline/system` |
| 已驗證 | 只有靜態 121 項；316 個 HTTP 項目「有案例、尚未執行」 | 同上，輸出 `pending an HTTP run ... 316` 與 `RESULT incomplete`（結束碼 3） |
| 列為 uncovered | 53：未帶入設定 41、動作參數 9、UI 與授權效果 1、發行流程 1、來源有 Kit 沒有 1 | `<plan.json>` 的 `uncovered[].reasonCode` 計數 |

解讀要點：「有案例」不等於「已驗證」。分子是核定的定義（有案例的項目）；316 個 HTTP 項目要第 3 段在測試機跑過才算驗證，現在只能說「預期已寫下」。

### 門檻 (b)：產生器程式碼覆蓋率

| 數字 | 值 | 來源與指令 |
|---|---|---|
| 測試數 | 35 項通過、0 失敗 | `npm.cmd run test:testgen`（即 `node --test --experimental-test-coverage --test-coverage-include=services/package/testgen/** --test-coverage-lines=95 --test-coverage-branches=95 services/package/tests/testgen.test.mjs`） |
| 行覆蓋率 | 100.00% | 同上，`all files` 列 |
| 分支覆蓋率 | 96.29% | 同上 |
| 函式覆蓋率 | 99.25% | 同上（沒有門檻，只記錄） |
| 門檻強制方式 | 低於 95% 行或分支時 node 結束碼非 0，`npm test` 失敗 | `package.json` 的 `test:testgen` 與 `test` 鏈 |
| 範圍 | `services/package/testgen/*.mjs` 共 1015 行（含註解） | `wc -l services/package/testgen/*.mjs` |
| 沒涵蓋的 | `run-http.py`（第 3 段，尚未寫）；Python 覆蓋率要 coverage.py，是新依賴，等 user 核准 | 計畫第 9.1 節 |

## 2. 消融驗證（29 個變體，本機靜態）

預期檔：`docs/verification/generated-tests/expect.json`（提交 fc507fd，之後沒改）。結果：`docs/verification/generated-tests/results.json`、`results.md`。指令：`node docs/verification/generated-tests/run-ablation.mjs <work> [--write]`。

### 模式 A：基準計畫跑變體系統（偏差偵測）

| 數字 | 值 | 來源 |
|---|---|---|
| 做了的變體 | 27（v19、v21 沒有系統包） | `results.json` 的 `modeA.variantsRun` |
| 真陽性 | 16（v07 至 v18、v20、v22、v23、v29） | `modeA.truePositive` |
| 預期零失敗且確實零失敗 | 11（v01 至 v06、v24 至 v28） | `modeA.identicalAndPassing` |
| 偽陽性 | 0 | `modeA.falsePositive` |
| 漏掉 | 0 | `modeA.missed` |
| 失敗落在允許清單以外 | 0 | `modeA.outsideAllow` |
| 失敗的案例數（每個變體） | v07 13、v09 25、v08 3、v22 2，其餘有差異的變體各 1，逐檔相同的 0 | `rows[].modeA.failed` |

誠實限制：v07、v09 的允許清單用整類前綴，寫得偏寬（逐條檢視後與被拿掉 Kit 無關的失敗是 0 件）；已知盲點見 `expect.json` 的 `modeA.knownBlindSpots`（加 Kit 的入口沒有集合案例；依賴、資料庫版本、Kit 後端檔案內容沒有案例）。

### 模式 B：變體自己的計畫跑變體系統（一致性）

| 數字 | 值 | 來源 |
|---|---|---|
| 靜態全過 | 27 | `modeB.passing` |
| 做不出交付包 | 1（v19：最大長度被拒） | `modeB.other`、`rows[v19].modeB.refusals` |
| 不適用 | 1（v21：Composer 先擋下） | `modeB.other` |
| 計畫的項目數 | 基準與 v01 至 v06、v12 至 v14、v24 至 v29 為 437；其餘可交付的變體 415 至 448；v19 因做不出交付包只有 104（沒有表單與關聯項目） | `rows[].modeB.items` |
| 未帶入設定（基準） | 41 筆；v26 少 1、v27 多 2、v28 多 3 | `checks` 的前四條 |
| 項目清單重列比對 | 27 個可交付計畫都沒有差異 | `checks` 的「every plan lists the same items again」 |

「全過」是一致性，不是系統正確；偵測力來自模式 A。結果檔仍有一條檢查回報失敗，是預期檔那句「未帶入項目除 v26 外都與基準相同」對 Kit 變體不成立（預期寫錯，見 `results.md` 第 3 節）。

## 3. S4 的 23 個「不同」情境

來源：`docs/thesis-case/s4-report-p2-legacy.json`（原始結果）、`docs/verification/generated-tests/s4-comparison.md`（分類，手工）。

| 數字 | 值 | 來源與指令 |
|---|---|---|
| 第三次執行的總覽 | 57 個情境：原樣相同 25、事先定義的差異 7、未驗證 2、不同 23 | `node -e "console.log(JSON.parse(require('fs').readFileSync('docs/thesis-case/s4-report-p2-legacy.json','utf8')).summary)"` |
| 三次執行的「不同」 | 35、31、23 | `.codex-claude-mailbox/threads/20261112-thesis-form-analysis-reproduction.md` 第 1780 行起的表 |
| 23 個的分類（手工） | A 可由宣告推導 0；B 來源有 Kit 沒有或介面不同 16；C 要資料或執行狀態 5；待第 3 段確認（A 或 C）2 | `s4-comparison.md` 第 4 節小計 |
| 9 組 | 分析無輸入 3、修改紀錄與稽核 5、站點設定 3、系統日誌 2、外部讀取端點 2、使用者管理 3、改密碼回應 3、物料選項清單 1、重啟後計數 1 | 同上，與討論串第 1808 行起的清單一致 |

引用時必須連同：第三次含兩類手動介入（量測用設定、不發布內附 P2）；計數依賴兩個尚未核定的轉接層判斷（`isAdmin` 推得，改回 `null` 則不同為 24；刪除對到停用，照來源送預期 405，欄位數 174 對 177）；分類是讀報告的判斷，沒有逐項對照 Kit 契約。S4 這 23 個不適合拿來說「測試抓得到偏差」：差異多半是 Kit 本來與來源不同，預期取自契約的測試會通過；抓得到偏差的證據是消融模式 A。

## 4. 還沒有數字的

- 各角色的授權狀態碼（各角色 403 或通過）：沒有案例，仍未涵蓋。未帶憑證的 401 與公開路徑已在第 6 節。
- HTTP 案例對測試機的結果與 Python 的程式碼覆蓋率：見第 6 節。
- 消融第 4 段的測試機部分：等 user。
- login 的 HTTP 結果：見第 6 節（只在消融基準系統跑過一次）。

## 5. D261 之後的數字（2026-12-10，事後加入）

D261 讓產生器從契約 `publicRoutes` 產生公開路徑的項目，上面第 1、2 節的部分數字因此改變。上面的表保留 80f462f 時的值，引用時以本節為準。

| 數字 | D261 之前 | D261 之後 | 來源 |
|---|---|---|---|
| 基準的可測項目（分母、分子） | 437 | 443（100%） | 同第 1 節的 `generate` 指令 |
| 項目的層 | 靜態 121、HTTP 316 | 靜態 123、HTTP 320 | `coverage.items[].layer` |
| 入口類別的項目 | 32 | 38（加公開路徑靜態 2、HTTP 2、對照 2） | `coverage.items[].category` |
| 基準靜態案例 | 121 通過 | 123 通過、0 失敗，`RESULT incomplete`（320 項 HTTP 未執行） | 同第 1 節的 `run-static` 指令 |
| 產生器測試 | 35 項 | 36 項通過、0 失敗 | `npm.cmd run test:testgen` |
| 行、分支、函式覆蓋率 | 100.00%、96.29%、99.25% | 100.00%、96.48%、99.29% | 同上 |
| 產生器行數 | 1015 | 1069 | `wc -l services/package/testgen/*.mjs` |
| 模式 A（原 29 個變體） | 真陽性 16、零失敗 11、其餘 0 | 不變 | `results.json` 的 `modeA` |
| 模式 B 可交付變體的項目數 | 415 至 448，v19 為 104 | 421 至 454，v19 為 110 | `rows[].modeB.items` |
| D261 新增變體 `d261-public-path-wrong` | 沒有 | 模式 A 只有 `entry-auth:public:auth.login` 失敗，與預期相符 | `results.json` 的 `addedAfterD261`；預期在 `expect-d261.json`（先提交） |

限制：

- 新變體是事後加入的，而且同一種變形已在單元測試跑過，不算盲測；不併入 fc507fd 預期的模式 A 指標。
- 契約漏宣告公開路由時，產生器與組裝程式同時漏掉，靜態與消融都抓不到；目前只靠 package.test.mjs:193 對兩個組合寫死的下限。（審查後補記；`expect-d261.json` 的 knownBlindSpots 已先提交，不改。）
- `/healthz` 不在 `/api` 底下，入口權限 middleware 對 `/api` 以外的路徑一律放行，不看公開清單；所以 healthz 的公開項目（靜態與 HTTP）就算清單漏掉它也會通過執行期，證據力弱，論文不宜拿它當「公開例外生效」的證據。

## 6. HTTP 執行器（第 3 段與 D262，2026-12-10 至 11）

### 6.1 執行器與報告端的測試

| 數字 | 值 | 來源與指令 |
|---|---|---|
| run-http.py 單元測試 | 25 項通過（對標準庫寫的假系統，不需要測試機） | `cd services/package/testgen`，`<venv>/Scripts/python -m coverage run --branch --include=run-http.py -m unittest test_run_http` |
| run-http.py 行覆蓋率 | 213 / 213（100%） | `coverage json` 的 `totals.covered_lines`、`num_statements`；coverage.py 7.18.0，Python 3.13.15，只裝在測試用 venv，不進 `package.json` |
| run-http.py 分支覆蓋率 | 74 / 74（100%） | 同上的 `covered_branches`、`num_branches` |
| 執行器的變形 | 8 個全被測試抓到 | 暫時改動執行器再跑測試：M1 對光禿請求帶上 token、M4 欄位名在整個回應任何地方出現就算、M5 accept 不檢查 `stored_only`、M6 accept 不檢查筆數、M7 跟隨 3xx、M8 沒宣告回報欄位也檢查欄位、M9 不檢查資料列號、M10 不檢查狀態碼 |
| 報告端與產生器（Node）測試 | 39 項；產生器程式碼覆蓋率行 100%、分支 96.74% | `npm.cmd run test:testgen` |
| 全部測試 | `npm.cmd test` 結束碼 0；vitest 1384 通過、1 略過 | 另含 registry schema 對 `outcomes` 的十個壞例子與一個好例子 |

### 6.2 測試機執行（只在消融基準系統；有效執行三次（318/2、318/2、320/0），表格是最後一次；另有第一輪因執行器讀錯資料範圍而作廢）

| 項目 | 值 | 來源 |
|---|---|---|
| 系統 | 消融基準：10 個 Kit、15 張表單；`deploy.sh up abl` 原樣安裝（805 秒），預設的空 `endpoint_permissions.json`，表單在安裝時已發布 | `services/package/e2e/pages/deploy.sh` |
| HTTP 案例 | 320：通過 320、失敗 0、跳過 0、結果檔未列 0 | `docs/verification/generated-tests/http-result-baseline.json` |
| 合併後的報告 | 靜態案例 123 全過，項目覆蓋 443/443，HTTP 項目未驗證 0；`RESULT pass`，結束碼 0 | `index.mjs run-static --plan <計畫> --system <系統樹> --http-result <結果檔>` |
| 計畫檔 sha256 | `aaf95d7f2b64409b995f9ad460171bc75e8073fc8a8ae40b668ce67c43019fa7`（726,239 位元組，不存進 repo；由基準交付包的流程文件與 Recipe 用 `index.mjs generate` 逐位元重現） | 計畫檔與結果檔的 `planSha256` |
| 結果檔 sha256 | `dac9251304a91fb9c05f62b197fbf72b806467caabb3c838bf1dab8a72c1eeee`（41,345 位元組，只含合成資料、沒有秘密；存在 `http-result-baseline.json`） | `sha256sum` |
| 系統樹 sha256 | `fd1f104d124d13cda304375ed916af5b4b7a1fc3b6a7889d6017e49662015758`：`deploy.sh up` 實際送上測試機的系統樹（含前端打包）；靜態案例也是對這棵樹跑的 | `index.mjs tree-hash --system <樹>` |
| 位址與時間 | 結果檔記 `http://127.0.0.1:18090`（在測試機上對本機埠執行），2026-12-10T16:51:28Z 至 16:51:34Z（6 秒） | 結果檔的 `base`、`startedAt`、`finishedAt` |

### 6.3 預期值的來源，與第一次執行的不一致

上傳失敗時該回什麼，預期值的來源是**已決議的設計**（D216 整份檔案全有或全無、表單資料契約決定 7 鍵已存在視為衝突），由人寫成 registry 的宣告（D262 的 `outcomes`：row-invalid 為 422 並回報列號與欄位，key-taken 為 409 並回報列號；兩者同時出現以 422 為準），**不是由程式推出**。產生器讀這份宣告，找不到時報錯，不退回內建值。

第一次有效的執行時，計畫對「同一檔案內重複的鍵」預期 422 加欄位鍵，系統回 409 且只名資料列號（`form-csv:form-1:duplicate-key`、`form-csv:form-3:duplicate-key` 兩案失敗，318 通過）。系統的行為符合已決議的設計，是計畫寫死的預期與決議不一致；修正的方式是把預期改成由 registry 宣告（D262），不是改系統。宣告修正後重跑，320 全過。這一條要誠實寫進論文：預期值最後是對照已決議的設計修正的，有效執行三次（318 通過 2 失敗、318 通過 2 失敗、320 通過 0 失敗），表格是最後一次；另有第一輪因執行器讀錯資料範圍而作廢，宣告本身仍可能與決議本身讀錯同一處，抓不到。

### 6.4 限制與作廢的執行

- CSV 案例只用上傳路由的 `dry_run`（只檢查模式），只證明「判斷」，不證明「寫入」：真正的提交、寫入的值、明細編號、同時寫入時的 409、操作紀錄都沒有驗證。accept 案例另外要求回應的 `imported_records` 等於檔案造成的紀錄數（有明細的表單按紀錄數、其餘按資料列數）且 `stored_only` 為空。
- 只在消融基準系統、於測試機有效執行三次（318/2、318/2、320/0），表格是最後一次；其他變體沒有跑。授權只測到未帶憑證的 401 與公開路徑，各角色的 403 或通過沒有案例，仍未涵蓋。
- 預期與系統都是照同一份規格，抓不到規格本身讀錯；HTTP 通過只證明該系統在這次執行時這樣回應。key-taken 只要求回報列號，不要求欄位。
- 執行的歷史：有效執行三次（318/2、318/2、320/0），表格是最後一次；另有第一輪因執行器讀錯資料範圍而作廢（316 個 CSV 案例因沒讀懂 `upload-scopes` 的回應而全部失敗，是執行器的錯，不是系統的）。第二次是加強結果檔綁定與 accept 檢查後重跑，仍是 318 通過 2 失敗；第三次是 D262 修正宣告後重跑，320 全過。
- 第一次有效執行時 `--system` 用的是舊的基準系統樹（D261 之前組裝，契約與現在不同），因為當時結果檔沒有綁定系統所以沒有被發現；之後改為 `deploy.sh up` 實際送上測試機的系統樹。結果檔記的系統樹校驗碼由執行者提供，檢查的只是「報告拿到的系統樹與結果檔宣稱的相同」，不是從測試機上的實際檔案重新算出；本次的系統樹已隨 PT_WORK 刪除，`fd1f104d…` 無法再重算。
