# DLL 方式適配已部署系統：設計與概念驗證（2026-12-02）

派工：協調者「aov composer 骨架文件」，經 leader（composer-refactor-a2）轉派給 account2。user 2026-12-02 決定要做。
分支：`feature/dll-adaptation-poc`（從 main 03a9ac4 開出）
工作樹：`C:\Users\gslab\Desktop\composer-refactor-worktrees\dll-poc`（根目錄 node_modules 是 junction）
決議編號：**D245**（協調者已配給本任務）。D241 至 D244 已配給其他進行中的分支，不要用；需要更多編號先問 leader。

## user 的定位（原話）

「DLL 主要應對系統更新（例如 aov 更新，或是部分 function 升級等場景）」「DLL 要做」。

意思是：重點不是在執行中、不停機地熱換模組，而是 AoV 更新或部分功能升級時，已部署的系統不必整包重新組裝、重新部署。

## 先讀

主資料夾的 `C:\Users\gslab\Desktop\composer-refactor\Claude outputs\dll-adaptation-feasibility-draft.md`（沒有進 git，worktree 裡讀不到，只讀不改）。

那份草案的內容：
- 把修改分成 L0 至 L7 八級。
- 建議混合方案：
  - 資料類修改：用「Recipe 差異包」在執行期套用。
  - 程式類修改：把 Kit 做成可以個別替換的模組，替換時只重啟後端。
- 提出 PoC-1、PoC-2、PoC-3 三個概念驗證。

## 工作項目

### 1. 設計文件 `docs/dll-adaptation.md`

把可行性草案整理成正式設計，內容包含：
- L0 至 L7 分級，以及每一級由哪個機制處理。
- 模組的載入契約：進入點、路由與入口宣告、結構版本範圍、依賴的 capability 與版本、平台 API 版本。
- 相容規則。
- 信任鏈：簽章、授權，以及現場自檢如何不被繞過。
- 回復方式。

逐條寫明與 D16、D130、D132、D182、D213、D229 的關係：
- 哪些沿用、哪些需要新決議來修改。
- 需要修改的列成「待 user 決定」，不要自己推翻既有決議。

在 `docs/decision-log.md` 補 D245，只記 user 已經決定的定位與 PoC 範圍。

### 2. PoC-2：Kit 模組化冷替換（對應「部分 function 升級」）

- 選一個依賴少的葉節點 Kit，建議 logs-ops-kit。
- 不改 `kits/` 內 Kit 的程式。要改的是組裝與啟動樣板（`services/package/` 的 `deployment.mjs`、`templates/main.py` 等），或另做一份 PoC 專用的組裝變體。
- 目標：後端啟動時依「已簽章的模組清單」載入這個 Kit，並做相容檢查。
- 要示範：
  - 只替換這個 Kit 的新版本，重啟 backend 就生效。
  - 版本不相容、簽章不符、缺依賴時拒絕載入，並說明原因。
- PoC 程式要和正式組裝路徑隔離（用開關或獨立目錄），不可改變現有系統包的行為。既有測試要全數通過。

### 3. PoC-1：Recipe 差異包（對應「aov 更新」）

- Composer 端：比對流程文件的兩個版本，產生差異包。沿用 `libs/kit-changelog` 的 NodeChange 與 D192 的節點差異描述。
- 產出系統端：套用差異包時呼叫既有的表單發布與分級（`form_data/publish.py`、`tiers.py`），遵守 D229 的衝突規則。
- 這一輪至少要做到：
  - 差異包的格式與 schema。
  - 產生程式與單元測試。
  - 套用端的設計，以及能在本機驗證的部分。
- 套用端如果必須改 `kits/` 的後端，先列出要改的地方回報 leader，不要直接改。

### 4. PoC-3：執行中熱掛的反面證據

- 做一個小型的獨立實驗腳本，不進產品路徑。
- 記錄失敗模式，例如：
  - 用 `importlib.reload` 重新載入含 ORM 模型的模組。
  - 執行中 `include_router` 之後，自檢與入口權限不一致。

### 5. 量測計畫

