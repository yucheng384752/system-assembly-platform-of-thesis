# kits 後端補掃（2026-12-02）

派工：協調者「aov composer 骨架文件」，經 leader（composer-refactor-a2）轉派給 account2。user 已決定交給 account2（2026-12-02）。
分支：`review/kits-backend-rescan`（從 main 42f384b 開出）
工作樹：`C:\Users\gslab\Desktop\composer-refactor-worktrees\kits-backend-rescan`（node_modules 是 junction，指向主目錄）

這是三件任務中的第 1 件。做完回報，再由 leader 派第 2 件，不要自己接著做。

## 共通規則

- git 一律加 `-c safe.directory=*`。commit 用約定式提交、純文字、不加 Co-Authored-By 或任何 Claude 署名。交件前執行 `git -c safe.directory=* log main..HEAD --format=%B | grep -iE "Co-Authored|Claude"`，結果要是 0 筆。
- 不合併、不推送、不刪分支。完成後由協調者跑 Codex 審查，再決定是否合併。
- 不可動：
  - 基線版 `C:\Users\gslab\Documents\New project\form-system-kit-composer`（只能讀）。
  - `Desktop\侑特資料`（只能用 `侑特資料-去識別化`）。
  - `docs/spec-index.md` 不可刪。
- 只用 mock 或去識別化資料；秘密值不落地。
- 需要新的決議編號先問 leader，不要自己配號。
- 回報一律用繁體中文。Fail loud：略過或沒查的部分要寫明。

## 目的

12/1 Codex 全專案掃描對 `kits/` 後端只搜了嚴重問題，見主目錄的 `C:\Users\gslab\Desktop\composer-refactor\Claude outputs\codex-full-scan-20261201.md`「限制」一節。這個檔案沒有進 git，worktree 裡讀不到，請讀主目錄這個路徑，只讀不改。

## 範圍

針對以下三類做完整審查：
1. 認證與授權：entry-permission-kit 中介層、`X-Admin-API-Key`、JWT。
2. SQL 組字串與注入。
3. 檔案上傳端點：大小、型別、路徑。

只出報告，不改 `kits/` 的程式碼（`kits/` 是基線副本）。

每一項都要寫：
- 檔案:行號
- 問題
- 可重現的情境
- 嚴重度
- 建議修法
- 是否也存在於基線版

## 完成條件

- 本 thread 的「結果」段落寫完，並 commit 到 `review/kits-backend-rescan`。
- 用 SendMessage 回報 leader：項目數，以及最嚴重的三項。

## 做法

- 讀 `Claude outputs/codex-full-scan-20261201.md`「限制與未涵蓋範圍」：12/1 對 `kits/` 只做嚴重安全搜尋。
- 認證與授權由 account2 主工作階段親自逐行讀：entry-permission-kit 的 `middleware.py`、`security.py`、`directory.py`、`policy.py`、`attempts.py`、`lockout.py`、`routes_ep_auth.py`、`routes_ep_users.py`、`routes_ep_roles.py`（片段）、`create_admin.py`（片段），platform-core-kit 的 `core/config.py`、`api/deps.py`、`core/endpoint_permission_middleware.py`、`core/permission_config.py`、`api/routes_admin_permissions.py`，以及各 Kit 的 `is_admin`／`actor_role` 檢查點。entry-permission-kit 的 `machine_auth`（X-Admin-API-Key 閘門）不在 kits/ 裡，讀的是基線版 `dist/generated-system/backend/app/main.py:279-446`。
- SQL 與檔案上傳交給兩個唯讀子代理平行審查。回報後，主工作階段抽查以下位置確認屬實：`routes_traceability.py:172-184`、`routes_logs.py:66-72`、`publish.py:135-141`、`db_capabilities.py:9-20`、`validation.py:75-111`、`routes_upload.py:819-846`、`routes_analytics.py:245-252`、`routes_analytical_four.py:194-200`。其餘行號以子代理的回報為準，沒有逐一重讀。
- 基線比對：
  - entry-permission-kit 是本專案新增（D03），基線版沒有這個 Kit，對照的是基線 tenant-auth 流程（`dist/generated-system/backend/app/api/routes_auth.py`、`main.py`）。
  - platform-core-kit 的 `config.py`、`deps.py`、`routes_admin_permissions.py`、`endpoint_permission_middleware.py`、`permission_config.py` 與基線 `dist/generated-system` 對照，忽略 CRLF 後內容相同（`diff --strip-trailing-cr`）。
- 唯讀：沒有修改 `kits/`，沒有啟動服務，也沒有送出任何請求。

## 結果

共 14 項：中 3、低 11，沒有高；另有待確認 1 項。依嚴重度排列。

### 中

**1. xlsx 解壓炸彈可拖垮服務**（上傳）
- 位置：`upload-validation-kit/src/backend/app/services/validation.py:105-110`，入口是 `api/routes_upload.py:799`（`POST /upload`），型別判斷在 `validation.py:77-82`。
- 問題：只看副檔名就交給 `pd.read_excel(engine="openpyxl")`，沒有限制解壓後大小、列數或工作表數。
- 情境：已登入者上傳約 10MB、壓縮比極高的 xlsx，sheet XML 解壓後可達 GB 級，worker 的記憶體與 CPU 被耗盡。`MULTI_TENANT_ENABLED` 預設 false，部署模板沒有設定，所以這個端點是開著的（`routes_upload.py:821`）。
- 嚴重度：中。需要登入，但單一請求就能讓服務停擺。
- 建議：解析前用 `zipfile` 檢查各成員 `file_size` 的總和與壓縮比；改用 `openpyxl.load_workbook(read_only=True)` 並限制最大列數；檢查檔頭是否為 `PK\x03\x04`。
- 基線版：有（`dist/generated-system/.../services/validation.py` 忽略換行字元後相同）。

