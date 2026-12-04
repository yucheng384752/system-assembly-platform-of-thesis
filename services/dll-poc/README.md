# DLL 方式適配：概念驗證（D245）

設計見 `docs/dll-adaptation.md`。本目錄全部是概念驗證，**不是正式組裝路徑**：`services/package/` 沒有任何檔案 import 這裡的程式（`tests/module.test.mjs` 有檢查），現有系統包、安裝引擎與授權的行為不變。

| 目錄 | 內容 |
|---|---|
| `schemas/` | 模組載入契約、簽章模組清單、Recipe 差異包的格式 |
| `module/` | PoC-2：Kit 模組化冷替換 |
| `patch/` | PoC-1：Recipe 差異包 |
| `hotswap/` | PoC-3：執行中熱掛的反面證據（獨立實驗，不進產品路徑） |
| `vm/` | 量測 M1 至 M5 用：開發機的準備程式、測試機的執行腳本（見下方「VM 量測」） |
| `tests/` | 上述的測試 |
| `MEASUREMENT.md` | 量測計畫 |

簽章一律用專案根金鑰既有的演算法：RSA-PSS-SHA256、鹽長 32、金鑰至少 2048 位元（與授權相同，`scripts/security/lib.mjs`、`license.py`）。驗章端只認這一種。

## 執行測試

Node 部分（不需要 Python）：

```text
node --test services/dll-poc/tests/*.test.mjs
```

Python 部分需要 `services/preview/requirements.txt` 釘選的套件（不需要 asyncpg，只 import 不連資料庫）。請在 repo 外建立虛擬環境，**不要裝進專案的 `.venv`**：

```text
python -m venv <repo 外的目錄>/venv
<venv>/python -m pip install -r services/preview/requirements.txt   （Windows 上 asyncpg 0.29.0 沒有 3.13 的 wheel，可先去掉這一行）
PREVIEW_PYTHON=<venv 的 python> <venv 的 python> -B -m unittest services/dll-poc/tests/test_cold_swap.py services/dll-poc/tests/test_measure_selfcheck.py services/dll-poc/tests/test_patch_verify.py services/dll-poc/tests/test_loader_dependents.py services/dll-poc/tests/test_loader_list_and_routes.py -v
```

`PREVIEW_PYTHON` 給組裝程式的 `check_tree.py` 用，與正式組裝相同。

## PoC-2：Kit 模組化冷替換

| 檔案 | 作用 |
|---|---|
| `module/module.mjs` | 把一個 Kit 的後端建成模組（`build`）、產生並簽章模組清單（`lock`）、放回上一份清單（`restore`） |
| `module/module_loader.py` | 後端啟動時讀簽章清單、檢查九項相容規則、載入模組的路由 |
| `module/assemble-modular.mjs` | PoC 專用的組裝變體：先跑**未修改的**正式組裝，再加入載入器與 `main.py` 的一行呼叫，並更新 `system-manifest.json` 中這兩個檔案的雜湊。加 `--measure-selfcheck` 時另加量測用的自檢替代（下一列） |
| `module/selfcheck_modules.py` | **只供量測用**的自檢替代（見下方「量測用的自檢替代」） |

操作順序（指令）：

```text
node services/dll-poc/module/assemble-modular.mjs <系統目錄> --recipe <不含 logs-ops-kit 的 Recipe>
node services/dll-poc/module/module.mjs build --kit logs-ops-kit --version 1.0.0 --modules <模組目錄>
node services/dll-poc/module/module.mjs lock --modules <模組目錄> --system <systemId> --sequence 1 --key <私鑰 PEM> logs-ops-kit@1.0.0
（重啟後端）
node services/dll-poc/module/module.mjs build --kit logs-ops-kit --version 1.1.0 --modules <模組目錄> --kits <新版 Kit 目錄>
node services/dll-poc/module/module.mjs lock --modules <模組目錄> --system <systemId> --sequence 2 --key <私鑰 PEM> logs-ops-kit@1.1.0
（重啟後端；失敗時 restore 後再重啟）
```

`lock` 把 `--key <私鑰>` 換成 `--out <檔案>` 時只寫出未簽章的清單、不放進模組目錄，供私鑰不在本機時到測試機上簽（`vm/dll.sh install-lock`）。

清單與差異包的 `systemId` 是系統包 `system-manifest.json` 的 `systemId`，也就是 Recipe 的 `name`；安裝引擎要求它與安裝時的 `--system-id` 相同。