- 量測項目：停機時間、套用時間、是否需要重簽授權與重建映像、資料一致性、失敗注入是否被擋下、回復時間。
- 對照基線：D213 的完整升級，實測停機約 40 秒。
- 需要用測試 VM 的部分，先寫好指令與步驟。**使用 VM 之前先問 leader**（VM 之後還要排消融測試與 UT 分析測試）。

## 規則

- git 一律加 `-c safe.directory=*`。commit 用約定式提交、純文字、不加 Co-Authored-By 或任何 Claude 署名。交件前 `git -c safe.directory=* log main..HEAD --format=%B | grep -iE "Co-Authored|Claude"` 要是 0 筆。
- 不合併、不推送、不刪分支。
- 不新增依賴；需要時先回報。
- 不可動：
  - 基線版 `C:\Users\gslab\Documents\New project\form-system-kit-composer`（只能讀）。
  - `Desktop\侑特資料`。
  - `docs/spec-index.md` 不可刪。
- 只用 mock 或去識別化資料；秘密值不落地（簽章用的測試金鑰也不可提交；請在測試時產生，或放在 repo 外）。
- 回報與文件一律用繁體中文（台灣用語）。Fail loud：略過或沒做的部分要寫明。

## 回報節點

分階段用 SendMessage 回報 leader：
- 開工後：先估預計時間（用範圍，並說明主要的不確定因素）。
- 設計文件完成：回報一次。
- PoC-2、PoC-1、PoC-3 各自完成時：各回報一次。量測計畫可以和最後一個 PoC 一起回報。

## 做法

account2，2026-12-02。

1. 設計文件 `docs/dll-adaptation.md`：L0 至 L7 分級與各級機制；模組載入契約 `module.json`；九項相容規則（signature、system、integrity、contract、platform-api、dependency、schema、shadow、route）；信任鏈（RSA-PSS-SHA256，鹽長 32，與授權同一種演算法；初版寫 Ed25519，前置工作時更正，見下方「量測前置工作」；後端以 D130 既有根公鑰與已釘選的 `cryptography==50.0.2` 驗章，不新增依賴）；回復；與 D16、D130、D132、D182、D213、D229 的關係（需修改者列在第 7 節「待 user 決定」，未推翻任何決議）。`docs/decision-log.md` 補 D245，只記 user 的定位與 PoC 範圍。
2. PoC 全放 `services/dll-poc/`，`services/package/` 沒有任何檔案 import 它（`tests/module.test.mjs` 檢查），`kits/` 一行未改。說明見 `services/dll-poc/README.md`。
3. PoC-2（`module/`）：`module.mjs` 把 Kit 建成模組（與正式組裝相同的 `systemSource` 轉換）、寫簽章清單、放回上一份清單；`module_loader.py` 啟動時檢查九項規則後載入；`assemble-modular.mjs` 先跑未修改的正式組裝再加入載入器。
4. PoC-1（`patch/`）：`recipe-patch.mjs`（Composer 端）比對兩版流程文件，表單用 `deliveredForms()` 轉換，記 baseStamp、targetStamp（與 `delivered.stamp()` 同算法），節點差異沿用 kit-changelog 的 `NodeChange` 形狀加 `graphId`，不能生效的項目列入 `notApplied` 並標級別；`apply_patch.py`（系統端，不進系統包）驗章後呼叫 `delivered._plan`、`_write`，另加 baseStamp 前置條件。
5. PoC-3（`hotswap/experiment.py`）：在正式組裝的後端上做熱換必須做的事，記錄失敗模式。
6. 量測計畫 `services/dll-poc/MEASUREMENT.md`。
7. 測試用的 Python 環境建在 repo 外的暫存目錄，只裝 `services/preview/requirements.txt` 釘選的版本（Windows 上 asyncpg 0.29.0 沒有 Python 3.13 的 wheel，略過；只 import 不連資料庫，不需要它）。資料庫測試用本機 Docker 的 `postgres:16.6-bookworm` 與 `python:3.12.8-slim-bookworm`（`services/dbtests` 的做法），容器與網路名稱用 `dllpoc`，跑完已移除。測試金鑰都在測試時產生於暫存目錄，未提交。

## 結果