**2. 任何人都能鎖住任一已知帳號（含 admin）**（認證）
- 位置：`entry-permission-kit/src/backend/app/entry_permission/lockout.py:5-17`、`api/routes_ep_auth.py:49-62`、`entry_permission/attempts.py:186`。
- 問題：預設設定是帳號鎖定開啟、登入節流關閉。同一帳號連續錯 5 次就鎖 15 分鐘，鎖住期間連正確密碼也回 401。`/api/auth/login` 是公開路徑。
- 情境：未登入的攻擊者每 15 分鐘送 5 次 `POST /api/auth/login {"username":"admin","password":"x"}`，管理者就永遠登不進來。
- 嚴重度：中。不需要任何憑證，可造成管理功能長期無法使用；不會洩漏資料。
- 建議：預設改為依來源位址節流（`LOGIN_THROTTLE` + `BY_ADDRESS`），帳號鎖定改成漸進延遲或只在位址節流之外作為補充；管理者介面提供解鎖。
- 基線版：沒有相同問題。基線版登入完全沒有鎖定或節流（`routes_auth.py:1234`），所以反過來可以無限暴力猜密碼。這是取捨改變，不是照抄。

**3. 端點權限設定檔讀不到或格式錯時，全部限制自動失效（fail-open）**（授權）
- 位置：`platform-core-kit/src/backend/app/core/permission_config.py:35-44`、`51-54`。
- 問題：`endpoint_permissions.json` 解析失敗、不是物件，或檔案不存在時，都回傳 `{}`（沒有任何限制），只用 `print` 留下警告。
- 情境：管理者手改設定檔時多打一個逗號，或檔案被移動。原本 `{"/api/edit": "manager"}` 的限制就默默消失，operator 可以呼叫 `/api/edit`，前提是上游的 entry-permission 目錄也允許。
- 嚴重度：中。是存取控制設定的靜默失敗；有 entry-permission 目錄時多一層保護，所以不到高。
- 建議：解析失敗時沿用上一次成功載入的結果；如果從來沒有成功載入過，就拒絕請求（fail-closed），並用 logger.error 記錄。PUT 端點寫入前先驗證 role 值是否合法。
- 基線版：有（內容相同）。

### 低

**4. 管理員可以停用或降級自己，系統變成沒有可用的管理員**（授權）
- 位置：`entry-permission-kit/src/backend/app/api/routes_ep_users.py:28-29`（admin 直接放行）、`88-99`，搭配 `entry_permission/create_admin.py:81`。
- 情境：唯一的 admin 對自己送 `PATCH /api/users/{自己的 id} {"is_active": false}`。之後沒有人能管理帳號；`create_admin` 因為「已有 admin 使用者」（不看 is_active）拒絕執行，只能直接改資料庫。
- 嚴重度：低。需要 admin 本人誤操作。
- 建議：最後一位啟用中的 builtin admin 不得停用或改角色；`create_admin` 的判斷改為只看啟用中的 admin。
- 基線版：沒有這個問題。基線有「最後一位特權使用者」保護（`routes_auth.py:727`、`846`）。這是退步。

**5. X-Admin-API-Key 以明文存在環境變數，比對也不是常數時間**（認證）
- 位置：`platform-core-kit/src/backend/app/core/config.py:183-187`、`231-234`；比對在基線 `main.py:314-318`（`in set`）。
- 情境：理論上可從比對時間差推測金鑰，實務上因為比對是 set 雜湊查找，很難利用。另外 `.env` 外洩等同 admin 金鑰外洩，因為存的不是雜湊。
- 嚴重度：低。
- 建議：環境變數改存 HMAC 雜湊（比照 tenant API key 的 `hash_api_key`），用 `secrets.compare_digest` 逐一比對。
- 基線版：有。

**6. entry-permission 寫死 X-Admin-API-Key 標頭名稱，tenant X-API-Key 一律被拒**（認證，相容性）
- 位置：`entry-permission-kit/src/backend/app/entry_permission/middleware.py:75`，對照 `config.py:189-193` 的 `ADMIN_API_KEY_HEADER`。
- 情境：部署時把 `ADMIN_API_KEY_HEADER` 改名後，機器呼叫一律回 401；只帶 `X-API-Key` 的整合呼叫也一律回 401，因為會走 Bearer 分支。兩者都是 fail-closed，不會被繞過。
- 嚴重度：低。只是功能失效，沒有越權。
- 建議：改讀 `settings.admin_api_key_header`；在 Kit 文件寫明啟用 entry-permission 後不再接受 tenant API key。
- 基線版：不適用（entry-permission 是本專案新增）。

**7. 豁免路徑用前綴比對，`/api/auth/login` 會連帶豁免同前綴的其他路徑**（認證，潛在）
- 位置：`config.py:172-179`（預設值），配合基線 `main.py:301-305` 的 `startswith`。
- 情境：未來如果有人新增 `/api/auth/login-history` 這類路由，在 `AUTH_MODE=api_key`、沒有 entry-permission 的部署下，這個路由會完全不經認證。目前基線與本專案都沒有這種路由（已 grep 確認），所以現在無法利用。
- 嚴重度：低。
- 建議：豁免改成完整路徑相等比對，或比對 `path == p or path.startswith(p + "/")`。entry-permission 的 `directory.is_public` 已經是完整比對，可以照做。
- 基線版：有。

**8. LIKE 萬用字元沒有跳脫**（SQL，不是注入，值都有綁定）
- 位置：
  - `audit-edit-kit/.../routes_audit_events.py:73`
  - `logs-ops-kit/.../routes_logs.py:70`
  - `query-traceability-kit/.../routes_query_records.py:594, 1008, 1044, 1210, 1984, 2184`
  - `query-traceability-kit/.../routes_traceability.py:180`
- 情境：
  - `GET /api/logs/?action=%` 會比對到全部資料列。
  - `routes_traceability.py:180` 用前綴 `ilike` 搭配 `scalar_one_or_none()`。product_id 前四段含 `%` 或 `_` 時可能比對到多筆，拋出 `MultipleResultsFound`，回 500。
- 嚴重度：低。所有查詢都帶 tenant 條件，不會跨租戶。
- 建議：比照同檔的 `_escape_like`（`routes_query_records.py:981`）跳脫並加 `escape="\\"`；traceability 那處改用 `.first()`。
- 基線版：有。前兩處已 grep 確認相同；query-traceability 是原樣副本，沒有逐行 diff。

