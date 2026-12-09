# 已確認的表單關聯隨交付進入產出系統（D256）

日期：2026-12-08
狀態：已實作（2026-12-08），審查後修正（2026-12-09，見文末「審查後修正」），尚未合併、尚未在測試機或實機驗證。使用者 2026-12-08 核定範圍：K1 至 K6 與所有非 kits/ 的改動；K7（資料流管理頁的唯讀清單）延後；第 9 節各題照建議。實作紀錄、測試結果與未驗證事項在文末「實作紀錄」。以下第 0 至 10 節是核定時的設計原文，沒有改動。
分支：`feature/delivered-form-links`（自 main f3d3fe8 開出）
來源：使用者 2026-12-08 指示「要補關聯交付功能」。設計由規劃代理做唯讀調查後提出，協調者抽查過其中關於 `relations` 無人讀取、消融測試 v23、Kit 手冊「目前沒有畫面」三處證據，其餘行號未逐一複核。
背景：以去識別化資料實測時發現流程規格有 1 條已確認的關聯，執行中的系統表單關聯為 0 條（見分支 `docs/ut-aov-diff` 的 `docs/verification/ut-aov-diff/report.md` 第 7.5、7.6 節）。

---

# D256（暫定）設計：已確認的表單關聯隨交付進入產出系統

唯讀調查，未改任何檔案。基準 main f3d3fe8。行號皆為我這次實際讀到的位置。

## 0. 複核結果

**已確認（讀程式得到）**

- 沒有任何程式讀 `relations`：
- `services/package/delivered-forms.mjs:62` 只取 `workflow.forms`。
- `services/package/merge-delivery.mjs:77-94` 只把表單定義寫入 `backend/app/form_definitions_delivered/`，角色 `delivered-form`；`:101-106` 寫 `delivery.forms` 與 `notCarried`。
- `services/package/templates/system_init.py:83-100` 依序跑 `check_overlap`、`publish_bundled`、`publish_delivered`，遇 `Rejected`/`Busy` 以 `report_reason("forms", …)` 帶出原因。
- 追溯只沿 StationLink：`kits/query-traceability-kit/src/backend/app/api/routes_query_v2.py:188-193` 的說明寫明「Edges follow StationLink only」，`:199-211` 只查 `StationLink`。契約 `docs/form-table-data-contract.md:403` 與 D221 說法相同。
- 追溯是「以批號找紀錄」：已發布表單的紀錄只有在「唯一鍵中文字型別的欄位值等於批號」時才成為節點（同檔 `:88-100`）。
- 系統端 FormLink（`kits/station-data-link-kit/src/backend/app/models/form_link.py:12-30`）：
- 欄位為 `tenant_id`、`from_station_id`、`to_station_id`、`flow_code`、`rules`（`[{from,to}]` 欄位鍵配對）、`sort_order`。
- 唯一鍵是 `(tenant, from, to, flow_code, sort_order)`。
- 沒有任何來源標記欄位。
- 既有檢查可重用：`services/form_links.py:15-33` 的 `read_rules`（欄位須為紀錄欄位、型別相同、1 至 10 組）與 `:36-49` 的 `would_create_cycle`（同一 `flow_code` 內）。自連檢查在 `routes_form_links.py:61-62`。
- 權限：`form_links.manage`（建立、刪除）預設給 admin、manager（`kits/station-data-link-kit/kit.contract.json:46-64`）。API 沒有修改，只有建立與刪除。
- 選用 Kit 的處理已有先例：`kits/platform-core-kit/src/backend/app/core/db_capabilities.py:357-366` 以延後 import 加 `ModuleNotFoundError`（比對模組名）處理未選 station-data-link-kit。
- 停用被關聯引用的欄位會被發布擋下（`form_data/publish.py:48`、契約 13.5），帶入的關聯自動受這層保護。
- D248 沒有改 `relations`：
- `schemas/aov.schema.json:54-64` 的形狀不變，各版本共用同一個 `$defs/relations`。
- 關聯仍以頂層 `formId`、`fieldId` 為端點；D248 只改節點與資料流邊的 `formIds`。
- 本設計只讀 `forms` 與 `relations`、不讀圖，所以第 5、6、7 版都相容。
- Composer 端已保證 D19、D22、D81：`apps/composer-gui/src/workflow.ts:38-53`（端點存在、不自連、型別相同、同一對一條、不成環）與 `workflowGraph.ts:253-256`（同工廠）。
- D232 的引擎只接受 `kind == "forms"`（`services/installer/engine/common.py:113`）。
- 升級已驗證過「在 `form_links` 加可為空的欄位」這條路：`services/package/e2e/upgrade/next_version.py:10` 的探針就是 `form_links.note`。
- 缺口紀錄屬實：`docs/verification/aov-ablation/README.md:171-177`、`variants.mjs:261-266`、`services/dll-poc/patch/recipe-patch.mjs:138`。Composer 輸出頁已寫「已確認的表單關聯」在流程規格內（`apps/composer-gui/src/OutputPage.tsx:25`、`:109`），但沒說它不進系統。

**推測（未執行驗證）**

- `system-manifest.json` 沒有 JSON Schema 約束 `delivery` 的鍵。我只找到 `merge-delivery.mjs:50` 讀它，實作時要再確認安裝引擎的 `package.py` 不檢查角色名稱。
- `read_rules` 不檢查欄位是否停用（從程式看只比型別）。帶入時要不要拒絕停用欄位，見第 2 節檢查項。

## 1. 資料模型與契約

