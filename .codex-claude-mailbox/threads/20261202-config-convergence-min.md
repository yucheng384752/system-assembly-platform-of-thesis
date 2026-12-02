---
id: 20261202-config-convergence-min
title: Kit／AoV 設定收斂最小方案 M1（共用載入器）與 M2（一致性檢查）
status: ready_for_review
owner: claude
reviewer: coordinator
updated: 2026-12-02
---

# Kit／AoV 設定收斂最小方案：M1 共用載入器、M2 一致性檢查

來源：協調者 2026-12-02 派工，依草案 `Claude outputs/kit-aov-convergence-and-test-generation-draft.md` 的 B2。分支 `feature/config-convergence-min`（自 `main` c4fa69c），worktree `composer-refactor-worktrees/convergence-min`。沒有配決議編號，沒有修改 `docs/decision-log.md`。

## 目的

草案盤點出兩件事：「基線清單加目錄覆寫」的合併程式有四份，一致只靠人工（問題 1）；同一件事（能力 id、版本、顯示名稱、必要 Kit、分頁名稱、識別字格式）分散在多份檔案，已經有實際矛盾。這個分支只做最小方案的前兩步：

- M1：四處合併程式改讀同一份載入器，行為不變。
- M2：把「應該相同」寫成進 `npm test` 的檢查。現有的矛盾不修、檢查也不放寬，改以已知不一致清單逐筆列出。

## 改了什麼

### M1 共用載入器（提交 09e5feb）

新增 `libs/kit-catalog/catalog.mjs`（合併規則，純 JavaScript，不匯入任何東西）、`libs/kit-catalog/catalog.d.mts`（型別）與 `libs/kit-catalog/node.mjs`（Node 端入口，負責讀兩份來源檔，只用 Node 內建模組）。最初的版本是 `catalog.ts` 加 esbuild 執行期編譯（比照 D225），Codex 審查指出預覽映像內跑不起來，已改掉，見文末「Codex 審查後的修正」。

| 原本的位置 | 原本做的事 | 現在 |
| --- | --- | --- |
| `apps/composer-gui/src/catalog.ts` 的 `loadKits` | 過濾被取代的 Kit、加上覆寫新增的、套顯示文字、版本、相依 | 呼叫 `catalogKits`，只保留子功能的處理與 schema 驗證 |
| `services/preview/assemble.mjs` 的 `policyData` | 自己讀兩個檔、自己過濾與算相依 | `readCatalogSources` 加 `catalogKits` |
| `services/package/kit-check.mjs` 的 `catalogData`、`declaredDependencies`、`composerMinimum` | 自己讀檔、自己算相依、自己挑必要 Kit | `readCatalogSources`、`catalogKits`、`requiredKitIds` |
| `services/package/assemble-system.mjs` 的版本查找 | 自己讀兩個檔，在基線清單找版本，找不到用覆寫的版本 | `readCatalogSources` 加 `packagedKitVersion` |

行為不變的兩個細節：

- 判斷「是否被取代」統一用 `Object.hasOwn`（原本三處有兩處這樣寫，`policyData` 用真值判斷）。以現有資料兩種寫法結果相同。
- 系統包組裝的版本規則與目錄的版本規則本來就不同（只查基線清單，覆寫新增的 Kit 自己寫的版本不會被採用）。M1 不改行為，所以保留成 `packagedKitVersion` 並在註解標明；這個差異由 C2 列為已知不一致。

沒有改任何既有測試的預期。新增 `apps/composer-gui/src/kitCatalogLoader.test.mjs`（8 個測試）：用小型假資料逐條說明合併規則；真實目錄的 golden（14 個 Kit 的版本、必要與相依，由收斂前 main 的舊實作算出後逐筆寫死）；Composer、kit-check、預覽組裝三者看到相同相依。補 golden 的原因是草案 B6 的風險：收斂後各使用者共用一份實作，原本 `kitCheck.test.mjs`「兩份實作互相對照」的保險不再能發現載入器本身的錯。

