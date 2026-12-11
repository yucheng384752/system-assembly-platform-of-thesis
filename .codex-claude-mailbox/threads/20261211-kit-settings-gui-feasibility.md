# 可行性分析：在 Kit 設定中以 GUI 操作設定

- 協調者：composer-refactor-79
- 執行：account2
- 類型：只做分析，不寫程式、不開功能分支
- user 2026-12-11 原話：「讓account2分析"在kit設定中使用GUI的方式操作設定"的可行性」

## 要回答的問題

1. 現況：Kit 的設定目前怎麼定義、怎麼被修改、存在哪裡。至少涵蓋：Kit 契約的 settingTemplates 與產線細部設定（D259 段 3、4，libs/line-profile、x-nodeList）、Composer 參數設定頁已能用 GUI 改的部分、仍要手改 JSON 或檔案的部分、交付包與組裝時如何帶出設定（段 5、6 尚未做）。列出檔案與行號。
2. 範圍界定：「Kit 設定」可能指哪幾種東西（Kit 契約層、Kit 設定組／產線設定、部署後系統內的設定）。逐一說明各自以 GUI 操作的意義；不確定 user 指哪一種時，列成待 user 回答的開放式問題，不要自行選定。
3. 可行做法：以既有 JSON Schema（Ajv draft 2020-12）驅動表單的可行性，schema 中哪些構造（$ref、遞迴、oneOf、x-nodeList、enum、秘密值 secret_ref）好做、哪些難做；與現有 renderer（libs/ui-runtime，D13 預覽與產出共用）能否共用。至少比較兩種做法，給建議與理由。
4. 限制與風險：秘密值不落地（只能填 secret_ref）、順序與適用節點護欄、預覽無副作用、D239 不推動主畫面、kits/ 既有產品程式改動需 user 逐項核准、新依賴需 user 核准（分析中若建議新套件要標明，不可安裝）。
5. 與 D259 段 5、6 的關係：是否重疊、應否合併或排序。
6. 工作量：分段與時間估計（用範圍並說明主要不確定因素）、需要新增的決議與契約變更。
7. 驗證方式：若實作，如何測（單元、元件、瀏覽器量測）。

## 規則

- 只讀與分析；不改程式、不提交程式碼。報告寫在本 thread「account2 分析結果」一節，提交只含本 thread（約定式提交、純文字、不含 co-authored、claude、anthropic），提交前先確認 main 沒有其他人未提交的改動，或改在專用 worktree 分支提交並回報雜湊。
- 不讀 Desktop 的 侑特資料*、daihui_project、Analytical-Four；kits/ 只讀。
- 不 merge、不 push。完成後 SendMessage 通知 composer-refactor-79，附結論摘要與待 user 回答的問題。


## account2 分析結果（2026-12-11，只讀 main c940ef1，未改程式）

### 結論（先看這段）

1. 「Kit 設定」至少有四種可能的意思（第 2 節）。最需要 user 先答的是這一題，我沒有自行選定。就文字證據而言，D259 的 U3 正好用「細部設定放在 Kit 設定，要能用 Kit 預覽確認畫面」，指的是第 B 層（Kit 宣告的設定樣板，值放在產線設定組）；但第 A 層（Kit 子功能選項）已經有 GUI，也可能是 user 想擴充的對象。
2. 若指第 B 層：可行，風險中等，且機制本身不需要改 `kits/`。理由是格式、檢查、護欄已在 main（D259 段 3、4），缺的只有「讀值格式產生表單」「設定組的載入與保存」「預覽確認點」。現在沒有任何 Kit 宣告 `settingTemplates`（`grep -rl settingTemplates kits` 無結果），所以第一個真實樣板仍要改某個 Kit 的 `kit.contract.json` 與值格式檔，屬 `kits/`，需逐項請 user 核准。
3. 建議做法：用 JSON Schema 值格式驅動表單，但只支援一個明訂的子集，由 `kit-check` 在宣告時強制；子集以外退回「進階：直接編輯」。不引入新套件。
4. 與 D259 段 5 幾乎完全重疊：本分析等於段 5 的可行性與切分。建議把段 5 拆成 5a（載入、保存、表單、檢查、缺口）與 5b（三個預覽確認點），段 6（交付包帶出）可與 5a 並行。
5. 工作量粗估 2 至 4 週（見第 6 節），最大的不確定因素是預覽確認點（5b）與「動作需要哪些樣板」的對應表尚不存在。