| 項目 | 結果 |
|---|---|
| 設計文件與 D245 | d25fddd |
| PoC-2 | 9dea03d。`tests/module.test.mjs` 7 項通過；`tests/test_cold_swap.py` 10 項通過（真實組裝的後端，每次重啟是新的 Python 程序）：1.0.0 換 1.1.0 重啟後生效、放回上一份清單後回到 1.0.0、基礎系統檔案雜湊前後相同；簽章不符、清單不是發給本系統、簽後改檔（import 前擋下）、平台 API 不符、缺依賴、覆蓋平台程式、路由與入口不一致、有資料表但讀不到結構版本，八種都拒絕並說明原因，基礎系統照常。變異檢查：拿掉完整性檢查，test_5 失敗 |
| PoC-2 發現 | 不擴充 D182，現場自檢會把模組路由全判為「沒有入口宣告」而 503（test_2）；把模組的 entryPoints 併入入口目錄後就一致。`logs-ops-kit` 不是純葉節點：`app/core/monitoring.py` 覆蓋 platform-core 的空實作，模組只含路由，監控掛鉤留在基礎組裝 |
| PoC-1 | d7d7b19。`tests/patch.test.mjs` 7 項通過；`tests/test_patch_verify.py` 5 項通過（Node 的指紋與真實 `delivered.stamp()` 逐位元相同；換金鑰、簽後改位元組、別的系統、指紋不符、不合系統規則的定義都被拒）；`tests/test_apply_patch_db.py` 8 項在 PostgreSQL 16.6 通過，同次既有 dbtests 全套 188 通過、10 略過（既有）。變異檢查：拿掉 baseStamp 條件，對應測試失敗 |
| PoC-3 | 十種失敗模式全部觀察到，結果存 `services/dll-poc/hotswap/result-2026-12-02.json`，摘要見 README |
| 既有測試 | `npm.cmd run typecheck` 通過；`npm.cmd test` 全過（vitest 1237 通過、1 略過，為既有的授權未涵蓋項目） |
| 本機參考數字 | 後端 import 約 1.4 秒，加載一個模組增加 0 至 0.1 秒；這不是停機時間（不含容器、資料庫、lifespan、代理） |

需要改 `kits/` 才能正式化套用端的地方（未改）：`form_data/delivered.py` 加 baseStamp 條件或新增以差異包為輸入的函式；`system_init` 樣板或安裝引擎新增 `apply-patch` 子命令；若用管理員頁面套用，新增路由與入口宣告。

## 量測前置工作（2026-12-02，leader 轉達 user 同意 VM 量測 M1 至 M5）

| 項目 | 內容與驗證 |
|---|---|
| 簽章演算法更正 | 專案根金鑰是 RSA（`scripts/security/lib.mjs` 的 RSA-PSS-SHA256、鹽長 32；`license.py` 要求 RSA 至少 2048 位元）。PoC 原本用 Ed25519，測試機上後端信任的 `root.pem` 是 RSA，清單與差異包會全部被拒，設計文件的說法也與現行信任鏈不一致。已全面改為 RSA-PSS：`module.mjs`、`recipe-patch.mjs` 簽，`module_loader.py`、`apply_patch.py` 驗（只認 RSA ≥2048 + PSS），schema 說明、設計文件、README 同步。新增測試：信任的金鑰是別的演算法（Ed25519）時一律拒絕 |
| M1 用的自檢替代（只供量測） | `module/selfcheck_modules.py`，只有 `assemble-modular.mjs --measure-selfcheck` 會放進後端；正式 `selfcheck.py` 與 D182 的規則都沒改。說明見 README「量測用的自檢替代」。`tests/test_measure_selfcheck.py` 5 項通過 |
| M2 套用進入點 | `patch/apply_main.py`，在後端容器內執行；根金鑰、系統代號、租戶、資料庫都從系統本身讀。`test_apply_patch_db.py` 新增 4 項（獨立程序執行進入點）。dbtests 全套 192 通過、10 略過（既有） |
| VM 腳本與步驟 | `vm/prepare.mjs`（開發機：系統、九份清單、五份差異包，全部未簽章）、`vm/dll.sh`（測試機：openssl 簽章、放清單、重啟、套用、量測、證據）；步驟在 `MEASUREMENT.md` 第 4 節。本機驗證：openssl 簽的清單與差異包通過載入器與 `apply_patch.verify`；放入與放回清單正確；準備好的系統（含交付表單與模組）自檢通過 |
| 其他測試 | Node 14 項通過；`test_cold_swap.py` 11 項、`test_patch_verify.py` 5 項通過；`npm.cmd run typecheck` 通過；`npm.cmd test` 全過（vitest 1237 通過、1 略過） |


