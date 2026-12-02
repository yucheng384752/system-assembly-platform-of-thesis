# DLL 方式適配已部署系統：設計（D245）

狀態：設計與概念驗證（PoC），2026-12-02，分支 `feature/dll-adaptation-poc`（自 main 03a9ac4）。
本文件不改變任何既有決議。凡需要修改既有決議的地方，都列在第 7 節「待 user 決定」，在 user 決定之前，正式系統包、安裝引擎與授權的行為維持原樣。

來源：可行性草案（主資料夾 `Claude outputs/dll-adaptation-feasibility-draft.md`，未進 git）、thread `.codex-claude-mailbox/threads/20261202-dll-adaptation-poc.md`。

## 1. 問題與定位

user 的定位（2026-12-02 原話）：「DLL 主要應對系統更新（例如 aov 更新，或是部分 function 升級等場景）」「DLL 要做」。

因此本設計的目標是：**AoV 更新或部分功能升級時，已部署的系統不必整包重新組裝、重新部署**。
不是要在執行中、不停機地熱換模組。程序內熱換列為反面證據（PoC-3），不是方案。

目前唯一的更新管道是 D213 的完整升級（安裝引擎 `upgrade-plan`、`upgrade`）：

- 停止服務，實測停機約 40 秒（整體 31 至 58 秒）。
- 每次升級都要重新簽發授權（D132），工程師必須帶子金鑰到現場（D130）。
- 只支援只增不改；不支援增減 Kit、改名、刪欄、改型別、跳版、不停機。

斷層：同一張表單，現場可以即時改（D214），從 Composer 改卻必須重新組裝並升級（D229）。

「DLL」在本技術棧的忠實對應：

| DLL 的概念 | 本專案的對應 |
|---|---|
| 穩定匯出介面（ABI） | 模組的載入契約 `module.json`（第 3 節）：路由、入口、capability、平台 API 版本 |
| 匯入表 | `consumes`：依賴的 capability 與主版本 |
| 版本並存 | `modules/<kit>/<version>/` 多版本並存，由簽章清單選定使用哪一版 |
| 載入器拒絕不相容的 DLL | 啟動時的載入器檢查簽章、完整性、平台 API、依賴、結構版本，任何一項不符就不載入並說明原因 |
| 替換 DLL 後重新啟動程序 | 冷替換：只重啟後端容器，不重建映像、不動資料庫與代理 |

傳統的 DLL 替換通常也要重新啟動程序，所以「DLL 方式」不等於不停機熱換。

## 2. 修改分級 L0 至 L7 與處理機制

沿用 D214 的第一、二級，往上擴充。分級是針對「Composer 端的一次修改」，一次修改可能同時含多個級別，以最高者決定走哪條管道。

| 級別 | 內容 | 本質 | 處理機制 | 現況 |
|---|---|---|---|---|
| L0 顯示 | 名稱、顯示文字、順序、新增選項、放寬上下限 | 資料 | Recipe 差異包（PoC-1），執行期套用 | D214 第一級；從 Composer 來要走 D229 升級 |
| L1 驗證收緊 | 選填改必填、收緊範圍、移除選項、停用欄位 | 資料 | Recipe 差異包；但安裝時沒有人能確認影響檢查，依 D229 一律擋下，改由現場表單畫面做 | D214 第二級 |
| L2 加法結構 | 新增選填欄位、新表單 | 資料加 DDL | 表單：差異包（發布服務會 ALTER TABLE ADD）。Kit 資料表：冷替換時跑 Alembic 只增 | D209、D213 |
| L3 破壞性結構 | 改鍵、改型別、刪欄、改唯一鍵 | 資料遷移 | 任何管道都不處理，維持 D209 第 3.3 節「需要工程師」 | 不支援 |
| L4 參數或計畫 | 動作參數、生產參數、guard 門檻 | 資料 | 工廠計畫與 ParameterSet 本來就是執行期資料；差異包只記錄，不套用（見第 4.4 節） | 執行期已有 |
| L5 流程先後 | 連線、子 AoV、節點增刪但不換 Kit | 文件 | 通用系統執行期不受影響（D16）；差異包記錄節點差異，供追溯 | D16 |
| L6 增減 Kit | Kit 組合改變 | 程式 | 模組冷替換（PoC-2）可以技術上做到，但違反 D213「不做增減 Kit」，**待 user 決定**；在決定前走 D213 完整升級（不支援者仍不支援） | D213 不支援 |
| L7 Kit 程式改版 | 同一 Kit 的新版本 | 程式 | 模組冷替換（PoC-2），只重啟後端；若含資料表變更，先跑該 Kit 的 Alembic 分支（只增） | D213 完整升級 |

