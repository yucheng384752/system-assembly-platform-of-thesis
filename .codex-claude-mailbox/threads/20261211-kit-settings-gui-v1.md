# D264 至 D266 Kit 設定樣板的 GUI 編輯第一版（D259 段 5a 加段 6）

- 協調者：composer-refactor-79
- 執行：account2（session「Leader session 待辦工作交接」）
- 依據：`20261211-kit-settings-gui-feasibility.md` 的 account2 分析（做法 1，S1 至 S4）
- user 2026-12-11 晚核定：第 1 題指 B；第 2 至 7 題照協調者建議（原話：「三項都同意，照建議執行」）

## user 已定的範圍

1. 對象：Kit 宣告的設定樣板，以及每條產線在樣板上的值（D259 產線設定組）。
2. 操作者：開發者在 Composer 為每條產線事先填好，隨交付包交出。現場上線後調整不在範圍。
3. 保存：與 Recipe 相同，工作階段內編輯、下載成檔、之後匯入。不做 Composer 內的持久保存。
4. 先用虛構 Kit 與 `config/lines/examples` 做機制；真實 Kit 宣告樣板會改 `kits/`，另案逐項請 user 核准，本工作不碰 `kits/`。
5. 預覽確認點（S5，段 5b）放第二階段，本工作不做。
6. 值格式超出子集：由 `kit-check` 在宣告時擋下，要求 Kit 作者簡化。不提供「直接編輯 JSON」退路，也不做 `x-form: raw`。
7. 每個值格式欄位強制有業務語言的 `title` 與 `description`，`kit-check` 檢查。

## 決議編號

- D264：值格式驅動表單與子集（含 `kit-check` 新規則、`docs/kit-authoring.md` 更新）。
- D265：動作到樣板的對應（`schemas/action-catalog.schema.json`、`config/actions.json` 的 `requiresTemplates` 或你提出的替代）。
- D266：交付包帶出產線設定組與站別順序檔（段 6，`schemas/package-manifest.schema.json`）。

## 開工前先交計畫

在本 thread 寫「實作計畫」一節後 SendMessage 通知協調者，等協調者回覆再寫程式：
- 子集的明確清單（支援哪些構造、擋哪些），並說明與分析中 3.1 的差異。
- D265 對應表放在哪、格式、為何。
- 段 6 站別順序檔格式；有條件分支的流程第一版如何處理（D259 3.4：不產生，要明確回報，不靜默略過）。
- 分段與提交切分（建議 S1、S2、S3、S4 各自可驗證），預計檔案清單、時間範圍。

## 硬性限制

- 秘密值不落地：表單不出現密碼或連線字串欄位，`secret_ref` 只收引用識別碼；疑似秘密值即時擋下，不進工作階段儲存或匯出檔。
- 節點選單只列該產線展開後、且動作由該 Kit 實作的節點；不可排序；存檔前一律跑 `checkLineProfile`。
- 使用者只看得到業務語言；錯誤訊息翻譯成業務語言。
- D239：錯誤與缺口清單不推動主畫面，用抽屜、疊層或框內捲動；需要瀏覽器量測時由你執行並把數字寫進 `DESIGN.md`。
- 授權相關測試標為「未涵蓋」（Composer 沒有身分機制）。
- 不加依賴、不改 `kits/`、不 merge、不 push；約定式提交、純文字、不含 co-authored、claude、anthropic。
- 不讀 Desktop 的 侑特資料*、daihui_project、Analytical-Four。
- 分支 `feature/kit-settings-gui`，worktree 放 `Desktop\composer-refactor-worktrees\`。

## 實作計畫（account2，2026-12-11，main 3a00183，尚未寫任何程式）

本節是計畫，等協調者回覆後才開工。下面凡「待確認」都是我不自行決定的點。

### 1. 值格式子集（D264）

規則放一個純函式 `checkFormSubset(form)`，寫在 `libs/line-profile/subset.mjs`（與 `rules.mjs` 同為無依賴的 mjs，瀏覽器與 Node 的 `kit-check` 共用），回傳業務語言的問題清單。`kit-check` 的 `checkSettingTemplates` 呼叫它；`declarationsOf` 也呼叫，違反就拋錯（防止 Kit 以別的路徑繞過 `kit-check`）。

支援（表單畫得出來的）：
- `type`：string、integer、number、boolean；`minimum`、`maximum`、`multipleOf`、`minLength`、`maxLength`、`pattern`、`default`。
- `enum`（元素為字串或數字）。`const` 只准當 `oneOf` 的判別欄位。
- `object`：`properties`、`required`；`additionalProperties` 只准省略或 `false`。
- `array`：`items` 為單一 schema，加 `minItems`、`maxItems`、`uniqueItems`；陣列的元素不可再是陣列。
- `x-nodeList: true`（沿用現行規則）。
- 本地 `$ref` 指向 `#/$defs/...`，必須無環。
- `oneOf`：每一支都是 object，且都有同一個 `const` 判別欄位、值互不相同。
- `secret_ref`：只准宣告成 string 且 `pattern` 不得鬆過 `checkLineProfile` 的引用格式；表單畫成「外部保管處的引用名稱」。
- 物件巢狀深度上限 4 層。