## 測試 VM 量測（2026-12-02，M1 至 M5）

結果全文在 `services/dll-poc/MEASUREMENT.md` 第 7 節。摘要（皆在量測用自檢替代下）：

| 項目 | 結果 | D213 基線 |
|---|---|---|
| M1 換模組（三次） | 停機中位數 2.8 秒（2.6 至 3.1） | 約 40 秒 |
| M4 放回上一份清單（三次） | 中位數 3.5 秒（2.5 至 5.3） | 無成功後的一鍵退回 |
| M2 差異包 | 停機 0，套用 0.73 秒，寫入 35 筆全部 200 | 需整包升級 |
| M5（20 萬筆） | 換版 4.5 秒、放回約 3 秒、差異包停機 0 | 約 60 秒 |
| 授權、映像、系統清單 | 全程不變 | 每次都要重簽與新映像 |
| 寫入一致性 | 每一輪都是：回 200 的都在、無重複、未回 200 的不留紀錄 | 同 |
| M3 模組九項 | 全部擋下並說明原因；`serve-base` 照常服務基礎系統 | — |
| M3 差異包 | 第二級、舊版本、別的系統、簽章不符、資料庫不可用都擋下或失敗且未寫入；鎖逾時沒有重現；現場改過沒有在 VM 做成 | — |

量測中的修正：安裝引擎要求 Recipe 名稱等於 `--system-id`，所以 `prepare.mjs` 的系統代號改為 `upg`（先前文件說兩者不同，是錯的，已改）。測試機已清理，與基準比對見 7.3。

## 未涵蓋的部分

- 測試 VM 量測未涵蓋：鎖等候逾時沒有重現、現場已改過表單沒有在 VM 做成、資料庫「套用中途」中斷沒有做；詳見 `MEASUREMENT.md` 7.2、7.4。
- PoC-2：沒有啟動容器與資料庫；載入器沒有讀資料庫的結構版本（有資料表的模組一律拒絕）；模組入口沒有實際併入入口權限目錄；自檢沒有擴充；沒有 import 白名單（只有 shadow 檢查）；新增 ORM 模型不會自動註冊；前端沒有模組化；授權沒有改。
- PoC-1：套用端沒有接安裝引擎或頁面；沒有反向差異包；節點差異只記錄（D16）；沒有記錄整份流程文件的套用版本（以最後一個交付版本的指紋代替）。
- PoC-3：fastapi 0.137 的 `app.routes` 行為只引用 leader 的紀錄，沒有實測。實驗在 Windows、Python 3.13 執行，正式映像是 Linux、Python 3.12。
- 新增的 Node 測試沒有加進 `npm test`（PoC 與正式路徑隔離）；Python 測試需另建環境，執行方式見 README。
- 待 user 決定的事項（設計文件第 7 節）：D130 模組清單與差異包的簽章金鑰；D132 換模組或套差異包是否重簽授權；D182 自檢擴充範圍；D213 冷替換是否成為第二條升級管道、是否允許不重組就增減 Kit 與移除時的資料處置；D229 差異包的套用時機與第二級變更可否在畫面確認後發布。

## Codex 第一輪審查的修正（2026-12-03，協調者）

Codex 審查 95231b4，提出一項 P1、三項 P2，都已修正。

