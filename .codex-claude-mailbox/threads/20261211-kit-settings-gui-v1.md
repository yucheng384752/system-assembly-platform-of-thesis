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