### 1. 現況

以下行號都是 main c940ef1 上實際讀到的。

#### 1.1 Kit 契約宣告樣板（D259 段 3，已實作）

- `schemas/kit-contract.schema.json:44` 起：`settingTemplates` 選填，每筆 `{type, scope: line|node, schemaRef}`，`schemaRef` 是 Kit 資料夾內的 JSON 檔。
- `services/package/kit-check.mjs:101-145`：宣告時檢查。值格式用 Ajv 嚴格模式編譯（不認識的關鍵字或未載入的 `format` 會失敗）、不可宣告像秘密值的欄位名、不可宣告站別順序用名、`x-nodeList` 標記必須是不重複字串陣列且位置讀得到。`docs/kit-authoring.md:54-60` 是對 Kit 作者的說明。
- 現況：沒有任何 Kit 宣告樣板；`config/lines/examples/demo-line.profile.json` 與測試用的 `demo-flow-kit` 是虛構範例。

#### 1.2 產線設定組（D259 段 4，已實作）

- 格式：`schemas/line-profile.schema.json`（只管形狀）；檢查：`libs/line-profile/index.ts:95` `checkLineProfile`，值的形狀、節點存在、動作由該 Kit 實作、缺口、秘密值（`:57`）、順序資訊（`:40`）、適用節點清單、流程雜湊、`effectiveFrom`、產線代碼。`declarationsOf`（`:81`）把 Kit 契約與值格式編成檢查器。
- 設定組是獨立文件（`config/lines/<產線代碼>/profile.json`），不進 Function、Kit、System、Site、Runtime 的優先序（D259 U6）；缺值是缺口，不補預設。
- 目前誰在用：只有測試（`apps/composer-gui/src/lineProfile.test.ts`、`libs/line-profile/index.test.ts`、`configConsistency.test.ts`）。`apps/` 與 `services/` 的非測試程式碼沒有任何地方載入、顯示或編輯設定組。`config/lines/README.md` 明講「從這個位置載入設定組屬於段 5，目前只有檢查，沒有載入」。
- 修改方式：只能手改 JSON 檔。

#### 1.3 Composer 現在已經能用 GUI 改的「設定」

| 東西 | GUI | 資料模型 | 備註 |
|---|---|---|---|
| Kit 子功能與選項（顯示名稱、欄位可見、順序、寬度、篩選選項與預設值） | 步驟 03「功能選配」：`KitPreview.tsx`（89 行）加 `SettingsEditor.tsx`（35 行），在 `FlowPage.tsx:79` 掛載 | `Recipe.selectedSubfeatureOptions` 與 `uiOverrides`（`libs/ui-runtime/types.ts:28-39`）；選項型別 `Option`（`types.ts:4-11`）：text、number、boolean、select 四種，目標只能是表格欄位的 label、visible、order、width 或篩選元件的 options、defaultValue | 選項由 UI 定義自動產生（`previewCatalog.ts:17-22`），套用邏輯在 `libs/ui-runtime/resolve.ts:38`（`applyValue`），所以只能改「預覽畫面的顯示」，不能改業務規則。場域鎖定（D56）與角色提示已有顯示 |
| 批號格式、產品與檢驗規格 | 步驟 04「參數設定」：`ProductionPage.tsx`（42 行，手寫表單） | `Recipe.productionSettings`（`schemas/recipe.schema.json:232`、`libs/ui-runtime/production.ts`） | 每個欄位手寫，沒有 schema 驅動 |
| 場域設定 | 步驟 05 的匯入控制（`SiteTransfer.tsx`） | 獨立的場域檔，只能匯入與移除，不能在 GUI 編輯 | |
| 產線的子流程 | 流程畫布上的產線管理（`LineManager.tsx`、`LineSwitch.tsx`、`LineSubflows.tsx`、`lines.ts`） | AoV 文件的 `lines`、`childGraphByLine` | 這是結構，不是設定值；各讀取端是否都已改吃展開後的文件（段 2）我沒有逐一核實，以協調者為準 |