**9. 上傳先整檔讀入記憶體，之後才檢查大小**（上傳）
- 位置：
  - `generic-forms-kit/.../routes_generic_forms.py:1026, 1127, 1274, 1339`
  - `upload-validation-kit/.../routes_upload.py:841, 1051`
  - `import-pipeline-kit/.../routes_import_v2.py:133`
- 情境：後端被直接連到、沒經過 nginx 時（例如開發機），送數 GB 的檔案，先寫滿暫存磁碟，再吃滿記憶體。generic-forms 的 `_import_jobs`（`:357`）放在記憶體裡且永不清除。打包部署下 nginx 的 `client_max_body_size 10m` 會先擋掉。
- 嚴重度：低。需要登入，且部署模板有 10MB 上限。
- 建議：應用層加請求本體上限 middleware；改用 `file.read(MAX+1)` 先讀上限再判斷。
- 基線版：有。`:1127`（`_upload_published`）是本專案 D209 新增的，基線版沒有。

**10. PDF server 回傳的 zip 沒有大小或成員數上限，同名 CSV 互相覆蓋**（上傳）
- 位置：`upload-validation-kit/.../services/pdf_conversion.py:146-150, 171-190, 181, 509`。
- 情境：PDF server 被攻陷或設定錯誤時回傳 zip bomb，背景工作的記憶體被耗盡。檔名只取 basename，沒有 traversal。
- 嚴重度：低。PDF server 由管理者設定，屬於受信任邊界。
- 建議：解壓前檢查成員數與 `file_size` 總和；檔名重複時拒絕。
- 基線版：有。

**11. 上傳檔與轉檔輸出成功後永不清除**（上傳）
- 位置：`routes_import_v2.py:397-410`、`routes_upload.py:1074-1079`、`pdf_conversion.py:503-511`。
- 情境：只有失敗時才刪檔。磁碟持續成長；原始製造資料一直留在伺服器上，和 M01 的資料最小化要求衝突。
- 嚴重度：低。
- 建議：工作結束後刪除，或設定保留期限。
- 基線版：有。

**12. 檔名 sanitize 兩套規則不一致**（上傳）
- 位置：`routes_import_v2.py:640-644`（只用 `Path(filename).name`，沒用同檔 `:48` 的 `_safe_upload_filename`）、`routes_upload.py:271-276, 871`（原始檔名直接存進資料庫）。
- 情境：檔名為 `..` 時寫入會失敗，接著觸發 rmtree 清理，不會寫出目錄外。Windows 保留名（例如 `CON.csv`）的行為未確認。目前無法利用。
- 嚴重度：低。
- 建議：一律套用 `_safe_upload_filename` 加 `_safe_child_path`。
- 基線版：有。

**13. CSV 匯出有公式注入（CSV injection）**（上傳）
- 位置：`analytics-kit/.../routes_analytics.py:249-251`。
- 情境：上傳檔名取為 `=HYPERLINK("http://x","a").csv`，管理者下載 upload-history.csv 並用 Excel 開啟時，公式會被執行。
- 嚴重度：低。需要登入，也需要開啟者在 Excel 裡互動。
- 建議：開頭是 `= + - @ \t \r` 的儲存格前面加 `'`。
- 基線版：有（基線 `routes_analytics.py:206/213`）。

**14. feedback 匯入的大小檢查實際上無效**（上傳）
- 位置：`analytical-four-kit/.../routes_analytical_four.py:198`。
- 情境：`body: dict` 在進入端點前已被完整解析，Content-Length 檢查是事後才做；chunked 傳輸沒有 Content-Length，直接繞過檢查。
- 嚴重度：低。
- 建議：用 middleware 在解析前限制本體大小。
- 基線版：沒有。基線 kits 沒有 analytical-four-kit。

### 待確認

**A. 表單代碼直接當實體表名使用**（SQL）
- 位置：`platform-core-kit/.../core/db_capabilities.py:9-20, 135, 243`、`generic-forms-kit/.../routes_generic_forms.py:879, 897`，搭配 `form_data/publish.py:138-140`。
- 狀況：`safe_identifier` 的註解寫「table registry 沒有 API 會寫入」，但 D209 的發布流程會把使用者填的 `station.code` 寫進 TableRegistry。
- 判斷：`safe_identifier` 只允許英數字與底線，所以無法注入。但代碼可能撞到另一個既有實體表名；查詢仍有 `_tenant_id` 條件，判斷不會跨租戶，沒有實際執行驗證。發布表單的資料實際存在 `form_<hex>`，這條路徑會查錯表，屬於正確性問題。
- 建議：更新註解；建立表單時驗證代碼格式。
- 基線版：基線同樣插值，但沒有 `safe_identifier`，而且只有 seed 會寫 registry，所以本專案在這點反而是改良。

### 已檢查、不構成問題（摘要）

- **JWT**：
  - 只接受 HS256，必帶 sub、iat、exp、pwd。
  - 密鑰至少 32 字元，否則啟動失敗。
  - 改密碼或重設密碼會讓舊 token 失效（pwd binding）。
  - 每個請求都重新讀使用者的 is_active 與角色，停用或改角色立即生效。
  - 沒有登出或撤銷機制（token 有效 8 小時），程式註解已寫明，列為已知取捨。
- **entry-permission 目錄**：
  - 沒列入目錄的 `/api` 路由只允許 builtin admin（預設拒絕）。
  - 公開路徑是完整比對，而且受 `PUBLIC` 白名單限制。
  - HEAD、帶結尾斜線的路徑都會落到預設拒絕。
  - 保留角色名（admin、audit、manager、operator）不可自建。
  - 使用者管理檢查 reach 與 scope 的子集關係。
  - 登入對不存在的帳號也跑 dummy hash，時間上不洩漏帳號是否存在。
- **X-Admin-API-Key 機器分支**：一定經過原本的閘門驗證，不會只因帶了標頭就放行。`AUTH_MODE=off` 時，機器分支一律回 401（fail-closed）。
- **預設 SECRET_KEY**：在 production 會被 `validate_security_defaults` 擋下。
- **SQL**：所有插值處都是常數、`int()` 轉型值或經英數字檢查並加雙引號的識別字，值都走綁定參數。
- **上傳**：
  - analytical-four `uploads.py`：串流落地、上限 100MB、`resolve_inside` 限制寫入位置。
  - PDF 上傳檢查 `%PDF-` 檔頭，檔名用 UUID。
  - import-pipeline 多檔上傳有副檔名白名單與 `_safe_child_path`。
  - logs-ops 的 `log_type` 是白名單，沒有 traversal。
  - 沒有呼叫外部程式（subprocess）的 PDF 轉換。

