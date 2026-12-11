# 整合測試自動產生：實作計畫（待 user 核定，核定前不寫程式）

撰寫：account2-c5，2026-12-10，依 main 6cc373e。派工方：composer-refactor-28。狀態：只有計畫，沒有任何程式、worktree 或分支。

## 1. 既有設計草案與核定狀態

| 文件 | 內容 | 核定 |
|---|---|---|
| `Claude outputs/kit-aov-convergence-and-test-generation-draft.md`（2026-12-02，依 main 03a9ac4；未進 git） | 第 C 節是「整合測試自動產生（方向 II）」：C1 現況、C2 由宣告資料推導測試案例的規則、C3 產生與執行位置、C4 阻擋、C5 與設定收斂（B 方案）的銜接、C6 分三階段；第 A、B 節是設定收斂（M1 至 M6）。結尾有 16 題要 user 決定 | 檔首寫「未經 user 核定」。16 題沒有任何一題有答覆紀錄 |
| `Claude outputs/thesis-experiment-design-aov-llm-and-tests.md`（2026-12-09，composer-refactor-a6 整理；未進 git） | 假設 H2（測試可在組裝前由 AoV 與 Kit 契約產生並抓到偏差）；實驗二分「可以先產生、涵蓋、抓得到偏差」三件事；偏差來源重用消融 29 變體（人為注入）與 S4 第三次仍不同的 23 個情境（真實偏差）；對照組；預期輸出先於實測 | 第 6 節記錄 user 2026-12-09 核定（經協調者轉述）：兩個實驗都做、先做實驗二；「整合測試自動產生」在 D255 併入後派工、不必等 D259；實驗一只用本機模型 |

結論：user 核定的是「要做、先做、可以派工」，沒有核定任何具體設計（輸入、輸出形式、範圍、阻擋層級、草案 16 題）。本計畫的設計部分需要 user 核定，見第 9 節。

另外兩點：
- 協調者說的「測試總報告與收斂計畫」我在 repo 和我的記憶資料夾都找不到同名文件，最接近的是 `Claude outputs/test-inventory-part1-mailbox-decisions.md`、`test-inventory-part2-docs-suites.md`（2026-12-02 的測試清單）和上面的草案。若另有文件請給路徑。
- 草案的前提「設定收斂最小方案」現況：`feature/config-convergence-min` 已併入 main（`libs/kit-catalog/` 存在，M1 共用載入器已有）；`feature/aov-version-9`（version 9，含產線、各產線子流程、通過與不通過條件）尚未併入 main，審查中。

## 2. 目標與不做的事

目標：給定一份流程文件（AoV）加所選 Kit 的契約，在系統組裝之前，以程式確定性地產生一份測試計畫與可執行的測試；對組裝出的系統（或已部署的系統）執行，回報通過、失敗與「未涵蓋」；並能用來回答 H2 的三件事。

不做（本計畫範圍外，與草案 C3、C4 的差異）：
- 不阻擋交付：不改 Composer 的交付包產生流程，不寫 `system-manifest.rehearsal` 證明，不改安裝引擎 `verify`（草案 C4 的阻擋層級是 user 未決的第 7、8、12 題）。本計畫只做「產生、執行、報告」。
- 不改 `kits/`、不改 Composer 畫面、不放進交付包（交付包 artifacts 上限 12 已滿，草案第 15 題；本計畫只在發行端以指令列產生）。
- 不用語言模型產生測試或預期值（H1/H2 的立場：預期值由程式規則算出）。
- 不讀未去識別化資料；合成資料自行產生。

## 3. 輸入

| 輸入 | 來源 | 用途 |
|---|---|---|
| 流程文件 | `workflow.aov.json`（`composer-aov-list`，必須同時讀 version 8 與 9；也讀 5 至 7，因為舊交付包還在） | 節點的動作、表單（`formIds`）、表單欄位與規則、欄位的層（D255）、已確認的關聯（D256）、連線拓撲 |
| Recipe（系統設定檔） | 交付包內 `config/system.recipe.json` | `enabledKits`、`frontendNavigation` |
| Kit 契約 | `kits/<kit>/kit.contract.json` | `entryPoints`（key、defaultRoles、routes 的 method 與 path）、`provides` |
| 能力登錄、動作目錄、分頁清單 | `config/registry/`、`config/actions.json`、`config/kits/pages.json`，經 `libs/kit-catalog/node.mjs` 載入 | 動作 → 能力 → 路由 → 入口的推導鏈；分頁識別 |

讀兩版的做法：產生器自己的 `flow.mjs` 把 version 5 至 9 正規化成一個內部結構（只含上表需要的欄位），不重用 Composer 的 TypeScript（理由：產生器要與被測的組裝程式保持獨立，預期值才算「獨立算出」；草案第 9 題建議不共用）。schema 驗證沿用 `schemas/aov.schema.json` 的 `oneOf`（version 9 併入後自動認得）。version 9 新增的產線、各產線子流程與通過條件：階段 1 到 3 一律列為「未涵蓋」並記錄原因，等 D259 其餘段落實作後再決定要不要推導（不阻塞本計畫）。

## 4. 輸出

### 4.1 測試計畫檔 `composer-test-plan` v1（新 schema：`schemas/composer-test-plan.schema.json`）

最上層：`source`（流程文件與 Recipe 的 sha256、契約檔的雜湊、產生器版本）、`roles`（只列角色名稱，不含帳號密碼）、`coverage`（只存門檻 0.95 與可測項目清單 `items`，每項有 `id` 與 `category`，至少 1 項，id 不可重複；分母一律由 `items` 的件數重算）、`cases`（每個案例有必填的 `item`，標明對應的規格項目）、`uncovered`（每項有 `reasonCode` 與理由）。分子、比例、uncovered 件數、是否通過，一律由報告與執行器從 `cases` 與 `uncovered` 重算，不存在計畫檔；案例 id 與 uncovered 的 declaration 不可重複，由重算程式擋下。

