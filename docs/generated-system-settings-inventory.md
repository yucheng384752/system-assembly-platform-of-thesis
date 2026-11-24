# 產出系統的設定項盤點（Q12 的依據，2026-11-15）

盤點對象：分支 `feature/thesis-form-analysis-reproduction` 的 `f943e3f`。只讀程式，沒有執行。設定名稱都從程式的讀取處取得；來源專案的 `.env` 沒有讀。本檔不含任何秘密值，也不含物料代碼、分條機名稱等現場值。

Q12 的問題：復現案例需要一些設定值才會與來源行為相同，但產出系統目前沒有管道把它們送進後端。本檔列出有哪些設定、誰讀、缺了會怎樣。

## 1. 現況：設定值進入產出系統的管道

設定要到達後端程序，現在只有三條路，全部是固定清單：

1. **安裝時輸入的公開值**。`services/installer/engine/install.py` 23 行的 `PUBLIC_ENV` 只允許八個名稱：`POSTGRES_USER`、`POSTGRES_DB`、`DEFAULT_TENANT_ID`、`SYSTEM_ID`、`PROXY_BIND`、`HTTP_PORT`、`LICENSE_BLOCK_WINDOW`、`LICENSE_TIMEZONE`。其他名稱即使輸入也不會寫進 `.env`。
2. **部署範本寫死的值**。`services/package/templates/docker-compose.yml` 的後端環境區段只列出第 1 點的四個與一批固定值（`ENVIRONMENT`、`AUTH_MODE`、`USE_GENERIC_SCHEMA`、`UPLOAD_TEMP_DIR`、`LOG_DIR`、授權與自我檢查的檔案路徑）。後端容器只看得到這個區段列出的名稱。
3. **秘密檔**。`secret_files.py` 把 `<名稱>_FILE` 指到的檔案讀成環境變數；範本掛了 `database_url`、`secret_key`、`entry_permission_jwt_secret`、`postgres_password`，選了訂閱功能時多一個 `mod_webhook_secret`。

範本裡唯一依 Recipe 內容變動的地方是訂閱功能的兩個佔位符（`services/package/deployment.mjs` 110 行）。也就是說，「依選用的功能加入設定」已有一個先例，但只此一處。

Kit 的子功能可以宣告設定值（`kits/form-analysis.kit-manifest.json` 427 行的「P1/P2/P3 相容層」宣告了 `LEGACY_TABLE_CODES_CSV` 與 `PDF_WINDER_TABLE_CODES_CSV`），但組裝系統包時只看 Recipe 選了哪些 Kit，不讀子功能，所以這些宣告目前到不了部署範本。

## 2. 復現案例需要、但目前送不進去的設定

「缺了會怎樣」是讀程式的判斷，未實測。