## 未涵蓋的部分

- **tenant-auth-kit（已依 D03 廢除）**：沒有審。基線版自身的登入缺陷只在第 2、4 項的基線對照中順帶提到，例如登入無節流、不存在的帳號跳過雜湊造成時間差。
- **大型 ORM 檔案**：只做了樣式搜尋（text、f-string、like、getattr、literal_column、exec_driver_sql），沒有逐行讀：
  - `analytics_data_fetcher.py`、`analytics_external.py`、`traceability_flattener.py`
  - `routes_query_records.py`、`routes_import_v2.py`、`station-data-link-kit/routes_import.py`、`routes_upload.py`
- **import_v2.py**：只審了 parse 段（:490-534）。
- **每個上傳端點在 entry-permission 目錄中的預設角色**：沒有逐一核對。授權只確認到 middleware 層。
- **舊 `/upload` 與 PDF 端點**：組裝後是否實際掛載，沒有確認。
- **其他 Kit 端點層的業務授權**：例如 IDOR、跨 scope 讀寫，沒有逐一審。只看了 `is_admin`／`actor_role` 檢查點。
- **沒有實際執行或實測**：沒有執行任何服務或測試，沒有送出攻擊樣本，也沒有量測 zip bomb 或 pandas 的記憶體峰值。xlrd 版本與 `.xls` 解析風險沒有確認。factory-core 的 subprocess 不屬於本次三類，沒有審。
- **子代理回報的行號**：除了「做法」所列的抽查位置，其餘沒有由主工作階段逐一重讀。

## 修理結果（2026-12-02）

user 於 2026-12-02 核准修理上面 14 項。分支 `fix/kits-backend-rescan-findings`（從 main c4fa69c 開出），工作樹 `C:\Users\gslab\Desktop\composer-refactor-worktrees\kits-rescan-fix`。沒有推送、沒有合併。「待確認 A」與「已檢查、不構成問題」沒有動。沒有新增依賴。`docs/decision-log.md` 沒有改，決議編號尚未配。

總覽：已修 7 項（1、3、4、6、10、13、14），部分修正 4 項（8、9、11、12，剩下的部分列為待決定），待決定 1 項（2），未修 2 項（5、7，本專案沒有會執行到的程式）。

### 逐項

**1. xlsx 解壓炸彈：已修**（提交 d2d1d12）
- 檔案：`upload-validation-kit/src/backend/app/services/validation.py`。
- 做法：`read_file` 遇到 `.xlsx` 先呼叫新的 `check_xlsx_size`，只讀 zip 目錄，把各成員記載的解壓後大小加總；超過 `MAX_XLSX_UNCOMPRESSED_BYTES`（100MB）或不是 zip 容器就拋 `ValidationError`，不交給解析器。沒有改用 `load_workbook(read_only=True)`：pandas 的 openpyxl 讀取器本來就用唯讀模式。沒有加列數上限。
- 測試（`tests/test_validation.py`）：`test_an_xlsx_that_unpacks_beyond_the_limit_is_refused_before_it_is_parsed`、`test_a_file_named_xlsx_that_is_not_a_zip_container_is_refused_with_a_message`、`test_an_ordinary_xlsx_is_still_read_under_the_real_limit`。還原修正後前兩個失敗（已實際確認）。
- 行為變更：解壓後超過 100MB 的 xlsx 現在被拒絕；副檔名是 `.xlsx` 但不是 zip 的檔案，錯誤訊息改為「不是有效的 xlsx 檔案」。`.xls` 沒有變。
- 沒做：沒有量測 100MB 上限下實際的記憶體峰值；100MB 是依「上傳上限 10MB 的十倍」取的，沒有實測依據。

**2. 任何人都能鎖住已知帳號：待決定，沒有改程式**
- 原因：現行預設（帳號鎖定開、登入節流關）是 user 在 2026-11-17 的決定，寫在 `attempts.py` 的註解與測試裡（`test_nothing_set_keeps_the_behaviour_before_the_settings_existed`，以及「把鎖定預設改成關」的變異檢查）。報告建議的「預設改為依來源位址節流」會推翻這個決定，而且目前無法直接採用：這個 Kit 只讀 `request.client.host`，不讀轉送標頭；正式部署在 nginx 後面，所有人的來源位址都是代理，依位址節流會變成全體共用一個計數，比現在更容易被打掛。
- 選項：
  1. 維持現狀，把風險寫進部署文件。
  2. 先決定如何取得可信的來源位址（代理只轉送自己看到的位址，後端只信任代理），再把預設改為依位址節流，帳號鎖定改為補充（門檻調高或漸進延遲）。
  3. 只把帳號鎖定改成漸進延遲，不碰節流。
  4. 內建管理員不套用帳號鎖定：會讓最有價值的帳號可以被無限猜密碼，不建議。
- 建議：選項 2，但要先有可信來源位址的做法與 user 的決定。
- 補充：另一位管理者重設密碼本來就會解除鎖定（`reset_password`）；只有一位管理員的站台沒有人可以替他解鎖。