每個案例：`id`、`item`（對應的可測項目 id，必須在 `coverage.items` 內，且案例的 `category` 要等於該項目的 `category`）、`origin`（由哪個宣告資料推導：例如 `flow.node[n].action→kit-x.entryPoints[k]`）、`layer`（`static` 或 `http`）、`category`、`expect`。`uncovered` 每項記「哪個宣告、為什麼推導不出測試」，這就是論文要報告的涵蓋邊界。同樣的輸入產生的計畫逐位元相同（沿用消融測試的做法）。

### 4.2 兩種執行器

| 執行器 | 檔案 | 對象 | 用途 |
|---|---|---|---|
| 靜態 | `services/package/testgen/run-static.mjs` | 組裝出的系統樹（`assembleSystem` 的輸出；不需要 Docker） | 每個消融變體都跑得起來（29 個約數十秒），驗證 Kit 組合、路由模組、入口目錄、分頁、表單定義、關聯檔與計畫一致 |
| HTTP | `services/package/testgen/run-http.py`（標準庫加 `urllib`，風格比照 `e2e/kit-matrix/smoke.py`、`func.py`） | 已部署的系統（測試機） | 未登入 401、各角色 403 或通過、無參數 GET 不得 5xx、合成 CSV 上傳的接受與拒絕、批號追溯經關聯可回傳 |

## 5. 涵蓋與不涵蓋

涵蓋（對應草案 C2 規則，限於系統目前真的會讀的東西）：
1. Kit 集合：每個動作推導出的 Kit 都在系統包內，反向也成立（系統包內的 Kit 都能由動作或手動選配解釋）。
2. 分頁：集合與順序等於 `frontendNavigation` 與 pages.json 的推導結果（靜態），HTTP 階段可加首頁載入。
3. 入口與授權狀態碼：契約每個入口與它的角色、路由，在組裝出的入口目錄（`permissions/entry_points.json`）裡都存在且相同（第 1 段，靜態）；後端路由是否真的存在、未登入 401、`defaultRoles` 內的角色通過、其餘角色 403 留到第 3 段的 HTTP 案例（驗證的是部署後的入口權限設定，不是 Composer 的授權；Composer 本身沒有身分機制，這一點在報告裡寫明）。
4. 動作能力鏈：節點動作 → `requires` → registry → 契約路由 → 入口，每一環存在。
5. 表單：每張表單的定義檔與流程文件一致（欄位、型別、必填、識別欄位、上下限、層）；合成 CSV 一份合格、每條規則一份違規、邊界值各一份；含明細的表單（D255）一份「多列同識別欄位」合格檔與一份「同組主表欄位不一致」違規檔（預期整檔 422）。
6. 已確認的表單關聯（D256）：關聯檔內容與流程文件一致；HTTP 階段以合成資料驗證沿關聯可追溯。

不涵蓋，一律進 `uncovered` 並寫原因：
- 動作參數、子功能選項、生產設定（消融 v24 至 v28：組裝程式不讀，系統沒有對應行為，測不到）。reasonCode：`action-params`；
- 畫面操作與授權效果（Composer 無身分機制；畫面操作有既有 Playwright 套件，不在本計畫）。reasonCode：`ui-or-auth-effect`；
- version 9 的產線、子流程、通過與不通過條件（等 D259）。reasonCode：`flow-v9-pending`；
- 「來源有、Kit 沒有的功能」（S4 差異的大宗，AoV 上沒有節點，產不出測試，這是方法的邊界，如實報告）。reasonCode：`source-only-feature`。第 1 段另把「動作需要的 capability 沒有已證實的單一實作者，或實作的 Kit 入口沒有這條路由」（例如 sign-in 的 auth.login 是公開路徑，不在入口目錄）也歸此類，並在 declaration 寫明哪一環缺；
- Recipe 的子功能選擇、子功能選項、顯示名稱版本資料與生產設定（`selectedSubfeatures`、`selectedSubfeatureOptions`、`uiOverrides`、`productionSettings`）：組裝程式與交付器都不讀，有宣告的每一項（每個 Kit 的每個子功能、每個選項鍵、每個覆寫鍵、每個批號格式與產品、預設格式）各列一筆，理由「組裝程式與交付器不讀這項設定，系統沒有對應行為」。reasonCode：`setting-not-carried`；只列出，不產生案例。
- 前端打包是否能建置、映像、安裝與升級（屬發行流程，消融第二階段已另有測試機驗證）。reasonCode：`release-pipeline`；
- 交付器（D229）會直接拒絕的宣告：最大長度、最早日期、最晚日期，以及識別碼過長或字元不合、欄位鍵不合、明細層的唯一鍵、全是明細欄位、有明細卻沒有紀錄層唯一鍵、下限大於上限、限制用在非數字欄位或非整數、可選的值用在非文字欄位。這份流程做不出交付包，沒有系統行為可測。reasonCode：`refused-at-delivery`。交付器對整包作用：只要有一項被拒絕，計畫設 `deliverable: false`，不列表單與關聯項目、不產生這兩類案例，產生器輸出警告「這份流程做不出交付包」，run-static 印 `RESULT undeliverable`、結束碼 4、不執行任何案例；消融 v19、v21 這類前段攔截的變體也歸此類。

## 6. 分段