- **檔案**：`backend/app/form_links_delivered/form-links.json`，單一檔。
- 放 `backend/` 的理由與 D229 相同：初始化在後端映像內執行。
- 用單一檔是因為不成環、同一對一條是整組的性質，要整組檢查。
- 命名沿用系統既有的 `form_links`、`rules`、`flow_code`（D02），不另造詞。
- **格式**（Data-First，鍵已是系統端的代碼與欄位鍵，安裝時不必再懂 Composer 文件）：
```json
{ "format": "composer-delivered-form-links", "version": 1, "flowCode": "default",
  "links": [ { "relationId": "rel-1", "fromCode": "form-1", "toCode": "form-3",
               "rules": [ { "from": "field_1", "to": "field_3" } ], "sortOrder": 0 } ] }
```
- `links` 依 `(fromCode, toCode)` 排序，使系統包可重現（D31 的精神）。
- `relationId` 只供訊息與比對差異用，不寫進資料庫。
- **對應規則**（完全沿用 D229，不新增規則）：
- `formId` 就是表單代碼。
- `fieldId` 的連字號換成底線就是欄位鍵（`delivered-forms.mjs:95`）。實作時把這一行抽成共用函式，兩處用同一份。
- `kind: shared-key` 對應一組 `{from, to}`。
- 方向 `from → to` 不變。
- `flowCode` 固定 `default`：追溯的預設流程就是 `default`（`routes_query_v2.py:184`），查詢頁也不帶 `flow_code`（`QueryPage.tsx:50`）。
- **system-manifest**：
- `files` 加一筆，角色 `delivered-form-link`。
- `delivery.formLinks = { count, sha256 }`。
- 沒有關聯時不產生檔案、不加鍵，系統包與 D229 當時逐位元相同（沿用 `merge-delivery.mjs:103` 的做法）。
- **Schema**：
- `aov.schema.json` 不動。
- `package-manifest.schema.json` 不動（設定交付包沒變，關聯本來就在 `aov/workflow.aov.json` 裡）。
- 新檔格式建議先由組裝端與安裝端各自的讀取函式嚴格檢查（鍵集合必須完全相符，與 `bundled.py:27` 的做法一致），不新增 schema 檔。要不要補一份見第 9 節。

## 2. 寫入時機與位置

**組裝時（`merge-delivery.mjs`，在 `deliveredForms` 之後）**

- 靜態檢查，全部列完才拒絕、什麼都不寫：
- 端點的表單與欄位存在於本次交付的表單。
- 不自連。
- 兩端型別相同。
- 同一對最多一條（不分方向）。
- 整體不成環。
- 這些 Composer 已檢查過；這裡是第二道，因為交付包可能不是 Composer 產生的。

**安裝時（新函式 `apply_delivered_links(sessions, tenant_id)`）**

- 位置：`kits/station-data-link-kit/src/backend/app/services/delivered_links.py`。
- 呼叫點：`system_init.py` 在 `publish_delivered` 之後、同一個 `try` 內（約第 96 行後）。
- 用延後 import 加 `ModuleNotFoundError` 判斷 Kit 是否存在。
- 首次安裝與升級同一段程式（`install.py` 與 `upgrade.py` 跑同一支）。

**交易**

- 自己一筆交易，不與 `publish_delivered` 同一筆。
- 理由：同一筆要改 `platform-core-kit` 的 `delivered.py`，多動一個 Kit。
- 分開的代價：關聯失敗時表單已提交。重跑時表單「定義沒變就不動」，所以可重入；升級失敗則由引擎還原備份。
- 交易內先取一把 advisory lock（鍵由 `"delivered-form-links:" + tenant` 雜湊，仿 `delivered.py:51-53`）。
- 讀狀態、全部檢查、全部寫入、提交一次。任何問題整批不寫。

**來源標記（需要改資料表）**

- `form_links` 新增可為空的 `created_by`，交付寫入者記 `composer-delivery`。與 D229 在 `station_schemas.created_by` 的用詞相同。
- 沒有標記就無法分辨「上次交付帶來、這次被拿掉」與「現場自己建的」。
- 替代做法（保留的 `flow_code`，不改表）見第 9 節。

**重複初始化與升級的判定**（以「表單對」為身分，因 D22 保證一對一條）

| 情況 | 處理 |
|---|---|
| 交付有，系統已有同對的交付關聯，`rules` 相同 | 不動 |
| 交付有，系統已有同對的交付關聯，`rules` 不同 | 更新 `rules` |
| 交付有，系統沒有 | 新增 |
| 交付有，現場已建同對、同流程的關聯，`rules` 相同 | 不動、不接管，仍算現場的 |
| 交付有，現場已建同對、同流程的關聯，`rules` 不同 | 衝突，初始化失敗並列出 |
| 交付關聯在系統有，新交付沒有 | 刪除（見第 9 節問題 1） |
| 現場建立的（`created_by` 為空） | 永不更動 |

**未選 station-data-link-kit**

- 組裝時看組裝目錄有沒有 `backend/app/models/form_link.py`（與 `kitForms` 讀組裝目錄同一種做法）。
- 沒有就不寫檔，在 `delivery.formLinksNotCarried = { count, reason }` 列出。
- Composer 輸出步驟同時警告（第 5 節）。
- 安裝時若有檔案卻沒有模組（不該發生），視為錯誤並失敗，不略過。

**安裝時的檢查**（任一不過就整批拒絕）

- 兩端表單都已發布且屬本租戶。
- 欄位是紀錄欄位、型別相同（直接呼叫 `read_rules`）。
- 不自連。
- 檔內同一對一條。
- 與現場既有 `default` 流程的關聯合併後不成環（`would_create_cycle`）。
- 欄位未停用（新增的檢查；停用欄位的關聯永遠不成立）。

**失敗處理**

- 拒絕初始化，不做「記錄後略過」。
- 丟 `Rejected`，訊息逐條列出表單名稱、代碼、欄位與原因，經 `report_reason("forms", …)` 帶到安裝引擎。
- 沿用 `kind: "forms"`，引擎不用改（`common.py:113`）。
- 理由：略過會讓現場以為關聯已在，與 D229「不靜默略過」一致。

## 3. 追溯