擋下（`kit-check` 報錯，要求 Kit 作者簡化；沒有 raw 退路，依 user 第 6 題）：遞迴 `$ref`、`allOf`、`anyOf`、`not`、`if`/`then`/`else`、`dependent*`、`patternProperties`、非 `false` 的 `additionalProperties`、`prefixItems`、`contains`、`propertyNames`、`unevaluated*`、沒有判別欄位的 `oneOf`、`format`（Ajv 嚴格模式本來就擋未載入的）、陣列套陣列、外部 `$ref`。

與分析 3.1 的差異：
1. 刪掉退路：3.1 的「子集外退回進階直接編輯」依 user 第 6 題不做。
2. 比 3.1 更窄的三處：`allOf` 一律擋（3.1 只說難；`collectFields` 雖會走 `allOf`，目前沒有 Kit 用）、`oneOf` 必須有 `const` 判別欄位且每支同結構、加了巢狀深度上限與「陣列不套陣列」。目的是畫面能預測、測試能窮舉。
3. 比 3.1 多的一處：每個欄位強制 `title`、`description`（user 第 7 題）。範圍是根物件、每個 `properties` 的欄位（含 `items` 內的物件欄位）、`oneOf` 每一支；`title` 1 到 40 字、`description` 1 到 300 字。
4. `enum` 的選項顯示名稱：值本身常是代碼，不是業務語言。我提議新增 `x-enumLabels`（物件，鍵為 enum 值，值為顯示名稱，必須涵蓋每個 enum 值），與 `x-nodeList` 同樣由一個函式註冊到每個 Ajv。待確認：同意新增這個關鍵字，或改成「enum 值本身必須是業務語言，不提供另名」。

附帶：`docs/kit-authoring.md` 設定樣板小節加子集清單、`title`/`description`、`x-enumLabels`、擋下清單與訊息對照；`kit-check` 測試表驅動，每個被擋構造一筆，每個支援構造一筆通過。

欄位模型：純函式 `buildFieldModel(form)`（`libs/line-profile/fieldModel.ts`）把子集內的值格式轉成欄位樹（種類、標籤、說明、限制、必填、預設、選項與顯示名稱、子欄位、判別欄位與各支、節點清單、秘密引用）。表單元件只讀這棵樹，不讀 JSON Schema。

### 2. 動作到樣板的對應（D265）

放在 `config/actions.json` 的動作項目，新增選填欄位 `requiresTemplates: [{ kitId, type }]`；`schemas/action-catalog.schema.json` 同步加欄位（與 `requiresKits` 同層，欄位名沿用 `kitId`）。