| 段 | 內容 | 會動的檔案（全為新增，除非標明） | 時間（範圍，主要不確定因素） |
|---|---|---|---|
| 0 | 設計定稿：與 user 核定的決定對齊，凍結 `composer-test-plan` v1 欄位 | 本檔、`schemas/composer-test-plan.schema.json`、`docs/project-spec.md`（新增一小節，標明 version 9 併入後再核對） | 0.5 天；取決於 user 回覆速度 |
| 1 | 產生器核心加靜態執行器：流程正規化（5 至 9 版）、Kit 集合、分頁、入口、動作能力鏈的案例；`uncovered` 機制；golden：用 `e2e/pages/configs.json` 的 12 組當預期（草案寫 6 組，2026-12-02 擴充後是 12 組） | `services/package/testgen/{index,flow,rules,plan,run-static}.mjs`、`services/package/tests/testgen.test.mjs`、`services/package/tests/index.js`（加一行匯入） | 2 至 3 天；version 9 是否已併入、契約資料的邊角（例如動態路徑參數） |
| 2 | 表單層：表單定義案例、合成 CSV 產生（合格、逐規則違規、邊界、明細）、關聯案例 | `services/package/testgen/{forms,csv}.mjs`、測試檔 | 2 天；規則種類多寡（以系統定義實際支援的規則為準，v19 的最大長度系統不支援，要列 uncovered） |
| 3 | HTTP 執行器，在測試機對基準系統跑一次 | `services/package/testgen/run-http.py`、`e2e/` 下一份使用說明 | 2 至 3 天；測試機同時只能一個堆疊、含 analytical-four 的安裝約 16 至 21 分鐘 |
| 4 | 消融驗證（第 7 節）與 S4 差異對照 | `docs/verification/generated-tests/`（README、`expect.json`、結果）、`docs/verification/aov-ablation/` 不改 | 2 天；S4 的 23 個情境清單來源文件需確認（我在 `docs/thesis-s4-baseline.md` 沒找到逐項清單） |
| 5 | 文件與交接：README、論文可引用的數字表；決議記錄由協調者寫 | `services/package/testgen/README.md` | 1 天 |

合計 10 至 14 個工作天；若只做到「第 1、2 段加第 4 段的靜態部分」（實驗二的「可以先產生」「涵蓋」「注入偏差偵測」），約 1 週，與實驗設計草案的 1 至 2 週估計相符。HTTP 部分（第 3 段與第 4 段的 VM 部分）可後移而不影響靜態成果。

分支與 worktree：`feature/generated-integration-tests`，自 main 6cc373e，worktree 放 `Desktop\composer-refactor-worktrees\generated-integration-tests`。核定後才建立。

## 7. 如何用消融變體驗證抓得到偏差

重用 `docs/verification/aov-ablation/run.mjs` 產出的每個變體的 `delivery/` 與 `system/`，不重寫變體。兩種模式，各自在事前寫下預期並提交（比照 D243：預期檔先提交、之後不改）：

| 模式 | 計畫來自 | 執行對象 | 回答的問題 | 預期 |
|---|---|---|---|---|
| A 偏差偵測 | 基準的 AoV | 變體的系統 | 系統與基準的規格不同時，測試是否失敗 | 失敗要落在「消融結果已記錄的差異」上：v07 至 v11（Kit 與入口）、v12 至 v18、v20、v22（表單定義）、v23（關聯）、v29（分頁順序）應失敗；v01 至 v06、v24 至 v28（系統逐檔相同）必須全部通過 |
| B 一致性 | 變體自己的 AoV | 變體的系統 | 宣告與系統是否一致；沒送進系統的宣告是否被明示 | 全部已涵蓋項通過；v24 至 v28 的 `uncovered` 出現「設定未送達系統」；v13 欄位改名可由「定義檔的 label 與 sourceName」案例顯出；v19、v21 在產生器階段本來就被擋（Composer 或併入階段），記為「前段攔截」 |

指標：對每個變體，「已知差異類別」是否被至少一個案例抓到（真陽性）、系統逐檔相同的變體是否零失敗（偽陽性）、哪些差異沒有案例（漏掉，連同原因）。這張表直接進論文實驗二。

S4 的 23 個情境的來源（2026-12-10 補）：`.codex-claude-mailbox/threads/20261112-thesis-form-analysis-reproduction.md` 第 1808 行起「仍然不同的 23 個情境」，歸成 9 組（分析無輸入 3、修改紀錄與稽核 5、站點設定 3、系統日誌 2、外部讀取端點 2、使用者管理 3、改密碼回應 3、物料選項清單 1、重啟後計數 1，合計 23）；逐項原始結果在 `docs/thesis-case/s4-report-p2-legacy.{json,md}`（第三次執行，第 1784 行的 23 是「不同」的數量）。注意第三次含兩類手動介入，且計數依賴兩個轉接層判斷（第 1828 行起），引用時要連同這兩點。我的初步判斷（未逐項驗證）：9 組幾乎都是「來源有、Kit 沒有或介面不同」，AoV 上沒有對應節點，產出的測試預期多半推導不出，涵蓋比例會很低。

S4 的 23 個情境：逐項歸類為「可由 AoV 與契約推導出測試」「來源有、Kit 沒有（產不出）」「需要資料才看得出」；只報告比例，不要求高。

反向驗證（測試本身會不會失敗，比照 Rule 9）：每段各做幾個刻意改壞的突變（刪一條路由、改一個角色、改一個欄位型別），確認案例會變紅，放進單元測試。

## 8. 風險與相依

- version 9 尚未併入：流程正規化以 schema 的 `oneOf` 加最小欄位集做，併入後只需補測試資料；若 version 9 改動欄位名，影響限於 `flow.mjs`。
- 產生器若引用組裝程式的邏輯，預期值就不獨立：計畫規定只共用「讀檔」（`libs/kit-catalog/node.mjs`）和 schema，不共用推導。
- 測試機排程：HTTP 階段每次只能一個堆疊。
- 契約本身寫錯時測試會跟著錯（實驗設計草案第 3 節已列為限制）。

## 9. 需要 user 核定的問題（我的建議在後）

