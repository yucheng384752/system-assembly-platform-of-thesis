# 產生測試的 HTTP 執行器（D260 第 3 段）

`services/package/testgen/run-http.py` 把測試計畫（`composer-test-plan`）裡 `layer` 為 `http` 的案例，對一個已部署的系統逐一執行，寫出結果檔；`run-static --http-result` 把結果檔併入報告。只用 Python 標準庫。整份系統只能由測試機同時跑一個堆疊，不要在有既有容器（composer-preview、daihui_project-*、client-deploy-gui-*、form-analysis-*）的機器上對它們執行。

## 執行

```
node services/package/testgen/index.mjs generate --flow <workflow.aov.json> --recipe <system.recipe.json> --out plan.json
node services/package/testgen/index.mjs tree-hash --system <實際送上系統的系統樹>      # 印出系統樹的 sha256
python services/package/testgen/run-http.py --plan plan.json --base http://<主機>:8080 --system-sha256 <上一行的值> --out http-result.json
node services/package/testgen/index.mjs run-static --plan plan.json --system <同一棵系統樹> --http-result http-result.json
```

憑證只從環境變數來，不進指令列、不進結果檔：

- `COMPOSER_TEST_TOKEN`：現成的 bearer token；或
- `COMPOSER_TEST_USER` 與 `COMPOSER_TEST_PASSWORD`：一個已經改過初始密碼的管理者帳號（執行器不會改密碼；初始密碼的帳號會被擋在 403）。

兩者都沒有時，CSV 案例整批標為 `skipped` 並寫明原因；不帶憑證的案例照跑。金鑰與測試帳號在測試機現場產生，用完刪除。

結束碼：0 全部 HTTP 案例執行且通過；1 有案例失敗；2 用法或輸入錯誤，或系統一直沒有就緒（沒跑任何案例）；3 未完成（沒有失敗，但有案例被跳過，原因逐筆列出）。報告端：結果檔必須是這份計畫、這個系統的結果（結果檔記計畫檔與系統樹的 sha256、位址與起訖時間；計畫或系統樹的校驗碼不符就拒絕，結束碼 2，報告印出這些值）；系統樹要用「實際送上系統的那一棵」（`deploy.sh up` 的工作資料夾裡的 `out`，含前端打包），不要用較早組裝的舊樹；計畫裡有、結果檔沒有的案例算沒跑；一個項目的所有 HTTP 案例都跑完且通過才算已驗證；有失敗案例結束碼 1；仍有未驗證的 HTTP 項目結束碼 3；只有全部驗證才會出現 `RESULT pass`（結束碼 0）。系統樹校驗碼由執行者提供，報告檢查的是「拿到的系統樹與結果檔宣稱的相同」，不是從測試機上的實際檔案重新算出；2026-12-10 的那次執行，系統樹隨 `deploy.sh` 的工作資料夾（PT_WORK）一起刪除，結果檔裡的 `fd1f104d…` 因此無法再重算。

## 它做什麼

1. 等系統就緒：反覆 `GET /healthz`，直到回 200（預設最久 120 秒，`--ready-timeout` 可改）。啟動中的堆疊回 503，那不是系統的判決。超時就不跑任何案例，結束碼 2。
2. 公開路由與對照（`kind: no-token`）：一律光禿請求，不帶 body、不帶任何憑證（包括 `Authorization` 與 `X-Mod-Webhook-Secret`）。公開路由 GET 預期 200、POST 預期 422（缺 body 的驗證在 token 檢查放行之後、處理函式之前）；同一個 Kit 的對照路由預期 401。
3. 帶路徑參數的對照路由由執行器填值：名稱以 `id` 結尾的參數（`job_id`、`record_id`）填全零的 UUID，其他參數填文字 `testgen`。系統必須在檢查路徑參數之前就回 401，所以值不必存在；若某個系統先回 404 或 422，案例會失敗並寫出實際狀態碼，這就是發現。
4. 合成 CSV（`kind: csv-import`）：用上傳路由的「只檢查」模式（`dry_run=true`，與實際上傳走同一段判斷、不寫入任何資料），所以重跑不會累積紀錄，也不需要清理。先問 `GET /api/forms/{code}/upload-scopes` 取第一個範圍（回應是 `{"scopes": [...]}`；每張表單問一次；列表為空或格式不認得就不帶 `scope_code`）。accept 案例預期 200，並要求回應的 `imported_records` 等於檔案造成的紀錄數（有明細的表單按紀錄數、其餘按資料列數，紀錄鍵取自計畫的表單定義案例）且 `stored_only` 為空；reject 案例依案例的 `reports`（registry 宣告，D262）分項檢查並分開報告：狀態碼等於案例的狀態碼（row-invalid 為 422、key-taken 為 409）；`reports` 有 `row` 就要求回應的 `detail.errors` 有計畫的資料列號那一筆；有 `field` 才要求那一筆的訊息提到計畫的欄位鍵或該欄在交付定義裡的欄名（別列的訊息不算）。案例沒有 `reports` 就不猜，直接失敗並要求重產計畫。3xx 不跟隨，照原狀態碼判。