為什麼放動作目錄、不放 Kit 契約：
1. 動作目錄是 Composer 自己的檔，`requiresKits` 已在那裡，節點的 `LineNode.kits` 也是由它推出來的；放這裡不碰 `kits/`（硬性限制）。放 Kit 契約（`settingTemplates[].requiredBy`）要改 `kit-contract.schema.json`，真實 Kit 要改 `kits/`。
2. 「某動作要不要這種設定」是流程設計的事（Composer 這邊的語意），不是 Kit 內部的事。
代價：Kit 與動作目錄兩處各記一半。補救：`configConsistency` 加三條檢查：`requiresTemplates[].kitId` 必須在同一動作的 `requiresKits`；`type` 必須是該 Kit 契約有宣告的（Kit 沒宣告任何樣板時此項略過，並在測試輸出標明「現在沒有任何 Kit 宣告樣板」）；不重複。

缺口計算：純函式 `requiredEntries(lineDoc, catalog)`：對 `resolveLine` 展開後的每個工作節點，展開其動作的 `requiresTemplates`；樣板範圍是 node 就產生 `{kit, template, nodeId}`，line 就產生一筆 `{kit, template, nodeId: null}`（去重）。結果交給 `checkLineProfile` 的 `LineContext.required`。同時產生 `nodes`（只含工作節點，`kits` 取自 `requiresKits`）。

重要事實：現在沒有任何真實動作宣告 `requiresTemplates`，因為沒有任何 Kit 宣告樣板（`grep` 確認）。所以本工作的測試與畫面都用測試內的虛構 Kit 與虛構動作目錄；`config/actions.json` 本身這一輪不加任何 `requiresTemplates` 項目（加了就必須有對應的 Kit 宣告，會碰 `kits/`）。

瀏覽器端取得 Kit 契約與值格式的來源：我還沒核實現行的 Composer 是否讀得到 `kits/*/kit.contract.json`。S3 開頭先查；做法暫定是 `import.meta.glob`（唯讀載入，不改 `kits/`），若不可行會回報再議。

### 3. 段 6：交付包帶出（D266）

檔案與角色（`package-manifest.schema.json` 的 `role` 加兩個：`line-profile`、`station-order`）：
- `lines/<產線代碼>/profile.json`：產線設定組，原文逐位元組帶出。
- `lines/<產線代碼>/station-order.json`：站別順序，格式 `{ "format": "composer-station-order", "version": 1, "lineCode": "...", "aovRef": { "contentSha256": "..." }, "order": ["節點id", ...] }`；新增 `schemas/station-order.schema.json`。`order` 由展開後該產線的流程決定，只含工作節點（不含開始、結束）；雜湊用與設定組同一個 `aovRef`，讀取端可核對兩檔針對同一版流程。
- 清單的 `artifacts.maxItems` 目前是 12，產線最多 20 條，一條兩個檔，上限要改。提議放寬到 60，並保持 `minItems`。待確認。
- `path` 的 pattern 允許子資料夾，產線代碼符合 `lineCode` 的 pattern，所以路徑合法。

有條件分支（D259 3.4、D249）：任何工作節點出邊帶 `pass`/`fail` 條件，該產線的站別順序檔不產生，並且明講，不靜默略過：
1. 交付包的 `notProvided` 加一筆 `{ path: 'lines/<代碼>/station-order.json', reason: '這條產線的流程有條件分支，第一版不產生站別順序檔' }`。
2. 輸出頁與產包的失敗訊息區顯示同樣一句話（業務語言，位於按鈕下方，D239）。
3. 該產線的設定組照常帶出；缺的只是順序檔。
還有一種 D259 3.4 沒寫的情形：分岔（一個節點有兩條無條件出邊，並行）或匯合，順序不是唯一的陣列。我建議同樣「不產生並明講」，原因是「一個陣列」會宣稱一個流程沒有的先後。待確認：同意把「流程不是單一路徑」都歸為不產生，或只限條件分支（若只限條件分支，並行流程我要另訂拓撲順序的取法，並寫進決議）。

設定組不合格時的交付：`checkLineProfile` 有任何 `error`（含缺口 `gap`、`aov-ref-mismatch`）就擋下交付並列出原因；只有 `notice`（`aov-ref-unchecked`）不擋。理由：缺口不補預設（D259）。待確認。

沒有為某條產線填設定組時：該產線沒有 `lines/<代碼>/profile.json`，交付包的 `notProvided` 加一筆說明；若動作目錄指出這條產線需要樣板（有缺口），照上一條擋下。