1. 範圍：只做「產生、執行、報告」，不阻擋交付、不寫演練證明、不改引擎（草案第 7、8、12 題延後）。建議：同意。
2. 產生器與組裝程式是否共用推導程式（草案第 9 題）。建議：不共用，只共用讀檔，預期值才算獨立。
3. 產生位置：只在發行端以指令列產生，不放進交付包（草案第 15 題）。建議：同意。
4. 寫入類動作在測試機以合成資料實際執行（草案第 10 題）。建議：只在測試機的 HTTP 階段、只用合成 CSV。
5. 涵蓋門檻（2026-12-10 核定，覆寫原建議）：兩個 95% 門檻，兩者都要達到，見 9.1。
6. Kit 的 `workflow.aov.json`（全是 draft）不當測試順序來源（草案第 16 題）。建議：只用使用者流程文件的連線與契約。
7. 是否等 version 9 併入後再開工第 1 段。建議：不等；以 version 8 開工，`flow.mjs` 預留 version 9，併入後補測試資料。
8. 授權狀態碼測試的措辭：測的是部署後的入口權限設定，不宣稱 Composer 拒絕了未授權修改（CLAUDE.md 安全基準線）。建議：同意。

### 9.1 核定結果與兩個 95% 門檻（2026-12-10，協調者轉達 user 核定）

第 1 至 4、6 至 8 題照建議。第 5 題改為：

(a) 可測項目覆蓋率 >= 95%。分母只算第 5 節「涵蓋」的六類規格項目；分子是有案例的項目；未達即失敗。先天測不到的（動作參數、生產設定、S4 中來源有但 Kit 沒有的功能等）列在 `uncovered` 並寫原因，不計入分母；每一項都要有理由，不可為湊數字把可測項目搬進 `uncovered`。分子按規格項目算（有案例的項目數），不是按案例數。報告同時列出分子、分母與 `uncovered` 件數，這些數字由報告從 `cases` 與 `uncovered` 重算；計畫檔只存門檻與可測項目清單（`coverage.items`，至少 1 項，所以空清單不得通過；分母是清單件數）；報告要列出「沒有案例的可測項目」清單。每個 `uncovered` 要有 `reasonCode`（action-params、ui-or-auth-effect、flow-v9-pending、source-only-feature、release-pipeline、refused-at-delivery、setting-not-carried 七類）與非空理由。重算程式的單元測試含「空清單（分母 0）」「門檻邊界 0.95」「分子大於分母（項目不在清單內）」「案例與項目類別不一致」「id 或 declaration 重複」。
(b) 產生器程式碼覆蓋率 >= 95%（行與分支）：`services/package/testgen` 的 .mjs 用 Node 內建覆蓋率（`node --test --experimental-test-coverage --test-coverage-include=services/package/testgen/** --test-coverage-lines=95 --test-coverage-branches=95`），不新增依賴。這個門檻由 node 的參數強制，不放進計畫檔或 schema。覆蓋率門檻參數需要 Node 22.8 以上，`engines` 裡的 20.x 不支援，所以這條指令只在 Node 22.8 以上執行。`run-http.py` 若要量需 coverage.py 這類新依賴，先回報協調者，待 user 核准，未核准前不量。

其他規定：提交不加 Co-Authored-By 或任何署名；各段完成後回報協調者，獨立審查通過才併入；決議編號由協調者配發後才寫入 decision-log（D260 由協調者授權寫入，已寫入）；門檻 (a) 寫進 schema，門檻 (b) 寫進計畫的指令；計畫檔隨第 0 段提交。

## 第 1 段審查修正的記錄（2026-12-10）

- 第一個 95% 門檻的項目清單改由 `items.mjs` 逐項列出（Kit、分頁、入口、動作與 capability 配對、表單、關聯），完全不判斷能不能測；`rules.mjs` 只產生案例；`uncovered` 只放不在清單內的宣告。第 1 段在基準上只有 Kit、分頁、入口、動作鏈的案例，表單（15 張）還沒有案例，所以門檻照實失敗（約 104/119，87.4%），這是預期結果；第 2 段補上表單案例後才會回升。`run-static` 因此在第 2 段之前對基準回報 `RESULT fail (coverage below 95%)`，全部已有的案例仍通過。
- auth 的 4 項動作（sign-in 的 auth.login、manage-own-account 的 auth.change-password、auth.me.get、auth.me.update）屬 entry-permission-kit 的契約 `provides.api`，registry 有實作，但不在入口目錄。它們留在動作鏈項目，第 1 段的案例是「Kit 在系統內，而且系統內的契約提供這條 capability」。「公開或任一登入角色」要到第 3 段的 HTTP 案例才測得到。注意：login 是公開路徑這件事目前寫死在 `deployment.mjs` 的 publicPaths，沒有任何宣告來源。
- 分頁順序一律產生 `pages:order`：預設順序是 Kit 依資料夾名稱排序、Kit 內照 `pages.json`；Recipe 有 `frontendNavigation` 時它列的分頁排最前面。產生器自己（`kits.mjs`）重寫這條規則與目錄合併規則（replacements、extraDependencies、required），不匯入 Composer 或 kit-catalog 的實作，只共用讀檔。因此第 7 節與附錄 A3 寫的「v29 在模式 A 會失敗」成立。
- 第二個門檻（程式碼覆蓋率）併進 `npm test`：最後一段改跑 `npm run test:testgen`，覆蓋率未達 95% 時整條鏈失敗。

## 第 2 段完成記錄（2026-12-10）