各級能不能只靠換模組：L0、L1、L4、L5 根本不需要換程式（是資料）；L2、L3 換模組解決不了（要 DDL 與遷移）；只有 L6、L7 是 DLL 真正適用的地方。這是論文要主張的分界：**換模組無法取代資料遷移**（spec 第 492 行附近：「若資料已不可逆變更，不可只回退程式包」）。

分級判定器：

- 表單部分：完全沿用 `platform-core-kit` 的 `form_data/tiers.py`（`classify`、`tier_of`），以產出系統當下的判定為準；差異包不附 Composer 端的預估。
- 節點與 Kit 部分：差異包產生程式依第 4 節規則判定 L5、L6。

## 3. 模組的載入契約（L6、L7）

### 3.1 模組目錄

```
/system/modules/
  modules.lock.json          目前使用的簽章清單
  modules.lock.sig           清單的簽章（RSA-PSS-SHA256，鹽長 32，base64；與授權同一種，見 5.1）
  modules.lock.prev.json     上一份清單（回復用），連同 .prev.sig
  <kit>/<version>/
    module.json              載入契約
    src/app/...              Kit 的後端程式（與正式組裝相同的轉換，見 3.4）
```

一個 Kit 的多個版本並存；清單決定用哪一版。模組目錄與基礎映像分開，所以替換模組不用重建映像。

### 3.2 `module.json`（載入契約）

格式見 `services/dll-poc/schemas/kit-module.schema.json`。欄位：

| 欄位 | 意義 | 對應 DLL 概念 |
|---|---|---|
| `format`、`formatVersion` | 固定 `composer-kit-module`、1 | 檔頭 |
| `kit`、`version` | Kit 代號與語意化版本 | 檔名與版本資源 |
| `platformApi` | `{major, minor}`：需要的平台 API 版本 | 依賴的執行環境版本 |
| `routers` | 進入點：`{module, prefix, tenantScoped}`，模組名稱必須以 `app.api.routes_` 開頭 | 匯出函式 |
| `entryPoints` | 入口宣告（與 `kit.contract.json` 的 `entryPoints` 同格式） | 匯出表的權限說明 |
| `provides` | 提供的 capability 與主版本 | 匯出表 |
| `consumes` | 依賴的 capability 與主版本 | 匯入表 |
| `schema` | `{branch, revisions}`：此版本認得的 Alembic 結構版本；沒有資料表的 Kit 為 `null` | 資料結構版本範圍 |

平台 API：由基礎系統提供的、模組可以 import 的內部模組集合（`app.api.deps`、`app.core.database`、`app.core.logging`、`app.models.core.*` 等）。目前沒有正式列出，Kit 直接 import 彼此的內部模組。PoC 以 `platformApi = 1.0` 代表「目前 main 的 platform-core-kit」，並把 PoC 用到的模組列在 `services/dll-poc/README.md`。**正式化前要先把平台 API 列成清單並加上自動檢查**（見第 8 節）。

### 3.3 相容規則

載入器在啟動時依序檢查，任何一項不符就**不載入該模組**，並以業務語言說明原因與模組名稱；不靜默略過。