#### 1.4 仍要手改檔案的部分

- Kit 契約 `kit.contract.json`、`config/kits/overlay.json`、`config/registry/<kit>.json`、值格式 JSON（`docs/kit-authoring.md` 第 4 節）。
- 產線設定組 JSON（1.2）。
- 部署後系統內的設定：入口權限由管理員在系統畫面改 `endpoint_permissions.json`（`docs/entry-permission-design.md:33`、`docs/installation-operations-manual.md:138`），升級時不動；這在已部署的系統裡，不在 Composer。

#### 1.5 交付包與組裝帶出設定的現況

- 已帶出：Recipe（含 `selectedSubfeatureOptions`、`productionSettings`），見 `apps/composer-gui/src/deliveryPackage.ts:142`、`:158`；站別、表單等由 AoV 與組裝帶出。
- 尚未帶出：產線設定組與站別順序檔（D259 段 6，未實作）。非測試程式碼裡沒有 `line-profile` 的使用，交付包清單的檔案角色列舉（`schemas/package-manifest.schema.json:39`）有 `site-profile`，沒有產線設定組。段 5、6 都還沒做，`docs/kit-line-settings.md:第 11 節` 的進度記載與我讀到的一致。

### 2. 「Kit 設定」可能指什麼，與各自以 GUI 操作的意義

| 層 | 內容 | 已有 GUI 嗎 | 以 GUI 操作的意義 |
|---|---|---|---|
| A　Kit 子功能選項 | 預覽畫面的欄位顯示、順序、篩選選項（1.3 第一列） | 有（`SettingsEditor`） | 擴充：讓選項能改更多東西（目前只能改顯示）。這是 UI 定義的元件類型與 `Option` 目標的問題，與 JSON Schema 驅動表單無關，兩者機制不同 |
| B　Kit 宣告的設定樣板，值放在產線設定組 | 規格表、批號編號樣板、擋站規則、條件必填等（daihui-kit 的 T1 至 T14），依產線與節點各一份 | 無 | 讓開發者在 Composer 用表單填值、看缺口與錯誤、匯出設定組（D259 U3、U4）。最符合 D259 原文 |
| C　Kit 作者的契約與樣板定義 | `kit.contract.json`、`settingTemplates`、值格式檔、`overlay.json` | 無 | 讓 Kit 作者用 GUI 宣告樣板與值格式（建立「可以被表單驅動的值格式」本身）。使用者是 Kit 開發者，不是產線設定的人；範圍大，且寫入 `kits/` |
| D　部署後系統內的設定 | 現場管理員在已安裝系統裡改的設定（入口權限、各 Kit 的後台設定） | 一部分有（系統自己的畫面） | 不屬於 Composer；要在產出系統的前端做，會碰 `kits/` 的前後端，並需要身分與授權（Composer 沒有） |

我沒有自行選定的理由：A 到 D 的使用者、寫入位置、核准門檻都不同。下面第 3 節以後以 B 為主，因為它與 D259 原文一致，也是唯一「機制已在、GUI 缺席」的一層；A、C、D 在各節只標出差異。

### 3. 可行做法

#### 3.1 JSON Schema 構造的難易（針對 B 的值格式；A 不適用）

值格式已被兩條規則限縮：用 Ajv 嚴格模式編譯（不能有沒載入的 `format`、未知關鍵字，`kit-check.mjs:132-136`），且不可含秘密值欄位與順序欄位。這讓表單比一般 JSON Schema 容易做。