**3. 端點權限設定檔讀不到時全部放行：已修**（提交 34bd6eb）
- 檔案：`platform-core-kit/src/backend/app/core/permission_config.py`、`core/endpoint_permission_middleware.py`、`api/routes_admin_permissions.py`。
- 做法：設定檔不存在、解析失敗、不是物件，或任何一筆的角色不是非空字串時，沿用上一次成功載入的結果；從來沒有成功載入過就拋 `PermissionConfigUnavailable`。中介層接到後，非 system-admin 的請求回 503 並說明原因，system-admin 放行（他本來就不受任何限制約束）。同一個壞檔只用 `logger.error` 記一次。管理端 GET 在這個狀態回 503，PUT 仍可寫入合法內容來恢復。
- 測試：新增 `tests/test_endpoint_permissions.py`，7 個測試函式共 11 個案例，包含 `test_a_typing_mistake_keeps_the_last_valid_restrictions_and_is_logged`、`test_a_removed_file_keeps_the_last_valid_restrictions`、`test_without_any_valid_config_requests_are_refused_with_a_reason`、`test_the_admin_route_reports_an_unusable_config_instead_of_no_restrictions`。
- 行為變更（需要留意）：
  - 設定檔「不存在」以前代表沒有限制，現在代表拒絕所有非 system-admin 的請求（503），登入與 `/healthz` 也在內。要表示沒有限制必須有一個內容是 `{}` 的檔案。正式系統包與安裝流程都會放這個檔案。
  - 預覽環境的 `ENDPOINT_PERMISSIONS_FILE` 指向 `/preview-data/endpoint_permissions.json`，一開始不存在。預覽沒有掛這個中介層，所以請求不受影響；但 `GET /api/admin/endpoint-permissions` 在第一次 PUT 之前會回 503，以前回空的對照表。沒有改預覽，也沒有在預覽容器實測。
  - 角色值是空字串或不是字串的項目，以前被默默丟掉或轉成字串，現在整份設定視為不合法。
- 沒做：PUT 沒有加「角色是否為已知角色」的檢查。有 entry-permission 時角色可以自訂，沒有固定清單可比對；只維持原本的「非空字串」檢查。

**4. 管理員可以停用或降級自己：已修**（提交 ebcb5b4）
- 檔案：`entry-permission-kit/src/backend/app/api/routes_ep_users.py`、`entry_permission/create_admin.py`。
- 做法：`PATCH /api/users/{id}` 若會讓「啟用中的內建管理員」歸零（停用，或改成別的角色），回 409 並說明原因。`create_admin` 判斷「已有管理員」時只算啟用中的。兩處共用新的查詢 `active_admin_ids`。檢查時鎖住另一位管理員的資料列（`FOR UPDATE`）。
- 測試：新增 `tests/test_last_admin.py` 5 個測試，用真正的處理函式與查詢，資料在記憶體中的 SQLite。
- 行為變更：上述情況由 200 變成 409。資料庫裡只剩停用的管理員時，`create_admin` 現在可以再建立一位（以前拒絕）。
- 沒做：兩位管理員同時互相停用的資料列鎖只有程式，沒有在 PostgreSQL 上驗證（SQLite 會忽略 `FOR UPDATE`）。

**5. X-Admin-API-Key 明文與非常數時間比對：未修**
- 原因：報告指的比對程式在基線版的 `main.py`（唯讀），本專案只有一份不會被載入的參考副本 `services/preview/reference/baseline-main.py`。本專案的正式系統包不提供機器金鑰（`services/package/templates/main.py` 的 `machine_access_unavailable` 一律回 401）；預覽的比對已經用 `secrets.compare_digest`。`kits/` 裡的 `config.py` 只負責讀環境變數，`admin_api_keys` 在本專案沒有任何使用端。
- 選項：
  1. 不動，等真的要提供機器金鑰時再一起設計（存雜湊、逐一 `compare_digest`）。
  2. 現在就把環境變數改成存雜湊：會改變設定格式，而且沒有使用端可以驗證。
- 建議：選項 1。

**6. entry-permission 寫死機器標頭名稱：已修**（提交 f0b3998）
- 檔案：`entry-permission-kit/src/backend/app/entry_permission/middleware.py`、`tests/README.md`；`services/dbtests/test_scopes.py` 補一行。
- 做法：`configure_entry_permission` 啟動時從平台設定讀 `admin_api_key_header`，存在 `app.state.ep_machine_header`，中介層用它判斷機器呼叫。整合契約（`tests/README.md`）與模組說明寫明啟用本 Kit 後不再接受 tenant API key。
- 測試（`tests/test_middleware_integration.py`）：`test_machine_header_name_follows_the_deployment_setting`、`test_a_tenant_api_key_alone_is_refused`。
- 行為變更：部署若把 `ADMIN_API_KEY_HEADER` 改名，機器呼叫改認新名稱，舊名稱不再被當成機器憑證。預設名稱下沒有變化。自己組 `app.state` 的測試程式要多設 `ep_machine_header`。
- 沒做：`services/dbtests/test_scopes.py` 需要 PostgreSQL，只確認語法可以編譯，沒有執行。

**7. 豁免路徑用前綴比對：未修**
- 原因：`startswith` 在基線版的 `main.py`（唯讀）。本專案沒有任何程式讀 `auth_exempt_paths`：正式系統包走 entry-permission 的 `directory.is_public`（完整比對），預覽走自己的閘門。`kits/` 裡只有 `config.py` 的設定欄位，改它不會改變任何行為。
- 選項：不動；或在回報基線版時一併提出。建議不動。

**8. LIKE 萬用字元沒有跳脫：部分修正**（提交 5ddf0fc）
- 已修的檔案：`audit-edit-kit/.../routes_audit_events.py`、`logs-ops-kit/.../routes_logs.py`、`query-traceability-kit/.../routes_traceability.py`。使用者輸入的 `\`、`%`、`_` 先跳脫，查詢加上 `ESCAPE`。
- 測試：`audit-edit-kit/tests/test_audit_edit.py::test_the_audit_action_filter_matches_the_typed_text_literally`、`logs-ops-kit/tests/test_log_files.py::test_the_action_filter_matches_the_typed_text_literally`、新增 `query-traceability-kit/tests/test_product_prefix_match.py` 2 個測試。都在 SQLite 上實際執行查詢；還原修正後 4 個測試全部失敗（已實際確認）。
- 行為變更：action 篩選輸入 `%` 或 `_` 只比對字面。產品追溯的前綴比對中，product_id 的底線只比對底線；以前底線可以比對任何一個字元。
- 待決定之一：`routes_query_records.py` 的六處 `lot_no_raw` 部分比對（:594 起三處、:1008、:1044、:1210、:1984、:2184）沒有改。批號本身含底線，現在使用者輸入 `2507173_0` 會同時找到原始值寫成 `2507173-02` 的紀錄；全部跳脫之後就找不到了。選項：(a) 三個字元都跳脫；(b) 只跳脫 `%` 與 `\`，保留底線當單一字元萬用字元；(c) 不動。建議 (b)，但這會影響查詢結果，要 user 決定。
- 待決定之二：`routes_traceability.py` 前綴比對後的 `scalar_one_or_none()` 沒有改成 `.first()`。跳脫之後，萬用字元造成的多筆比對已經排除；但同一個前綴本來就可能有多筆（例如結尾 `_1` 與 `_2`），這時仍會回 500。改成取第一筆等於隨機挑一筆當追溯結果。選項：(a) 維持 500；(b) 取第一筆並指定排序；(c) 回 409 並列出候選。建議 (c) 或維持。
- 沒做：`logs-ops` 的原始 SQL `ESCAPE '\'` 只在 SQLite 上執行過，沒有在 PostgreSQL 上執行。