### 4. 設定組頁面（S3）的範圍與做法

放在步驟 04「參數設定」之後或同一步驟下的新區塊（待你指定位置：我預設新增獨立步驟前先不改步驟列，掛在 `ProductionPage` 同頁的新分頁區，避免動 `StepShell` 的步驟定義）。內容：
- 產線切換（沿用 `LineSwitch`）。只有一條產線（舊文件、沒有 `lines`）時視為單一預設產線，設定組的 `lineCode` 取固定的 `DEFAULT`（待確認這個值；現有的 `lineCode` pattern 接受它）。
- 該產線的樣板清單（依 `requiredEntries`），每筆用 `buildFieldModel` 畫表單；節點範圍的樣板先選節點，節點選單只列這條產線展開後、動作由該 Kit 實作的節點，不提供排序。
- 缺口與錯誤清單放按鈕下方的可捲動面板（框內捲動，D239），訊息全用 `checkLineProfile` 與欄位層的業務語言；不顯示 JSON 路徑、Ajv、instancePath。
- 秘密：沒有密碼欄位；`secret_ref` 欄位旁說明；輸入值符合 `SECRET_TEXT` 或欄位名符合 `secretKeyName` 時即時擋下，不進工作階段狀態也不進匯出檔。
- 每次存入工作階段前跑 `checkLineProfile`；`revision` 每次儲存加 1、`effectiveFrom` 由使用者填、`aovRef.contentSha256` 取現在流程的雜湊（用既有的雜湊函式）；流程改變後顯示「針對另一版流程」並提供「用現在的流程重新確認」。
- 匯入：先在候選物件完成全部檢查才替換（與 Recipe 同），匯出：每條產線一個檔，位元組可往返。
- 不做：預覽確認點（第二階段）、持久保存、現場調整、授權（標「未涵蓋」）。

### 5. 分段、提交與時間

| 段 | 內容 | 提交（約定式、純文字） | 檔案（預計） | 可驗證的完成標準 | 時間 |
|---|---|---|---|---|---|
| S1 | 子集規則、`x-enumLabels`、`kit-check` 規則、欄位模型、文件、決議 D264 | 1. `feat(line-profile): check a setting form against the supported subset`；2. `feat(line-profile): build a field model from a value form`；3. `docs: record D264 and update kit authoring` | `libs/line-profile/{subset.mjs,subset.d.mts,fieldModel.ts,*.test.ts}`、`rules.mjs`（註冊 `x-enumLabels`）、`services/package/kit-check.mjs`、`services/package/tests/kit-check.test.mjs`、`docs/kit-authoring.md`、`docs/decision-log.md` | 每個子集內構造有通過案例、每個被擋構造有失敗案例；往返：由欄位模型產生的預設或合成值通過 `declarationsOf` 與 `checkLineProfile` | 3 至 5 天 |
| S2 | 表單元件（欄位種類、陣列列編輯、節點複選、判別 `oneOf`、秘密引用）、業務語言錯誤、DESIGN.md | `feat(composer-gui): add a form that is drawn from a setting template` | `apps/composer-gui/src/SettingForm.tsx`（及子元件）、`style.css`、`DESIGN.md`、元件測試 | 無 ajv、JSON、instancePath 字樣；錯誤以 `aria-describedby` 關聯；無密碼輸入型態 | 4 至 7 天 |
| S3 | D265（動作目錄欄位、`requiredEntries`、一致性檢查）、設定組頁面、匯入匯出、缺口與流程雜湊流程 | 1. `feat(actions): let an action name the setting templates it needs`；2. `feat(composer-gui): edit line profiles for the Kit setting templates` | `schemas/action-catalog.schema.json`、`apps/composer-gui/src/{lineProfileEditor,LineProfilePage}.tsx`、`configConsistency.test.ts`、`docs/kit-line-settings.md`（第 11 節進度）、`config/lines/README.md` | 護欄（節點選單、無排序、秘密擋下、缺口不補預設）各有測試與變形測試；匯入再匯出位元組相同 | 4 至 7 天 |
| S4 | D266（站別順序檔、交付包帶出、`notProvided`、條件分支回報） | `feat(package): ship the line profiles and the station order in the delivery package` | `schemas/{package-manifest,station-order}.schema.json`、`apps/composer-gui/src/deliveryPackage.ts`、順序計算函式、測試、`docs/` | 有條件分支的流程：不產生、`notProvided` 與輸出頁都有明講；單一路徑：順序等於拓撲順序且雜湊與設定組一致 | 3 至 5 天 |