**限制：CSV 案例只用 `dry_run`，只證明判斷，不證明寫入。** 真正的提交、寫入的值、明細編號、同時寫入時的 409、操作紀錄都沒有驗證。

測試機必須用預設的 `endpoint_permissions.json`（空設定），否則 401 與公開路由的預期不成立。

## 在測試機上跑的結果（2026-12-10，消融基準系統）

系統：消融基準（10 個 Kit、15 張表單），`PT_DELIVERY=<基準交付包> deploy.sh up abl` 原樣安裝，預設的空 `endpoint_permissions.json`，用 deploy.sh 建立的管理者帳號。最後一次：320 個 HTTP 案例，通過 320、失敗 0、跳過 0、結果檔沒列 0；報告 `RESULT pass`，結束碼 0。只在這一個系統跑過；原始結果檔與各校驗碼在 `docs/verification/generated-tests/http-result-baseline.json` 與 `thesis-numbers.md` 第 6 節。

執行的歷史（都要照實記）：

- 第一輪作廢：316 個 CSV 案例全部失敗，原因是執行器的錯：`upload-scopes` 的回應是 `{"scopes": ["default", "line-a", "line-b"]}`（物件，不是列表），執行器沒讀到範圍，系統回「請指定資料範圍」。
- 修正後 318 通過、2 失敗：`form-csv:form-1:duplicate-key` 與 `form-3:duplicate-key`，計畫預期 422 加欄位鍵，系統對同一檔案內重複的鍵回 409，只名資料列號。系統的行為符合已決議的設計（D216 整份檔案全有或全無、契約決定 7 鍵已存在視為衝突），是計畫寫死的預期與決議不一致。
- D262：上傳失敗情況改由 registry 的 `outcomes` 宣告（人依決議寫成，不是程式推出），產生器讀宣告，執行器依案例的 `reports` 判斷；宣告修正後重跑，320 全過。

其餘已確認的行為：表單在安裝時已發布，`dry_run` 可用；違規檔的回應形狀是 `{"detail": {"errors": [{"row": n, "errors": [...]}]}}`，欄位以欄名出現在訊息文字裡，執行器接受欄位鍵或欄名；鍵已存在只回報列號，不要求欄位。

## 覆蓋率（run-http.py）

覆蓋率工具 coverage.py 只裝在測試用環境，不進 `package.json`、不進 repo：

```
python -m venv <測試用 venv 位置>           # Python 3.13（量測時用 3.13.15）
<venv>/Scripts/python -m pip install coverage==7.18.0
cd services/package/testgen
<venv>/Scripts/python -m coverage run --branch --include=run-http.py -m unittest test_run_http
<venv>/Scripts/python -m coverage report -m --fail-under=95
```

單元測試（`test_run_http.py`）用本機假系統驅動，不需要網路與測試機。門檻：行與分支各 >= 95%。`coverage report` 的 `--fail-under` 看的是行與分支合併後的百分比，所以要另外讀 `Stmts`、`Miss`（行）與 `Branch`、`BrPart`（分支，部分走到的分支數）兩組數字，各自算比例；`coverage json` 的 `totals` 有 `covered_lines`、`num_statements`、`covered_branches`、`num_branches`。數字寫在 `docs/verification/generated-tests/thesis-numbers.md`。`if __name__ == "__main__"` 那一行標了 `pragma: no cover`。
