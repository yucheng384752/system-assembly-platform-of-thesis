# 消融測試結果

由 `run.mjs` 產生，請勿手改；重跑會整份覆寫。說明、預期的依據與發現在上一層的 `README.md`。

## 1. 基準

| 項目 | 內容 |
| --- | --- |
| 來源 | `docs/verification/composer-package-end-to-end/output/my-system-delivery-f01feae3fb26.zip` |
| 流程文件 | 1 個工廠、6 個生產邏輯或子流程、52 個節點、83 條連線、15 張表單、0 條關聯 |
| 重新走一次目前的 Composer | 流程規格與來源不同；系統設定檔與來源不同的欄位：database、workflowRef |
| 由動作推導的 Kit | 10 個；推導時的缺口 3 項、需要人決定的 0 項 |
| 系統設定檔的已選功能 | platform-core-kit、entry-permission-kit、station-data-link-kit、audit-edit-kit、generic-forms-kit、upload-validation-kit、query-traceability-kit、analytical-four-kit、import-pipeline-kit、logs-ops-kit |
| 系統包 | 357 個檔 |
| 後端路由模組 | 24 個 |
| 入口目錄 | 32 個入口、113 條路由 |
| 前端分頁 | analyticalFour、editReasons、forms、dataflows、logs、query、upload |
| 隨系統包帶出的表單定義 | 15 張 |
| 資料庫結構版本 | audit-edit-kit：audit_edit_kit_0001、entry-permission-kit：entry_permission_kit_0002、generic-forms-kit：generic_forms_kit_0002、import-pipeline-kit：import_pipeline_kit_0001、platform-core-kit：platform_core_kit_0003、station-data-link-kit：station_data_link_kit_0004、upload-validation-kit：upload_validation_kit_0001 |
| Python 依賴 | 53 行 |
| 同樣的輸入做兩次 | Composer 的三樣產出逐位元相同；系統包逐檔相同 |

系統包各類別的檔數：

| 類別 | 檔數 |
| --- | --- |
| 後端啟動與初始化程式 | 6 |
| 後端路由接線 | 1 |
| Kit 後端程式 | 221 |
| 表單關聯 | 1 |
| 表單定義 | 15 |
| 交付包說明 | 1 |
| 交付包檢查報告 | 1 |
| 部署檔 | 6 |
| 端點權限 | 1 |
| 入口目錄 | 1 |
| 流程規格的副本 | 1 |
| 前端分頁外框 | 1 |
| 前端頁面原始碼 | 61 |
| Kit 契約與清單 | 20 |
| Kit 流程描述 | 10 |
| 功能流程總表 | 2 |
| 操作手冊 | 3 |
| 資料庫結構版本 | 1 |
| 安裝維運手冊 | 1 |
| 系統設定檔的副本 | 1 |
| Python 依賴 | 1 |
| 組裝檢查報告 | 1 |

## 2. 總表

29 個變體：做出系統包 27 個，沒有做出 2 個；與事前寫下的預期完全相符 28 個，不符 1 個。