- 建議一併改。
- 不改的話，這個功能在產出系統上唯一可見的效果是 `GET /api/form-links` 與 `/api/form-links/{id}/records/{id}` 兩支 API（沒有畫面），加上「停用關聯欄位會被擋」。
- 對使用者幾乎不可見，消融測試的 v23 也只會多一個檔案不同。
- 最小改法（只動 `routes_query_v2.py` 的 `trace_lot` 與 `_published_records_for_lot`，約 40 行）：
1. 延後 import `FormLink`（未選 Kit 時沒有關聯，行為與現在相同）。
2. 讀本租戶、`flow_code` 相符的關聯。
3. `_published_records_for_lot` 另外保留每筆紀錄以欄位鍵為鍵的原始值（目前只回傳以顯示名稱為鍵的 `data`）。
4. 兩張表單間有關聯時，只在「兩筆紀錄每一組 `rules` 的值都相等且非空」時畫邊；站點層級的走訪順序併入現有 `link_map`。
- 不能直接把 FormLink 當 StationLink 用：StationLink 的邊是「同批號的所有紀錄互連」，而 FormLink 的規則可能不是批號欄位，直接併入會畫出錯的邊。
- 這個最小改法的限制（要寫進決議）：
- 節點仍只來自「唯一鍵等於批號」的紀錄。
- 關聯欄位不在對方唯一鍵裡的紀錄不會被找到。例如 v23 的 form-3「Semi-finished productsLOT NO」剛好在鍵裡所以可見，其他情況不一定。
- 完整做法（沿關聯以值查另一端，仿 `linked_records`，要定深度與筆數上限）建議另立一案。

## 4. 系統畫面

- 建議做唯讀清單，可獨立核准、可延後。
- 位置：`generic-forms-kit` 的「資料流管理」頁（`DataflowPage.tsx`）。
- 該頁已因 D209 拒絕已發布表單，使用者正是在這裡找不到關聯。
- 加一段「已發布表單的關聯」：來源表單、目的表單、相連欄位、來源（設定交付包或現場）。
- 資料來自 `GET /api/form-links` 與既有的表單清單。
- `station-data-link-kit` 沒有前端，另開一頁要登記 `config/kits/pages.json`，成本較高。
- 明確不做：在畫面上建立、刪除、修改關聯。

## 5. Composer 端

- `OutputPage.tsx`：
- 有關聯且已選「站點資料串聯」時，顯示「N 條已確認的關聯會隨系統包帶入，安裝後即生效」。
- 有關聯但未選時，顯示警告並指出要加哪個功能。
- 設定交付包本身不變。
- `deliveryPackage.ts:70` 的 README 文字補一句同樣的說明。
- 消融測試：
- `variants.mjs:261-266` 的 v23 預期改為系統包多一個 `delivered-form-links` 檔，`basis` 改寫。
- `README.md` 第 7 節第 1 項把 v23 從「沒有帶進系統」移出，第 2 項「會讓系統不同的修改」加上表單關聯。
- `results/` 需重跑產生，不手改。
- `recipe-patch.mjs:138`：差異包仍不套用關聯，`notApplied` 保留，原因改為「表單關聯由完整升級帶入（D256），差異包不處理」。`services/dll-poc/tests/patch.test.mjs` 若比對文字要一起改。

## 6. 安全與權限

- 寫入在初始化程序內直接經資料庫，不經 HTTP、沒有身分，租戶固定為 `DEFAULT_TENANT_ID`。
- 檔案在系統包的 `files` 清單內有 SHA-256，受既有的簽章與完整性檢查保護。
- 內容只有代碼與欄位鍵，寫入前以既有規則驗證，經 ORM 寫入，不組 SQL 字串。
- 之後的修改與刪除沿用 `form_links.manage`（admin、manager）。現場能不能刪交付帶入的關聯見第 9 節問題 1。
- 訊息只含表單名稱、代碼、欄位名稱，不含資料庫錯誤，符合 D232 的輸出保護。

## 7. 測試計畫

每個測試檔開頭寫明為什麼重要：關聯決定哪些紀錄被當成同一批的前後站。帶錯比沒帶更糟；帶入失敗卻不說，現場會以為追溯是完整的。

**單元測試（不需資料庫）**

- `services/package/tests/merge-delivery.test.mjs`：
- 關聯轉成檔案且代碼與欄位鍵依 D229 對應。
- 沒有關聯時系統包與以前相同。
- 未選 Kit 時列在 `formLinksNotCarried` 而不寫檔。
- 端點不存在、自連、型別不同、同對兩條、成環各自拒絕且不寫任何檔。
- `kits/station-data-link-kit/tests/`：檔案格式的讀取（多鍵、少鍵、非 JSON 皆拒絕）、差異計算（新增、更新、刪除、不動）為純函式。
- `apps/composer-gui/src/output.test.tsx`：有關聯時，已選與未選 Kit 兩種文字。
- 消融測試 v23 的新預期。

**資料庫測試（`services/dbtests/test_delivered_links.py`，PostgreSQL）**

- 首次安裝後關聯存在，且依關聯取得到另一端紀錄。
- 再跑一次不多一筆。
- 新交付改欄位則更新。
- 新交付移除則刪除，且現場自建的不受影響。
- 現場同對不同規則為衝突，訊息點名、什麼都不寫。
- 與現場關聯合併成環時拒絕。
- 表單未發布或欄位已停用時拒絕。
- 失敗時印出一行 `SYSTEM_INIT_REASON`。
- 兩個初始化同時跑不重複寫。
- 沒有 Kit 模組時不做任何事也不報錯。
- 追溯（併入 `test_query_published.py`）：
- 有關聯且值相等才有邊。
- 值不同沒有邊。
- 沒有 Kit 時結果與現在相同。
- 資料範圍外的紀錄不出現。
- 結構：`test_schema_versions.py` 既有的「逐版遷移與 `create_all` 相同」要涵蓋新欄位。

**組裝與部署後實測**