後端讀取的環境變數：`MODULES_DIR`（預設 `/system/modules`）、`LICENSE_ROOT_KEY_FILE`（預設 `/system/trust/root.pem`，D130 既有的根公鑰）、`SYSTEM_MANIFEST_FILE`、`SYSTEM_KITS_DIR`、`MODULES_STATE_FILE`（最近一次接受的清單的紀錄，要放在送清單的人寫不到的地方，不可放在模組目錄；沒有設定或空白時不檢查清單是否比載入過的舊，每次啟動的日誌都會寫明。規則見設計文件 6.1）。

## PoC-1：Recipe 差異包

| 檔案 | 作用 |
|---|---|
| `patch/recipe-patch.mjs` | Composer 端：比對兩版流程文件，產生差異包並簽章。表單用組裝程式同一支 `deliveredForms()` 轉換；節點差異沿用 `libs/kit-changelog` 的 `NodeChange` 形狀加 `graphId` |
| `patch/apply_patch.py` | 產出系統端：驗章、驗系統代號、逐張以 `read_bundled` 檢查定義並核對指紋，再呼叫 `form_data/delivered.py` 的 `_plan`、`_write`（D229 規則），加上 `baseStamp` 前置條件；一個交易、全有或全無 |
| `schemas/recipe-patch.schema.json` | 差異包格式 |

| `patch/apply_main.py` | M2 的套用進入點：在後端容器內執行，信任的根金鑰、系統代號、租戶、資料庫都從系統本身讀（`LICENSE_ROOT_KEY_FILE`、`SYSTEM_MANIFEST_FILE` 的 `systemId`、`DEFAULT_TENANT_ID`、`DATABASE_URL` 的祕密檔），不從命令列。輸出一行 JSON；結束碼 0 已套用或無需變更、2 被拒（沒有寫入）、3 鎖等候逾時（沒有寫入）、1 其他 |

```text
node services/dll-poc/patch/recipe-patch.mjs <已交付的流程文件> <新的流程文件> --out <差異包.json> --system <systemId> [--key <私鑰 PEM>]
（不給 --key 只寫出未簽章的差異包）
python /dll/patch/apply_main.py <差異包.json>        （後端容器內；<差異包.json>.sig 放在旁邊）
```

測試：

- `tests/patch.test.mjs`（Node）：只有定義變了的表單進差異包；定義與新系統包會帶的一字不差；刪除表單、換動作、改參數列入 `notApplied` 並標級別；節點差異的形狀與順序同 kit-changelog；簽章。
- `tests/test_patch_verify.py`（主機 Python，不需資料庫）：Node 算的指紋與真實 `delivered.stamp()` 相同；驗章、改過的位元組、別的系統、指紋不符、不合系統規則的定義都被拒絕。
- `tests/test_apply_patch_db.py`（真實 PostgreSQL，放進 `services/dbtests` 的工作目錄執行，見該處 README；把本檔、`patch/apply_patch.py`、`patch/apply_main.py` 複製到工作目錄的 `dbtests/`）：AoV 更新成為新的交付版本；新表單建立並發布；同一個差異包再套一次不變；現場改過的表單不被覆蓋且整批不寫入；第二級變更被擋；以舊的交付版本產生的差異包被擋；把已交付的表單當新表單被擋；指紋不符在上鎖前被擋。進入點 `apply_main.py` 以獨立程序執行：已簽章的差異包套用並回報；別的金鑰簽的、別的系統的、第二級變更都以結束碼 2 回報且沒有寫入。

PoC-1 的限制（未做的部分）：

- 套用端沒有接上安裝引擎子命令或管理員頁面（要改 `kits/platform-core-kit`，依 thread 規則只列出，見設計文件第 9 節）。
- 套用成功後沒有記錄「目前的 target 指紋」供下一個差異包核對：目前以「最後一個交付版本的指紋」代替，效果相同，但沒有記錄整份流程文件的版本。
- 節點與連線差異只記錄，系統端不讀（D16）。
- 沒有反向差異包（回復），理由見設計文件第 6.2 節。

## PoC-2 補充：平台 API 1.0（PoC 用到的部分）

`logs-ops-kit` 的路由用到的平台模組：`app.api.deps`（`get_current_tenant`）、`app.core.database`（`get_db`）、`app.models.core.tenant`（`Tenant`）、`app.core.logging`（`get_logger`）。正式化前要把平台 API 完整列出並自動檢查模組的 import（設計文件第 8 節第 1 項），PoC 沒有做。

## PoC-2 的限制（未做的部分）