**9. 上傳先整檔讀入記憶體：部分修正**（提交 53ccab9）
- 檔案：`generic-forms-kit/.../routes_generic_forms.py`（四處）、`upload-validation-kit/.../routes_upload.py`（兩處）、`import-pipeline-kit/.../routes_import_v2.py`（一處）。
- 做法：每個讀取都只要「上限再多一個位元組」，超過回 413。generic-forms 新增 `_read_upload`，上限取平台設定 `MAX_UPLOAD_SIZE_MB`（預設 10）；import 的表頭探測用同一個設定；upload-validation 兩處維持原本寫死的 10MB。
- 測試：三個 Kit 各新增 `tests/test_upload_limit.py`。generic-forms 與 import-pipeline 有行為測試（超過上限回 413，而且只要求讀取上限加一個位元組）；三個都有原始碼檢查「沒有不帶上限的 `await x.read()`」。upload-validation 的兩個端點要資料庫才能呼叫，只有原始碼檢查。
- 行為變更：generic-forms 的四個上傳端點以前沒有任何大小限制，現在超過 `MAX_UPLOAD_SIZE_MB` 回 413。import 以表頭自動判斷表單時，第一個 CSV 超過上限會在探測階段就回 413（以前在存檔階段才回 413）。
- 沒做：
  - 多段表單解析器在進入端點之前仍會把整個請求寫到暫存檔，磁碟被寫滿的情境還在。要擋住得在應用程式入口加請求本體上限，那是 `services/package/templates/main.py`，不在 `kits/`。
  - generic-forms 的 `_import_jobs`（記憶體中、永不清除）沒有動。

**10. PDF server 回傳的 zip 沒有上限、同名 CSV 互相覆蓋：已修**（提交 c3980ec）
- 檔案：`upload-validation-kit/src/backend/app/services/pdf_conversion.py`。
- 做法：解壓前先看 zip 目錄：成員數超過 100、或記載的解壓後總大小超過 100MB 就拒絕；兩個 CSV 取檔名後同名就拒絕並指出名稱。
- 測試：新增 `tests/test_pdf_zip.py` 4 個測試。
- 行為變更：同名 CSV 以前是後者蓋掉前者，現在整個轉檔結果被拒絕（轉檔工作標為失敗並帶原因）。超過上述兩個上限的 zip 被拒絕。
- 沒做：100 與 100MB 沒有實測依據；沒有對真正的 PDF server 測試。

**11. 上傳檔與轉檔輸出永不清除：部分修正**（提交 de432fc）
- 已修：`import-pipeline-kit/.../routes_import_v2.py`。匯入工作的上傳檔只在背景解析時讀一次，所以 `process_import_job_background` 結束時（成功或失敗）刪除該工作的資料夾；刪除失敗會記錄錯誤。
- 測試（`import-pipeline-kit/tests/test_upload_limit.py`）：`test_the_uploaded_files_are_removed_once_the_job_has_been_parsed_and_validated`、`test_the_uploaded_files_are_removed_when_processing_fails_too`、`test_other_jobs_files_are_left_alone`。還原修正後前兩個失敗（已實際確認）。
- 行為變更：匯入工作處理完之後，`UPLOAD_TEMP_DIR/<job_id>/` 不再留在磁碟上；`ImportFile.storage_path` 仍記著原本的路徑，但檔案已不存在。測試環境直接呼叫 service 而不經背景處理時不會刪。
- 待決定：PDF 上傳檔（`routes_upload.py:1074-1079`）與轉檔輸出的 CSV（`pdf_conversion.py`）沒有動。這些檔案之後還會被讀：轉檔、匯入轉檔結果、列出轉檔輸出。選項：(a) 轉檔成功後刪 PDF、匯入完成後刪 CSV（之後「列出轉檔輸出」會找不到檔案）；(b) 設保留期限，由排程清理（需要新的設定與排程）；(c) 不動。建議先由 user 決定「匯入後還要不要能再看轉檔輸出」。
- 沒做：舊 `/upload` 的檔案內容存在資料庫 `upload_jobs.file_content`，不在這一項列的位置裡，沒有動。

**12. 檔名 sanitize 兩套規則：部分修正**（提交 6682f09）
- 已修：`routes_import_v2.py` 新增 `_stored_upload_path`，`routes_import_v2.py` 與 `routes_upload.py` 兩個「把先前的上傳紀錄寫到匯入資料夾」的地方都改用它：只取檔名；空的、`.`、`..` 回 400 並說明；再用 `_safe_child_path` 確認在工作資料夾內。
- 測試（`import-pipeline-kit/tests/test_upload_limit.py`）：`test_a_stored_file_name_that_names_no_file_is_refused_with_the_reason`、`test_a_stored_file_name_keeps_only_its_last_part_and_stays_in_the_job_folder`、`test_both_places_that_write_a_stored_upload_use_the_same_check`。
- 行為變更：檔名是 `..` 這類的上傳紀錄要轉成匯入工作時，由寫檔失敗（500）變成 400 `Invalid upload filename`。
- 沒有套用 `_safe_upload_filename` 的原因：它會拒絕帶路徑的檔名與 `.csv`、`.xlsx` 以外的副檔名。這兩處的上傳紀錄是先前已經收下的，舊 `/upload` 也收 `.xls`；在這裡才拒絕會讓已收下的工作卡住。
- 待決定：舊 `POST /upload` 仍把原始檔名原樣存進資料庫（`routes_upload.py:871`）。選項：(a) 上傳時就用 `_safe_upload_filename` 拒絕（回應碼會變）；(b) 只存檔名的最後一段；(c) 不動。Windows 保留名（例如 `CON.csv`）的行為沒有確認；正式部署是 Linux 容器。