- 表單與關聯：`forms.mjs` 從流程文件獨立推導系統應帶的表單定義（欄位鍵、型別、必填、唯一鍵、層、上下限、可選的值、來源欄名）與關聯的連結；靜態案例比對 `backend/app/form_definitions_delivered/<code>.json` 與 `form_links_delivered/form-links.json`。系統不能承載的規則（最大長度、最早與最晚日期）列入 `uncovered`（reasonCode `source-only-feature`），因為組裝程式會直接拒絕，沒有行為可測。
- 合成 CSV：每張表單產生合格檔、必填空值、型別錯誤、上下限的邊界與越界、可選值以外，以及含明細的表單的「多列同識別欄位」合格檔與「同組紀錄欄位不一致」違規檔；案例層為 `http`（第 3 段由 HTTP 執行器執行），預期只寫接受或拒絕，不寫狀態碼。基準 15 張表單產生 314 個 CSV 案例；它們是未驗證的預期，第 3 段對測試機跑過才算數。
- 基準結果：靜態 119 案例全過，項目 119/119（100%），uncovered 12。表單項目靠定義案例覆蓋；CSV 案例是額外的 HTTP 案例。
- P3：`uncovered` 的反湊數檢查同時比對項目 id 與項目 declaration（schema 的項目加必填 `declaration`）；只證明契約副本的案例（capability-provided）在報告標為宣告層。
- 決議編號 D260 已寫入 `docs/decision-log.md`。

### 第 2 段審查修正（2026-12-10）

- 表單的「行為」列成項目（層為 `http`，只能由 http 案例覆蓋）：每個欄位的每條宣告規則（`form:<id>:<欄位>:required`、`:type`（數字、日期、布林）、`:minimum`、`:maximum`、`:allowed`）、`form:<id>:valid-file`、明細表單的 `item-layer-accept` 與 `item-layer-mismatch`、無明細但有唯一鍵的表單的 `duplicate-key`（D255：同唯一鍵多列要拒絕）。項目有 `layer`，案例的層必須等於項目的層，由重算程式擋下。產不出案例的項目留在清單，報告顯示為沒有案例（例如明細表單沒有可讓紀錄欄位不一致的文字欄位時，`item-layer-mismatch` 沒有案例）。
- 只有 http 案例的項目在 `recompute` 的 `pendingHttp` 另列，報告輸出「pending an HTTP run (not verified by this run)」；第 3 段之前不計入已驗證。
- 每個 reject 的 CSV 案例寫預期狀態碼 422、違規欄位鍵與資料列號（表頭後第一列為 1），HTTP 執行器要確認錯誤指向的就是那個欄位。
- 新增 `forms:set` 與 `relations:set`（反向檢查，比照 `kit-set:exact`）：系統多出一張定義檔或一條連結都會失敗。
- 明細合格檔的兩列明細值不同；反湊數檢查先去掉頭尾空白再比。
- 第 4 段待做：報告依 source 的雜湊重新跑一次 `listItems`，與計畫檔裡的項目清單比對，防止刪除項目再搬進 `uncovered`；「基準系統 119 案例全過」要做成自動化測試。

## 附錄 A. 前置盤點（2026-12-10 補，只讀，數字都是讀檔量到的）

**A1. Kit 契約規模（`kits/*/kit.contract.json`，15 個契約檔）**
- 合計 43 個入口、134 條路由。最多的是 analytical-four-kit（8 入口 36 路由）、generic-forms-kit（4 入口 20 路由）、factory-core-kit（8 入口 15 路由）、upload-validation-kit（2 入口 12 路由）。
- station-admin-kit 與 tenant-auth-kit 的契約沒有入口（已廢除或只有前端），產生器要容許入口為 0。
- 消融基準系統（10 個 Kit）是 32 個入口、113 條路由；HTTP 階段每個路由至少 2 至 4 個案例（401、各角色、有無參數），估計基準系統約 300 至 450 個 HTTP 案例，靜態階段同量級。單次 HTTP 執行時間取決於測試機，未量。

**A2. `e2e/pages/configs.json` 當 golden：12 組，夠用，但有兩個缺口**
- 組合：base（7 Kit）、query、analytics、logs、a4、all、query-analytics、query-logs、analytics-logs、a4-analytics、a4-logs、a4-all；Kit 數 7 至 11。
- 它的 `pages` 是人工寫的、刻意不由組裝程式推導，正好可作為分頁案例的獨立預期。
- 缺口一：沒有任何一組含 factory-core-kit 與 mod-subscription-kit 的獨立組合（只有 full 在說明文字裡提到，沒有列在 configs 中），入口與路由案例對這兩個沒有 golden。
- 缺口二：golden 只有 Kit 集合與分頁，沒有表單、入口數與關聯，這些要用消融基準（113 條路由、15 張表單）當 golden。

**A3. 消融預期表草稿（依 `results/summary.md` 與 README 第 3 節，第 7 節的模式 A、B）**

| 變體 | 系統與基準的差異 | 模式 A（基準計畫，跑變體系統）預期 | 模式 B（變體計畫，跑變體系統）預期 |
|---|---|---|---|
| v01 至 v06、v24、v25 | 只差兩份副本 | 全過 | 全過；v24、v25 的參數進 `uncovered`（設定未送達系統） |
| v26、v27、v28 | 只差系統設定檔副本 | 全過 | 全過；進 `uncovered`（設定未送達系統） |
| v07、v08、v09、v10、v11（Kit 組合） | Kit、路由、入口、分頁有變 | 失敗（Kit 集合、入口、路由案例；有分頁的 Kit 加分頁案例） | 全過 |
| v12、v13、v14、v15、v16、v17、v18、v20、v22（表單） | 一份表單定義檔變 | 失敗（表單定義案例） | 全過；v13 要能顯出 `sourceName` 跟著改名 |
| v23（關聯） | 關聯檔變 | 失敗（關聯案例） | 全過 |
| v29（分頁順序） | 前端分頁外框 | 失敗（分頁順序案例） | 全過 |
| v19、v21 | 沒有系統包 | 不適用 | 不適用（記為前段攔截） |

這張表依既有消融結果推出，不是新的實測；正式的預期檔要在跑任何案例之前另外提交（比照 D243）。