| 構造 | 難度 | 說明 |
|---|---|---|
| `type` 為 string、integer、number、boolean，加 `minimum`、`maximum`、`minLength`、`maxLength`、`pattern`、`default` | 容易 | 對應文字框、數字框、開關；限制可直接當輸入屬性，也可在送出時用 Ajv 檢查 |
| `enum`、`const` | 容易 | 選單；選項的顯示名稱要另寫（見下方「標題與說明」） |
| 巢狀 `object`、`required` | 容易 | 群組與必填標記 |
| `array` 的元素為基本型別或物件，加 `minItems`、`maxItems`、`uniqueItems` | 中 | 新增與移除列；`uniqueItems` 的錯誤要翻成業務語言；順序：陣列本身有先後，但設定組不得表達站別順序，所以對「節點識別碼的陣列」不可提供排序手把 |
| `x-nodeList: true` | 容易，且很適合 | 渲染成「這條產線的節點」複選清單；選項來源是 `checkLineProfile` 要求的「這條產線展開後的節點」，所以表單天生不可能選到別條產線的節點；不提供排序，與 D259 的設計一致 |
| 本地 `$ref`、`$defs` | 中 | 渲染前先展開；`declarationsOf` 的 `collectFields` 已經會走本地 `$ref` 並處理循環（`rules.mjs:94`），可沿用同一套走法 |
| 遞迴（樹狀的值格式） | 難 | 需限制展開深度或延遲展開；`collectFields` 對遞迴的處理是「走到已在其中的 `$ref` 就停」。建議子集禁止遞迴，違反的 Kit 在 `kit-check` 被擋 |
| `oneOf`、`anyOf` | 難 | 表單要先選哪一支才知道要顯示什麼；只有每支都靠 `const` 判別欄位（discriminator）才好做，否則無法可靠推斷。建議子集只允許有 `const` 判別欄位的 `oneOf` |
| `allOf`、`if`/`then`/`else`、`dependentSchemas`、`patternProperties`、`additionalProperties`（當作鍵值表）、`prefixItems` | 難或不建議 | 動態顯示與鍵值表都需要專用元件；`rules.mjs` 的 `collectFields` 已把 `if`/`then`、`patternProperties` 等位置的 `x-nodeList` 標記視為無效，等於這些位置本來就不是被支持的使用方式 |
| 秘密值 | 反向容易 | 值格式本身不能宣告秘密值欄位（`kit-check` 擋、設定組檢查也擋），所以表單不會有密碼框。需要連線時的做法是 `secret_ref`（只填外部引用識別碼，`index.ts:57` 檢查其格式）：渲染成「引用名稱」文字框，並說明「這裡不填密碼，只填外部保管處的引用名稱」 |
| 標題與說明（`title`、`description`） | 需要新規定 | 表單的標籤是使用者看到的業務語言；值格式目前不要求 `title`/`description`，屬性名稱常是英文鍵。需要在 `kit-check` 加規則（子集的一部分），否則表單只能顯示鍵名，違反「使用者只看得到業務語言」（`CLAUDE.md`） |
| 錯誤訊息 | 中 | Ajv 的訊息是英文加 JSON 路徑；`docs/kit-line-settings.md:第 11 節` 已把「值格式錯誤訊息改成業務語言」列為段 5 前置。做法是以 schema 的 `title` 加關鍵字種類（minimum、pattern 等）組句，不外露路徑 |

結論：「基本型別、enum、巢狀物件、元素為基本型別或物件的陣列、`x-nodeList`、帶 `const` 判別的 `oneOf`、本地 `$ref`、`secret_ref`」這個子集好做；遞迴、一般 `oneOf`、`allOf` 與條件式、鍵值表難做，建議宣告為子集外。

#### 3.2 與現有 renderer（`libs/ui-runtime`，D13）能否共用

- `libs/ui-runtime/Renderer.tsx` 只有 24 行，只畫 `table` 與 `select` 兩種元件（`types.ts:25`、`schemas/ui-definition.schema.json` 只有 `schema_version`、`kitId`、`components`）。沒有任何輸入欄位型元件。所以現有 renderer 不能直接畫設定表單。
- 共用的有三處：（一）Ajv 與 schema 載入（`libs/ui-runtime/schema.ts`、`libs/line-profile` 已用同一個 `schemas`）；（二）`resolveKit` 與 `KitPreview` 這條「預覽用的同一套解析」（D13），用在 5b 的預覽確認點；（三）`kit-check` 與 `declarationsOf` 用同一組 Ajv 選項，所以「宣告時能編譯」等於「使用時能編譯」。
- 設定表單是 Composer 的編輯介面，不是產出系統的畫面，所以不需要與產出系統共用同一個 React 元件（D13 要共用的是預覽畫面與產出畫面）；但「值格式到欄位模型」的轉換若寫成純函式放在 `libs/`，之後如果要做層 D（在產出系統內編輯），可以共用。