| 變體 | 改了什麼 | 級別 | 結果 | 系統設定檔變的欄位 | 系統包變的類別（新增、移除、內容改變的檔數） | 與預期 |
| --- | --- | --- | --- | --- | --- | --- |
| `v01-node-rename` | 上傳的 u3「建立匯入工作並驗證」改名為「建立匯入工作並檢查內容」 | L0 | 做出系統包 | workflowRef | 流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v02-node-when-owner` | 查詢的 q6「修改已匯入的紀錄」填入時機「發現紀錄有誤時」與負責職務「品管」 | L0 | 做出系統包 | workflowRef | 流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v03-edge-reorder` | 管理的 m7「讀取站點設定」與 m8「修改站點設定」先後對調（三條連線改接） | L5 | 做出系統包 | workflowRef | 流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v04-node-delete` | 刪除登入的 l6「登出」與它的兩條連線 | L5 | 做出系統包 | workflowRef | 流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v05-node-add-existing-action` | 查詢新增 q9「再以批號查詢一次」，動作是流程中已有的「以批號查詢紀錄」，接在 q3 之後 | L5 | 做出系統包 | workflowRef | 流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v06-subflow-add` | 上傳的 u7「在表格中修正內容」加一層子流程，裡面一個沒有動作的節點 | L5 | 做出系統包 | workflowRef | 流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v07-action-change-removes-kit` | 管理的 m6 動作由「管理系統日誌檔」改為「稽核事件檢視」；日誌是唯一需要 logs-ops-kit 的動作 | L6 | 做出系統包 | enabledKits、selectedSubfeatures、workflowRef | 後端路由接線（0、0、1）；Kit 後端程式（0、3、1）；交付包檢查報告（0、0、1）；入口目錄（0、0、1）；流程規格的副本（0、0、1）；前端分頁外框（0、0、1）；前端頁面原始碼（0、1、0）；Kit 契約與清單（0、2、0）；Kit 流程描述（0、1、0）；功能流程總表（0、0、2）；操作手冊（0、0、3）；系統設定檔的副本（0、0、1） | 相符 |
| `v08-action-change-adds-kit` | 管理的 m9 動作由「稽核事件檢視」改為「上傳歷史查詢」；後者需要 analytics-kit | L6 | 做出系統包 | enabledKits、selectedSubfeatures、workflowRef | 後端路由接線（0、0、1）；Kit 後端程式（1、0、0）；交付包檢查報告（0、0、1）；入口目錄（0、0、1）；流程規格的副本（0、0、1）；前端分頁外框（0、0、1）；前端頁面原始碼（3、0、0）；Kit 契約與清單（2、0、0）；Kit 流程描述（1、0、0）；功能流程總表（0、0、2）；操作手冊（0、0、3）；系統設定檔的副本（0、0、1） | 相符 |
| `v09-actions-drop-analytical-four` | 分析的 a2、a4、a5 與外部讀取的 x1 改為沒有動作；這四個是需要 analytical-four-kit 的全部動作 | L6 | 做出系統包 | enabledKits、selectedSubfeatures、workflowRef | 後端路由接線（0、0、1）；Kit 後端程式（0、72、0）；交付包檢查報告（0、0、1）；入口目錄（0、0、1）；流程規格的副本（0、0、1）；前端分頁外框（0、0、1）；前端頁面原始碼（0、9、0）；Kit 契約與清單（0、2、0）；Kit 流程描述（0、1、0）；功能流程總表（0、0、2）；操作手冊（0、0、3）；系統設定檔的副本（0、0、1）；Python 依賴（0、0、1） | 不符：系統包變的類別 |
| `v10-node-add-new-kit` | 管理新增 m10「查詢生產計畫」，動作「查詢生產計畫」需要 factory-core-kit | L6 | 做出系統包 | enabledKits、selectedSubfeatures、workflowRef | 後端啟動與初始化程式（0、0、1）；後端路由接線（0、0、1）；Kit 後端程式（24、0、0）；交付包檢查報告（0、0、1）；部署檔（0、0、1）；入口目錄（0、0、1）；求值器（1、0、0）；流程規格的副本（0、0、1）；Kit 契約與清單（2、0、0）；Kit 流程描述（1、0、0）；功能流程總表（0、0、2）；操作手冊（0、0、3）；系統設定檔的副本（0、0、1）；Python 依賴（0、0、1） | 相符 |
| `v11-manual-optional-kit` | 流程頁手動勾選 mod-subscription-kit（訂閱同步）；流程文件不動 | L6 | 做出系統包 | enabledKits、selectedSubfeatures | 後端啟動與初始化程式（0、0、1）；後端路由接線（0、0、1）；Kit 後端程式（5、0、1）；交付包檢查報告（0、0、1）；部署檔（0、0、3）；入口目錄（0、0、1）；Kit 契約與清單（2、0、0）；Kit 流程描述（1、0、0）；功能流程總表（0、0、2）；操作手冊（0、0、3）；資料庫結構版本（0、0、1）；安裝維運手冊（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v12-form-rename` | form-1「P1 擠出紀錄」改名為「P1 押出紀錄」 | L0 | 做出系統包 | workflowRef | 表單定義（0、0、1）；流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v13-field-rename` | form-7 的 field-24「operator」改名為「作業員」 | L0（畫面上是改名；系統包裡連檔案欄名一起變） | 做出系統包 | workflowRef | 表單定義（0、0、1）；流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v14-field-add-optional` | form-7 加 field-25「備註」（文字、選填） | L2 | 做出系統包 | workflowRef | 表單定義（0、0、1）；流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v15-field-required` | form-7 的 field-12「lot no」改為必填 | L1 | 做出系統包 | workflowRef | 表單定義（0、0、1）；流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v16-field-type` | form-7 的 field-23「Finish」由小數改為文字 | L3 | 做出系統包 | workflowRef | 表單定義（0、0、1）；流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v17-field-key` | form-7 的 field-12「lot no」勾為識別欄位（基準的 form-7 沒有識別欄位） | L3 | 做出系統包 | workflowRef | 表單定義（0、0、1）；流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v18-field-range` | form-7 的 field-15「Burr」加下限 0、上限 5 | L1 | 做出系統包 | workflowRef | 表單定義（0、0、1）；流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v19-field-maxlength` | form-7 的 field-24「operator」加最大長度 20 | L1 | 併入交付包被拒 |  |  | 相符 |
| `v20-form-add` | 新增 form-16「批號查詢紀錄」（2 欄），指派給查詢的 q3 | L2 | 做出系統包 | workflowRef | 表單定義（1、0、0）；流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v21-form-delete-only` | 刪除 form-13，上傳的 u17「取消匯入工作」不再有表單 | L3（刪除整張表單；分級表沒有明列） | Composer 擋下 |  |  | 相符 |
| `v22-node-delete-with-form` | 刪除上傳的 u17「取消匯入工作」、它的連線與 form-13 | L5 加 L3（節點與它的表單一起刪） | 做出系統包 | workflowRef | 表單定義（0、1、0）；流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v23-relation-add` | form-1 的「LOT NO.」連到 form-3 的「Semi-finished productsLOT NO」（都是文字） | 分級表沒有明列（D256 起會進系統） | 做出系統包 | workflowRef | 表單關聯（0、0、1）；流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v24-param-number` | 查詢的 q5「依收卷機編號追溯」的收卷機編號由 1 改為 2 | L4 | 做出系統包 | workflowRef | 流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v25-param-boolean` | 上傳的 u3「建立匯入工作並驗證」的「允許重複檔案」設為是 | L4 | 做出系統包 | workflowRef | 流程規格的副本（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |
| `v26-subfeature-deselect` | logs-ops-kit 取消「清理與下載」（cleanup-and-download） | L4（設定值；語意上是減功能） | 做出系統包 | selectedSubfeatures | 系統設定檔的副本（0、0、1） | 相符 |
| `v27-subfeature-option` | query-traceability-kit 的批號查詢，把結果表「lot」欄的顯示名稱改為「批次號碼」 | L4 | 做出系統包 | selectedSubfeatureOptions、uiOverrides | 系統設定檔的副本（0、0、1） | 相符 |
| `v28-production-settings` | 加一個批號格式「{日期}_{流水號}」與一個產品規格（檢驗欄位 form-3 的厚度上限、250 至 400 μm） | L4 | 做出系統包 | productionSettings | 系統設定檔的副本（0、0、1） | 相符 |
| `v29-tab-order` | 把「檔案上傳」分頁移到第一個 | L0 | 做出系統包 | frontendNavigation | 前端分頁外框（0、0、1）；系統設定檔的副本（0、0、1） | 相符 |