**A4. 對計畫的影響**
- 模式 B 在表單與 Kit 類變體上預期「全過」，所以偵測力主要來自模式 A；論文要把兩種模式分開報告，不能把 B 的全過當成「系統正確」。
- v01 至 v06 屬 L0 與 L5，是「流程只當文件（D16）」的設計決定，不是產生器的漏洞；報告時歸入「設計上不影響系統」。

### 第 2 段第二輪審查修正（2026-12-10）

- RESULT 不誤導：run-static 結束碼 0 通過（靜態案例通過且沒有未執行的 HTTP 項目）、1 失敗、2 用法或輸入錯誤、3 未完成（`RESULT incomplete: static cases passed, N HTTP items not executed`）、4 做不出交付包（`RESULT undeliverable`）。門檻的算法不變，分子仍是有案例的項目；第 3 段的 HTTP 執行器把結果檔交給報告，有結果的 HTTP 項目才算驗證過，全部跑完後才可能出現 `RESULT pass`。
- 拒絕條件改在 `refusals.mjs` 獨立寫出：先用 `schemas/aov.schema.json` 驗流程（schema 不通過整份視為拒絕），再逐條列出表單的拒絕（保留字、重複的表單代碼、重複的欄位 id 或鍵、可選值含空白或重複或為空、與所選 Kit 內附表單同代碼、沒有欄位、型別或層不合法等）與關聯的拒絕（`linkRefusals`：自連、兩端型別不同、同一對表單兩條關聯、循環、端點不存在、端點在明細層）。所選 Kit 的內附表單讀自各 Kit 的 `src/backend/app/form_definitions`。測試以一批變形流程對照「產生器拒絕」與「交付器 `deliveredForms`／`deliveredLinks` 丟錯」；測試檔 import 交付器當受測對象，產生器不 import。
- 只要有任何拒絕，整個計畫 `deliverable: false`（D229 作用在整包），不產生任何 form 與 relation 案例，也不列這兩類項目；`planProblems` 擋下做得出交付包卻列 refused-at-delivery、或做不出卻仍有 form 或 relation 項目與案例的計畫。
- D256：所選 Kit 沒有 station-data-link-kit 時，關聯不被交付，`relations:set` 預期關聯檔不存在，每條關聯的案例預期它不在關聯檔（`relation-absent`）。實際的功能目錄把 station-data-link-kit 標為必選，所以真實系統一定有它；這條只在目錄改變時生效，測試用改過的目錄驗證。
- 第 3 段開工時，先拿一個合格檔和一個違規檔，確認錯誤回應裡真的有欄位鍵和列號，再推廣到全部案例。

### 第 4 段第一個提交：setting-not-carried 與複審 P3（2026-12-10）

- `settings.mjs` 讀 Recipe 的四種設定，每一項各列一筆 `uncovered`（`setting-not-carried`）。基準有 41 筆子功能選擇；消融變體 v26 少一筆、v27 多兩筆（選項鍵與覆寫鍵）、v28 多三筆（格式、產品、預設格式），預期寫在 `docs/verification/generated-tests/expect.json`（先提交）。
- 判斷依據寫明：「有沒有關聯功能」與「所選 Kit 內附哪些表單」，產生器讀 Kit 閉包與各 Kit 原始碼目錄，交付器看組裝出來的系統檔；兩者在組裝程式整份帶入所選 Kit 的檔案時一致。
- `generate` 遇到 `deliverable` 為 false 時印「cases N, undeliverable, coverage not applicable」，不印覆蓋率。
- 等價測試補兩個拒絕例子：欄位 id 以數字開頭、超過 48 個字元。
- README 註明「表單代碼與 Kit 內附表單相同」現實中不會碰上，只能人工注入，論文不算實證。

## 10. 目前沒有做的事

沒有建 worktree、沒有寫任何程式、沒有跑測試、沒有讀被禁止的資料夾；只讀了 repo 內的設計文件、消融測試與 e2e 的 README 和程式標頭、契約與決議記錄。

## 第 3 段派工（2026-12-10）

協調者 composer-refactor-28 派工全文：D260 第 3 段 HTTP 執行器，現在可以開工。前提已完成：本機 main 在 0b1650e（未推送），已含 D261（公開路徑改由 Kit 契約 publicRoutes 宣告，testgen 已產生公開路徑項目）與三個 package 測試檔加入 npm test。

1. 從 main 0b1650e 開分支 feature/testgen-http，worktree 放 `C:\Users\gslab\Desktop\composer-refactor-worktrees\testgen-http`（node_modules 用 junction）。先讀本 thread 第 52、80 行與 9.1 節、20261210-kit-public-routes.md 全文、services/package/testgen/README.md，然後把本派工全文記進本 thread 的新小節「第 3 段派工（2026-12-10）」。
2. user 決定：(a)「登入是公開路徑」的預期值依據選 A，已由 D261 實作完成；(b) 核准加 coverage.py 量 run-http.py 的覆蓋率。coverage.py 只裝在測試用環境（venv 或測試機），不進 package.json；開工時先回報版本、安裝位置與理由。門檻比照 9.1：行與分支 >= 95%，未達要照實報。
3. HTTP 預期依計畫檔：公開路由不帶 body、不帶任何憑證（含 X-Mod-Webhook-Secret），GET 預期 200、POST 預期 422；對照路由同樣請求預期 401；帶路徑參數的對照路由由執行器填值，規則寫進使用說明。測試機必須使用預設的 endpoint_permissions.json（空設定），GET /healthz 前要先等系統就緒（避免 503 誤判）。CSV 案例照第 2 段的規格（422、欄位鍵、資料列號）。
4. 結果規則：HTTP 項目全部執行後，run-static 加上 HTTP 結果才可能出現 pass；沒跑完就是 incomplete（結束碼 3），不可顯示通過。任何跳過都要列出原因。
5. 測試機：依 thesis 計畫第 80 行，用測試機（192.168.200.63）對基準系統跑一次；同時只能一個堆疊。動用前先回報要裝的系統與預計時間，協調者轉 user 確認後再上機。測試金鑰現場產生、用完刪除；秘密值不落地。
6. 限制：只用 mock 或去識別化資料（去識別化資料只報計數）；不讀 Desktop\侑特資料*、Analytical-Four、ut-direct-compare、ut-aov-compare、daihui_project 原始資料夾；不動既有容器 composer-preview、daihui_project-*、client-deploy-gui-*、form-analysis-*；不加 package.json 依賴；kits/ 不改；提交不可含 Co-Authored-By、claude、anthropic 任何字樣（含檔名），提交後 grep 確認 0；不 merge、不 push。
7. 回報節點：(i) 開工與 coverage.py 安裝計畫；(ii) 上測試機前；(iii) 完成時附提交、測試數字、HTTP 結果計數、run-http.py 覆蓋率。