| 順序 | 檢查 | 拒絕代碼 | 規則 |
|---|---|---|---|
| 1 | 清單簽章 | `signature` | 簽章不符時整份清單都不採用，所有模組都不載入 |
| 2 | 清單對象 | `system` | 清單的 `systemId` 必須等於本系統的 `systemId`，防止拿別的客戶的清單來套 |
| 3 | 檔案完整性 | `integrity` | 模組目錄內每個檔案的 SHA-256 必須等於清單所記；多出或缺少檔案都拒絕。**在 import 任何程式之前檢查** |
| 4 | 契約格式 | `contract` | `module.json` 必須符合格式，`kit` 與 `version` 必須與清單相同 |
| 5 | 平台 API | `platform-api` | 主版本必須相等；模組要求的次版本不可大於平台提供的次版本 |
| 6 | 依賴 | `dependency` | 每個 `consumes` 的 capability 必須由基礎系統或其他已通過的模組提供，且主版本相等 |
| 7 | 結構版本 | `schema` | 資料庫中該 Kit 分支的目前版本必須在模組的 `revisions` 內；資料庫比模組新（降版）一律拒絕 |
| 8 | 不可覆蓋 | `shadow` | 模組的檔案不可與基礎系統或其他模組的模組名稱相同（不得暗中替換平台程式） |
| 9 | 路由與入口一致 | `route` | 掛上路由後，模組實際提供的路由必須與它的 `entryPoints` 宣告一一對應 |

語意化版本的意義：

- 主版本變更：`provides` 的 capability 有不相容變更，依賴它的模組必須一起換版。
- 次版本變更：新增 capability 或新增選填欄位；舊的依賴者不受影響。
- 修補版本：不改介面。

### 3.4 與正式組裝的關係

模組內的 Python 來源，經過與正式組裝完全相同的轉換（`services/package/assemble-system.mjs` 的 `systemSource`，含 T10 等既有修正）。PoC 的組裝程式直接呼叫它，不複製一份。

### 3.5 已知不是純葉節點的情形

`logs-ops-kit` 不是純葉節點：它的 `app/core/monitoring.py` 會覆蓋 `platform-core-kit` 的空實作（`services/preview/assemble.mjs` 第 195 至 199 行明定的例外）。依規則 8，模組不可覆蓋平台程式。PoC 的處理：

- 模組只包含 `logs-ops-kit` 的路由與 `log_client.py`。
- `monitoring.py` 的覆蓋屬於「平台掛鉤」，留在基礎組裝；它的改版仍走 D213 完整升級。
- 正式化時，這類掛鉤應改成 capability（例如平台提供「日誌寫入器」註冊點），列為後續工作。

## 4. Recipe 差異包（L0、L1、L2、L5 的記錄）

### 4.1 用途

Composer 端比對流程文件的兩個版本（例如已交付的 v1 與修改後的 v2），產生一個簽章的差異包；產出系統以安裝引擎的子命令（或管理員入口，待 user 決定）匯入，**不重建映像、不重新組裝、不重新簽發授權**（後者待 user 決定，見第 7 節）。

### 4.2 格式

格式見 `services/dll-poc/schemas/recipe-patch.schema.json`，重點：

- `format: composer-recipe-patch`、`formatVersion: 1`。
- `base`、`target`：兩版流程文件的 SHA-256；`systemId`：只適用的系統。
- `forms`：每張變更的表單一筆：
  - `op`：`add`（新表單）、`update`（定義變更）。不支援 `remove`（D213 不做刪除），產生時拒絕並說明。
  - `code`、`name`。
  - `baseStamp`：v1 定義的指紋，與 `form_data/delivered.py` 的 `stamp()` 算法完全相同（新表單為 `null`）。
  - `targetStamp`、`definition`：v2 的完整定義，格式與 D229 的 `form_definitions_delivered/<代碼>.json` 相同，由同一支 `delivered-forms.mjs` 的 `deliveredForms()` 產生。
  - 不附 Composer 端預估的級別：級別一律由產出系統以 `tiers.py` 判定，Composer 端若另寫一份判定會形成兩套規則。