| 項目 | 問題 | 修正 | 驗證 |
|---|---|---|---|
| P1 `module_loader.py` | 完整性檢查略過 `__pycache__`。Python 在快取檔的標頭與原始檔的時間、大小相符時會直接執行快取，所以放一個未簽章的 `.pyc` 就能執行清單沒有記錄的程式，而所有已簽章的檔案雜湊都正確 | 快取檔不再略過：清單沒有記錄的檔案一律算「多出」，模組被拒。載入模組前另設 `sys.dont_write_bytecode`，系統自己不會在模組目錄寫出快取 | 新測試 `test_5b`：植入一個標頭對得上、內容是「一執行就中止」的快取。修正前啟動失敗並印出該訊息（未簽章的程式確實被執行），修正後模組以完整性不符被拒 |
| P2 `module_loader.py` | 相依檢查只在匯入前做。模組甲在匯入或路由檢查時才被拒的話，依賴甲的模組乙仍會掛進應用程式 | 所有模組先在暫時的路由上完成匯入與路由檢查，全部通過後才掛進應用程式；有模組被拒就重算相依，失去依賴的模組一併拒絕並移除已載入的程式 | 新檔 `tests/test_loader_dependents.py` 三個測試（提供者路由不符、提供者無法匯入、兩種清單順序）。修正前三個都失敗（乙被載入），修正後通過 |
| P2 `recipe-patch.mjs` | 流程節點的比較共用了表單指紋的 `canonical()`，它拒絕小數；節點的工時或參數是合法小數時，連內容相同的兩份文件都產生不出差異包 | 流程比較改用自己的鍵排序比較，接受小數；表單指紋仍然拒絕小數 | `patch.test.mjs` 新增一個測試。修正前丟出「表單定義不應含非整數的數字」，修正後通過 |
| P2 `vm/dll.sh` | `apply` 只印出 `EXIT <碼>`，自己以 0 結束，`measure … apply` 會把失敗記成 `exit: 0` | 印出後以該結束碼結束 | 只做了語法檢查（`sh -n`），沒有在測試機上重跑 |

測試：Python 25 個通過（`test_cold_swap`、`test_measure_selfcheck`、`test_patch_verify`、`test_loader_dependents`，本機 Python 3.13）；Node 15 個通過；`npm.cmd run typecheck` 通過。

沒有驗證的：
- 測試機上的量測（MEASUREMENT.md 的數字）是用修正前的載入器與 `dll.sh` 量的，沒有重跑。既有結果中 `measure … apply` 的列若套用其實失敗，`exit` 欄會是 0；結果表中成功的列不受影響，拒絕情境是直接讀 `EXIT` 那一行記錄的。
- `sys.dont_write_bytecode` 只管載入器執行之後的匯入；模組目錄若由別的行程寫入快取，下次啟動該模組會被拒（這是預期的拒絕，但沒有在容器裡實測）。
- `test_apply_patch_db.py`（需要 PostgreSQL）這一輪沒有跑。

## Codex 第二輪審查的修正（2026-12-03，協調者）

第一輪的四項沒有再被提出；第二輪提出兩項 P2，都在 `module_loader.py`，已修正。

| 問題 | 修正 | 驗證 |
|---|---|---|
| 清單把依賴者排在提供者前面、且依賴者的程式會匯入提供者的模組時，依賴者因找不到模組被拒；同一組模組只因清單順序不同就有不同結果 | 匯入前把模組排成「提供者在前」，其餘維持清單順序（循環依賴時維持清單順序） | 新測試：兩種清單順序都要兩個模組都載入。修正前「依賴者在前」失敗，修正後通過 |
| `module.json` 的 `provides`、`consumes` 等欄位格式錯誤時，契約檢查仍放行，之後取值丟出例外，整個後端起不來 | 契約檢查涵蓋載入器之後會讀的所有欄位（路由進入點、提供與依賴、入口與路由、資料庫結構宣告）；格式錯誤的模組以「載入契約不正確」被拒，其他模組照常載入 | 新測試七種格式錯誤。修正前七種都讓啟動中止（KeyError 等），修正後都只拒絕該模組、另一個模組照常提供，且被拒的模組沒有被匯入 |

測試：Python 27 個通過（同上四個檔，本機 Python 3.13）。測試機沒有重跑。

## Codex 第三輪審查的修正（2026-12-03，協調者）

第二輪的兩項沒有再被提出；第三輪提出兩項 P2，已修正。

| 問題 | 修正 | 驗證 |
|---|---|---|
| `module.mjs` 的 `installLock` 先把目前的清單移成上一版，才寫新清單。新清單寫入失敗時正式位置沒有清單，下次啟動會被當成「沒有模組清單」，不會有任何拒絕紀錄 | 先把新清單與簽章寫成暫存檔；之後把目前的清單複製成上一版（不搬走），再以改名取代。`vm/dll.sh` 的 `install-lock` 同樣改成複製 | `module.test.mjs` 新測試：讓新清單寫不進去，目前的清單與簽章必須原封不動。修正前失敗，修正後通過。`dll.sh` 只做語法檢查 |
| `module.json` 的 `routers` 不是陣列（例如數字）時契約檢查丟出例外，後端起不來 | 先檢查 `routers` 是非空陣列 | 格式錯誤的測試加兩種情況（不是陣列、空陣列），共九種都只拒絕該模組 |