- 沒有實際啟動容器與資料庫：每次「重啟後端」是一個新的 Python 程序 import `app.main`（容器啟動時做的就是這件事），lifespan 沒有執行。停機時間的實測放在量測計畫，需要測試 VM。
- 載入器沒有讀資料庫的結構版本（`schema_heads=None`），有資料表的模組一律以 `schema` 拒絕；`logs-ops-kit` 沒有資料表，所以不受影響。
- 正式組裝的入口權限目錄與現場自檢（D182）都沒有改。`test_2` 證明：不擴充的話，自檢會把模組的路由全部判為「沒有入口宣告」而回 503；併入後就一致。這是設計文件把 D182 列為「待確認擴充」的原因。量測時用的是下方「量測用的自檢替代」，不是 D182 的擴充。
- 模組只能放在既有的平台套件下（`app.api`、`app.core`、`app.services`、`app.models`、`app.schemas`）；新增 ORM 模型不會自動註冊到 `app.models`。
- 前端沒有模組化。
- 差異包只處理第 5 版以上的流程文件；格式檔在 2026-12-04 加了必填的 `graphs`，格式版本號沒有變，測試機上先前產生的差異包不符合新的格式檔（套用端不檢查格式，仍可套用）。格式檔沒有要求連線的 `edit` 一定帶 `fields`。
- 舊清單的防護只在設定 `MODULES_STATE_FILE` 時才有；只能退回上一次真的載入過的那一份；量測腳本預設不開（`dll.sh setup` 的 `DLL_STATE_FILE`）。
- 路由重複只比「方法與路徑完全相同」；一條固定路徑與另一條帶參數的路徑重疊（例如 `/x/count` 與 `/x/{id}`）不會被擋。入口宣告只能寫 HTTP 方法，所以模組目前不能提供 WebSocket；同一個模組內重複的路由不會被發現。
- 清單與簽章是兩個檔案、分兩次改名，中間不是原子操作：這一瞬間啟動的後端會因簽章不符而不載入任何模組（有拒絕紀錄），下一次啟動恢復。安裝在兩次改名之間中斷後又重跑同一份清單，上一版會變成「舊清單配新簽章」，之後回復會因簽章不符而不載入任何模組，要重新安裝。
- 完整性檢查與匯入之間有時間差；版本目錄本身若是連結會被跟隨（目錄內的連結會被拒絕）。清單與系統包的 `systemId` 兩邊都缺時視為相符。`dll.sh measure` 的結果沒有欄位表示「指令結束後沒有恢復健康」，要看 `command.out`。
- 授權（`license_gate.py`）沒有改；換模組不需重簽授權是設計 5.3 (b) 的做法，待 user 決定。

## 量測用的自檢替代（MEASUREMENT ONLY，不是設計、不是決議）

M1 至 M5 要量「後端服務一個已載入的模組」，但 D182 原樣的自檢會把模組路由判為沒有入口宣告而回 503，根本量不到。user 還沒決定 D182 要不要、怎麼涵蓋模組（D130、D132、D182、D213、D229 都未決），所以**量測不以 D182 已修改為前提**，改用一個只在量測時出現的替代：

- 只有 `assemble-modular.mjs --measure-selfcheck` 會把 `module/selfcheck_modules.py` 複製進後端，並改組裝後 `main.py` 的三處（每處標 `MEASUREMENT ONLY (D245)`，各找不到唯一插入點就停止）。`services/package/templates/selfcheck.py` 與正式組裝都沒有改（`tests/test_measure_selfcheck.py` 的 `test_5` 檢查）。
- 做的事：入口權限中介層讀的目錄 = 出貨的 `entry_points.json` 加上已載入模組的入口（寫到 `MODULES_STATE_DIR`，預設 `/system/data/modules-selfcheck`，出貨的檔案不動）；自檢讀的契約 = 基礎 Kit 的契約加上每個已載入模組一份（取自驗過章的 `module.json`），既有的 contract、dependency、entry、route 檢查原樣跑；另加兩項：被拒的模組（`MODULES_REFUSAL=fail`，預設，自檢失敗、回 503；`serve-base` 則不帶該模組照常服務基礎系統），以及啟動後清單或模組檔案被改（自檢重跑時才會發現；自檢通過後不會重跑，見 PoC-3）。
- 與正式擴充可能不同之處：模組的 `adminRoutes` 沒有帶進 `module.json`（`logs-ops-kit` 沒有）；量到的時間可能與正式擴充 D182 後不同（`MEASUREMENT.md` 第 6 節）。