### 開工記錄

- 分支 feature/testgen-http 從 0b1650e 開出，worktree testgen-http，node_modules 為 junction（合併前要解除）。
- coverage.py 7.18.0（含 C 擴充），裝在 repo 以外的測試用 venv（scratchpad 的 covenv），Python 3.13.15；不進 package.json、不進 repo。理由：量 run-http.py 的行與分支覆蓋率，Node 內建覆蓋率量不到 Python。

### 第 3 段測試機執行記錄（2026-12-10）

- user 核准（經協調者轉達）：照 (ii) 的計畫上機。status 確認沒有其他 pt- 堆疊；`PT_DELIVERY=<消融基準交付包> deploy.sh up abl` 安裝 1053 秒；run-http.py 與計畫檔送上測試機，憑證在遠端 shell 內由 deploy.sh 建立的管理者帳號讀入環境變數，不印出、不寫入結果檔；結果檔拉回。
- 第一輪 316 個 CSV 案例全部失敗：執行器的錯，`upload-scopes` 回 `{"scopes": [...]}`，沒讀到範圍。修正執行器與測試後重跑（只用 dry_run，不留資料）：320 個 HTTP 案例通過 318、失敗 2、跳過 0。
- 失敗 2 個：form-1 與 form-3 的 duplicate-key，系統回 409（計畫預期 422），回應名了資料列號 2、沒有欄位名稱。預期沒有改，交協調者決定。
- 合併報告：`RESULT fail (cases failed)`，結束碼 1；靜態 123 全過、項目覆蓋 443/443、HTTP 項目未驗證 2。
- 清理：`deploy.sh down abl` 完成，`status` 顯示沒有 pt- 堆疊與資料夾；測試機上的 ~/pt-abl-http（執行器、計畫、結果、log）已刪；本機拋棄式金鑰資料夾（PT_WORK）已刪。

### 第 3 段審查修正與重跑（2026-12-11，依協調者審查 P2-1 至 P2-5、P3）

- 程式（12f22e6）：結果檔加 `base`、`startedAt`、`finishedAt`、`systemSha256`，run-static 比對系統樹校驗碼（新子命令 `tree-hash`）並印出這些值；accept 案例要求 `imported_records` 等於紀錄數、`stored_only` 為空；欄位必須出現在計畫資料列那一筆的錯誤裡；不跟隨 3xx；光禿請求的測試改在帶 token 的環境執行；假系統預設 `{"scopes": [...]}`。
- 變形：M1（光禿請求帶 token）、M4（欄位名在整個回應任何地方就算）、M5、M6、M7（跟隨 3xx）都被 run-http.py 的測試抓到。run-http.py 24 項，行 207/207、分支 68/68；test:testgen 37 項，行 100%、分支 96.77%。
- 重跑（測試機，同樣的上機與清理程序）：HTTP 案例 320，通過 318、失敗 2（兩個 duplicate-key，預期未改）、跳過 0；報告 `RESULT fail (cases failed)`，結束碼 1。
- 重跑時發現：第一次有效執行的 `--system` 用的是 D261 之前組裝的舊系統樹，與實際送上測試機的樹不同；舊版結果檔沒有綁定系統所以沒被發現。改用 `deploy.sh up` 實際送上的系統樹（`out`）。
- 證據：結果檔存為 `docs/verification/generated-tests/http-result-baseline.json`，各校驗碼記在 thesis-numbers 第 6 節；計畫檔 706 KB 不存，可由基準交付包重現。
- 清理：`deploy.sh down abl` 完成，status 無 pt- 堆疊與資料夾；測試機 ~/pt-abl-http 已刪；本機 PT_WORK（含拋棄式金鑰與送上測試機的系統樹）已刪。



## D262 派工（2026-12-11）

協調者 composer-refactor-28 追加派工全文：D262 上傳失敗情況宣告。user 2026-12-11 核准（原話「1 到 5 核准，開始實作」）。在 feature/testgen-http 上、等修完 5 項審查問題後接著做，新增提交（不 amend）。

1. schemas/kit-registry.schema.json：API 能力項目加選填 `outcomes`：陣列，每筆 { case, status, reports }；case 列舉只開 `row-invalid`、`key-taken`；status 整數；reports 陣列，元素列舉 `row`、`field`。若有 configConsistency 類測試要求登記，照規則登記。
2. config/registry/generic-forms-kit.json：補登 capability `forms.upload`（POST /api/forms/{code}/upload；它在 kits/generic-forms-kit 契約 entryPoints 裡但 registry 漏登），implementedBy 與 declared、verified 依既有項目慣例與 schema 必填（若需補 mService 或 function 項目也補，failure 文字與 outcomes 一致），outcomes：row-invalid → 422、reports [row, field]；key-taken → 409、reports [row]（依據 D216、表單資料契約決定 7、routes_generic_forms.py:1205）。兩者同時出現以 row-invalid（422）為準，寫進 note。kits/ 不改。
3. services/package/testgen/forms.mjs：reject 案例的 status 與要檢查的項目改從 registry 的 outcomes 讀（獨立讀檔，可共用 readCatalogSources/repository，不 import 交付程式）；duplicate-key 用 key-taken，其餘 reject 用 row-invalid；找不到 forms.upload 或缺對應 case 時產生器報錯，不退回 422。覆蓋率兩個 95% 門檻維持。
4. run-http.py：依案例的 reports 判斷：有 field 才比對欄位（限定在該列 errors 內），否則只比對列號。加測試，含變形能被抓到。
5. 測試與文件：產生器與執行器單元測試；docs/decision-log.md 新增 D262（2026-12-11；registry outcomes 宣告上傳失敗情況，user 核准）；testgen README；thesis-numbers 寫明「預期值來源是已決議的設計（人依 D216 與契約寫成宣告），不是由程式推出；第一次執行時計畫預期與決議不一致，修正宣告後重跑」。