- `nodes`：流程節點的差異（L5，只記錄，D16）。形狀沿用 `libs/kit-changelog` 的 `NodeChange`：`op` 為 `add`、`remove`、`edit`，帶 `nodeId`、`nodeName`，`add` 帶 `after`、`remove` 帶 `before`、`edit` 帶 `fields: {欄位: {before, after}}`；排序規則相同（先新增與修改，再移除）。差別只在兩點：多一個 `graphId`（流程文件有多張圖），`fields` 的鍵是流程節點的欄位（`kind`、`name`、`when`、`owner`、`actionId`、`params`、`formId`、`childGraphId`、`durationMin`），而非 Kit 流程的 `subfeatureId`、`capabilityIds`。
- `edges`：連線差異，形狀同 `EdgeChange`，加 `graphId` 與 `kind`（`sequence` 或 `dataflow`，D208 的資料流線）。
- `notApplied`：Composer 端就知道不會套用的項目（例如表單刪除、L3），連同原因一起列出，不靜默丟掉。

### 4.3 套用規則（產出系統端）

套用時完全沿用 D229 的發布服務與衝突規則（`form_data/delivered.py` 的 `_plan`、`_write`，最後呼叫 `publish.py` 的 `publish`），只多一個前置條件：

1. 驗證差異包簽章與 `systemId`。
2. 對每張 `update` 的表單：現場最後一個由交付建立的版本，其指紋必須等於 `baseStamp`；不相等代表差異包不是針對這個系統目前的交付版本產生的，整批拒絕。
3. 其餘完全照 D229：現場改過就衝突、第二級以上擋下、代碼被占用就衝突；整批在同一個交易內、每個代碼先上鎖；任何一張衝突就整批不寫入，並列出每張表單與原因。
4. 套用成功後，把差異包的 `target` 指紋記錄下來，作為下一個差異包的 `base`。

因為現場改表單的規則與 D229 相同，差異包不會蓋掉現場的修改。

套用端需要改 `kits/platform-core-kit` 的後端（新增入口或子命令），依 thread 規則**不直接改**，改的地方列在第 9 節，回報 leader。

### 4.4 不處理的項目

- 動作參數、selectedSubfeatures、featureFlags、productionSettings 等：目前組裝與 Kit 都不讀（草案第 1 節），差異包也不讓它們生效，只列在 `notApplied`。
- 工廠計畫與 ParameterSet：已經是執行期資料，有自己的上傳與核准流程，差異包不繞過它們。

## 5. 信任鏈

### 5.1 誰簽、誰驗

| 物件 | 簽章者 | 驗證者 | 驗證時機 |
|---|---|---|---|
| 系統包（現行，D132） | 根金鑰 | 安裝引擎 | 解壓前 |
| 模組清單 `modules.lock.json`（新增） | 根金鑰（待 user 決定，見第 7 節） | 後端的模組載入器，以 `/system/trust/root.pem`（D130 已有） | 每次後端啟動、import 之前 |
| 差異包（新增） | 根金鑰（同上） | 套用程式 | 寫入資料庫之前 |

PoC 使用專案根金鑰既有的演算法：RSA-PSS-SHA256、鹽長 32、金鑰至少 2048 位元（與 `scripts/security/lib.mjs` 簽授權、`license.py` 驗授權相同）。後端只認這一種，信任的金鑰是別的演算法（例如 Ed25519）也一律拒絕。Node 端用內建 `node:crypto` 簽章，測試機上用 `openssl dgst` 簽（`services/dll-poc/vm/dll.sh sign`，私鑰不離開測試機）；Python 端用已釘選的 `cryptography==50.0.2` 驗章（`services/preview/requirements.txt` 已列，D142 既有依賴），不新增依賴。**測試金鑰在測試執行時產生在暫存目錄，不提交。**