測試：Node 16 個通過；Python 27 個通過；`npm.cmd run typecheck` 通過。測試機沒有重跑。

## 第四輪審查（2026-12-03，由 Claude 的審查代理代替 Codex）

Codex 用量在第四輪之前用完（12 月 4 日 03:22 重置），這一輪改由獨立的審查代理做（只審不改，可執行測試與實驗）。對象是 4d5f32b。結論：沒有 P1；簽章與完整性檢查沒有找到繞過方法。以下 6 項 P2、7 項 P3 **都還沒有修**，等 user 決定處理範圍。

P2：

1. `vm/dll.sh` 的 `sign`：`openssl … | base64` 的結束碼是 `base64` 的，金鑰讀不到時仍產生空的簽章檔，`install-lock` 照樣把目前的清單換掉並回報成功（已重現）。
2. `module.mjs` 的 `installLock`（`dll.sh` 同）：重複安裝同一份清單時，上一版也被蓋成同一份，之後回復放回的仍是新版（已重現）。
3. `module.mjs` 的 `restorePreviousLock`：先刪上一版才寫暫存檔，寫入失敗就失去回復目標（已重現）。
4. `recipe-patch.mjs`：連線的 `transferMin`、資料流線的 `formId`、流程圖的 `name` 改了，既不進差異也不進「無法生效」清單，差異包是空的但前後雜湊不同（已重現）。
5. `module_loader.py` 的路由檢查：看不到 WebSocket 路由（模組可掛上沒宣告的）；不檢查與基礎系統或其他模組重複的路由，兩個模組提供同一條路由時都列為已載入，實際只有一個回應（已重現）。
6. `module_loader.py`：清單的 `sequence` 不比較，舊的已簽章清單會被接受（回復功能本身依賴這一點，要防重放需另設機制）；清單與簽章都不見時沒有任何拒絕或紀錄（讀程式判斷）。

P3：清單與簽章分兩次改名之間不是原子操作；已簽章但格式不對的清單讓啟動丟例外（已重現）；`systemId` 兩邊都缺時視為相符；拒絕原因沒有寫進日誌；完整性檢查與匯入之間有時間差、版本目錄本身是連結時會跟隨；`dll.sh measure` 沒有欄位表示「沒有恢復健康」；`docs/dll-adaptation.md` 寫模組含 `log_client.py` 與程式不一致。

測試缺口（讀程式判斷，沒有做變異測試）：連結拒絕、缺少檔案、平台 API 次版本、依賴的主版本不符、結構版本不在清單內、模組之間同名、允許套件之外、金鑰小於 2048 位元，以及差異包的並行套用，都沒有測試輸入會觸發。

代理沒有執行的：`test_apply_patch_db.py`（需要 PostgreSQL）、測試機量測。

## 第四輪的六項 P2 修正（2026-12-04）

user 2026-12-04 決定「六項 P2 全修再合併」。六項都已修正：

1. `vm/dll.sh` 的 `sign`：不再用管線，先讓 `openssl` 寫出簽章檔並檢查結束碼與檔案不是空的，失敗時不留下簽章檔、回傳失敗；`install-lock` 在簽章失敗時停下，不換清單。
   驗證（本機 Git Bash，測試用金鑰當場產生、用完刪除）：正常金鑰簽出的簽章以 `openssl dgst -verify` 驗過；金鑰檔不存在時結束碼 1、沒有簽章檔。`install-lock` 整段沒有在測試機跑過。