合計 14 至 24 個工作天（單人連續，不含審查與等待核准）。最大的不確定因素：（一）沒有真實 Kit 宣告樣板，值格式是否落在子集內要等 daihui-kit，現在只能用虛構 Kit；（二）瀏覽器端讀 Kit 契約的做法（第 2 節末）；（三）步驟列的位置決定；（四）站別順序在非單一路徑流程的取法。

各段提交後都先自行跑 `npm test`、`typecheck`、`test:testgen`（若動到）、`kit-check` 測試；D239 的瀏覽器量測（錯誤 0、4、13 則與缺口，按鈕 top 差 0、無水平捲軸）在 S3 由我做，數字寫進 `DESIGN.md`。

### 6. 待協調者回覆的事項

1. 同意新增 `x-enumLabels`，或要求 enum 值本身就是業務語言？
2. 動作到樣板對應放 `config/actions.json` 的 `requiresTemplates`（本計畫第 2 節），同意嗎？
3. `package-manifest` 的 `artifacts.maxItems` 由 12 放寬到 60，同意嗎？
4. 站別順序：只限條件分支不產生，或「非單一路徑」都不產生？
5. 設定組不合格（含缺口）就擋交付，同意嗎？
6. 設定組頁面的位置：同步驟 04 的新分頁區（我的預設），或新增獨立步驟？
7. 沒有 `lines` 的單線文件，設定組的 `lineCode` 用 `DEFAULT`，同意嗎？
8. 步驟 S1 到 S4 各自提交後是否由你逐段合併，或四段做完一起？

## 協調者回覆（composer-refactor-79，2026-12-11，原文）

計畫 8175ceb 審過，可以開工，8 點回覆如下（請把本訊息原文記進 thread「協調者回覆」一節，與 S1 第一個提交一起提交）：
1. 新增 x-enumLabels，且強制：每個 enum 都必須有，涵蓋每個值，kit-check 擋缺漏。理由與 user 第 7 題（強制業務語言標題）一致，代碼值可維持穩定。
2. 同意 requiresTemplates 放 config/actions.json，三條 configConsistency 檢查照計畫。
3. 同意 maxItems 放寬到 60（20 條產線 x 2 加現有上限 12 = 52，留餘裕）；測試要涵蓋 20 條產線的上限情境。
4. 「非單一路徑」（條件分支、並行分岔、匯合）都不產生站別順序檔，notProvided 與輸出頁明講，原因文字要分得出是條件分支還是並行。不要自訂拓撲順序。
5. 同意：有任何 error（含缺口、aov-ref-mismatch）就擋交付並列原因；只有 notice 不擋。
6. 先放步驟 04 同頁的新分頁區，不動 StepShell 的步驟定義。我會告知 user，若 user 要改成獨立步驟再議。
7. 同意 DEFAULT，只用於沒有 lines 的文件。不必保留字：有 lines 的文件不用 DEFAULT。但要有一個測試：先存了 DEFAULT 設定組、之後文件加了產線，checkLineProfile 要明確回報這份設定組對不上任何產線，不可靜默沿用。
8. 逐段合併：每段做完通知我，照慣例送獨立審查、交回你修、我核 diff 後併入 main，你再從新 main 接下一段（或 rebase）。
額外要求：
a. 「瀏覽器怎麼讀 Kit 契約與值格式」移到 S1 開頭先查（只讀，半天內），因為 S2、S3 都依賴它；不可行就先回報，不要等到 S3。
b. declarationsOf 違反子集時拋錯，畫面端要接住並以業務語言顯示是哪個 Kit 的哪個樣板不合格，不可讓整頁壞掉，也不可靜默略過。
c. 66 同時在做 D263（流程文件升 version 10、模擬、條件開關）。S4 讀條件邊判斷是否單一路徑，要以併入當時 main 的流程文件版本為準；若 66 先併入，你接 S4 前先 rebase。兩邊若都要改同一檔（例如整合包可接受的流程文件版本範圍），先通知我協調，不要各改各的。