#### 3.3 至少兩種做法的比較

| 做法 | 說明 | 優點 | 缺點 |
|---|---|---|---|
| 1　Schema 驅動表單（子集） | 純函式把值格式轉成欄位模型（型別、標籤、限制、必填、子欄位、節點清單來源），React 元件依模型畫，送出前用 `declarationsOf` 的檢查器與 `checkLineProfile` 驗證；子集由 `kit-check` 強制 | 值格式是唯一來源，宣告與使用共用同一個 Ajv；新樣板不必寫新畫面；子集外在宣告時就被擋，不會到使用時才發現畫不出來；不需要新套件 | 要先寫子集規格與 `kit-check` 新規則（要求 `title`/`description`、禁止遞迴與一般 `oneOf`）；錯誤訊息要翻譯；複雜樣板（例如規格對照表的多列編輯）用通用元件可能不順手 |
| 2　Kit 自帶表單描述 | Kit 除了值格式，還寫一份表單版面（類似 UI 定義的新元件類型），用 `libs/ui-runtime` 的 renderer 畫 | 版面完全由 Kit 控制，可重用 `resolveKit` 的覆寫與來源追溯；預覽與編輯可以共用元件 | 每個 Kit 要維護兩份（值格式加版面）會漂移；要擴充 `ui-definition.schema.json` 與 renderer（目前沒有輸入元件），變動面大；Kit 作者負擔重 |
| 3　每種樣板手寫一個畫面 | 像 `ProductionPage.tsx` 那樣；T1 至 T14 各一個 | 每個畫面最貼近需求、最容易控制排版 | 沒有可擴充性，新 Kit 要新畫面；與「設定樣板由 Kit 宣告」的設計方向（D259 3.2）相反；等於原本 D254 的做法，D259 已決定併入設定組 |
| 4　原始 JSON 編輯器加即時檢查 | 一個文字區塊 | 幾乎沒有工作量，任何值格式都能編輯 | 使用者要看 JSON，違反「使用者只看得到業務語言」；只適合當「進階」退路 |

建議：做法 1，並保留做法 4 當「進階：直接編輯」的退路；個別樣板若通用元件不順手，再依樣板 `type` 掛一個手寫元件覆寫（做法 3 當例外，不是起點）。理由：（一）D259 已經把設定值格式放在 Kit 的值格式檔，並讓 `kit-check` 與 `checkLineProfile` 成為檢查來源，做法 1 順著這個方向，不新增第二份描述；（二）子集由 `kit-check` 強制，把「畫不出來」的風險前移到宣告時；（三）不需要新依賴。若 user 想用現成的表單函式庫（例如 `@rjsf/core`），它們是新依賴，需 user 核准，我不建議：它們的樣式與可及性要另外對齊 `DESIGN.md`，對 `x-nodeList` 與 `secret_ref` 這類自訂關鍵字也要寫自訂元件，省下的工作有限；我沒有安裝或試用任何套件。

### 4. 限制與風險