- 測試機以帶關聯的流程規格組裝、安裝，不跑任何腳本。
- 查 `GET /api/form-links` 與流程規格一致。
- 上傳兩張表單同批號的資料，追溯頁看得到邊。
- 以移除一條關聯的新版走 `upgrade`，確認該條消失、其餘不變。
- 沿用 `docs/verification/system-forms-from-composer/` 的寫法另立一份紀錄。

## 8. 改動清單、順序與規模

**kits/ 的改動（需逐項核准）**

| 項 | 檔案 | 改動 | 必要性 |
|---|---|---|---|
| K1 | `kits/station-data-link-kit/src/backend/app/models/form_link.py` | 加可為空的 `created_by` | 必要（若採來源欄位） |
| K2 | `kits/station-data-link-kit/src/backend/app/schema_migrations/station_data_link_kit/0004_*.py` | 新增欄位的版本檔 | 隨 K1 |
| K3 | `kits/station-data-link-kit/src/backend/app/services/delivered_links.py`（新檔） | 讀檔、檢查、比對、寫入 | 必要 |
| K4 | `kits/station-data-link-kit/src/backend/app/api/routes_form_links.py` | `_link` 回傳多帶 `created_by`（1 行） | 畫面需要 |
| K5 | `kits/station-data-link-kit/tests/` 與手冊 `manuals/kits/station-data-link-kit/…/mis.md:37`、`developer.md` | 測試與說明 | 隨 K3 |
| K6 | `kits/query-traceability-kit/src/backend/app/api/routes_query_v2.py` | 追溯沿表單關聯畫邊（第 3 節） | 建議 |
| K7 | `kits/generic-forms-kit/src/frontend/src/pages/DataflowPage.tsx` | 唯讀清單 | 可延後 |

- `platform-core-kit` 不需要改。
- Kit 的 `workflow.aov.json` 與 `CHANGELOG.md` 是否要補節點待確認：交付帶入不是 API 能力，我判斷不需要。

**非 kits/ 的改動**

- `services/package/delivered-forms.mjs`：抽出欄位鍵函式，新增 `deliveredLinks`。
- `services/package/merge-delivery.mjs`：寫檔與 manifest。
- `services/package/templates/system_init.py`：呼叫。
- `services/package/tests/merge-delivery.test.mjs`、`services/dbtests/test_delivered_links.py`、`test_query_published.py`。
- `apps/composer-gui/src/OutputPage.tsx`、`deliveryPackage.ts` 與測試。
- `docs/verification/aov-ablation/variants.mjs`、`README.md`。
- `services/dll-poc/patch/recipe-patch.mjs`。
- `docs/decision-log.md`（D256）、`docs/project-spec.md` §12、`docs/form-table-data-contract.md` 第 16 節、`docs/installation-operations-manual.md`。

**實作順序與每步驗證**

1. 組裝端（`deliveredLinks`、`mergeDelivery`）。驗證：`npm.cmd test` 的 merge-delivery 測試。
2. K1、K2。驗證：結構版本測試、升級 e2e。
3. K3 加 `system_init`。驗證：`services/dbtests/run.sh` 的新測試。
4. K6。驗證：`test_query_published.py`。
5. Composer 文字與消融測試。驗證：`npm.cmd run typecheck`、`npm.cmd test`，重跑消融。
6. K4、K7。驗證：前端建置與頁面操作。
7. 測試機實測。
8. 文件與決議。

**規模估計**

- 產品程式約 350 至 450 行，其中 kits/ 約 230 行、6 至 7 個檔。
- 測試約 450 至 550 行。
- 文件另計。

## 9. 需要使用者決定的開放問題

1. **新版交付拿掉一條關聯時，系統裡那條要怎麼處理？現場刪掉交付帶入的關聯後，下次升級又該如何？**
 - 建議：交付帶入的關聯以 Composer 為準，拿掉就刪，現場刪了下次升級會再帶回。要永久拿掉就在 Composer 取消。
 - 理由：系統沒有編輯畫面，不刪的話被取消的關聯會一直影響追溯而沒人看得到；刪關聯不刪任何紀錄。
 - 代價：與 D229「現場改過就不動」不對稱。若要對稱，需要另存刪除紀錄，改動較大。
2. **流程規格有關聯、卻沒有選「站點資料串聯」時，組裝應該怎麼反應？**
 - 建議：照樣組裝，在系統包列出未帶入的數量與原因，Composer 輸出步驟警告。
 - 理由：既有的流程（含論文案例）可能有關聯而沒選這個功能，直接拒絕會讓原本能出的包出不來。
3. **用什麼方式標記「這條關聯是交付帶來的」？**
 - 建議：`form_links` 加可為空的 `created_by`。
 - 理由：資料自己說明來源，與 D229 用詞一致，升級加可為空欄位已驗證過。
 - 另一種不改表的做法是保留一個 `flow_code` 專給交付用。但那是把流程代碼挪作來源標記，追溯還得另外處理多個流程。
4. **追溯要做到哪裡？**
 - 建議：這一輪只做「已找到的批號紀錄之間，依關聯規則值相等才連線」，沿關聯去找批號以外的紀錄另立一案。
 - 理由：後者要定深度、筆數上限與資料範圍的行為，風險與測試量都大得多。
5. **產出系統要不要有畫面看到這些關聯，放哪裡？**
 - 建議：在「資料流管理」頁加唯讀清單。可與本案分開核准。
6. **初始化成功時，帶入、更新、刪除了哪些關聯要不要讓現場看得到？**
 - 現況：引擎只在失敗時讀一行原因，成功時的輸出全部丟棄。
 - 建議：這一輪不擴充引擎，靠畫面清單與 API 查看；要進升級報告的話另案擴充 D232。
7. **關聯衝突時整個初始化失敗，是否接受？**
 - 建議：接受。與 D229 一致，且升級失敗會自動還原。
8. **新檔案格式要不要補一份 JSON Schema？**
 - 建議：先不補，由兩端讀取函式嚴格檢查。等差異包（D245）也要帶關聯時再補。

