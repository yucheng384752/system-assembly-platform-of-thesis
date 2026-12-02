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
