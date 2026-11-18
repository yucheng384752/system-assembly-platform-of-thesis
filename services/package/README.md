# P2 系統包組裝（WP1 + WP3a）

組裝正式後端、入口目錄與部署檔。`installable: false`：安裝引擎、簽章／授權整合、前端與現場驗證尚未完成。

```text
node services/package/assemble-system.mjs <原本不存在的目錄> --recipe <recipe.json>
node --test services/package/tests
node services/package/tests/mutations.mjs
node --test services/preview/tests/preview.test.mjs
npm.cmd run typecheck
```

正式組裝會呼叫既有 Python Recipe 驗證器及 `check_tree.py`（語法、app 匯入、T13 外鍵閉包）。Node 測試以同步 `run` stub 取代 Python 子程序，不能視為 Python 通過。`validation/report.json` 保留 `accepted-by-run-interface`，runtime 與 fieldVerification 為 `not-run`。Python 與 Docker 檢查 **to be run by Claude**。

`assembleSystem(output, { recipe, kits?, run? })` 重用 preview 的 inventory、來源衝突規則、T10/T12 adapt、policyData 與 pythonCheck。只排除 station-admin-kit 和 tenant-auth-kit；必選 entry-permission-kit，不提供匿名或機器 API key 替代。全量為 11 Kit；最小為 platform-core、generic-forms、audit-edit、station-data-link、upload-validation、import-pipeline、entry-permission（皆加 `-kit`）。

| 輸出 | 內容 |
| --- | --- |
| `backend/app/` | 所選 Kit 來源與模型註冊；`main.py` 為正式接線；`system_init.py` 明確建表與建立預設租戶 |
| `permissions/entry_points.json` | 所選契約彙整，既有 Ajv 2020 schema 驗證；拒絕重複入口／路由、未知角色與 audit 寫入預設 |
| `permissions/endpoint_permissions.json` | platform-core 原始檔；非空時報告警告兩層權限取交集 |
| `deployment/` | Compose、backend.Dockerfile、nginx.conf、無秘密值的 .env.example、部署 README、backend/requirements.txt |
| `kits/`、`aov/`、`config/` | 原始契約／manifest、實際存在的 Kit workflow、Recipe |
| `database/migrations/plan.json` | 各 Kit 的資料庫結構版本（D213）；首次安裝以 create_all 建表後標記為這些版本，升級逐版執行，只允許新增 |
| `validation/report.json` | 驗證介面結果、optional imports、警告、排除掃描與未實測狀態 |
| `system-manifest.json` | 檔案 role／sha256／bytes、Kit 版本與來源 digest、notIncluded／notSelected／notProvided |

組裝副本會移除 adapt 加入的預覽閘門，以及 core/config.py 的 DATABASE_URL、SECRET_KEY 範例預設；後者以精確來源錨點確認再移除，保留 Kit 設定驗證器。所有 kits 原檔不變。正式入口先檢查必要環境變數，再載入路由；入口權限中介層在外、舊端點層在內。機器認證回 401。路由依實際檔名排序，採共享 prefixes 與 tenantFree 規則。

部署說明見 [模板 README](templates/README.md)。建表／預設租戶是明確的一次性 init；服務啟動不建表，healthz 檢查資料庫、模型資料表和租戶。PostgreSQL 僅 internal network，backend 僅 expose，nginx 預設 loopback。未提供 TLS、前端、hash-locked dependencies、升級遷移與機器 API key；皆列入 manifest。entry-permission-kit 尚無 workflow.aov.json，也明列缺件，不補造。

輸出固定排序且不含時間戳、輸出絕對路徑；11／7 Kit 各組裝兩次逐檔比較並核對 manifest。既有目錄不覆寫，寫出後驗證失敗會清除本次新目錄。Manifest 不雜湊自己，後續簽章封裝需涵蓋它。Python 套件版本來自 preview/requirements.txt 加所選 Kit 根目錄 requirements.txt，去重並拒絕衝突或未固定版本；使用已有 Ajv，不新增 npm 依賴。

變異工具先確認正常測試通過，再於專用暫存副本移除 Compose 必填語法、webhook 必填、預覽排除、入口彙整、notProvided 更新、必選入口權限、啟動秘密檢查、T12、notIncluded；每項必須讓指定測試失敗，語法／模組載入錯誤不算成功殺死變異。暫存副本最後清除。

## 發行流程（D149、D150）

依序在發行機執行（需要 Node、Python、Docker 與網路）：

```text
node services/package/assemble-system.mjs <組裝目錄> --recipe <recipe.json>
node services/package/bundle-frontend.mjs <組裝目錄>
node services/package/merge-delivery.mjs <組裝目錄> --delivery <解壓後的設定交付包目錄>
node services/package/bundle-images.mjs <組裝目錄> --system-version 1.0.0
```

之後打包並簽章（見下節）。`bundle-frontend.mjs` 用鎖定檔執行 `npm ci --ignore-scripts` 再 `vite build`，把 `frontend/dist` 寫入 manifest（role `frontend-bundle`）並刪除 `node_modules`；`merge-delivery.mjs` 先核對設定交付包 manifest 的雜湊，Recipe 與系統名稱必須和系統包相同，不覆寫任何檔案。前端原始檔與合併規則見 `services/frontend/README.md`。維運手冊 `docs/installation-operations-manual.md` 由組裝直接放進包內。

## 離線映像與打包（D144）

組裝輸出還沒有映像。在有 Docker 與網路的 Linux 發行機上，對已組裝的目錄補上映像，再打包簽章：

```text
node services/package/bundle-images.mjs <組裝目錄> --system-version 1.0.0
cd <組裝目錄> && tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -cf - $(ls -A) | gzip -n > ../system-package.tar.gz
```

`bundle-images.mjs` 建置後端映像（backend、init、guard 共用）、拉取 Compose 指定的 postgres 與 nginx，用 `docker save` 寫入 `images/`，並把 `systemVersion`、`images` 與封存檔（role `image-archive`）寫回 `system-manifest.json`。已含映像的目錄不覆寫。tar 不可有 `./` 前綴。之後用 `scripts/security/sign-system-package.mjs` 簽章。

限制：映像 ID 隨每次建置改變，所以只有「同一份封存檔」可重現，重新建置會得到新 ID；基底映像以標籤指定，尚未固定 digest。測試以 Docker 替身涵蓋流程，真實 build、save、load 與引擎 `verify` 已在 Ubuntu 22.04（Docker 29、containerd 儲存）跑過，但完整的引擎 apply 尚未在實機跑。

獨立 JSDoc 檢查（根目錄 typecheck 不涵蓋本目錄）：

```text
node node_modules/typescript/bin/tsc --noEmit --allowJs --checkJs --strict --target ES2022 --module NodeNext --moduleResolution NodeNext --skipLibCheck services/package/assemble-system.mjs services/package/deployment.mjs services/package/tests/index.js services/package/tests/mutations.mjs
```

此指令也追蹤到唯讀 preview/assemble.mjs 的既有型別診斷。需分別回報 package 診斷數與完整指令退出碼，不把完整指令稱為通過。

## 依賴檔選項（2026-11-03）

各 Kit 的 `requirements.txt` 每個套件都要用 `==` 固定版本。唯一允許的 pip 選項是 `--extra-index-url <https 網址>`（不可含帳密），用在需要自己的套件來源的 Kit；目前只有 `analytical-four-kit` 用它指向 PyTorch 的 CPU 輪子，避免映像裝進數 GB 的 CUDA 版。合併結果把網址排在檔案最前面，其他 pip 選項一律拒絕。測試見 `tests/requirements.test.mjs`。