## 3. 做出系統包的變體：結構化比對

每一格是與基準的差異；「不變」表示與基準逐項相同。

| 變體 | Kit | 後端路由模組 | 入口（鍵；路由數） | 前端分頁 | 表單定義 | 資料庫結構版本 | Python 依賴 | 系統包未變的檔數 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `v01-node-rename` | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 355／357 |
| `v02-node-when-owner` | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 355／357 |
| `v03-edge-reorder` | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 355／357 |
| `v04-node-delete` | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 355／357 |
| `v05-node-add-existing-action` | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 355／357 |
| `v06-subflow-add` | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 355／357 |
| `v07-action-change-removes-kit` | 減 logs-ops-kit | 減 routes_log_files /api/logs、routes_logs /api/logs | 加 0、減 2；路由 -8 | analyticalFour、editReasons、forms、dataflows、query、upload | 不變 | 不變 | 不變 | 338／357 |
| `v08-action-change-adds-kit` | 加 analytics-kit | 加 routes_analytics  | 加 1、減 0；路由 +3 | analyticalFour、analysis、editReasons、forms、dataflows、logs、query、upload | 不變 | 不變 | 不變 | 346／357 |
| `v09-actions-drop-analytical-four` | 減 analytical-four-kit | 減 routes_analytical_four 、routes_analytics_records  | 加 0、減 8；路由 -36 | editReasons、forms、dataflows、logs、query、upload | 不變 | 不變 | 加 0 行、減 7 行 | 261／357 |
| `v10-node-add-new-kit` | 加 factory-core-kit | 加 routes_factory  | 加 8、減 0；路由 +15 | 不變 | 不變 | 不變 | 加 2 行、減 0 行 | 344／357 |
| `v11-manual-optional-kit` | 加 mod-subscription-kit | 加 routes_mod_subscription  | 加 2、減 0；路由 +3；公開路徑加 /api/mod/subscriptions/webhook | 不變 | 不變 | 加 mod-subscription-kit | 不變 | 341／357 |
| `v12-form-rename` | 不變 | 不變 | 不變 | 不變 | 改 form-1 | 不變 | 不變 | 354／357 |
| `v13-field-rename` | 不變 | 不變 | 不變 | 不變 | 改 form-7 | 不變 | 不變 | 354／357 |
| `v14-field-add-optional` | 不變 | 不變 | 不變 | 不變 | 改 form-7 | 不變 | 不變 | 354／357 |
| `v15-field-required` | 不變 | 不變 | 不變 | 不變 | 改 form-7 | 不變 | 不變 | 354／357 |
| `v16-field-type` | 不變 | 不變 | 不變 | 不變 | 改 form-7 | 不變 | 不變 | 354／357 |
| `v17-field-key` | 不變 | 不變 | 不變 | 不變 | 改 form-7 | 不變 | 不變 | 354／357 |
| `v18-field-range` | 不變 | 不變 | 不變 | 不變 | 改 form-7 | 不變 | 不變 | 354／357 |
| `v20-form-add` | 不變 | 不變 | 不變 | 不變 | 加 form-16 | 不變 | 不變 | 355／357 |
| `v22-node-delete-with-form` | 不變 | 不變 | 不變 | 不變 | 減 form-13 | 不變 | 不變 | 354／357 |
| `v23-relation-add` | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 354／357 |
| `v24-param-number` | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 355／357 |
| `v25-param-boolean` | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 355／357 |
| `v26-subfeature-deselect` | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 356／357 |
| `v27-subfeature-option` | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 356／357 |
| `v28-production-settings` | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 不變 | 356／357 |
| `v29-tab-order` | 不變 | 不變 | 不變 | upload、analyticalFour、editReasons、forms、dataflows、logs、query | 不變 | 不變 | 不變 | 355／357 |