2. `installLock`（`dll.sh install-lock` 同）：安裝的就是目前這一份時不覆蓋上一版。
3. `restorePreviousLock`（`dll.sh restore` 同）：先把上一版換成目前的清單，成功後才刪上一版。
4. `recipe-patch.mjs`：連線還在但內容改了記為 `edges` 的 `op: edit`（`transferMin`、`formId`，以及 `id`、`from`、`to`、`kind` 以外的任何鍵）；流程圖名稱改了記在新的 `graphs`。格式檔 `recipe-patch.schema.json` 加上 `graphs`（必填）與連線的 `edit`。`layout` 刻意不列入（畫布位置不隨交付進入系統）。產出系統端不讀這些欄位，行為不變。
5. 路由檢查：沒有 HTTP 方法的路由（WebSocket、掛載）也算路由，沒宣告就拒絕；模組的路由與基礎系統或排在前面的模組相同時拒絕後來的那個，並說明是誰已經提供。
6. 舊清單與清單消失：新增「最近一次接受的清單」的紀錄（`MODULES_STATE_FILE`），規則與界線寫在設計文件 6.1；有紀錄但清單不見時拒絕（`list-missing`）；沒有清單、沒開檢查、每一筆拒絕的原因都寫進日誌。

順帶修了兩項 P3：已簽章但格式不對的清單（項目不是物件、缺檔案清單）改為拒絕整份清單，不再讓啟動丟例外；拒絕原因寫進日誌。設計文件中「模組含 `log_client.py`」的敘述改為與程式一致。

設計上的變動（需要 user 知道）：第 6 項讓回復功能多了一個條件：只能退回後端上一次真的載入過的那一份，而且只能退一步。沒有設定 `MODULES_STATE_FILE` 時行為與之前相同（接受舊清單），量測腳本預設不開，因為既有量測步驟靠重新安裝 `m1-1.0.0` 回到起點。

測試：新檔 `tests/test_loader_list_and_routes.py`（11 個）、`module.test.mjs` 加 2 個、`patch.test.mjs` 加 1 個。變異確認：把載入器、`module.mjs`、`recipe-patch.mjs` 各自換回修正前的版本，新測試都失敗。全部結果：Node 19 通過、Python 38 通過（`test_cold_swap`、`test_measure_selfcheck`、`test_patch_verify`、`test_loader_dependents`、`test_loader_list_and_routes`）、typecheck 通過。

沒有驗證的：`test_apply_patch_db.py`（需要 PostgreSQL）沒跑；`dll.sh` 的 `install-lock`、`restore`、`setup` 只做了語法檢查；測試機的量測數字是這些修正之前量的，沒有重跑；這一輪修正沒有經過 Codex 或審查代理複審。

沒有修的（列為已知限制，寫在 README「PoC-2 的限制」）：清單與簽章分兩次改名不是原子操作；完整性檢查與匯入之間的時間差與版本目錄是連結的情形；`systemId` 兩邊都缺視為相符；`dll.sh measure` 沒有「沒有恢復健康」的欄位；路由只比完全相同，不比重疊。第四輪列的測試缺口（連結拒絕、缺少檔案、平台 API 次版本、依賴主版本、結構版本、模組同名、允許套件之外、金鑰小於 2048 位元、差異包並行套用）沒有補。

## 六項修正的複審與補修（2026-12-04，審查代理，對象 98fc7e2）

Codex 用量尚未重置，由審查代理複審（只審不改，實際重現）。結論：沒有 P1；第 2、3、6 項確認修好；第 1、4、5 項各留一個缺口，另有數項 P3 與測試漏洞。上一節「六項都已修正」應讀作「當時列出的情形已修正」。以下都已補修：

1. `dll.sh` 的 `sign`：`install-lock` 把它放在 `||` 左邊時 `set -e` 不作用，`base64` 失敗仍會裝上空簽章。現在每一步都自己檢查並回傳失敗。驗證（本機）：以一個必定失敗的假 `base64` 執行，結束碼 1、沒有留下簽章檔；正常情況仍簽得出來。
2. `recipe-patch.mjs`：第 3、4 版的流程文件（流程放在 `steps`、`rootGraphId`）會得到空的差異包，現在第 5 版以前的文件直接拒絕；同一張圖有兩條起終點與種類都相同的連線時拒絕（原本後者蓋掉前者）；不認得的頂層內容前後不同時列進 `notApplied`（沒有表單的文件不經過格式檢查，所以這種內容到得了比對）。
3. 入口宣告的方法限定為 HTTP 方法：原本宣告 `WEBSOCKET` 就能讓 WebSocket 路由通過。文件中「掛載的子應用一律拒絕」改成實際行為（框架會丟掉它）。
4. P3 中修掉的：紀錄檔缺 `previous` 鍵時啟動丟例外，改為拒絕；清單序號必須是 1 以上的整數；沒有開重放檢查時日誌一律用警告等級。