**13. CSV 匯出公式注入：已修**（提交 fa5fa70）
- 檔案：`analytics-kit/src/backend/app/api/routes_analytics.py`。
- 做法：匯出時，文字儲存格若以 `=`、`+`、`-`、`@`、Tab、CR 開頭，前面加單引號。數字不處理。
- 測試（`tests/test_analytics.py`）：`test_an_uploaded_file_name_cannot_become_a_formula_in_the_exported_history`（6 個案例）、`test_ordinary_values_are_exported_unchanged`。
- 行為變更：匯出檔裡這類檔名或操作者名稱前面多一個單引號。

**14. feedback 匯入的大小檢查無效：已修**（提交 bc004bc）
- 檔案：`analytical-four-kit/src/backend/app/api/routes_analytical_four.py`。
- 做法：端點不再宣告 `body: dict`，改由 `import_body` 邊讀邊數，超過 `MAX_BODY_BYTES`（5,000,000）就回 413，之後才解析 JSON。沒有身分的呼叫者不讀本體。
- 測試（`tests/test_feedback.py`）：`test_an_import_larger_than_the_limit_is_refused_even_without_a_declared_length`、`test_an_import_within_the_limit_still_works_without_a_declared_length`、`test_an_import_that_is_not_a_json_object_is_refused_with_the_reason`（4 個案例）。還原修正後 5 個案例失敗（已實際確認）。
- 行為變更：本體不是 JSON 物件時，422 的 `detail` 由框架的清單格式變成一句文字「匯入內容必須是 JSON 物件」。這個端點在 OpenAPI 上不再有請求本體的描述。

### 測試結果

Python（Kit）：各 Kit 一個 pytest 行程，`PYTHONPATH` 指向重新組裝的 11 Kit 後端樹，全部通過，合計 808（修理前同樣環境是 767）。

| Kit | 修理前 | 修理後 |
| --- | --- | --- |
| analytical-four-kit | 185 | 191 |
| analytics-kit | 29 | 36 |
| audit-edit-kit | 24 | 25 |
| entry-permission-kit | 74 | 81 |
| factory-core-kit | 31 | 31 |
| generic-forms-kit | 5 | 8 |
| import-pipeline-kit | 32 | 47 |
| logs-ops-kit | 15 | 16 |
| mod-subscription-kit | 27 | 27 |
| platform-core-kit | 198 | 209 |
| query-traceability-kit | 27 | 29 |
| station-data-link-kit | 53 | 53 |
| upload-validation-kit | 47 | 55 |

指令（在工作樹根目錄；`<env>` 是暫存資料夾裡自建的環境，`<asm>` 是組裝輸出）：

```text
PREVIEW_PYTHON=<env>/Scripts/python.exe node services/package/assemble-system.mjs <asm> --recipe <recipe.json>
cd kits/<kit> && PYTHONPATH=<asm>/backend A4_BACKEND=<asm>/backend <env>/Scripts/python.exe -B -m pytest -p no:cacheprovider -q tests
cd kits/factory-core-kit && PYTHONPATH=src/backend <env>/Scripts/python.exe -B -m pytest -p no:cacheprovider -q tests
```

環境說明：
- recipe 是 `docs/thesis-case/form-analysis-compare/delivery-system.recipe.json` 加上 analytics、mod-subscription、factory-core 三個 Kit 的暫存副本（沒有進 repo）。
- 自建環境是 Python 3.13.15，照 `services/preview/requirements.txt` 與 entry-permission、factory-core、platform-core 測試的釘選版本安裝（fastapi 0.136.3）。`asyncpg==0.29.0` 沒有 Python 3.13 的 wheel，這台機器也沒有編譯器，所以沒有裝；測試不需要它。
- analytical-four-kit 需要 torch 等大型套件，改用機器上既有的 `ut-analysis-env`（只讀，沒有安裝任何東西）。
- 正式容器是 Python 3.12，這次沒有在 3.12 或 Docker 內重跑。

Node：`npm.cmd run typecheck` 通過。`npm.cmd test` 通過：Vitest 90 檔、1257 通過、1 略過；案例庫 45 與 18 通過；其餘 node:test 全數通過。另外跑了 `node --test services/package/tests`：111 通過。

署名檢查：`git -c safe.directory=* log main..HEAD --format=%B | grep -ciE 'Co-Authored|Claude'` 為 0。

### 沒有執行的驗證

- 需要 PostgreSQL 的測試（`services/dbtests`、entry-permission 的 `tests/e2e`、`services/package/e2e`）都沒有跑。受影響的是第 4 項的資料列鎖、第 6 項改到的 `test_scopes.py`、第 8 項 `logs-ops` 的 `ESCAPE` 語法。
- 沒有啟動任何服務，沒有對執行中的系統送請求，沒有在預覽或正式容器內驗證。
- 「還原修正後測試會失敗」的確認：最後把所有改過的 `kits/*/src` 檔案一次還原成 main、重新組裝再跑（analytical-four 另外單獨做過）。第 1、8、9、10、11、12、13、14 項的新測試都以斷言失敗。第 3 項的 11 個案例是在測試準備階段出錯（還原後沒有 `_UNCHECKED` 這個名稱），第 4、6 項所在的 entry-permission 整組因為 `test_last_admin.py` 匯入不到 `active_admin_ids` 而無法收集；這三項是「修正拿掉測試就不能通過」，但不是逐一看到斷言失敗。

### 順手看到、沒有修的事

- `npm.cmd run test:kits`（用專案 `.venv` 跑 `kits/platform-core-kit/tests`）在 main 上就有 6 個檔案收集失敗：`.venv` 只有 pytest，這些測試需要組裝後的後端。這次新增的 `test_endpoint_permissions.py` 同樣需要組裝後的後端，所以會變成 7 個。
- `process_import_job_background` 若在背景處理開始前行程就中止，工作會一直停在 UPLOADED，上傳檔也會留著；沒有補償機制。
- `parse_job` 找不到檔案時只記錄錯誤並跳過（`import_v2.py:492` 附近），工作不會因此失敗。