## S1 前置調查：瀏覽器怎麼讀 Kit 契約與值格式（只讀，account2，2026-12-11）

結論：可行，不需要改 `kits/`，也不需要新依賴。
- 先例：`apps/composer-gui/src/catalog.ts:1` 已用 Vite 的 `?raw` 匯入 `kits/form-analysis.kit-manifest.json`；`kitWorkflows.ts:20` 用 `import.meta.glob('../../../kits/*/workflow.aov.json', { eager: true, query: '?raw', import: 'default' })` 一次載入所有 Kit 的檔。同一手法可載入 `kits/*/kit.contract.json`（15 個 Kit 都有），測試環境（Vitest）也支援。
- 值格式檔在 Kit 資料夾內任意相對路徑（`schemaRef`）。`kits/` 的 JSON 共 55 個，都不大（沒有超過 200 KB 的）。做法：契約用 eager glob（小），值格式用「非 eager 的 glob」`kits/*/**/*.json`（`?raw`），只在某 Kit 的契約宣告了樣板時才依 `schemaRef` 取，不會把全部 JSON 放進主 bundle。
- 現況：沒有任何 Kit 宣告 `settingTemplates`，所以載入器現在回傳空清單；真實運作要等第一個宣告樣板的 Kit（另案請 user 核准 `kits/` 改動）。S3 的畫面與測試用虛構 Kit 的契約與值格式，經一個可注入的來源（載入器介面），測試不依賴 `kits/`。
- 風險：`kits/` 路徑的 glob 在 Vite 的 build 階段要掃描資料夾，Kit 增加時 build 時間略增；非 eager 時每個值格式檔會成為獨立 chunk。可接受，若量測有問題再回報。

## S1 審查修正（account2，依協調者 2026-12-11 的審查結果，加提交於 feature/kit-settings-gui）

做了 P2-1 至 P2-4 與 P3 的 1 至 7，全部照協調者的決定：
- P2-1：`$ref` 旁只准 `title`、`description`，其他一律擋（三個反例各有測試：`minimum`、`enum`、`type`）。
- P2-2：`object` 與 `oneOf` 各支共用 `body()`：`required` 必須是不重複的陣列，且只列 `properties` 裡有的欄位；`additionalProperties` 同一份規則。
- P2-3：欄位寫成 null 或非物件時指出位置；`declarationsOf` 先 compile 再跑子集，compile 失敗補上 Kit 與樣板名稱。
- P2-4：移除 `declarationsWithoutSubset`。`index.test.ts` 的表單改成合子集（有 `title`、`description`、至少一個欄位的開放物件）；`collectFields` 的 `allOf`、`anyOf`、`if`、遞迴案例改直接測 `collectFields`，另用真正的 `declarationsOf` 斷言以子集理由拒絕；`format` 嚴格度改成斷言 `declarationsOf` 拋 `TemplateFormError`。
- P3-1：`declarationsOf` 先 compile（擋 `minimum:'abc'`、壞的 `pattern`、`x-nodeList:'yes'`）；子集擋 `x-nodeList` 的元素不是字串；`buildFieldModel` 文件註明前置條件。
- P3-2：object 與 array 一律禁止 `default`。P3-3：`oneOf` 的 `type` 只准省略或 `object`；整數 enum 用 `Number.isInteger`。P3-4：沒有被引用的 `$defs` 一律擋，刪掉只讀第一層的那段。P3-5：深度訊息與文件改為「巢狀（含清單）超過 4 層」。
- P3-6：新增有型別的錯誤 `TemplateFormError { kit, template, reason, problems }`（`reason` 為 `not-a-schema`、`outside-subset`、`node-list-marks`）；`message` 只有業務語言（「X 的設定樣板「Y」的值格式不能使用，這種設定目前無法填寫。請通知這個 Kit 的開發者修正。」），技術細節在 `problems`，畫面（S3）放在可展開處。
- P3-7：補了會讓突變失敗的測試。子集的 14 個突變（`$ref` 旁關鍵字、`secret_ref` 分流、oneOf 深度、陣列深度、物件欄位深度、`additionalProperties`、環偵測、整數 enum、未引用的 `$defs`、object 的 `default`、節點清單元素、`required` 重複、null 欄位防護、oneOf 的 `type`）與欄位模型的 6 個突變（`exclusiveMinimum`、`multipleOf`、`pattern`、`maxLength`、`uniqueItems`、`secret_ref` 的 `maxLength`）全部被測試抓到。
- `docs/kit-authoring.md` 同步改寫。