完成後與 P2 修正一起在測試機重跑一次（派工範圍內），回報：提交、測試數字（含 run-http.py 覆蓋率）、重跑計數、清理確認。提交訊息不可含 co-authored、claude、anthropic 字樣（含檔名）。不 merge、不 push。

### D262 實作與重跑（2026-12-11）

- 提交 04a256d：schema 的 `outcomes`（只給 api 能力、case 兩種、狀態碼 4xx 或 5xx、reports 為 row 與 field 的非空集合）；`config/registry/generic-forms-kit.json` 補登 `forms.upload`、mService `forms-upload`、function `forms-upload`，宣告 row-invalid 為 422（列號與欄位）、key-taken 為 409（列號），兩者同時出現以 422 為準，scope 文字同步（原本寫「未登錄 CSV 直接上傳」）；`forms.mjs` 的 `uploadOutcomes` 讀宣告，缺時報錯；`run-http.py` 依 `reports` 判斷；`libs/ui-runtime/registry.ts` 加型別；decision-log 加 D262。`kits/` 沒改；configConsistency 沒有要求額外登記（C1 id 與路由一致，測試通過）。
- 測試：run-http.py 25 項，行 213/213、分支 74/74；變形 M1、M4 至 M10 都被抓到；test:testgen 39 項，行 100%、分支 96.74%；npm test 結束碼 0（vitest 1384 通過 1 略過）；typecheck 通過。
- 測試機重跑（P2 修正與 D262 一起，同樣的上機與清理程序）：HTTP 案例 320，通過 320、失敗 0、跳過 0；報告 `RESULT pass`，結束碼 0；duplicate-key 的兩案依 key-taken 宣告（409、回報列號）通過。
- 證據：結果檔更新為 `docs/verification/generated-tests/http-result-baseline.json`（sha256 dac92513…eeee），計畫檔 sha256 aaf95d7f…9fa7（726,239 位元組，不存）。
- 清理：`deploy.sh down abl` 完成，status 無 pt- 堆疊與資料夾；測試機 ~/pt-abl-http 已刪；本機 PT_WORK 已刪。


## 2026-12-11 Codex 審查發現，派給 account2 修正（協調者 composer-refactor-79）

推送前 Codex 審查 19670bc..0b1e674（本機 main 未推送範圍），只有下面兩項 P2，都在整合測試產生器。user 決定先修再推送。

1. services/package/testgen/forms.mjs:113 `field.id in over`：欄位識別碼為 `constructor`、`toString` 等時，空物件也回 true，正常案例輸出 `function Object() { [native code] }` 卻宣告應被接受。改用 `Object.hasOwn(over, field.id)`，補測試。
2. services/package/testgen/forms.mjs:153-154 允許值反例固定為 `not-an-allowed-value`：若 allowedValues 含此字串，正常與拒絕案例 CSV 相同卻要求相反結果。改為依清單產生確認不在清單內的值，補測試（含清單恰好含舊固定值的情況）。

做法：等輸出頁按鈕修正交回後，從當時的本機 main 開 `fix/testgen-own-keys`，worktree 放 composer-refactor-worktrees 底下。修完跑 typecheck、npm.cmd test，回報覆蓋率行與分支是否仍達 D260 門檻（95%）。若既有預期檔或 thesis-numbers.md 的數字因此改變要寫明，不可直接改寫成新數字而不交代。提交無署名，不 merge、不 push。完成後寫回本節並 SendMessage 通知 composer-refactor-79。

### account2 修正記錄：Codex 審查兩項 P2（2026-12-11，分支 fix/testgen-own-keys，從 4627326 起）

1. `forms.mjs` 的 `field.id in over` 改為 `Object.hasOwn(over, field.id)`：欄位識別碼為 `constructor`、`toString`、`__proto__`、`hasOwnProperty` 時，改用該欄位自己的有效值，不再把繼承來的函式印進 CSV。
2. 允許值的反例由固定字串改為 `valueOutside(allowedValues)`：以原本的 `not-an-allowed-value` 起頭，清單含有它就加 `-x` 直到不在清單內；清單不含舊值時結果與以前相同。
3. 測試：新增兩項（繼承屬性名稱的欄位；清單含舊固定值，含多層 `-x`，並確認 accept 與 reject 的 CSV 不同）。兩項在舊程式碼上都失敗、新程式碼上通過（已實際換回舊檔驗證）。
4. 數字：用基準交付包重產計畫，sha256 仍是 `aaf95d7f2b64409b995f9ad460171bc75e8073fc8a8ae40b668ce67c43019fa7`，443 案例、覆蓋 443/443，與 thesis-numbers.md 記的相同，所以預期檔與 thesis-numbers.md 的數字都不需改。
5. 驗證：test:testgen 41 項通過，行 100%、分支 96.75%（門檻 95%）；forms.mjs 行 100%、分支 99.22%；typecheck 通過；`npm.cmd test` 結束碼 0（vitest 96 檔 1432 通過 1 略過）。