## 10. 與論文的關係

- **補上的一段**：AoV 設定到系統的對應中，「表單之間的關聯」從只當文件（消融測試暫歸 L5）變成會改變產出系統的設定。「真正會讓系統不同的 AoV 修改」由三種（動作集合、表單、分頁順序）變四種。
- **做完並實測後可以寫**：
- 在 Composer 確認的表單關聯，不需任何人或腳本另外設定，安裝後即存在於系統，且符合同一組限制（D22 與系統端檢查一致）。
- 重複安裝與升級不重複、不靜默略過。
- 若第 3 節一併做：同批號的紀錄依已確認的關聯在追溯圖上相連。
- **仍不能寫**：
- 「任一表單紀錄可經已確認的關聯連到前後步驟的紀錄」（`docs/project-spec.md` 的可追溯性定義）。追溯仍以批號找節點，非批號的共用欄位只在兩端都被批號找到時才連得起來。
- 多欄位關聯、跨工廠關聯、關聯基數。
- 不重新部署就更新關聯（差異包仍不處理）。
- 動作參數、子功能選項等其餘 L4、L5 設定進入系統。
- 任何效能或大量資料下的追溯主張。

### Critical Files for Implementation

- services/package/merge-delivery.mjs
- services/package/delivered-forms.mjs
- services/package/templates/system_init.py
- kits/station-data-link-kit/src/backend/app/services/form_links.py
- kits/query-traceability-kit/src/backend/app/api/routes_query_v2.py

---

# 實作紀錄（2026-12-08）

分支 `feature/delivered-form-links`，開工時先併入 main（e75ac65，無衝突）。沒有合併回 main、沒有推送。決議寫入 `docs/decision-log.md` 的 D256。

## 提交

| 提交 | 內容 |
|---|---|
| 8476145 | 組裝端：`deliveredLinks`、`fieldKeyOf`、`mergeDelivery` 寫關聯檔與 manifest，測試 |
| 411d1b9 | K1、K2：`form_links.created_by` 與結構版本 `station_data_link_kit_0004` |
| b7abae5 | K3：`delivered_links.py`、`system_init.py` 呼叫、Kit 單元測試、資料庫測試 |
| b9b2797 | K6：追溯沿表單關聯畫邊、Kit 單元測試、資料庫測試 |
| 81c921c | 修正：`system_init.py` 維持純 ASCII（見「與設計不同之處」第 5 點） |
| 735c1fb | 補測試：追溯只讀所追溯流程的表單關聯 |
| 80c554b | K4：`/api/form-links` 回傳多帶 `created_by`，資料庫測試 |
| 53b208b | Composer 輸出步驟與交付包說明的文字，元件測試 |
| 其後兩個提交 | 消融測試預期與 dll-poc 文字；手冊、規格、契約、維運手冊、決議與本紀錄（雜湊見 `git log`） |

## 改了哪些檔

kits/（都在核定的 K1 至 K6 內）：

- `kits/station-data-link-kit/src/backend/app/models/form_link.py`（K1）
- `kits/station-data-link-kit/src/backend/app/schema_migrations/station_data_link_kit/0004_form_link_created_by.py`（K2，新檔）
- `kits/station-data-link-kit/src/backend/app/services/delivered_links.py`（K3，新檔）
- `kits/station-data-link-kit/src/backend/app/api/routes_form_links.py`（K4）
- `kits/station-data-link-kit/tests/test_delivered_links.py`（K5，新檔）
- `kits/query-traceability-kit/src/backend/app/api/routes_query_v2.py`（K6）
- `kits/query-traceability-kit/tests/test_query_trace.py`（K6 的測試；見「與設計不同之處」第 6 點）

沒有改 `platform-core-kit`、`generic-forms-kit`，也沒有改任何 Kit 的 `workflow.aov.json`、`CHANGELOG.md`、`kit.contract.json`。

非 kits/：`services/package/delivered-forms.mjs`、`merge-delivery.mjs`、`templates/system_init.py`、`tests/merge-delivery.test.mjs`；`services/dbtests/test_delivered_links.py`（新檔）、`test_query_published.py`、`test_group_two.py`、`README.md`；`apps/composer-gui/src/OutputPage.tsx`、`deliveryPackage.ts`、`output.test.tsx`；`docs/verification/aov-ablation/variants.mjs`、`summary.mjs`、`README.md`；`services/dll-poc/patch/recipe-patch.mjs`；`manuals/kits/station-data-link-kit/c4b2b7b-ui.1/mis.md`、`developer.md`；`manuals/kits/query-traceability-kit/c4b2b7b-ui.1/mis.md`、`developer.md`；`docs/decision-log.md`、`project-spec.md`、`form-table-data-contract.md`、`installation-operations-manual.md`。

## 測試結果

都在本機執行。資料庫與 Python 測試用本機 Docker 的暫時容器（名稱 `d256-` 開頭，沒有對外發布連接埠，結束後連同資料卷與網路刪除），沒有使用測試機。