（PoC 初版曾用 Ed25519；改用 RSA-PSS 的原因是後端信任的 `root.pem` 是專案的 RSA 根金鑰，用 Ed25519 簽的清單與差異包在測試機上會全部被拒。）

### 5.2 自檢如何不被繞過

1. **先驗再載**：載入器在 import 模組的任何程式之前，先驗清單簽章與每個檔案的雜湊。未通過的模組，程式一行都不會被執行。
2. **載入器本身受主清單保護**：載入器、`main.py`、`root.pem` 都在基礎系統包裡，受 `system-manifest.json` 逐檔比對（D182）與授權綁的 manifest 雜湊（D132）保護。改載入器來跳過檢查，會先被現場自檢擋下（503）。
3. **自檢延伸到模組目錄**：現場自檢除了 `backend/`、`kits/`，也要用同一份簽章清單比對 `modules/`；並把模組的入口宣告納入路由與入口一致的檢查（D182 的擴充，待 user 確認）。
4. **綁定系統**：清單帶 `systemId`，拿別的客戶的清單會被拒絕。
5. **不能從網頁上傳模組**：上傳模組等於遠端執行程式，模組只能由安裝引擎（工程師在現場、命令列）放入。

限制（D44）：擁有本機管理員權限、能同時修改程式與驗證碼的人仍可繞過，與現行系統包相同，不宣稱更強保證。

### 5.3 授權

現行：授權綁「已安裝 manifest 的確切雜湊」，每次升級重新簽發（D132）。模組不在 manifest 內，有兩種做法：

- (a) 每次換模組也重新簽發授權：完全沿用 D132，但每次都要工程師帶子金鑰到現場，失去「只換一個模組」的大部分好處。
- (b) 授權仍綁主 manifest 雜湊；主 manifest 記錄「模組清單須由根金鑰簽章」的政策，模組清單的簽章由根金鑰保證。換模組不重簽授權。這修改了 D132 的範圍。

PoC 實作 (b) 的技術部分（載入器驗章），**不動 `license_gate.py` 與授權格式**。選哪一個待 user 決定。

## 6. 回復

### 6.1 模組冷替換

1. 新版本放進 `modules/<kit>/<新版本>/`，舊版本保留。
2. 目前的清單改名為 `modules.lock.prev.json`（連同簽章），寫入新清單（先寫暫存檔再改名，避免寫一半）。
3. 備份資料庫（若新版本有結構版本變更才需要；沿用 D213 的 `pg_dump` 與 D215 的還原方式）。
4. 只重啟後端容器。
5. 健康檢查：`/healthz` 通過，且載入報告中該模組為已載入。
6. 失敗時：放回 `modules.lock.prev.json`，再重啟後端；若做過結構版本變更，依 D215 還原資料庫。

模組被拒絕時，系統以「沒有這個模組」的狀態運作還是整體拒絕服務，是政策問題。PoC 的載入器只回報結果；正式化時建議：被拒絕的模組若被其他模組依賴，整體 503（與 D182 的自檢一致）；否則以健康檢查失敗觸發第 6 步回復。

### 6.2 差異包

差異包套用在一個交易內，失敗不留下任何寫入。成功後的退回：產生「反向差異包」（以 v2 為 base、v1 為 target）。但依 D229 與 D214，反向變更常含第二級（例如把新增的選項移除），會被擋下；這與 D213「不提供成功後的一鍵退回」一致，不宣稱能一鍵退回。

## 7. 與既有決議的關係