## Codex 審查後的修正（2026-12-03，協調者）

Codex 審查這個分支，回一項 P2：第 4 項（最後一位管理員不可停用）的資料列鎖會死鎖。兩個請求同時停用不同的管理員時，各自先鎖住目標、再去鎖「另一位管理員」，互相等待，資料庫中止其中一個，請求回 500。

修正（`kits/entry-permission-kit/src/backend/app/api/routes_ep_users.py`）：可能讓管理員變少的修改（停用，或改角色），在鎖目標之前先依 id 的順序鎖住所有啟用中的管理員；每個請求照同一個順序取鎖，變成一個等另一個。原本檢查裡的鎖拿掉，改為一般查詢（前一個請求提交後才輪到，看到的是提交後的狀態）。

驗證：

- 端到端測試 `tests/e2e/run_e2e.py` 新增第 50 項：兩位管理員同時互相停用 20 輪，必須一個成功、一個被拒（409，或執行者自己先被停用時的 401）、剩一位啟用中。
- 本機 Docker（Python 3.12.8、PostgreSQL 16.6 容器）照 `tests/e2e/README.md` 的做法執行：修正後 50/50、27/27、29/29，共跑兩次都通過。
- 把 `routes_ep_users.py` 換回修正前的版本跑同一份測試：第 50 項失敗，20 輪中出現 500（另有一次 401）；其餘 49 項通過。所以死鎖確實存在，新檢查也抓得到。
- `kits/entry-permission-kit/tests` 以重新組裝的後端執行：81 通過、60 個子測試通過。
- 沒有重跑：其他 Kit 的測試、`npm.cmd run typecheck`、`npm.cmd test`（這次只改了一個 Kit 的一個路由檔與一份端到端測試）；`services/dbtests` 與 `services/package/e2e` 仍然沒有跑。

### Codex 複審（2026-12-03）：設定檔讀取失敗後不會重試

複審沒有再提死鎖，另回一項 P2，在第 3 項（端點權限設定檔）：檔案在、但當下讀不到（權限或暫時性的讀取錯誤）時，程式仍把這個 mtime 記成「看過了」；修好權限後 mtime 不會變，所以之後都不再讀，要等有人再改一次檔案或重啟才恢復。

修正（`kits/platform-core-kit/src/backend/app/core/permission_config.py`）：只有成功載入、或內容不合法（要改檔案才會好）時才記 mtime；讀不到時不記，下一個請求再試。是否寫日誌另外判斷，同樣的失敗只記一次。

驗證：新增測試 `test_a_file_that_could_not_be_read_is_tried_again_without_being_touched`。在修正前的程式上它以斷言失敗（1 失敗、11 通過）；修正後 12 通過。`kits/platform-core-kit/tests` 全部：210 通過、39 個子測試通過。其他 Kit、`npm.cmd run typecheck`、`npm.cmd test` 沒有重跑。

### Codex 第三輪審查（2026-12-03）：全新的預覽環境讀不到端點權限

前兩輪的項目沒有再被提出。新的一項 P2：第 3 項把「設定檔不存在」改成拒絕之後，預覽環境第一次啟動時設定檔本來就不存在，`services/preview/smoke.mjs` 的「端點權限讀取與寫回」會在 GET 拿到 503。第 3 項的紀錄提過這個行為變更，但當時沒有改預覽，也沒有在預覽容器實測。

修正（`services/preview/app/main.py`）：預覽啟動時，`ENDPOINT_PERMISSIONS_FILE` 指的檔案不存在才寫入一份 `{}`；已經有檔案就不動。只有預覽這樣做，正式系統包仍然是讀不到就拒絕。

驗證：在本機以另一個專案名稱（`kits-rescan-preview`）與埠 18077 建置並啟動一套全新的預覽（沒有動到 `composer-preview`），跑 `smoke.mjs`：「GET /healthz」與「端點權限讀取與寫回」通過，容器內的設定檔內容是 `{}`。跑完已拆除容器、資料卷與映像。

同一次冒煙測試其餘的檢查有 16 項失敗、1 項已知缺口，訊息都是「Tenant not found」或由它連帶：全新的資料卷沒有租戶（`preview.mjs` 自己的訊息也寫「未建立租戶或業務資料」），而 `tenant_resolver.py` 在這個分支上沒有任何變更。所以這些失敗來自我沒有先建立租戶，不是這個分支造成的；但也因此，這次沒有在有租戶的預覽上跑過完整的冒煙測試。

### 第四輪審查與補跑的驗證（2026-12-03）

Codex 第四輪審查（HEAD 2dcbdb1）：沒有發現需要修正的問題。Codex 的環境無法啟動 Python，只做了靜態審查。

account2 在本機 Docker 上補跑（從 2dcbdb1 匯出的副本，容器與資料卷用自己的名稱，跑完已清除；沒有改任何原始碼或測試）：

| 項目 | 結果 |
|---|---|
| `services/dbtests`（真 PostgreSQL，11 個 Kit 的組合，不含 factory-core 與 analytical-four） | 190 通過、0 失敗、0 略過 |
| `services/preview/smoke.mjs`（全新資料卷，先以 `app.preview_seed` 建立租戶） | 24 項中 22 通過、2 失敗。先前沒有租戶時回「Tenant not found」的 16 項全部通過；「端點權限讀取與寫回」通過（GET 200、PUT 200），卷內的 `endpoint_permissions.json` 啟動後內容是 `{}` |
| `services/package/e2e` | 沒有跑成：授權需要至少兩個硬體指紋來源，本機 Docker Desktop（WSL2）讀到的是空的，發不出授權。沒有繞過授權，也沒有改測試。這一項在這個分支上仍然沒有驗證 |

冒煙失敗的 2 項都在 generic-forms-kit（設定欄位回 422，匯入預覽與提交因此跟著失敗）：`smoke.mjs` 送的是舊格式的欄位（`name`、`type: 'text'`），表單定義現在要求 `fieldKey` 與新的型別名稱。這段定義不是本分支改的（來自 D209、D214 的提交）。這是由程式碼判斷的，沒有在 main 上實際跑一次對照；smoke 腳本需要另外修。