| 項目 | 對這個功能的影響 | 做法 |
|---|---|---|
| 秘密值不落地 | 設定組存在 repo 與交付包（M01 去識別化、`config/lines/README.md`） | 表單永不出現密碼或連線字串欄位；`secret_ref` 只收引用識別碼，格式在 `index.ts:57` 檢查；輸入值若符合秘密模式（`rules.mjs:51`）即時擋下，不寫進工作階段儲存或匯出檔 |
| 順序與適用節點護欄 | 設定組不得帶站別順序；節點必須存在於「這條產線展開後」的流程，且節點動作由該 Kit 實作 | 表單對節點清單不提供排序；節點選單只列這條產線展開後、且動作由該 Kit 實作的節點；存檔前一律跑 `checkLineProfile`（含 `hasOrder`）。`node-kit-unknown` 會在節點還沒選動作或動作目錄沒指出實作 Kit 時擋下 |
| 「動作需要哪些樣板」對應表不存在 | 缺口檢查 `required`（`LineContext.required`）要由呼叫端傳入，目前沒有來源（`docs/kit-line-settings.md:第 11 節`已記載） | 5a 的前置：決定放在哪（`config/actions.json` 的動作項目加 `requiresTemplates`，`schemas/action-catalog.schema.json` 已有 `requiresKits`，第 32 行），這是契約變更，要新決議 |
| 預覽無副作用 | 5b 的預覽若走即時預覽後端（`previewBackend.ts`、`services/preview`），可能碰到寫入 | 設定組驅動的預覽先用模擬資料模式，不送寫入；測試要攔截 `fetch` 確認沒有非 GET。D259 第 6 節已寫明預覽只能確認畫面與判定，不能確認後端擋得住，也不能確認權限 |
| D239 不推動主畫面 | 表單的錯誤與缺口清單會變長 | 錯誤與缺口放在主要操作按鈕下方或側邊面板；用 D239 的量測法（無頭 1920x911、按鈕 top 差值 0）驗證 |
| `kits/` 既有產品程式需逐項核准 | 機制本身不改 `kits/`；但第一個真實樣板要某個 Kit 的 `kit.contract.json` 與值格式檔，屬 `kits/` | 做機制時用測試內的虛構 Kit 與 `config/lines/examples`；真實 Kit 宣告樣板另案請 user 逐項核准。lot-flow-kit 在 feature/daihui-kit，不在 main |
| 新依賴 | 不需要 | 建議不加；若 user 要採現成表單函式庫（3.3 做法 1 的替代），需 user 核准 |
| 身分與授權 | Composer 沒有身分機制，`editorRole` 只是設定值（`config/lines/README.md`） | 畫面與文件照實標示，授權測試標為「未涵蓋」 |
| 設定組的修訂與流程雜湊 | `revision` 只增不改、`effectiveFrom`、`aovRef.contentSha256`；流程一改，雜湊不符，設定組被標為「針對另一版流程」 | 表單要有「用這版流程確認」的動作、顯示雜湊不符的原因；每次儲存產生新 revision。這是 GUI 要承擔的流程，不只是畫欄位 |
| 保存位置 | Composer 沒有伺服器端的持久保存（Recipe 與場域檔都是工作階段加匯出匯入；案例庫是另一件事） | 待 user 決定（第 8 節 Q3）：維持「工作階段加匯出匯入」或新增持久保存 |
| 表單做不出來的值格式 | 子集外的樣板 | `kit-check` 在宣告時擋，或明示 `x-form: raw`（需新決議）退回進階編輯 |
| 無實測 | 我沒有跑任何表單原型、沒有量測 | 本分析的「容易、中、難」是依 schema 構造與現有程式碼的判斷，沒有實測；工作量也是推估 |

### 5. 與 D259 段 5、6 的關係

- 段 5（`docs/kit-line-settings.md:第 7、11 節`）：「設定畫面與 Kit 預覽三個確認點（開單、表單填寫、檢驗）；吸收 daihui-kit 的規則文件格式（原 D254）」。本題「在 Kit 設定中以 GUI 操作設定」就是段 5 的前半（設定畫面），重疊度近乎 100%。不是另一件事，是段 5 的可行性分析。
- 段 6：交付包帶出設定組與站別順序檔。它不需要 GUI：設定組可以是手寫或匯入的檔，只要通過 `checkLineProfile`。但沒有 6，GUI 填的值到不了產出系統，所以 5 與 6 缺一不可。
- 建議的先後：
  1. 先決條件：段 1 已完成；段 2 的讀取端（產線展開）以協調者核實為準；新增決議：「動作需要哪些樣板」的對應表（4 節）與「值格式子集」。
  2. 5a：載入、保存（匯入匯出）、表單、`checkLineProfile` 整合、缺口與錯誤清單。
  3. 6：交付包帶出；可與 5a 並行（兩者都依賴段 4，彼此只共用設定組格式）。
  4. 5b：三個預覽確認點，最後做，最不確定。