### M2 一致性檢查（提交 51c69da）

`apps/composer-gui/src/configConsistency.test.ts`（17 個測試）與 `apps/composer-gui/src/configConsistency.known.ts`（已知不一致清單，34 筆）。每項檢查是一個吃資料的函式，各有一個真實資料的測試與一個假資料的測試（證明檢查抓得到問題）。測試註解寫了每項一致性為什麼重要。

| 檢查 | 規則 | 真實資料的結果 |
| --- | --- | --- |
| C1 能力 id | 契約（`provides.api` 與 `entryPoints.routes`）與 `config/registry` 對同一條路由用同一個 id；同一個 id 指同一條路由 | 3 筆不一致 |
| C2 版本 | 流程描述的 `kitVersion`、`manuals/kits/<kit>/` 的版本資料夾、系統包記錄的版本，都等於目錄版本 | 流程描述與手冊全部一致；系統包 3 筆不一致 |
| C3 顯示名稱 | 安裝 manifest 名稱等於目錄來源名稱；Composer 顯示名稱等於安裝 manifest 名稱；`presentation` 不可指向不存在的 Kit | 前者與後者一致；Composer 名稱 8 筆不一致 |
| C4 runtimeEnv | 宣告的變數要由宣告它的 Kit 自己的後端程式讀取（靜態判斷） | 4 筆不一致 |
| C5 必要 Kit | 組裝程式寫死的必要 Kit 要在目錄標為必要；Composer 必帶的 Kit 要能由目錄的 required 與相依推出；`assemble-matrix.mjs` 的 required 與 `configs.json` 的 base 等於 Composer 必帶；每個 e2e 組合都包含必帶的 Kit | 2 筆不一致；e2e 手寫清單與 12 個組合全部一致 |
| C6 分頁文字 | e2e 的 `TAB_LABELS` 等於 zh-TW 語系檔中 `pages.json` 每一頁的文字，頁面集合相同 | 全部一致（8 頁） |
| C7 識別字格式 | schema 16 處、程式 3 處的 Kit 識別字都用 D217 的 `^[a-z][a-z0-9-]*-kit$`；schema 中名為 `kit`、`kitId`、`enabledKits` 的欄位都必須登記在檢查位置 | 5 處一致，14 筆不一致 |

已知清單的機制（`expectOnlyKnown`）：清單外的不一致失敗；清單內的項目已經一致失敗；清單記的現值與實際不同也失敗。

## 已知不一致清單（34 筆）

完整內容在 `apps/composer-gui/src/configConsistency.known.ts`。這不是豁免，每一筆都是待處理的矛盾。

C1（草案問題 9；應有值以契約為準，草案待決問題 6）

| 檔案 | 路由 | 現值 | 應有值 |
| --- | --- | --- | --- |
| `config/registry/generic-forms-kit.json` | POST /api/dataflows/links | `dataflows.links.upsert` | `dataflows.links.create` |
| `config/registry/mod-subscription-kit.json` | GET /api/mod/subscriptions/{external_subscription_id}/entitlements | `subscriptions.entitlements.get` | `subscriptions.entitlements` |
| `config/registry/upload-validation-kit.json` | GET /api/validate | `upload.validation.get` | `validate.result.get` |

後兩筆草案沒有逐筆列出，是這次檢查找到的同類問題。

C2（草案問題 4）

| 位置 | Kit | 現值 | 應有值 |
| --- | --- | --- | --- |
| `assemble-system.mjs` 寫入 system-manifest 的 `kits[].version` | entry-permission-kit、factory-core-kit、analytical-four-kit | `c4b2b7b-ui.1` | `0.1.0`（`overlay.json` 的 `add[].version`） |

`services/package/tests/package.test.mjs` 目前把 `c4b2b7b-ui.1` 寫成預期值。

C3（草案問題 11；以哪一邊為準是草案待決問題 2）