| 類別 | 指令 | 結果 |
|---|---|---|
| 型別檢查 | `npm.cmd run typecheck` | 通過 |
| 全部前端與 node 測試 | `npm.cmd test` | 結束碼 0。vitest 92 檔、1294 項通過、1 項略過（既有的「未涵蓋」）；其後各組 node 測試全部通過、0 失敗 |
| 組裝與打包 | `node --test services/package/tests` | 121 項通過、0 失敗、0 略過（併入交付包 28 項，其中新增 10 項） |
| 差異包 | `node --test services/dll-poc/tests/*.test.mjs` | 19 項通過、0 失敗 |
| 資料庫（PostgreSQL 16.6） | `services/dbtests/run.sh`，全新資料庫，組裝的系統含 vertical-slice 的七個 Kit 加 `query-traceability-kit` | 214 項通過、0 失敗、4 項略過（`test_analytics_published.py`，這次的組裝沒有 `analytics-kit`）；194 個子測試通過。新增：`test_delivered_links.py` 21 項、`test_query_published.py` 4 項、`test_group_two.py` 1 項 |
| Kit 單元測試（Python 3.12.8 容器，`PYTHONPATH` 為組裝後的後端） | 每個 Kit 各自 `pytest tests` | 八個 Kit 全部通過，共 554 項：platform-core 213、entry-permission 81、station-data-link 89、upload-validation 55、import-pipeline 47、generic-forms 8、audit-edit 25、query-traceability 36 |
| 改壞程式確認測試會失敗 | 在暫時的組裝副本上逐一改壞後跑對應測試 | 17 種改法（共執行 19 次）全部被測試擋下。第一輪「追溯讀所有流程的關聯」沒有被擋下，補了 735c1fb 的測試後擋下 |
| 消融測試 | `run.mjs <工作目錄> --only <變體>`，29 個變體逐一執行，只印結果、不改寫 `results/` | v23 與新的預期相符（系統包多一個關聯檔）。23 個相符；v05、v06、v10 丟出 `TypeError`，v20、v21 與預期不符，這五個在 main（e75ac65）上結果相同，是 D248 之後 `variants.mjs` 沒有跟著改，與本案無關、沒有處理；v09 是 README 第 6 節已記的不符 |

沒有執行的：

- 升級 e2e（`services/package/e2e/upgrade`，需要測試機）。只確認 `next_version.py good` 對改過的 Kit 仍套得上（它在 `form_link.py` 的 `sort_order` 那一行之後加 `note` 欄位）。
- 設計第 7 節的「組裝與部署後實測」整段：沒有在測試機安裝帶關聯的系統包，沒有以安裝引擎製造關聯衝突看顯示，沒有走升級（新增、更新、刪除關聯），沒有在追溯頁上看邊。
- Composer 輸出步驟沒有在瀏覽器看過。
- `docs/verification/aov-ablation/results/` 已於 2026-12-09 併入 main 的變體修正後重跑（a239c8d）：29 個變體 28 個相符，不符的是 v09（既有記載）。

## 與設計不同之處

1. **交付沒有關聯檔時，先前交付帶入的關聯會被刪除。** 設計的判定表只寫「交付關聯在系統有，新交付沒有：刪除」，沒有講「新交付一條關聯都沒有、所以沒有檔」的情況。實作把沒有檔案當成空的一組，所以最後一條被拿掉時也會刪。副作用：一個沒有併入任何設定交付包的系統包拿去升級，也會刪掉先前交付帶入的關聯（現場自建的不受影響）。這符合「以 Composer 為準」，但值得協調者知道。
2. **比對交付關聯的身分用「來源、目的」有方向的一對**，不是設計寫的「表單對」。方向相反的新交付會被當成刪舊加新；方向相反的現場關聯會在成環檢查被擋下。檔內「同一對只有一條」仍不分方向檢查。
3. **現場已在同一對表單建了多筆關聯時**（API 允許不同序號），只要其中一筆欄位相同就不動；全部不同才算衝突。系統已有這一對的交付關聯時，現場另外加的關聯不算衝突（設計表的第一、二列優先）。
4. **沒有選用 `station-data-link-kit` 時，組裝不檢查關聯**，只數有幾條列進 `formLinksNotCarried`。理由是核定的做法「照樣組裝」：這時若因關聯不合規則而拒絕，原本做得出的包會做不出來。
5. **`system_init.py` 的一句中文訊息以跳脫字元寫成**。`services/package/tests/package.test.mjs` 從標準輸入編譯這個範本，Windows 上以主控台的字碼頁解讀，範本原本是純 ASCII；執行時的訊息不變。關聯檔的位置另外寫成模組常數 `DELIVERED_LINKS_FILE`，測試才指得到別處。
6. **`kits/query-traceability-kit/tests/test_query_trace.py` 也改了**。這個檔以固定順序的假資料庫回應測追溯；追溯多讀一次表單關聯後，原本的測試在含 `station-data-link-kit` 的組裝上會壞，所以把讀關聯的函式一併換成測試指定的內容，並新增 7 項。設計的 K6 只列了路由檔，沒有列測試檔。
7. **消融測試的 `summary.mjs` 也改了**（加一個檔案分類「表單關聯」）。設計只提 `variants.mjs` 與 `README.md`；不加的話新的檔會被歸到「Kit 後端程式」，v23 的預期寫不出設計要的樣子。
8. **Composer 的測試放在 `output.test.tsx`，直接呈現輸出頁元件**，不經整個 App。提示放在「下載設定交付包」按鈕與它的訊息之後，不推動主要操作；未選功能時的文字不寫步驟名稱，只寫要加選的功能名稱。
9. **追溯的站點走訪**：兩張表單之間有關聯、但沒有任何一對紀錄值相等時，目的表單的紀錄仍排在來源表單之後（深度加一），只是沒有邊。設計第 3 節第 4 點寫「走訪順序併入現有 link_map」，這是它的結果。
10. **`manuals/kits/query-traceability-kit` 的兩份手冊也改了**：原文寫「連線仍只依站點關聯，不依已發布表單之間的關聯」，K6 之後不再成立。
11. 設計第 0 節「推測」的兩項已確認：安裝引擎與其他程式都不檢查 `system-manifest.json` 的角色名稱與 `delivery` 的鍵；`read_rules` 不檢查欄位是否停用，所以安裝端另外加了這項檢查。

## 沒做到與需要決定的事