- 若要合併：5a 與 6 可由同一個人做，5b 仍獨立；不建議把 5b 與 5a 合成同一個提交。

### 6. 工作量（範圍，並說明不確定因素）

時間以「單人連續工作天」估，不含審查往返與 user 核准的等待時間；我沒有原型實測，所以是範圍不是承諾。

| 分段 | 內容 | 估計 | 主要不確定因素 |
|---|---|---|---|
| S1　子集規格與欄位模型 | 子集明訂、`kit-check` 新規則（`title`/`description`、禁遞迴與一般 `oneOf`）、純函式「值格式到欄位模型」加測試 | 3 至 5 天 | 子集邊界要與 daihui-kit 的 T1 至 T14 值格式對一次，若實際格式用了子集外的構造，要回頭放寬或退回進階編輯 |
| S2　表單元件 | 欄位型別、陣列列編輯、`x-nodeList` 複選、`secret_ref`、`oneOf`（`const` 判別）、業務語言錯誤、DESIGN.md 與可及性、元件測試 | 4 至 7 天 | 通用元件對多列表格類樣板（例如規格對照表）夠不夠用；錯誤訊息翻譯的覆蓋面 |
| S3　設定組頁面 | 產線切換、每個 Kit 的樣板清單、節點選單（需要「動作需要哪些樣板」對應表）、缺口清單、修訂與流程雜湊流程、匯入匯出、工作階段保存、D239 位置驗證 | 4 至 7 天 | 對應表放哪與契約變更；保存方式（Q3）；段 2 的讀取端是否都已吃展開後的文件 |
| S4　交付包帶出（段 6） | 設定組與站別順序檔進交付包、組裝端讀取、`package-manifest.schema.json` 擴充、測試 | 3 至 5 天 | 站別順序檔格式與條件分支的流程（D259 3.4：有條件分支第一版不產生）；產出系統端誰讀這份檔（lot-flow-kit，段 7，在 daihui-kit） |
| S5　預覽確認點（5b） | 開單、表單填寫、檢驗三個確認點，切換產線，無寫入 | 5 至 15 天 | 最不確定：`Renderer` 沒有輸入元件，預覽這三個畫面要新增 UI 定義元件類型或接即時預覽後端；daihui-kit 的畫面與判定規則何時能提供 |

合計約 19 至 39 個工作天，約 4 至 8 週，單人；若只做 S1 至 S3（可編輯與檢查，不含交付與預覽），約 11 至 19 個工作天。三項最大的不確定因素：（一）沒有真實 Kit 宣告樣板，值格式是否落在子集內要等 daihui-kit 的 T1 至 T14；（二）S5 的預覽做法；（三）「動作需要哪些樣板」對應表的設計。

需要新增的決議與契約變更：
1. 新決議：以值格式驅動表單，並限定子集；`kit-check` 新規則（要求 `title`、`description`，禁遞迴與一般 `oneOf`，是否允許 `x-form: raw`）。這會改 Kit 作者的契約（`docs/kit-authoring.md`），但不改現有 Kit。
2. 新決議與契約變更：動作到樣板的對應（`schemas/action-catalog.schema.json` 與 `config/actions.json`）。
3. 新決議：設定組的保存方式（Q3）與修訂歷史的呈現。
4. 段 6 要擴充 `schemas/package-manifest.schema.json` 與站別順序檔格式（D259 3.4）。
5. 若選擇 S5 新增輸入元件，要擴充 `schemas/ui-definition.schema.json`（目前只有 table 與 select）。
6. `kits/` 的改動（Kit 宣告樣板）逐項請 user 核准，不在本分析的建議範圍內自行動手。

### 7. 驗證方式（若實作）