| Kit | Composer 顯示（`overlay.json` 的 presentation） | `kits/<kit>/manifest.json` |
| --- | --- | --- |
| analytics-kit | 資料分析 | 分析與報表 |
| audit-edit-kit | 稽核與修正 | 稽核與資料修正 |
| generic-forms-kit | 通用表單 | 通用表格 |
| import-pipeline-kit | 資料匯入 | 資料匯入流程 |
| logs-ops-kit | 運作日誌 | 日誌與維運 |
| mod-subscription-kit | 訂閱服務串接 | MOD 訂閱串接 |
| platform-core-kit | 系統基本功能 | 平台核心 |
| station-admin-kit | 站點管理 | 站點與規則管理 |

C4（草案問題 25、29）

| 檔案 | 變數 | 現況 | 應有值 |
| --- | --- | --- | --- |
| `kits/upload-validation-kit/manifest.json` | VALID_MATERIALS_CSV、VALID_SLITTING_MACHINES_CSV | 由 platform-core-kit 讀取 | 宣告在 platform-core-kit |
| `kits/tenant-auth-kit/manifest.json` | SECRET_KEY、AUTH_MODE | 由 platform-core-kit 讀取 | Kit 已廢除（D03）：宣告移到 platform-core-kit，或隨 Kit 移除 |

tenant-auth-kit 的兩筆草案沒有列出。

C5（草案問題 6、23）

| 檔案 | 欄位 | 現值 | 應有值 |
| --- | --- | --- | --- |
| `config/kits/overlay.json` | `add[entry-permission-kit].required` | false，但 `assemble-system.mjs` 無條件要求它 | 二擇一：目錄改為必要，或取消硬條件（草案待決問題 3） |
| `config/flows.json` | `data-import.required` 帶入 import-pipeline-kit | 只由必要流程帶入 | 由目錄的 required 或相依推出（草案待決問題 14） |

C7（草案問題 13；應有值都是 `^[a-z][a-z0-9-]*-kit$`）

| 位置 | 現值 |
| --- | --- |
| `schemas/kit-registry.schema.json` `/properties/kitId` | `^[a-z0-9-]+$` |
| `schemas/kit-registry.schema.json` `/$defs/capability/properties/implementedBy/oneOf/1/properties/kitId` | `^[a-z0-9-]+$` |
| `schemas/kit-workflow.schema.json` `/properties/kitId` | `^[a-z0-9-]+$` |
| `schemas/action-catalog.schema.json` `/properties/actions/items/properties/requiresKits/items/properties/kitId` | `^[a-z0-9-]+$` |
| `schemas/entry-points.schema.json` `/$defs/entryPoint/properties/kitId` | `^[a-z0-9-]+$` |
| `schemas/executable-plan.schema.json` `/$defs/node/properties/binding/properties/kitId` | 沒有 pattern |
| `schemas/license.schema.json` `/$defs/licensePayload/properties/enabledKits` | `^[a-z0-9-]+$` |
| `schemas/license.schema.json` `/$defs/licensePayloadV3/properties/enabledKits` | `^[a-z0-9-]+$`（引用上一筆） |
| `schemas/manual.schema.json` `/properties/kitId` | `^[a-z0-9-]+$` |
| `schemas/package-manifest.schema.json` `/properties/kits/items/properties/id` | `^[a-z0-9-]+$` |
| `schemas/recipe.schema.json` `/properties/enabledKits` | `^[a-z0-9-]+$` |
| `schemas/recipe.schema.json` `/$defs/frontendNavigationItem/properties/kit` | `^[a-z0-9-]+$` |
| `schemas/ui-definition.schema.json` `/properties/kitId` | `^[a-z][a-z0-9-]*$` |
| `services/installer/engine/license.py` | `[a-z0-9-]+`（fullmatch） |

## 測試方式與結果

2026-12-02 在 worktree 執行（Windows、Node 24.15.0）：