新增測試 8 個（`test_loader_list_and_routes.py` 7 個、`patch.test.mjs` 併入既有的一個）。變異確認：退回時不比雜湊、紀錄寫不進去卻不拒絕、任何方法都可宣告，三個變異各有一個測試失敗。「紀錄讀取遇到系統錯誤時當成沒有紀錄」這個變異沒有測試抓得到：測試用的做法（紀錄的位置是資料夾）在變異下會因寫入失敗而同樣被拒，分不出來。

結果：Node 19 通過、Python 45 通過、typecheck 通過。

沒有修、寫進設計文件 6.1 與 README 限制的：「可以退一步」本身是缺口（界線五）；紀錄在清單被接受時就前進（界線六）；連續安裝兩份沒重啟再回復的後果；同一模組內重複的路由；安裝中斷後重跑造成上一版配錯簽章；格式檔對連線 `edit` 的要求偏寬、加了必填欄位但格式版本號沒變。

這一輪補修沒有再複審。沒有驗證的部分與上一節相同。

## 測試機重跑（2026-12-04，47aa378，分支 test/dll-remeasure-vm）

user 指示用修正後的版本重跑。結果全文在 `services/dll-poc/MEASUREMENT.md` 第 8 節。摘要：

| 項目 | 12/2 | 12/4 |
|---|---|---|
| M1 換模組（三次）停機中位數 | 2.8 秒 | 2.0 秒 |
| M4 放回上一份（三次）中位數 | 3.5 秒 | 2.2 秒 |
| M2 差異包 | 停機 0，套用 0.73 秒 | 停機 0，套用 0.50 秒 |
| M5（20 萬筆）換版、放回、差異包 | 4.5、約 3、0 | 2.5、2.5、0 |
| 寫入一致性 | 每次都過 | 每次都過 |
| 授權、映像、系統清單 | 全程不變 | 全程不變 |
| M3 模組九項 | 全部擋下 | 全部擋下，原因逐字相同 |
| M3 差異包：鎖等候逾時 | 沒有重現 | 已重現（結束碼 3，持有表單代碼的 advisory lock） |
| M3 差異包：現場已改過 | 沒有做成 | 已重現（結束碼 2），第二次嘗試才成 |
| 舊清單防護 | 還沒有這項功能 | 第一次在測試機跑：較新接受、退一步接受、更舊與同序號不同內容拒絕、清單不見拒絕 |

停機秒數比 12/2 短，不能歸因於修正（修正沒有改啟動路徑；測試機這次剛重開機），原因沒有查明。

過程中的發現與處理：

1. 12/2 的清理漏了 `/etc/upg`（安裝引擎的信任根目錄）。裡面的舊根公鑰讓這次新金鑰簽發授權被拒。已刪除；這次清理把它列入。這是清理步驟的缺漏，不是程式缺陷，沒有改程式。
2. 「現場已改過」第一次嘗試重蹈 12/2 的錯：存現場版本失敗後仍接著套用。改成確認存成功才套用，並新增 `services/dll-poc/vm/site_change.py`（只在測試機用的輔助腳本）。這是這次唯一加進 repo 的程式。
3. 鎖等候逾時 12/2 做不出來的原因：套用取的是表單代碼與發布的 advisory lock，不是資料表的鎖。`MEASUREMENT.md` 4.6 的做法已更正。
4. `health.log` 有兩次相鄰間隔超過 1.5 秒，都不在停機區段內，沒有影響數字；是時鐘跳動或單次查詢變慢沒有分辨。
5. 清理後 `docker images -a` 的無標籤項目比基準少兩個，原因沒有查明；有標籤的映像與總量都與基準相同。

沒有做的：套用中途資料庫中斷；`base64` 失敗與安裝中斷在測試機上的情形；設計文件 6.1 的界線情形；`test_apply_patch_db.py`（需要 PostgreSQL）這次也沒有跑。沒有配決議編號，沒有合併，沒有推送。