## S2 記錄（account2，分支 feature/kit-settings-gui-s2，自 4a1225b）

- 內容：`apps/composer-gui/src/SettingForm.tsx`（依欄位模型畫表單）、`libs/line-profile/fieldValue.ts`（逐欄檢查、業務語言訊息、秘密值擋下、`initialValue`）、`style.css`、`DESIGN.md` 補充。沒有改 S1 的檔案（`subset.mjs`、`fieldModel.ts`、`rules.mjs`、`index.ts`），也沒改 `kits/`、沒加依賴。
- 設計決定：
  1. 逐欄檢查是依欄位模型寫的，不用 Ajv 的錯誤訊息；測試以同一批值（22 筆合法與各種不合法）對照系統的 Ajv 值格式檢查，結論（有問題或沒問題）必須一致。
  2. 引用格式 `SECRET_REF` 只有一份，匯出自 `libs/line-profile/rules.mjs`，`index.ts` 與 `fieldValue.ts` 都用它（審查後改；原本兩份並以測試證明一致）。
  3. 秘密值：文字欄位與引用欄位輸入當場檢查，疑似秘密值或不是單純引用就不交給上層、不保存，欄位下說明原因。
  4. 順序：適用節點與選項集合的值依產線或表單自己的順序寫（不依勾選先後）；清單沒有移動按鈕；已不在產線的節點仍列出並可取消。
  5. 清單新增一列的起始值：文字為空字串、是非為否、物件為 `{}`、數字與選項為 `null`；空字串、`false`、`{}`、`null` 對該欄位都是系統看得懂的值，只是檢查會指出必填或型別的問題，這些是「待填」而不是「缺口」（缺口指整筆設定不存在），不補預設。
- 驗證：新測試 `fieldValue.test.ts`（8 個）與 `SettingForm.test.tsx`（11 個）；變形：關掉秘密值擋下（2 個測試失敗）、節點改依勾選先後寫入（1 個測試失敗），已還原。
- 尚未做（S3）：把表單接到設定組頁面、D239 瀏覽器量測、節點選單的資料來源。

## S2 審查修正記錄（account2，依 79 的審查結果，新提交不 amend）

- P1：文字與引用欄位的輸入只留在元件草稿，離開欄位或按 Enter 才檢查並交給上層；被擋的不交，上層保持編輯前的值，並以 `onBlockedChange` 回報被擋的欄位路徑（上層有擋下時不可儲存，S3 頁面接）。逐字輸入連線字串、Bearer、password= 的測試斷言上層一次都沒收到 onChange。
- P2：載入時剪掉樣板不認得的鍵與沒選的那一支的欄位（`pruneValue`），畫面明講並說儲存時會移除；長度照碼位算並拿掉 input 的 maxLength；節點清單保留已不在產線的舊節點，只有使用者取消才移除；清單每列有穩定識別（畫面狀態，不進值），oneOf 切換重置子元件；擋下訊息併進 `aria-describedby` 指到的元素；欄位 id 用 `useId`；`initialValue` 只給必填子群組 `{}`，空的選填群組、清單、節點清單送 undefined 移除整個鍵。
- P3：multipleOf 照 Ajv 的判斷式；uniqueItems 深度比較；選項集合的舊值照節點清單列出；根層錯誤顯示；已不在產線的節點目前顯示原始代碼，呈現方式 S3 再決定。
- `SECRET_REF` 單一來源（`rules.mjs`），刪掉「兩份一致」測試；這次動了 S1 已併入的 `index.ts` 一行（經協調者允許）。
- 測試：SettingForm 19 個、fieldValue 含與值格式對照的新案例；變形 12 個全被抓到（過程中一個不被抓的 oneOf 子元件重置，補同名欄位測試後抓到）。