- K7（資料流管理頁的唯讀清單）依核定延後。現在要看交付帶入了哪些關聯，只能用 `GET /api/form-links`（每筆帶 `created_by`）。
- 測試機實測（設計第 7 節末段）沒有做，需要另外安排；論文裡「安裝後即存在於系統」目前的證據是 PostgreSQL 上的初始化步驟測試，不是實機安裝。
- 消融測試 `results/` 是否整批重跑改寫，以及 D248 之後壞掉的五個變體由誰修，需要協調者決定。
- 上面第 1 點（沒有關聯檔時刪除先前交付帶入的關聯）若不是使用者要的行為，改法是把「沒有檔案」當成「不處理」，但那樣最後一條被取消的關聯就不會被刪。
- 併入後，`docs/verification/ut-aov-diff/report.md`（另一個分支）第 7.5、7.6 節記的「關聯為 0 條」可以用新的系統包重驗。

---

# 審查後修正（2026-12-09）

Codex 與另一份獨立審查（唯讀）都判「需修正」。以下逐項記錄改法與提交；上面「實作紀錄」是 2026-12-08 的原文，其中「與設計不同之處」第 1 點（沒有關聯檔就刪除）與第 9 點（走訪併入表單關聯）已被這裡的修正取代，「測試結果」的數字以本節為準。

## 逐項

| 項目 | 提交 | 改法 |
|---|---|---|
| Codex 1（P1）缺檔被當成清空；協調者 A | 212bbbd | 安裝端：沒有關聯檔就不讀不寫、不開交易（回 `None`）。組裝端：有併入設定交付包且系統有 `station-data-link-kit` 時一定寫關聯檔，沒有關聯時是 `links: []`，`delivery.formLinks = {count: 0, sha256}`；只有讀到空清單才刪除先前交付帶入的關聯。未選該 Kit 時仍不寫檔。決議 D256、規格、契約、維運手冊、Kit 手冊、dbtests 說明、消融測試的預期與 README 同步。讀 `delivery.formLinks` 的程式：全 repo 只有寫入端 `merge-delivery.mjs`，Composer 輸出頁與 dll-poc 都不讀它（輸出頁讀的是流程文件的 `relations`），沒有把 count 0 當成有關聯的地方 |
| Codex 2（P1）追溯的計算量；協調者 B | a72f40b | 表單關聯不再併入走訪。走訪回到只沿 `StationLink`（與 main 相同），往下一站只走一次；表單關聯的連線在走訪之後計算，目的端依規則欄位的值建索引、來源端逐筆查表，工作量與紀錄數加連線數成正比 |
| Codex 3（P2）新增關聯後紀錄消失；協調者 B | a72f40b（程式）、8877739（測試與文件） | 同一個重構：哪些紀錄是節點只由 `StationLink` 的走訪決定，表單關聯只加線與決定深度（兩種關聯合起來的最短距離，不設上限） |
| Codex 4（P2）關聯檔讀不到時原因到不了引擎 | cdc176d | 讀檔的 `OSError`（除了檔案不存在）轉成 `Rejected`，訊息只有檔名、原因類別與處理方式，不轉送作業系統的錯誤文字 |
| C（P2）其他流程的交付關聯一併刪除沒有測試 | d20de28 | 行為還在（讀到關聯檔時適用），補了以另一個流程代碼交付的測試 |
| D（P2）維運手冊 | 3e4f0cb | 補上：成功時看不到異動與查看方式、現場刪除後升級會帶回、現場改建不同欄位後每次升級衝突與兩種解法、安裝期間不要改關聯 |
| E 規則比對與順序無關 | f95b9bc | `same_rules` 以配對的集合比較 |
| E 空值定義不一致 | a72f40b、8877739 | 沒有改 `linked_records`。追溯的定義（`null` 與空字串都算空）寫進函式說明、契約第 18 節與手冊，並有測試釘住 |
| E 安裝期間現場同時建關聯 | bea743f | 寫入時的 `IntegrityError` 轉成 `Rejected`（「安裝期間現場的表單關聯或表單有了變動……請稍後再執行一次」），不轉送資料庫錯誤文字；沒有改 `create_form_link` |
| E 測試名稱說順序卻沒驗順序 | 7bf6674 | 替身記錄呼叫順序，斷言為內附表單、交付表單、交付關聯 |
| E 輸出頁的 `aria-describedby` | c215887 | 有提示時把 `relation-delivery` 列入下載按鈕的描述 |
| E `sort_order` 不更新 | 沒有改程式 | 見下方「已知限制」 |
| F 方向反過來、數值與日期 | d63a4c5 | 兩項資料庫測試；追溯端另有 Kit 單元測試（在 a72f40b） |
| F 從 0003 升到 0004 | 12e68c7 | dbtests 做得到：以去掉 0004 的版本檔從無到有建庫、寫入一筆關聯，再跑真正的升級，確認版本、資料列與 `created_by` 為空 |

## 與審查建議不同之處

1. **沿 `StationLink` 走訪的深度上限照舊會丟掉節點**（九個站以 `StationLink` 串成一條時只回六個）。協調者 B 建議「走訪結束後把還沒進 nodes 的紀錄補上」；沒有照做，因為同一則訊息也要求「沒有 Kit 或沒有關聯時回應與 main 完全相同」，而這個截斷是 main 既有行為、有既有測試（`test_a_chain_longer_than_the_depth_limit_stops_at_the_limit`）。現在的保證是：設定表單關聯不會讓任何原本會出現的紀錄消失。`StationLink` 長鏈的截斷要不要改，請另外決定。
2. **第 2、3 項的程式修正在同一個提交（a72f40b）**。兩個問題的原因是同一件事（表單關聯併入走訪），拆不成兩個各自能通過測試的程式提交；第 3 項另有只含測試與文件的提交。
3. **比對次數的上限比建議的緊**：建議是 3×50 不超過 2×50×50；測試用 3×60，斷言剛好 4×60 次讀取（兩對表單、兩端各讀一次）。
4. **節點的深度**：有表單關聯連到已找到的紀錄時，深度改以最短距離重算且不設上限（七張表單的鏈是 0 到 6）。審查只要求節點完整；深度超過 5 是這個做法的結果，前端以深度排序與縮排，沒有上限的假設。
5. C、F、E 的幾項測試原本寫在同一個檔的同一次修改裡，提交時依項目拆開；中間各提交沒有個別重跑整套，最後的狀態有。