## 4. 改了流程或設定，但系統包只有兩份副本不同的變體

下列 11 個變體的系統包，與基準相比只有「系統設定檔的副本」與「流程規格的副本」不同（或其中之一）；後端、前端、入口目錄、表單定義、部署檔逐檔相同。

| 變體 | 改了什麼 | 級別 | 系統包裡不同的檔 |
| --- | --- | --- | --- |
| `v01-node-rename` | 上傳的 u3「建立匯入工作並驗證」改名為「建立匯入工作並檢查內容」 | L0 | aov/workflow.aov.json、config/system.recipe.json |
| `v02-node-when-owner` | 查詢的 q6「修改已匯入的紀錄」填入時機「發現紀錄有誤時」與負責職務「品管」 | L0 | aov/workflow.aov.json、config/system.recipe.json |
| `v03-edge-reorder` | 管理的 m7「讀取站點設定」與 m8「修改站點設定」先後對調（三條連線改接） | L5 | aov/workflow.aov.json、config/system.recipe.json |
| `v04-node-delete` | 刪除登入的 l6「登出」與它的兩條連線 | L5 | aov/workflow.aov.json、config/system.recipe.json |
| `v05-node-add-existing-action` | 查詢新增 q9「再以批號查詢一次」，動作是流程中已有的「以批號查詢紀錄」，接在 q3 之後 | L5 | aov/workflow.aov.json、config/system.recipe.json |
| `v06-subflow-add` | 上傳的 u7「在表格中修正內容」加一層子流程，裡面一個沒有動作的節點 | L5 | aov/workflow.aov.json、config/system.recipe.json |
| `v24-param-number` | 查詢的 q5「依收卷機編號追溯」的收卷機編號由 1 改為 2 | L4 | aov/workflow.aov.json、config/system.recipe.json |
| `v25-param-boolean` | 上傳的 u3「建立匯入工作並驗證」的「允許重複檔案」設為是 | L4 | aov/workflow.aov.json、config/system.recipe.json |
| `v26-subfeature-deselect` | logs-ops-kit 取消「清理與下載」（cleanup-and-download） | L4（設定值；語意上是減功能） | config/system.recipe.json |
| `v27-subfeature-option` | query-traceability-kit 的批號查詢，把結果表「lot」欄的顯示名稱改為「批次號碼」 | L4 | config/system.recipe.json |
| `v28-production-settings` | 加一個批號格式「{日期}_{流水號}」與一個產品規格（檢驗欄位 form-3 的厚度上限、250 至 400 μm） | L4 | config/system.recipe.json |