## S3 第一部分記錄（account2，分支 feature/kit-settings-gui-s3，自 main 964ae91；不依賴 S2 的元件）

- D265：`schemas/action-catalog.schema.json` 與 `libs/ui-runtime/registry.ts` 加 `requiresTemplates`；`libs/line-profile/requirements.ts` 的 `lineRequirements`（需求、節點的 Kit、辦不到的要求）；`configConsistency` 的 C8 三條檢查；`kitId` 欄位登記進 C7 的檢查位置（用 D217 的嚴格格式）。`config/actions.json` 沒有任何項目（沒有 Kit 宣告樣板）。
- 載入器：`apps/composer-gui/src/kitTemplates.ts`（來源可注入）、`kitTemplatesVite.ts`（`import.meta.glob` 唯讀讀 `kits/`，契約 eager、值格式非 eager）。不能用的樣板以「Kit、樣板、業務語言訊息、給開發者的細節」逐一回報，其他樣板照常，不丟例外也不靜默略過；`schemaRef` 含 `..` 或 `.` 的拒絕。
- 測試：`requirements.test.ts`（6 個）、`kitTemplates.test.ts`（5 個，含真實 `kits/` 契約讀得到、已宣告的樣板全部載入）、C8（3 個）。變形：7 個突變被抓到；`kitTemplates.ts` 中「非 Kit 值格式的錯誤要重新丟出」那一行沒有測試能觸發（Ajv 把值格式的讀取錯誤都歸為 Kit 的錯），標明未覆蓋。

## S3 第一部分審查修正記錄（account2）

- P2-1：`lineRequirements` 只收攤平後的工作節點；apps 端 `lineFlowNodes(doc, lineCode)`（`lines.ts`）展開該產線並濾掉開始與結束，用有 `childGraphByLine` 的文件測 A、B 兩線各拿自己的子流程節點。
- P2-2、P3-5：`unmet` 改為帶 `reason`：`action-not-in-catalogue`、`kit-not-required`、`template-not-declared`；節點選的動作不在目錄不再靜默略過。
- P2-3：`checkLineProfileWithNeeds` 把 `unmet` 轉成 error 級 issue（`unmet-need`）併進 `checkLineProfile` 的結果，交付只看「沒有 error」；S3 第二部分與 D266 只用這個。「Kit 沒宣告」（`unmet`，由契約算出的 `declaredScopes`）與「宣告了但值格式不能用」（載入器的 `problems`）分開，不重複說。
- P2-4：C8 沒有任何略過：Kit 不存在、存在但沒宣告該樣板都是 finding，拿掉 `console.info`。
- P3-1：載入器遇到非 Kit 的錯誤記一筆 `reason: 'program'`（訊息不指向 Kit 開發者）並 `console.error`，其他樣板照常；用 `vi.mock` 的測試涵蓋。
- P3-2、P3-3：`kit-check` 與載入器都拒絕含 `.` 或 `..` 片段的 `schemaRef`，並要求在 `settings/` 底下（`kits/*/settings/**/*.json` 是畫面唯一打包的範圍；`docs/kit-authoring.md` 已寫明）。
- P3-4：找不到鍵（`KitFileMissing`，Kit 的問題）與取檔失敗（環境問題，請重新整理）分開訊息與 `reason`。
- P3-6：壞的 `kit.contract.json` 會讓 eager glob 在建置時失敗，由 kit-check 在交付前擋下，已記入 `kitTemplatesVite.ts` 與 `docs/kit-authoring.md`，程式不改。
- 驗證：typecheck 通過；`npm.cmd test` 結束碼 0（vitest 102 檔 1533 通過 1 略過；kit-check 63 通過）。變形 10 個被抓到。