單元（純函式，Vitest 或 node:test）：
- 欄位模型：表驅動，每種支持的構造各一筆，子集外的構造（遞迴、一般 `oneOf`、`allOf`）必須在 `kit-check` 被擋（測試意圖：畫不出來的值格式不可能上線）。
- 往返性質：依值格式產生的表單，用它的預設或合成有效值填完，得到的值必須通過 `declarationsOf` 的檢查器與 `checkLineProfile`（測試意圖：表單不能產生系統拒絕的值）。
- 護欄：表單無法產生含順序資訊的值（節點清單無排序、`hasOrder` 整合）、節點選單只列這條產線展開後且動作由該 Kit 實作的節點、含秘密模式的輸入被擋、缺口不補預設（對照 `checkLineProfile` 現有測試，補表單層）。
- 變形：把護欄關掉（例如節點選單改列全部節點）時測試必須失敗，仿本專案的 run-http 變形做法。

元件（React Testing Library）：
- 錯誤訊息是業務語言，不出現「ajv」「JSON」「instancePath」等字樣；錯誤與缺口以 `aria-describedby` 關聯到欄位。
- `secret_ref` 欄位旁有說明、沒有密碼輸入型態。
- 匯入再匯出，設定組位元組相同（或內容相等）。

瀏覽器量測（D239，延用輸出頁按鈕的量法：無頭 chromium 1920x911、mock 資料、主要按鈕 `getBoundingClientRect().top`、`scrollY` 0）：
- 錯誤 0、4、13 則、缺口 0 或多筆、匯入前後，主要操作按鈕位置差為 0，容器寬不變、無水平捲軸。

預覽無副作用：攔截 `fetch`，預覽期間不得有非 GET 請求；5b 另以模擬資料模式驗證。

不涵蓋的（要照實標示）：授權（Composer 沒有身分機制）、後端是否真的擋得住設定值（預覽只能確認畫面與判定，D259 第 6 節）、真實 Kit 的值格式（沒有 Kit 宣告時只能用虛構 Kit）。

### 8. 待 user 回答的問題（開放式，我不代為選定）

1. 您說的「Kit 設定」是指哪一種：（A）功能選配步驟裡現在已經能調整的子功能選項（顯示名稱、欄位可見與順序、篩選選項），要擴充它能改的範圍；（B）Kit 宣告的設定樣板，以及每條產線在這些樣板上的值（D259 的產線設定組）；（C）Kit 作者定義契約與樣板的工作；（D）客戶現場系統安裝後，管理員在系統裡改的設定？或是另一種我沒列到的？
2. 誰在什麼時候操作這個畫面：開發者在 Composer 為某條產線事先填好、再隨交付包交出（D259 U4 的樣子），還是客戶現場的管理員在系統上線後自己調整？兩者的授權、保存與修訂要求完全不同。
3. 填好的設定要怎麼保存：只在本次工作階段，下載成檔、之後再匯入（和 Recipe、場域檔一樣），還是需要在 Composer 裡持久保存並保留修訂歷史？
4. 第一個要用 GUI 操作的是哪個樣板或哪個 Kit（例如 daihui-kit 的超規擋站 T1）？同意先用虛構 Kit 與範例把表單機制做起來，真實 Kit 宣告樣板另案、逐項請您核准 `kits/` 改動嗎？
5. 預覽確認點（開單、表單填寫、檢驗）對您來說是第一版必須有，還是可以第二階段才做？先做「可以填、可以檢查、看得到缺口、能匯出並隨交付包帶出」是否可接受？
6. 若某個樣板的值格式複雜到通用表單畫不出來（遞迴、依選擇而變的欄位組），您希望：要求 Kit 作者簡化值格式、還是容許退回「進階：直接編輯 JSON」？後者對使用者不是業務語言，需要您決定是否接受。
7. 是否同意要求 Kit 作者為每個值格式欄位寫業務語言的標題與說明（`kit-check` 強制），否則表單只能顯示欄位的英文鍵名？
8. 若您指的是 D：範圍要涵蓋哪些系統內的設定、由誰操作、是否接受要改 `kits/` 的前後端程式（需要逐項核准）？

## user 回答（2026-12-11 晚）

- 第 1 題：指 B，Kit 宣告的設定樣板與各產線在樣板上的值（D259 的產線設定組）。
- 第 2 至 7 題：協調者已提建議，待 user 確認後才開工；第 8 題不適用。