| 名稱 | 讀取處 | 預設 | 缺了會怎樣 | 是否秘密 | 值可否入 repo |
|---|---|---|---|---|---|
| `LEGACY_TABLE_CODES_CSV` | `platform-core-kit` `core/config.py` 307；`import_v2.py` 1484；`system_init.py` 40 | 空 | 匯入作業找不到表單代碼而被拒；即使有代碼，也會寫進通用紀錄表而不是三道製程的表。新資料模型定案後這項可能不再需要 | 否 | 表單代碼，已出現在 repo |
| `PDF_WINDER_TABLE_CODES_CSV` | `upload-validation-kit` `services/pdf_conversion.py` 342 | 空 | 轉檔結果不會依收卷機拆分，匯入的筆數與來源不同 | 否 | 同上 |
| `PDF_SERVER_URL` | `core/config.py` 84 | 空 | PDF 轉檔不可用（U14 至 U18） | 否（位址） | 測試用假服務的位址可以；現場位址待 user 決定 |
| `PDF_SERVER_TIMEOUT_SECONDS` | `core/config.py` 94 | 1800 | 有預設，不設也能跑 | 否 | 可 |
| `PDF_SERVER_MAX_CONCURRENT` | `core/config.py` 101 | 3 | 有預設 | 否 | 可 |
| `PDF_SERVER_TABLE` | `core/config.py` 109 | 空 | 視轉檔服務是否要求；未確認來源基準用什麼值 | 否 | 可 |
| `VALID_MATERIALS_CSV` | `platform-core-kit` `config/constants.py` | 空 | 常數查詢（X3）與驗證用的物料清單與來源不同 | 否 | 待 user 決定可否入 repo |
| `VALID_SLITTING_MACHINES_CSV` | 同上 | 空 | 分條機清單與來源不同 | 否 | 待 user 決定可否入 repo |
| `SLITTING_MACHINE_DISPLAY_NAMES_CSV` | 同上 | 空 | 分條機只顯示編號，沒有名稱 | 否 | 待 user 決定可否入 repo |
| `ANALYTICS_CONFIG_PATH` | `analytical-four-kit` `services/analytics_external.py` 89 | 來源的外部資料夾路徑 | 三條分析路由（A2、A4、A5）回錯誤：找不到設定檔 | 否（路徑） | 路徑可；設定檔內容屬 Q15 |
| `ANALYTICS_ARTIFACTS_DIR` | 同檔 123 | 來源的外部資料夾路徑 | 分析產出的六條路由回找不到 | 否（路徑） | 路徑可；產出檔內容屬 Q15 |
| `ANALYTICS_MERGED_CSV_PATH` | 同檔 96 | 來源的外部資料夾路徑 | 未確認哪條路由用到 | 否（路徑） | 同上 |
| `ANALYTICAL_FOUR_PATH` | 同檔 75 | 來源的外部資料夾路徑 | 無影響：引擎已在 Kit 內，這個值讀了但不再使用 | 否 | 不需要 |
| `ANALYTICS_RATE_LIMIT_REQUESTS_PER_MINUTE` | `analytical-four-kit` `config/analytics_config.py` 32 | 90 | 有預設 | 否 | 可 |
| `ANALYTICAL_FOUR_DATA_DIR` | `analytical-four-kit` `analytical_four/settings.py` 51 | 程式內的預設資料夾 | 分析 Kit 原有功能的設定、執行紀錄、回饋存放處；容器內若不是掛載的磁碟區，重建容器後資料消失。未確認範本是否已處理 | 否（路徑） | 可 |

另外，路徑類的三項（`ANALYTICS_CONFIG_PATH`、`ANALYTICS_ARTIFACTS_DIR`、`ANALYTICAL_FOUR_DATA_DIR`）光有環境變數不夠，還要有檔案放在容器看得到的位置；範本目前只掛了 `/system/data`、`/system/permissions`、`/system/license` 等固定位置。

## 3. WP-H 新增的設定（2026-11-16 已實作，D211）

依 Q4、Q5 的決定，登入限流與鎖定可設定。設計表的七項對應十個環境變數，都屬於 `entry-permission-kit`，全部不是秘密值，產品預設維持現況，復現案例要設成與來源相同。本節先前列的「空白帳號是否回 401 並計數」不在設計表內，已更正為下表。

| 設計表的項目 | 環境變數 | 產品預設 | 本案例 |
|---|---|---|---|
| 登入限流：是否開啟 | `ENTRY_PERMISSION_LOGIN_THROTTLE` | off | on |
| 登入限流：時間窗秒數、門檻 | `ENTRY_PERMISSION_LOGIN_THROTTLE_WINDOW_SECONDS`、`ENTRY_PERMISSION_LOGIN_THROTTLE_MAX_FAILURES` | 開啟時必填 | 60、5 |
| 登入限流：計數鍵是否含來源位址 | `ENTRY_PERMISSION_LOGIN_THROTTLE_BY_ADDRESS` | 開啟時必填 | on |
| 登入限流：不存在的帳號是否計數 | `ENTRY_PERMISSION_LOGIN_THROTTLE_UNKNOWN_ACCOUNTS` | 開啟時必填 | on |
| 改密碼限流：是否開啟、時間窗、門檻 | `ENTRY_PERMISSION_PASSWORD_THROTTLE`、`..._WINDOW_SECONDS`、`..._MAX_FAILURES` | off | on、60、10 |
| 改密碼舊密碼錯誤的回應 | `ENTRY_PERMISSION_WRONG_CURRENT_PASSWORD_STATUS` | 400 | 401 |
| 帳號鎖定：是否開啟 | `ENTRY_PERMISSION_ACCOUNT_LOCKOUT` | on | off |