測試 `tests/test_measure_selfcheck.py`（主機 Python，不需資料庫；資料庫以替身回報「可連、完整」，安裝包檢查改讀組裝目錄）：沒有模組時通過；載入模組時通過且出貨的目錄沒被改；清單被拒時自檢失敗，選 `serve-base` 時通過；啟動後改模組檔案，下一次自檢報 `module-integrity`；只有量測變體帶這個替代。

## VM 量測（M1 至 M5 的腳本）

| 檔案 | 在哪裡跑 | 作用 |
|---|---|---|
| `vm/prepare.mjs` | 開發機 | 產生基礎系統（七個 Kit，量測用自檢替代，併入合成的設定交付包而有交付表單）、`logs-ops-kit` 的各版模組（含 M3 的失敗版本）、未簽章的模組清單與差異包 |
| `vm/dll.sh` | 測試機 | 加掛模組目錄與套用進入點、以測試根金鑰簽章並放入清單、重啟後端、套用差異包、量測（沿用 `services/package/e2e/upgrade` 的 `watch` 與 `writer`）、蒐集授權與映像的證據 |

步驟與指令見 `MEASUREMENT.md` 第 4 節；結果在第 7 節（2026-12-02）與第 8 節（2026-12-04，修正後的版本重跑，含舊清單防護）。`vm/site_change.py` 在測試機上替一張表單存一份現場的版本，供「現場已改過」那一項用。私鑰只在測試機上使用；開發機產生的一律未簽章。

## PoC-3：執行中熱掛的反面證據

`hotswap/experiment.py` 是獨立的實驗腳本，不進任何產品路徑。它在一個**正式組裝、未修改**的後端上，做熱換模組必須做的事，記錄出了什麼問題。結果存在 `hotswap/result-2026-12-02.json`（Windows、Python 3.13.15、fastapi 0.136.3、starlette 1.10.0、SQLAlchemy 2.0.36，vertical-slice 的七個 Kit）。

```text
PREVIEW_PYTHON=<python> node services/package/assemble-system.mjs <目錄> --recipe <Recipe>
<python> -B services/dll-poc/hotswap/experiment.py <目錄> [--json <結果檔>]
```

十種失敗模式全部觀察到（腳本對每一種都輸出 `observed`，不再成立時會看得出來，結束碼非 0）：

| 類別 | 失敗模式 | 觀察到的情形 |
|---|---|---|
| ORM | 重新載入含 ORM 模型的模組 | `InvalidRequestError: Table 'poc_hot' is already defined for this MetaData instance` |
| ORM | 改用 `extend_existing` 後，類別有兩個身分 | 舊物件不是新類別的實例；SQLAlchemy 警告同名類別已存在 |
| ORM | 同上，以類別名稱寫的關聯無法解析 | `Multiple classes found for path "PocHot"` |
| 路由 | 應用程式開始服務後加中介層（新 Kit 的中介層） | `RuntimeError: Cannot add middleware after an application has started` |
| 路由 | 執行中 `include_router` | 被接受，路由會被服務（所以危險：下面兩項不會跟著變） |
| 路由 | 自檢結果停在「通過」 | 通過的結果永不重新檢查；重新檢查會發現熱掛的路由「沒有任何入口宣告」 |
| 路由 | 啟動時載入的入口目錄不認得熱掛的路由 | `Directory.matching` 回空 |
| 路由 | 拿掉路由後端點仍存活 | 沒有公開 API；改路由清單後，只要還有參照（進行中的請求、其他模組），舊函式就還在 |
| 狀態 | 舊版的背景執行緒在重新載入後繼續跑 | 兩條心跳執行緒同時存在（`logs-ops-kit` 的監控就有心跳執行緒） |
| 狀態 | 其他模組 import 的名稱仍指向舊程式 | 呼叫端拿到 1，模組本身是 2，新舊版本混用 |

結論：程序內熱換要解決的不是「掛上路由」（那很容易），而是自檢、入口權限、ORM 註冊、背景工作與舊參照全部要跟著一致，而且目前的設計（啟動時載入一次、通過就不再檢查）正是為了安全而這樣做的。所以設計選擇冷替換（重啟後端），讓這些都在啟動時重新建立。

另一個與此相關、**本次沒有實測**的紀錄：leader 2026-11-10 的紀錄指出 fastapi 0.137 起 `app.routes` 不再攤平 `include_router` 進來的路由，`templates/selfcheck.py` 讀 `app.routes`，會把所有路由報成缺少。專案目前釘選 0.136.3。升級 fastapi 時，自檢與 PoC-2 載入器的路由比對都要一起檢查。