- `npm.cmd run typecheck`：通過。
- `npm.cmd test`：全部通過。Vitest 92 檔、1282 通過、1 略過（main 基準 90 檔、1257 通過、1 略過；多出的 2 檔 25 個測試是這個分支新增的）。案例庫 45 與 18 通過。其餘 node 測試：預覽 14、thesis-s4 22、dual-account 19、security 23、kit 檢查 53、Kit 表單 29，全部通過。
- 另外執行不在 `npm test` 內的系統包組裝測試（`package.test.mjs`、`frontend.test.mjs`、`deployment.test.mjs`、`entry-points.test.mjs`，以 `services/preview/.test-venv` 的 Python）：39 通過。這是在 M1 提交前跑的。
- 變異確認：把載入器的額外相依拿掉，`kitCatalogLoader.test.mjs` 有 3 個測試失敗；已知清單加一筆其實一致的項目，C3 失敗並指出該筆。兩者都已還原。

## 檢查的限制（不要把它們讀成比實際更強）

- C1 只比對兩邊都有的路由與 id。契約有而 registry 沒登記的路由（草案問題 9 提到的 PUT、DELETE 等 16 條）不算不一致，沒有檢查。registry 的 `declared` 旗標是否與契約相符也沒有檢查。
- C2 的「系統包版本」是對 `packagedKitVersion` 這個函式比對，沒有實際組裝。沒有比對 CHANGELOG 記錄的版本。
- C4 是靜態判斷（字串常值、最多三段常值相接、pydantic 設定欄位），而且只檢查一個方向：宣告了的要有人讀。程式讀了卻沒宣告的變數（草案問題 25 的 `PDF_WINDER_TABLE_CODES_CSV`）沒有檢查。
- C5 找「程式寫死的必要 Kit」只認一種寫法（函式本體第一層的 `if (!清單.includes('x-kit')) throw`），只掃 `services/package` 與 `services/preview` 第一層的 `.mjs`。換一種寫法寫死的不會被發現。文件裡寫死的清單沒有檢查。
- C6 的 `TAB_LABELS` 是從原始碼文字取出（該模組需要 Playwright，無法匯入）。只比對 zh-TW。
- C7 的檢查位置是手列的，另以屬性名稱（`kit`、`kitId`、`enabledKits`）防漏；用其他名稱存 Kit 識別字的欄位（例如 `dependencies` 的項目）不在內。

## 未做的項目

- M3（修正矛盾資料）、M4（schema 收緊）、M5（交付包靜態檢查）、M6（驗證報告列出不生效的設定），以及完整方案 F1 至 F7：依派工範圍不做。
- 沒有修改 `kits/`、既有 schema、Recipe 格式、`docs/decision-log.md`，沒有新增依賴。

## 範圍外發現（只記錄）

- `services/package/frontend.mjs` 的 `selectedPages` 另外寫死了兩條相依（generic-forms 需要 audit-edit、upload-validation 需要 generic-forms），與 `overlay.json` 的 `extraDependencies` 重複（草案問題 3）。
- 契約內 `logs.list` 同時指向 `/api/logs` 與 `/api/logs/` 兩條路由（logs-ops-kit）。
- `overlay.json` 中 entry-permission-kit 的說明文字「目前僅提供功能設定，尚未串接身分驗證」與現況不符（草案問題 23）。

## 需要協調者或 user 決定

1. 系統包版本規則（C2 的 3 筆）要不要改成與目錄一致。改了會改變 system-manifest 內容與 `package.test.mjs` 的預期。
2. 已知清單各筆的處理順序（對應草案待決問題 2、3、6、14）。
3. 是否需要決議編號記錄 M1、M2。

## Codex 審查後的修正（P1，2026-12-02）