「值怎麼到後端」已做：選填的安裝輸入（`install.py` 的 `ATTEMPT_ENV`），有提供才寫入安裝目錄的 `.env`，部署範本以 `${名稱:-}` 傳給後端。「值從哪裡來」（第 6 節的第一個問題）仍未決定，精靈畫面沒有這些欄位。第 1 節「公開的安裝輸入八個」的數字是合併 D210 與本項之前的狀況。

## 4. 已有管道、不屬於 Q12 的設定

列出來只為了完整，這些不需要新的決定。

- 秘密值（只列名稱與用途）：`database_url`（資料庫連線）、`postgres_password`（資料庫初始化）、`secret_key`（後端簽章）、`entry_permission_jwt_secret`（登入憑證簽章）、`mod_webhook_secret`（訂閱通知驗證，選了訂閱功能才有）。都走秘密檔。
- 公開的安裝輸入：第 1 節的八個。
- 範本固定值：`ENVIRONMENT`、`AUTH_MODE`、`USE_GENERIC_SCHEMA`、`UPLOAD_TEMP_DIR`、`LOG_DIR`、`ENDPOINT_PERMISSIONS_FILE`、`LICENSE_FILE`、`LICENSE_ROOT_KEY_FILE`、`SYSTEM_MANIFEST_FILE`、`GUARD_RESULT_FILE`、`LICENSE_STATE_FILE`。

## 5. 程式會讀、但復現案例不需要動的設定

`platform-core-kit` 的 `Settings` 另有約三十個欄位（上傳大小上限、連線池、CORS、稽核事件開關、監控服務位址、舊的金鑰驗證與初始管理者等），以及日誌的八個環境變數、`GENERIC_FORMS_ASYNC_THRESHOLD_MB`、訂閱功能的 `MOD_API_BASE_URL`。預設值即可運作；其中幾項值得注意：

- `MOD_API_KEY` 是秘密值，以環境變數讀取（`mod-subscription-kit` 的路由檔），沒有走秘密檔，範本也沒有傳入。訂閱功能不在本案 Recipe 內，這裡只記錄現象。
- `AUDIT_EVENTS_ENABLED` 預設關閉。M9（查稽核事件）要有資料，可能需要打開；屬於 WP-C，未確認來源基準的值。
- `USE_GENERIC_SCHEMA` 範本寫死為開啟，但現行 Kit 程式沒有讀它（只有基線的參考檔讀）。
- `MAX_UPLOAD_SIZE_MB` 預設 10。來源基準的上限若不同，上傳過大檔案的行為會不同；未確認。
- `secret_key` 欄位在程式裡有一個寫死的預設字串（`core/config.py` 143 行）。產出系統由秘密檔覆寫，不影響本案，但屬於應另案處理的現象。

## 6. 判斷

以下是我的判斷，不是事實。

1. Q12 實際上是兩個問題：**值從哪裡來**（Kit 的子功能宣告、Recipe、安裝時輸入、或三者的組合），以及**值怎麼到後端**（放寬安裝白名單與範本的固定清單）。第二個是機械性的；第一個決定了「設定是產品的一部分還是現場的一部分」。
2. 第 2 節的設定性質不同，可能不適合同一條路：
   - 表單代碼類（前兩項）是「這個系統有哪些表單」，跟著 Recipe 或 Kit 的子功能走比較合理；新資料模型可能讓它們消失。
   - 現場值（物料、分條機、轉檔服務位址）每個安裝地點不同，比較像安裝時輸入。
   - 分析的檔案路徑牽涉檔案本身怎麼提供，要與 Q15 一起決定。
3. 不論選哪條路，都要動 `services/installer/engine/install.py` 的白名單與部署範本，可能還要動組裝程式；這些不在安全修復分支的檔案清單內，但安裝程式有自己的測試與決議，動之前應先確認。
4. 物料與分條機的值是否可以進 repo（測試 fixture、Recipe、文件），需要 user 明確回答；在此之前測試只用自編的值。