## 測試結果（最後的狀態，全部在本機）

| 類別 | 通過 | 失敗 | 略過 | 說明 |
|---|---|---|---|---|
| `npm.cmd run typecheck` | 通過 | 0 | 0 | |
| `npm.cmd test` | vitest 92 檔 1294 項，其後各組 node 測試全過 | 0 | 1 | 結束碼 0；略過的是既有的「未涵蓋」 |
| `node --test services/package/tests` | 123 | 0 | 0 | 併入交付包 30 項 |
| `node --test services/dll-poc/tests/*.test.mjs` | 19 | 0 | 0 | |
| `services/dbtests/run.sh`（PostgreSQL 16.6，全新資料庫） | 223，另 194 個子測試 | 0 | 4 | 略過的是 `test_analytics_published.py`（這次的組裝沒有 analytics-kit）。`test_delivered_links.py` 28 項、`test_query_published.py` 11 項、`test_schema_versions.py` 15 項 |
| 八個 Kit 的單元測試（Python 3.12.8 容器） | 567 | 0 | 0 | station-data-link 95、query-traceability 43，其餘與先前相同 |
| 與 main 的追溯逐項比對 | 4000 組隨機資料全部相同 | 0 | 0 | 站點、紀錄、`StationLink`（含循環與多流程）隨機產生，沒有表單關聯；節點、順序、深度、連線逐項相同。一次性的檢查，腳本沒有進 repo |
| 改壞程式確認測試會失敗 | 12 種改法（共執行 16 次）全部被擋下 | | | 缺檔當成清空、空清單不刪、讀檔錯誤放行、轉送原始錯誤文字、每個來源重讀全部目的、每筆紀錄重走整條鏈、表單關聯併回走訪、空字串互連、不刪離開的流程、規則以清單比較、資料庫的拒絕放行、關聯在表單之前也寫 |
| 消融測試 | 23 個相符 | | | 29 個變體逐一以 `--only` 重跑，不改寫 `results/`。不符或失敗的六個與先前相同（v05、v06、v10、v20、v21 在 main 上相同；v09 是 README 已記的那一項） |

容器與網路名稱都以 `d256-` 開頭，沒有對外發布連接埠，結束後已連同資料卷刪除；沒有碰任何既有容器、映像、資料卷與網路。

## 已知限制

- **`sort_order` 不更新**：交付關聯更新時只改規則，序號維持建立時的值。組裝端一律寫 0，所以目前沒有影響；之後若交付的序號會變，這裡要一起改。
- **沿 `StationLink` 的走訪深度上限（5）仍會讓更遠的站不出現**，與 main 相同（見上方第 1 點）。
- **追溯與 `linked_records` 對空字串的定義不同**：追溯把空字串當成空值，`linked_records` 只把 `null` 當成空值。沒有統一。
- **安裝與現場同時改關聯**：現場建立關聯的路由不取安裝的鎖。同一對、同一序號撞在一起時初始化會失敗並說明原因；不同序號或會形成循環的組合不會被資料庫擋下，這次沒有處理。
- **沒有 Kit 而有關聯檔時**，`system_init.py` 以 `exists()` 判斷檔案在不在；這一步若因權限失敗，仍是作業系統的錯誤，不會有原因行。組裝端不會產生這種系統包。

## 仍未驗證

- 測試機與實機：安裝帶關聯的系統包、以安裝引擎看關聯衝突或讀不到關聯檔時的顯示、升級（新增、更新、刪除關聯；沒有併入交付包的升級保留關聯）、追溯頁上的邊。
- 升級 e2e（`services/package/e2e/upgrade`）沒有重跑。
- Composer 輸出步驟沒有在瀏覽器看過。
- 大量資料下追溯的實際耗時沒有量；只以讀取次數驗證不隨紀錄數相乘。
- `docs/verification/aov-ablation/results/` 已於 2026-12-09 併入 main 的變體修正後重跑（a239c8d）：29 個變體 28 個相符，不符的是 v09（既有記載）。

## 複審（2026-12-09）

獨立審查代理複審 212bbbd 到 50e47c5，結論可併入，沒有 P1 或 P2。以下 P3 沒有在這個分支處理，留待後續：

1. 關聯檔不是 UTF-8 或巢狀極深時，讀檔的錯誤（`UnicodeDecodeError`、`RecursionError`）不會轉成原因行；安裝失敗但不寫不刪。
2. 關聯檔有重複的 `links` 鍵時取最後一個；只有手改或損毀的檔會發生。
3. 追溯讀取表單關聯規則時的租戶條件沒有測試保護（拿掉後既有測試仍通過）；站點 id 各租戶獨有，目前沒有實際外洩。
4. 「有併入交付包且選了 Kit 時一定寫關聯檔」的前提是交付包含流程規格；缺它時不寫檔也不報錯（未實際驗證）。
5. 關聯欄位在整批紀錄都是同一個值時，連線數仍是兩端紀錄數相乘（3 站各 1000 筆同值為 200 萬條、同步 2.7 秒）。以批號當關聯鍵就是這種情形；量級與 main 的 `StationLink` 相同，不是退步，但「不隨紀錄數相乘」的說法要加上這個條件。
6. `StationLink` 與方向相反的表單關聯並存時，回應的連線成環；前端只依深度排序，不會出錯。

複審實際執行：兩個 Kit 的單元測試（43、95）、資料庫測試四個檔（89，另 43 個子測試）、併入交付包測試 30、輸出步驟測試 12、main 與分支追溯的 8000 組隨機比對（0 不符）、12 種改壞程式（11 種被測試擋下，第 3 點是沒擋下的那一種）。沒有執行：完整 typecheck 與 `npm test`、其餘資料庫與 Kit 測試、升級 e2e、瀏覽器與實機。