## 5. 沒有做出系統包的變體

| 變體 | 改了什麼 | 停在哪裡 | 訊息 | 與預期 |
| --- | --- | --- | --- | --- |
| `v19-field-maxlength` | form-7 的 field-24「operator」加最大長度 20 | 併入交付包被拒 | 流程規格的表單無法帶進系統：表單「P3 沖孔檢驗」（form-7）的欄位「operator」設有最大長度（maxLength），系統的欄位定義沒有這種規則 | 相符 |
| `v21-form-delete-only` | 刪除 form-13，上傳的 u17「取消匯入工作」不再有表單 | Composer 擋下 | 節點「取消匯入工作」的動作「取消匯入」需要一張已建立欄位的標準表單。 | 相符 |

## 6. 與預期不符的項目

| 變體 | 項目 | 事前的預期 | 實際 |
| --- | --- | --- | --- |
| `v09-actions-drop-analytical-four` | 系統包變的類別 | 後端路由接線、Kit 後端程式、交付包檢查報告、入口目錄、流程規格的副本、前端分頁外框、前端頁面原始碼、Kit 契約與清單、Kit 流程描述、功能流程總表、操作手冊、系統設定檔的副本、Python 依賴、組裝檢查報告 | 後端路由接線、Kit 後端程式、交付包檢查報告、入口目錄、流程規格的副本、前端分頁外框、前端頁面原始碼、Kit 契約與清單、Kit 流程描述、功能流程總表、操作手冊、系統設定檔的副本、Python 依賴 |

## 7. 事前寫下的預期與依據