問題：`services/preview/Dockerfile` 在映像建置時執行 `assemble.mjs`（`preview.mjs up` 走 `docker compose up --build`，建置內容是專案根目錄，由 `Dockerfile.dockerignore` 白名單限制）。映像內只有從 node 映像複製來的 node 執行檔，沒有 `node_modules`，也沒有 `libs/kit-catalog/`。M1 的第一版讓 `assemble.mjs` 匯入 `libs/kit-catalog/node.mjs`，後者在執行期用 esbuild 編譯 `catalog.ts`，所以映像建置會以 ERR_MODULE_NOT_FOUND 失敗；主機上的測試都在有 `node_modules` 的專案目錄執行，全部通過，沒有發現。

修法（不在映像裡安裝任何套件）：

- 合併規則改成純 JavaScript 的 `libs/kit-catalog/catalog.mjs`，不匯入任何東西；型別放在同資料夾的 `catalog.d.mts`。原本的 `catalog.ts` 移除。Composer 的 `catalog.ts` 與一致性測試改為匯入 `catalog.mjs`，型別檢查照常。
- `libs/kit-catalog/node.mjs` 不再使用 esbuild，只用 Node 內建模組。
- `Dockerfile` 加一行 `COPY libs/kit-catalog/ /source/libs/kit-catalog/`，`Dockerfile.dockerignore` 加 `!libs/kit-catalog/`。

選這個做法而不是「建置階段先產生再複製」的理由：後者要在主機多一個產生步驟與一份產出檔，產出檔過期時又是一種不同步；純 `.mjs` 沒有中間產物。代價是實作（`.mjs`）與型別（`.d.mts`）分成兩個檔，改函式時要一起改；型別錯了會由 Composer 端的 typecheck 與測試發現，但 `.mjs` 本身沒有被型別檢查。

其他三個呼叫端：`kit-check.mjs` 與 `assemble-system.mjs` 都在專案目錄執行（`npm test`、`e2e/pages/deploy.sh`、`e2e/vertical-slice/run.sh` 都先 `cd` 到專案），而且它們本來就經由 `frontend.mjs` 匯入 esbuild，不會在沒有 `node_modules` 的環境執行；專案內的 Dockerfile 只有預覽這一個會執行這些程式（`services/package/templates/backend.Dockerfile` 與 thesis-s4 的不會）。安裝引擎是 Python，不讀這個載入器。所以只有預覽需要處理。

防止再發生：`services/preview/tests/preview.test.mjs` 新增兩個測試。第一個從 `assemble.mjs` 走訪所有（遞迴）匯入，任何一個檔案沒有被 Dockerfile 的 COPY 涵蓋、被 dockerignore 排除，或匯入了任何套件，就失敗。第二個用假資料確認判斷函式本身。範圍只含 import，不含程式用 readFile 讀的資料檔。

驗證：

- 實際建置：`docker build -f services/preview/Dockerfile -t convergence-min-preview-check:tmp .`（Docker 29.9.3）成功，通過映像內的 `assemble.mjs` 與 `check_tree.py` 兩步；映像內 `/source/libs/kit-catalog/` 有三個檔，`/source/node_modules` 不存在。只建置映像，沒有啟動容器與資料庫，沒有動到既有的 `composer-preview` 專案；建完已移除該映像。
- 沒有做的：沒有用修正前的提交實際建置一次來重現失敗（失敗是由 Dockerfile 內容與 Codex 的審查推定的）；沒有跑完整的 `preview.mjs up`（含資料庫與健康檢查）。
- 變異確認：還原 Dockerfile 與 dockerignore 的修改，新測試失敗並列出 `libs/kit-catalog/catalog.mjs`、`node.mjs`；在 `node.mjs` 加一行匯入 esbuild，新測試失敗。兩者都已還原。
- `npm.cmd run typecheck` 通過。`npm.cmd test` 全部通過：Vitest 92 檔、1282 通過、1 略過；預覽測試由 14 變 16；案例庫 45 與 18；其餘 22、19、23、53、29 不變。`node --test services/package/tests`（以 `services/preview/.test-venv` 的 Python）111 通過。