| 決議 | 內容摘要 | 本設計 | 需要新決議嗎 |
|---|---|---|---|
| D16 | AoV 只驅動設定期 | 沿用。差異包的節點與連線差異只記錄，通用系統執行期不受影響 | 不需要 |
| D130 | 兩層金鑰；根金鑰只簽安裝包與子金鑰憑證 | 模組清單與差異包是新的簽章對象。若由根金鑰簽，擴大了根金鑰的用途 | **待 user 決定**：模組清單與差異包由根金鑰簽，或另設發行金鑰（根金鑰簽其憑證，類似子金鑰） |
| D132 | 授權綁 manifest 雜湊，每次升級重簽 | 第 5.3 節 (a) 沿用、(b) 修改 | **待 user 決定**：換模組或套差異包是否要重新簽發授權 |
| D182 | 現場自檢逐檔比對、路由與入口一致 | 延伸到模組目錄與模組的入口宣告；規則不變，只擴大範圍 | **待 user 確認**擴充範圍（不推翻） |
| D213 | 升級只增不改、停機、不做增減 Kit | L7 冷替換是新的、更小的升級管道，仍停後端、仍只增；L6（增減 Kit）違反「不做增減 Kit」 | **待 user 決定**：(1) 是否允許模組冷替換作為 D213 以外的第二條升級管道；(2) 是否允許不重新組裝就增減 Kit；移除 Kit 時資料保留、封存或刪除 |
| D229 | 交付表單在安裝時發布，現場優先，衝突整批失敗 | 套用規則完全沿用，另加 `baseStamp` 前置條件（更嚴格） | **待 user 決定**：差異包是否可在「安裝或升級」以外的時機套用（安裝引擎子命令 或 管理員頁面）；若由管理員頁面套用，第二級變更是否可在畫面上確認後發布（D229 擋下的理由是安裝時沒有人能確認） |

其他相關但本次不改的決議：D209 第 3.3 節與 D214（破壞性變更需工程師，沿用）、D44（威脅模型，沿用）、D142（以既有 `cryptography` 驗章，沿用）、D150（系統 manifest 欄位，模組清單不加進主 manifest）。

## 8. 前提與尚未解決的問題

1. **平台 API 沒有正式清單**：Kit 目前直接 import 平台與其他 Kit 的內部模組。模組化要求先列出平台 API 並自動檢查（例如掃描模組的 import，只允許清單內的模組）。PoC 只做到 `shadow` 檢查，沒有做 import 白名單。
2. **前端**：目前所有頁面靜態 import 打成單一 bundle，`dist` 在簽章 manifest 內。前端模組化需要 Module Federation 等新依賴（要 user 核准），spec 第 286、288 行也要求不先建外掛框架、禁止任意 JS。**PoC 不處理前端**；L6、L7 若改到前端頁面，仍需重建前端並走 D213。
3. **多 worker、多主機**：目前單 worker，冷替換時只有一個程序要重啟。
4. **版本組合測試**：模組可以個別換版後，組合數量增加；發布前測試閘門（D182 第一層）需要改成「以清單為單位」測試。
5. **入口權限資料庫**：入口宣告由 `entry_points.json` 在啟動時載入；模組的入口需要在啟動時合併進入口目錄。PoC 只檢查一致性，沒有改 `configure_entry_permission`。

## 9. 概念驗證

PoC 程式全部放在 `services/dll-poc/`（Composer 端的差異包產生程式也在這裡），正式組裝路徑沒有 import 它們，現有系統包的行為不變。詳見 `services/dll-poc/README.md` 與 thread 的「結果」。

- PoC-2 模組冷替換：`services/dll-poc/module/`。
- PoC-1 Recipe 差異包：`services/dll-poc/patch/`。
- PoC-3 執行中熱掛的反面證據：`services/dll-poc/hotswap/`。
- 量測計畫：`services/dll-poc/MEASUREMENT.md`。

套用差異包若進入正式系統，需要改 `kits/platform-core-kit` 的地方（本次**沒有改**，列給 leader）：

1. `form_data/delivered.py`：`_plan` 加入 `baseStamp` 前置條件（或新增一個以差異包為輸入、內部重用 `_plan`、`_write` 的函式）。
2. `system_init.py`（組裝樣板，`services/package/templates/`）或安裝引擎：新增 `apply-patch` 子命令，在後端映像內執行，驗章後呼叫第 1 項。
3. 若改為管理員頁面套用：新增路由與入口宣告（`kit.contract.json`），並納入入口權限。