取自 `variants.mjs`（在任何變體執行之前提交）。沒有列在「預期會變」裡的類別，就是預期不變。

| 變體 | 預期結果 | 系統設定檔預期會變的欄位 | 交付包預期會變的檔 | 系統包預期會變的類別 | 依據 |
| --- | --- | --- | --- | --- | --- |
| `v01-node-rename` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 流程規格的副本、系統設定檔的副本 | D16：節點名稱只當文件；組裝程式只讀已選功能與分頁順序（assemble-system.mjs），手冊與功能流程總表不含節點名稱（manual.ts、kitWorkflows.ts）。 |
| `v02-node-when-owner` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 流程規格的副本、系統設定檔的副本 | D16：時機與負責職務只當文件；Composer 沒有身分機制，負責職務不轉成權限（CLAUDE.md 安全基準線「角色只是提示」）。 |
| `v03-edge-reorder` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 流程規格的副本、系統設定檔的副本 | D16、D18：先後連線只表示「在前」，通用系統執行期不讀；deriveKits 只看動作的集合，與順序無關（actions.ts 以 Set 去重）。 |
| `v04-node-delete` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 流程規格的副本、系統設定檔的副本 | 這個節點沒有動作，不參與 Kit 推導；登出按鈕寫在前端外框（frontend.mjs 的 appSource），與流程節點無關。 |
| `v05-node-add-existing-action` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 流程規格的副本、系統設定檔的副本 | deriveKits 以動作識別碼的集合推導（actions.ts 第 42 行 new Set），同一個動作出現幾次結果相同。 |
| `v06-subflow-add` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 流程規格的副本、系統設定檔的副本 | D71、D79：子流程是文件結構；組裝程式不讀流程圖。 |
| `v07-action-change-removes-kit` | 做出系統包 | enabledKits、selectedSubfeatures、workflowRef | aov/kit-workflows.json、aov/kit-workflows.md、aov/workflow.aov.json、config/system.recipe.json、docs/manual-developer.md、docs/manual-mis.md、docs/manual-user.md、validation/report.json | 後端路由接線、Kit 後端程式、交付包檢查報告、入口目錄、流程規格的副本、前端分頁外框、前端頁面原始碼、Kit 契約與清單、Kit 流程描述、功能流程總表、操作手冊、系統設定檔的副本 | D62、D69：Kit 由動作推導；logs-ops-kit 有 2 支路由與一個分頁（config/kits/pages.json），沒有自己的依賴檔與結構版本，所以依賴、資料庫結構版本、部署檔預期不變。 |
| `v08-action-change-adds-kit` | 做出系統包 | enabledKits、selectedSubfeatures、workflowRef | aov/kit-workflows.json、aov/kit-workflows.md、aov/workflow.aov.json、config/system.recipe.json、docs/manual-developer.md、docs/manual-mis.md、docs/manual-user.md、validation/report.json | 後端路由接線、Kit 後端程式、交付包檢查報告、入口目錄、流程規格的副本、前端分頁外框、前端頁面原始碼、Kit 契約與清單、Kit 流程描述、功能流程總表、操作手冊、系統設定檔的副本 | D62、D69；audit-edit-kit 仍被「修正紀錄」需要所以留著。analytics-kit 有 1 支路由與「分析」分頁，沒有自己的依賴檔與結構版本；它的相依（station-data-link、upload-validation）基準已有。 |
| `v09-actions-drop-analytical-four` | 做出系統包 | enabledKits、selectedSubfeatures、workflowRef | aov/kit-workflows.json、aov/kit-workflows.md、aov/workflow.aov.json、config/system.recipe.json、docs/manual-developer.md、docs/manual-mis.md、docs/manual-user.md、validation/report.json | 後端路由接線、Kit 後端程式、交付包檢查報告、入口目錄、流程規格的副本、前端分頁外框、前端頁面原始碼、Kit 契約與清單、Kit 流程描述、功能流程總表、操作手冊、系統設定檔的副本、Python 依賴、組裝檢查報告 | analytical-four-kit 自帶依賴檔（torch 等，services/package/README.md「依賴檔選項」），所以依賴會變；它有多處以 try 包住的匯入，預期組裝檢查報告的 optionalImports 會少幾項（這一項把握較低）。query-traceability-kit 仍被批號查詢等動作需要。 |
| `v10-node-add-new-kit` | 做出系統包 | enabledKits、selectedSubfeatures、workflowRef | aov/kit-workflows.json、aov/kit-workflows.md、aov/workflow.aov.json、config/system.recipe.json、docs/manual-developer.md、docs/manual-mis.md、docs/manual-user.md、validation/report.json | 後端啟動與初始化程式、後端路由接線、Kit 後端程式、交付包檢查報告、部署檔、入口目錄、求值器、流程規格的副本、Kit 契約與清單、Kit 流程描述、功能流程總表、操作手冊、系統設定檔的副本、Python 依賴 | factory-core-kit 沒有前端頁面（pages.json 沒有它），分頁不變；組裝時多帶求值器（assemble-system.mjs 第 182 行）、Dockerfile 多一段、system_init.py 多一段建表（deployment.mjs 的 factoryInit、evaluatorStage），並自帶依賴檔。它的結構版本檔不在 schema_migrations 目錄下，預期 plan.json 不變。 |
| `v11-manual-optional-kit` | 做出系統包 | enabledKits、selectedSubfeatures | aov/kit-workflows.json、aov/kit-workflows.md、config/system.recipe.json、docs/manual-developer.md、docs/manual-mis.md、docs/manual-user.md、validation/report.json | 後端啟動與初始化程式、後端路由接線、Kit 後端程式、交付包檢查報告、部署檔、入口目錄、Kit 契約與清單、Kit 流程描述、功能流程總表、操作手冊、資料庫結構版本、安裝維運手冊、系統設定檔的副本 | D217：選配功能與流程推導的 Kit 合併（catalog.ts 的 selectKits）。mod-subscription-kit 沒有分頁；有 webhook 秘密值，所以 Compose、.env 範例、部署說明、secret_files.py 與維運手冊的 MOD 段落會變（deployment.mjs、assemble-system.mjs 第 195 行）；它帶一個結構版本檔（D213），plan.json 會多一項。 |
| `v12-form-rename` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 表單定義、流程規格的副本、系統設定檔的副本 | D229：流程文件的表單隨系統包帶出，一張一個定義檔（delivered-forms.mjs），名稱取自表單名稱；表單代碼是表單識別碼，不受改名影響。 |
| `v13-field-rename` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 表單定義、流程規格的副本、系統設定檔的副本 | delivered-forms.mjs：欄位沒有另記「檔案中的欄名」時，sourceName 取欄位名稱（D228 只在樣本欄名前後有空白時才自動記入）。所以改名會連同上傳比對用的欄名一起改。 |
| `v14-field-add-optional` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 表單定義、流程規格的副本、系統設定檔的副本 | D229、D214：新增選填欄位屬第一級，升級時自動發布。 |
| `v15-field-required` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 表單定義、流程規格的副本、系統設定檔的副本 | delivered-forms.mjs：required 原樣帶出。 |
| `v16-field-type` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 表單定義、流程規格的副本、系統設定檔的副本 | delivered-forms.mjs 的 TYPES 對照（text 對 string）。組裝與併入不比對舊版定義，所以預期做得出系統包；改型別在已安裝的系統上能否升級是第二階段的事（D214：改型別需工程師）。 |
| `v17-field-key` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 表單定義、流程規格的副本、系統設定檔的副本 | delivered-forms.mjs：isKey 的欄位鍵列入 uniqueKeyFields。 |
| `v18-field-range` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 表單定義、流程規格的副本、系統設定檔的副本 | delivered-forms.mjs：數字欄位的上下限以十進位文字帶出（契約 13.2）。 |
| `v19-field-maxlength` | 併入交付包被拒（訊息含「最大長度」） |  |  |  | Composer 允許文字欄位設最大長度（workflowGraph.ts 的 rulesFor），但系統的欄位定義沒有這種規則；D229 決定拒絕而不是默默丟掉（delivered-forms.mjs 的 UNSUPPORTED_RULES = refuse）。預期交付包做得出來、組裝成功，併入時被拒。 |
| `v20-form-add` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 表單定義、流程規格的副本、系統設定檔的副本 | D229：每張表單一個定義檔。節點的動作不需要表單時仍可擁有表單（workflowGraph.ts 的 nodeErrors 只檢查「需要而沒有」）。 |
| `v21-form-delete-only` | Composer 擋下（訊息含「需要一張已建立欄位的標準表單」） |  |  |  | u17 的動作「取消匯入」需要表單（config/actions.json 的 needs: form）；workflowGraph.ts 的 nodeErrors 會擋下，交付包不產生。 |
| `v22-node-delete-with-form` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 表單定義、流程規格的副本、系統設定檔的副本 | 「取消匯入」是 u17 獨有的動作，但它要的能力由 import-pipeline-kit 提供，該 Kit 仍被「匯入工作追蹤」需要，所以 Kit 不變；系統包少一個定義檔。已安裝系統上那張表單會怎樣是第二階段的事。 |
| `v23-relation-add` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 表單關聯、流程規格的副本、系統設定檔的副本 | D256：已確認的關聯隨系統包帶出，整組一個檔（delivered-forms.mjs 的 deliveredLinks，backend/app/form_links_delivered/form-links.json），安裝時寫成系統的表單關聯。基準已選 station-data-link-kit、沒有關聯，系統包的關聯檔是空清單；所以預期這一個檔的內容改變（多一條關聯），其餘與基準相同。D256 之前的預期是「只留在流程規格裡，系統包與基準相同」（2026-12-02 的結果檔記的是那時的行為）。 |
| `v24-param-number` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 流程規格的副本、系統設定檔的副本 | 動作參數只存在流程規格；組裝程式不讀（Claude outputs 的收斂草案 A2 第 24 點）。 |
| `v25-param-boolean` | 做出系統包 | workflowRef | aov/workflow.aov.json、config/system.recipe.json | 流程規格的副本、系統設定檔的副本 | 同上；產出系統是否允許重複由上傳當下的請求決定，不讀流程規格。 |
| `v26-subfeature-deselect` | 做出系統包 | selectedSubfeatures | config/system.recipe.json | 系統設定檔的副本 | 組裝程式不讀 selectedSubfeatures（assemble-system.mjs 只用 enabledKits、frontendNavigation、name、recipeVersion）。logs-ops-kit 的流程描述只有 log-list 掛子功能，所以功能流程總表不變；手冊只列已選子功能的設定項目，而這個 Kit 沒有設定項目，所以手冊不變。 |
| `v27-subfeature-option` | 做出系統包 | selectedSubfeatureOptions、uiOverrides | config/system.recipe.json | 系統設定檔的副本 | 子功能選項只有 Composer 的預覽讀；組裝程式不讀，產出系統的查詢頁是 Kit 自己的前端原始碼。手冊刻意不讀覆寫值（manual.ts 的註解）。 |
| `v28-production-settings` | 做出系統包 | productionSettings | config/system.recipe.json | 系統設定檔的副本 | UT 實跑紀錄第 1 節與走查文件第 5 節第 6 項已記：批號格式與產品規格沒有帶進產出系統；組裝程式不讀 productionSettings。 |
| `v29-tab-order` | 做出系統包 | frontendNavigation | config/system.recipe.json | 前端分頁外框、系統設定檔的副本 | D224、D225：分頁順序寫在系統設定檔的 frontendNavigation，組裝時決定前端的 App.tsx（frontend.mjs 的 selectedPages 與 appSource）；其他檔案不受影響。 |
