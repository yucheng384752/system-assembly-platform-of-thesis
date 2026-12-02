# DLL 方式適配：概念驗證（D245）

設計見 `docs/dll-adaptation.md`。本目錄全部是概念驗證，**不是正式組裝路徑**：`services/package/` 沒有任何檔案 import 這裡的程式（`tests/module.test.mjs` 有檢查），現有系統包、安裝引擎與授權的行為不變。

| 目錄 | 內容 |
|---|---|
| `schemas/` | 模組載入契約、簽章模組清單、Recipe 差異包的格式 |
| `module/` | PoC-2：Kit 模組化冷替換 |
| `patch/` | PoC-1：Recipe 差異包 |
| `hotswap/` | PoC-3：執行中熱掛的反面證據（獨立實驗，不進產品路徑） |
| `tests/` | 上述三者的測試 |
| `MEASUREMENT.md` | 量測計畫 |

## 執行測試

Node 部分（不需要 Python）：

```text
node --test services/dll-poc/tests/*.test.mjs
```

Python 部分需要 `services/preview/requirements.txt` 釘選的套件（不需要 asyncpg，只 import 不連資料庫）。請在 repo 外建立虛擬環境，**不要裝進專案的 `.venv`**：

```text
python -m venv <repo 外的目錄>/venv
<venv>/python -m pip install -r services/preview/requirements.txt   （Windows 上 asyncpg 0.29.0 沒有 3.13 的 wheel，可先去掉這一行）
PREVIEW_PYTHON=<venv 的 python> <venv 的 python> -B -m unittest services/dll-poc/tests/test_cold_swap.py -v
```

`PREVIEW_PYTHON` 給組裝程式的 `check_tree.py` 用，與正式組裝相同。

## PoC-2：Kit 模組化冷替換

| 檔案 | 作用 |
|---|---|
| `module/module.mjs` | 把一個 Kit 的後端建成模組（`build`）、產生並簽章模組清單（`lock`）、放回上一份清單（`restore`） |
| `module/module_loader.py` | 後端啟動時讀簽章清單、檢查九項相容規則、載入模組的路由 |
| `module/assemble-modular.mjs` | PoC 專用的組裝變體：先跑**未修改的**正式組裝，再加入載入器與 `main.py` 的一行呼叫，並更新 `system-manifest.json` 中這兩個檔案的雜湊 |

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

後端讀取的環境變數：`MODULES_DIR`（預設 `/system/modules`）、`LICENSE_ROOT_KEY_FILE`（預設 `/system/trust/root.pem`，D130 既有的根公鑰）、`SYSTEM_MANIFEST_FILE`、`SYSTEM_KITS_DIR`。

## PoC-1：Recipe 差異包

| 檔案 | 作用 |
|---|---|
| `patch/recipe-patch.mjs` | Composer 端：比對兩版流程文件，產生差異包並簽章。表單用組裝程式同一支 `deliveredForms()` 轉換；節點差異沿用 `libs/kit-changelog` 的 `NodeChange` 形狀加 `graphId` |
| `patch/apply_patch.py` | 產出系統端：驗章、驗系統代號、逐張以 `read_bundled` 檢查定義並核對指紋，再呼叫 `form_data/delivered.py` 的 `_plan`、`_write`（D229 規則），加上 `baseStamp` 前置條件；一個交易、全有或全無 |
| `schemas/recipe-patch.schema.json` | 差異包格式 |

```text
node services/dll-poc/patch/recipe-patch.mjs <已交付的流程文件> <新的流程文件> --out <差異包.json> --system <systemId> --key <私鑰 PEM>
```

測試：

- `tests/patch.test.mjs`（Node）：只有定義變了的表單進差異包；定義與新系統包會帶的一字不差；刪除表單、換動作、改參數列入 `notApplied` 並標級別；節點差異的形狀與順序同 kit-changelog；簽章。
- `tests/test_patch_verify.py`（主機 Python，不需資料庫）：Node 算的指紋與真實 `delivered.stamp()` 相同；驗章、改過的位元組、別的系統、指紋不符、不合系統規則的定義都被拒絕。
- `tests/test_apply_patch_db.py`（真實 PostgreSQL，放進 `services/dbtests` 的工作目錄執行，見該處 README；把本檔與 `patch/apply_patch.py` 複製到工作目錄的 `dbtests/`）：AoV 更新成為新的交付版本；新表單建立並發布；同一個差異包再套一次不變；現場改過的表單不被覆蓋且整批不寫入；第二級變更被擋；以舊的交付版本產生的差異包被擋；把已交付的表單當新表單被擋；指紋不符在上鎖前被擋。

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
- 模組的入口宣告沒有併入入口權限的目錄（`configure_entry_permission`），現場自檢也沒有擴充。`test_2` 證明：不擴充的話，自檢會把模組的路由全部判為「沒有入口宣告」而回 503；併入後就一致。這是設計文件把 D182 列為「待確認擴充」的原因。
- 模組只能放在既有的平台套件下（`app.api`、`app.core`、`app.services`、`app.models`、`app.schemas`）；新增 ORM 模型不會自動註冊到 `app.models`。
- 前端沒有模組化。
- 授權（`license_gate.py`）沒有改；換模組不需重簽授權是設計 5.3 (b) 的做法，待 user 決定。
