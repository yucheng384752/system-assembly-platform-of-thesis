# Kit 的產線細部設定設計（D259）

狀態：已核定，2026-12-09（user 原話「#21 至 #32 全部照建議」，經協調者轉述；#21 至 #28 即第 10 節的 1 至 8，全部照建議）。段 3、4 已實作（見第 11 節進度），其餘尚未實作。schema 部分是 version 9，須待 D255 階段 2 併入 main。D254 併入本決議，不再單獨使用。範例一律是虛構的（M01）。

來源：composer-refactor-a6 的草案 `Claude outputs/kit-line-settings-design-draft.md`（未提交，未修改）、user 2026-12-09 的說明與回覆、協調者 2026-12-09 轉述 user 對各題「其餘按照建議」的回覆、daihui-kit session（feature/daihui-kit，`docs/thesis-case/daihui/`）提供的事實。沒有讀 `daihui_project` 原始資料夾。

## 0. 怎麼讀這份文件：已決定與建議分開

每一項都標明來源。「user 已決定」只列 user 親自回覆（經協調者或 a6 轉述者標明）；其餘是設計者的建議，核定前不得動工。

| 編號 | 內容 | 狀態 |
|---|---|---|
| U1 | 主流程收斂成五個動作：開單、領料、生產、驗證、入庫 | user 已決定（2026-12-09 原話） |
| U2 | 產線之間以產線隔離，各產線在五個主節點底下有自己的子流程 | user 已決定（隔離：原話；子流程：「其餘按照建議」） |
| U3 | 細部設定放在 Kit 設定，要能用 Kit 預覽確認畫面 | user 已決定（原話） |
| U4 | 產線設定組由開發者修改；開發者與 admin 先視為同一人，設計不寫死 | user 已決定（原話：「先設定為同一人」） |
| U5 | 做「同一主節點依產線掛不同子流程」，隨 D259 設計，排在 D249 之後（version 9） | user 已決定（「其餘按照建議」） |
| U6 | 產線設定組另成一類，不放進現有設定優先序；缺值列為缺口 | user 已決定（「其餘按照建議」） |
| U7 | 子 AOV 可成為 Kit 的內容或可替換實作，併入本設計 | user 已決定（「其餘按照建議」） |
| U8 | 設定不帶站別順序，順序只讀 AoV；lot-flow-kit 的修改由 daihui-kit 做，時點在本設計核定後 | user 已決定（「其餘按照建議」） |
| U9 | 領料與入庫等 D249 倉儲邊界定案後再處理 | user 已決定（原話：「等倉儲邊界」）；D249 已定稿，可以處理 |
| S1 至 S7 | 見後文各節的「建議」（第 10 節 1 至 8 題） | user 已核定（2026-12-09，全部照建議） |

## 1. 問題

一個 Kit 對應一塊主流程功能。兩條產線主流程相同時，產線之間不同的東西（開單設定、表單、檢驗條件）沒有固定的位置，只能寫進 Kit 程式或複製 Kit。要解的是：把「結構差異」和「值的差異」分開放在各自該放的地方，而且都能在 Composer 上確認。

分界原則（設計者建議 S1，沿用 a6 草案第 3 節）：改的是順序或站數，放 AoV；改的是值或條件，放產線設定組。

## 2. 三層與一個新維度

| 層 | 內容 | 誰提供 | 產線之間 |
|---|---|---|---|
| AoV 流程 | 五個主節點、先後、表單掛在哪、倉儲邊界、各產線自己的子流程 | 使用者在畫布畫 | 主節點共用，子流程依產線 |
| Kit | 通用能力，加上它接受的設定樣板（規則類型與格式） | 開發者 | 完全共用 |
| 產線設定組 | 各樣板的值，以（產線、節點、樣板）為鍵 | 開發者（user 已決定），在 Composer 填並預覽確認 | 各自一份 |

新維度是「產線」：目前 AoV 文件沒有產線的概念（只有工廠 `factories[].logicGraphIds`，一個工廠含多張邏輯圖）。本設計新增文件層級的產線宣告，見第 3 節。

## 3. 資料模型（Data-First）

### 3.1 AoV 文件（`composer-aov-list` version 9，與 D249 同一次升版）

```ts
interface AovLine { code: string; name: string }          // 產線代碼，英數與連字號，文件內唯一
interface AovDocument { /* 既有 */ lines?: AovLine[] }    // 缺省等於沒有產線維度（單線，行為與現在相同）
// 節點新增選填欄位，只能出現在 kind === 'node'：
interface GraphNode { /* 既有，childGraphId 維持 */ childGraphByLine?: Record<string, string> }
```

語意（設計者建議 S2）：

1. `childGraphId` 仍是預設子流程；`childGraphByLine[lineCode]` 指定某條產線用另一張子流程，缺的產線用預設。這樣舊文件不變、單線文件不變。
2. 檢查：`childGraphByLine` 的鍵必須是文件宣告過的產線；值必須是存在的圖；同一張圖只能被一個「節點加產線」引用（維持現狀「子流程不可共用」，避免一張圖的修改同時影響兩條產線而沒有人察覺）；整份文件的深度與圖數上限照舊，把各產線的圖都算進去。
3. 讀取一律經過「依產線展開」：`resolveLine(doc, lineCode)` 回傳把 `childGraphByLine` 代入 `childGraphId` 的文件。排序、可達性、甘特圖、逐站模擬、`deriveKits`、`convertCanvas` 都吃展開後的單線文件，不必各自懂產線。沒有選產線時的畫面預設顯示預設子流程，並標示「其他產線另有子流程」。
4. 各產線子流程裡的節點識別碼，同一份文件內本來就唯一（現行規則），所以設定值的 `nodeId` 不需要再帶產線也能唯一指到一個節點。

沒有選的做法：（甲）把差異放進設定組：設定組不該承載順序與站數（U8）；（乙）每條產線複製整張主流程：主流程不再共用，一改要改多份（a6 草案第 3 節）；（丙）用多張獨立 AoV 文件各代表一條產線：失去「主節點共用」的事實，也讓跨產線的比對與論文的量法沒有基準。

與 D249 的合併：version 9 同時含 D249 的邊 `condition` 與本設計的 `lines`、`childGraphByLine`。兩者互不相依，各自有測試；8 到 9 的無損載入與測試由我負責（協調者 2026-12-09 裁示）。

### 3.2 Kit 契約：設定樣板宣告（S3）

```json
{ "settingTemplates": [
  { "type": "spec-table", "scope": "line", "schemaRef": "templates/spec-table.schema.json" },
  { "type": "lot-number", "scope": "node", "schemaRef": "templates/lot-number.schema.json" },
  { "type": "gate-rule",  "scope": "node", "schemaRef": "templates/gate-rule.schema.json" }
] }
```

- `type` 對應 daihui-kit 的 T1 至 T14（超規擋站、照片、簽名、點檢、規格對照表、規格參照批次欄位、配比表、編號樣板、代碼對照表、識別碼拆解、通用匯出、條件必填、依狀態的可見範圍、前置條件）。目前只有 T1 與觸發設定已實作。
- `scope`：`line`（整條產線一份）或 `node`（每個節點各一份）。
- 值是固定格式，不接受運算式字串（沿用 D250）。
- 這是現有 Kit 契約的擴充，不是新契約：先查現有 `kit.contract.json` 的格式再定欄位名（尚未查，列入實作前置）。

### 3.3 產線設定組（獨立文件，S4）

放在 `config/lines/<產線代碼>/`，與 `config/kits/`、`config/site/` 並列（U6：另成一類，不進現有優先序）。

```json
{ "format": "composer-line-profile", "version": 1, "lineCode": "LINE-A",
  "aovRef": { "contentSha256": "..." }, "revision": 3, "effectiveFrom": "2026-12-09T00:00:00Z",
  "entries": [
    { "kit": "lot-flow-kit", "template": "gate-rule", "nodeId": "n-inspect", "value": { } },
    { "kit": "spec-rule-kit", "template": "spec-table", "nodeId": null, "value": { } } ] }
```

檢查規則（違反就整份拒絕並列出全部原因）：

1. 每個 `entry` 的樣板必須由該 Kit 宣告，值必須符合樣板格式，多餘欄位拒絕。
2. `scope: node` 的樣板必須有 `nodeId`；該節點必須存在於「依該產線展開後」的 AoV（可以是五個主節點之一，或該產線子流程內的節點）；該節點選的動作必須由該 Kit 實作。
3. 節點選了需要某樣板的動作卻沒有對應的值，列為缺口，不以預設值補上（U6）。
4. 設定組不含任何順序或站數資訊（U8）。
5. 值內以表單與欄位為對象的地方，一律用 `formId` 加 `fieldId`；`layer: item` 的明細欄位是否可作為規則對象，以 D255 的設計（`delivered-item-forms-design.md` 第 11 節）為準，本設計不另訂。
6. 修改產生新的 `revision`，舊版不改寫；`effectiveFrom` 之前建立的批用舊版。

與現有優先序的關係（U6）：產線設定組不參與「Function 預設、Kit 預設、System、Site、Runtime」的合併。Site 的硬性限制仍是最後的驗證條件，設定組的值不能超出；Runtime 覆寫不能改設定組。

#### 3.3.1 「適用節點清單」欄位（user 2026-12-09 決定允許；2026-12-09 已實作，與下列設計一致，以下為定稿）

背景：規則 4 目前把「列出流程中兩個以上節點的陣列」一律當順序擋下。user 決定允許設定樣板有「適用節點清單」這種欄位（例如一條規則套用在哪幾個節點），但只有樣板明講的欄位可以，其餘照舊擋；順序仍只有 AoV 一份來源，被標記的欄位語意是一組，不是順序。

**標記寫在哪裡（建議：值格式檔的欄位註記）。** 在值格式的該欄位寫自訂關鍵字 `"x-nodeList": true`，欄位本身必須是不重複的字串陣列（`type: array`、`items: {type: string}`、`uniqueItems: true`）：

```json
{ "type": "object", "properties": { "appliesTo": { "type": "array", "items": { "type": "string" }, "uniqueItems": true, "x-nodeList": true } } }
```

理由：標記與欄位在同一處，欄位嵌在陣列或物件裡也不需要另外寫路徑語法；契約 `settingTemplates` 不用多一個要與值格式同步的清單。另一種做法是在契約的樣板宣告裡寫 `nodeListFields: ["appliesTo", "rules[].nodes"]`，好處是不碰 JSON Schema 關鍵字，壞處是要自訂路徑語法並與值格式兩邊對齊；不建議。

Ajv 是預設嚴格，未註冊的關鍵字會在編譯時被拒絕（B11）。`libs/line-profile/rules.mjs` 提供 `registerNodeListKeyword(ajv)`（`ajv.addKeyword({ keyword: 'x-nodeList', schemaType: 'boolean' })`，不改驗證結果），`declarationsOf` 與 `kit-check.mjs` 建每個 Ajv 時都呼叫，所以宣告時與使用時對同一個值格式判斷一致。

**怎麼辨識。**
- `kit-check`：讀值格式，找出所有帶 `x-nodeList` 的欄位。要求該欄位是不重複的字串陣列，否則報「適用節點清單欄位必須是不重複的字串陣列」；欄位名稱本身不可是順序用名（`stations` 標了 `x-nodeList` 也不行，否則名稱檢查被繞過）；關鍵字只有 `true` 有意義。
- `declarationsOf`：編譯時同時算出每個樣板被標記欄位的位置（屬性路徑，陣列以 `[]` 表示），放進 `TemplateDeclaration.nodeListPaths`。路徑中屬性名含 `.`、`[`、`]`、`\` 時前面加反斜線跳脫，所以屬性 `a.b` 與巢狀的 `a` 底下的 `b` 是不同路徑（審查 F2）。標記經 `properties`、`items`、`allOf`、`anyOf`、`oneOf` 與本地 `$ref` 到達；`kit-check` 另要求：同一路徑在 `oneOf`／`anyOf` 的各支必須都標或都不標（免檢以路徑比對，不一致會讓沒標的那支被放行），標記放在讀不到的位置（`if`／`then`、`patternProperties`、`additionalProperties`、`prefixItems`、未被引用的 `$defs`、根）時指出標記無效（F3）。遞迴或互相引用的本地 `$ref`（樹狀的值格式）合法，走到已在其中的 `$ref` 就停，所以再深一層的標記不被認得，那一層的節點列表會被擋（保守，不會放過）。已知極限（F5）：標記寫在 `items` 上時（`rows: [[n1],[n2]]`）路徑是 `rows[]`，每一列各是一組節點，照標記處理。
- `checkLineProfile`：對每筆設定的值，被標記位置上的陣列做兩件事：（一）每個元素都必須是這條產線流程裡存在的節點識別碼（`node-list-missing`，訊息用節點名稱與未找到的識別碼）；（二）不得重複（`node-list-duplicate`，schema 已擋 `uniqueItems`，這裡再報一次是因為使用者讀的是業務語言訊息）。元素的先後沒有意義，檢查不讀先後。被標記的位置不再套用「列出兩個以上節點就是順序」的規則；元素若屬於另一個節點樣板的 `nodeId` 範圍（例如 `scope: node` 的樣板，清單含自己的節點）不特別處理。

**「看起來像節點清單」的規則保留到什麼程度（建議：保留，但縮小）。** 未標記的欄位仍擋「列出兩個以上流程節點」，因為 Kit 作者忘記標記時這是唯一的護欄；訊息改成同時說出路：「若這是適用的節點清單，請 Kit 在值格式的欄位加上 x-nodeList；若不是，請改欄位名稱或內容」。不為 `enum` 欄位開例外（審查後修正，2026-12-10）：原先 `enum` 欄位整個免檢，另給 notice，實測發現不必標記就能帶順序（`enum` 是全部節點、值 `['n3','n1','n2']` 只有 notice；notice 依 repo 慣例會被呼叫端忽略），與「只有樣板明講的欄位可以列多個節點」不符，所以拿掉。值裡實際列出兩個以上這條產線的節點，不論欄位有沒有 `enum`，都照樣報 `order-info`，訊息指向 `x-nodeList`。代價（已知取捨，寫進 `docs/kit-authoring.md` 與 `config/lines/README.md`）：選項剛好與兩個以上節點同名的一般 `enum`，值同時選到兩個時會被擋，要改選項用字或加標記；只選到一個、或選項與節點不同名，不受影響。

**不做的事。** 不檢查被標記清單是否「合理」（例如列了不相關的節點）；不把清單解釋成先後；不讓設定組以清單改變站別順序，順序仍只由 AoV 決定，`kit-check` 與 `checkLineProfile` 對順序用名的檢查不變。

**文件與測試。** `docs/kit-authoring.md` 設定樣板小節新增一條：怎麼標記、必須是不重複字串陣列、元素必須是這條產線的節點、清單沒有順序意義、未標記的節點列表會被擋。測試：標記後兩個節點通過；元素不是這條產線的節點被擋並說出名稱；重複被擋；未標記被擋且訊息指向標記；有 `enum` 的欄位同字不誤擋；標記在非陣列或名稱是順序用名時 `kit-check` 報錯；帶標記的值格式在 `declarationsOf` 與 `kit-check` 都能編譯（拿掉 `registerNodeListKeyword` 兩邊都會失敗）。

定稿補充（協調者 2026-12-09）：（一）標記用值格式註記；（二）未標記的節點列表規則保留並加出路訊息；（三）原定「有 `enum` 的欄位不套用這條規則、另給 `enum-looks-like-node-list` 提示」，審查後已撤回（見上），`enum` 欄位與其他欄位一視同仁，也沒有這個提示；`kit-check` 看不到產線流程，所以不判斷「未標記但像節點清單」，只有 `checkLineProfile` 判斷。（四）空陣列允許，視為「不適用任何節點」；是否至少一個由值格式的 `minItems` 決定。（五）關鍵字 `x-nodeList` 由 `registerNodeListKeyword` 統一註冊，`declarationsOf` 與 `kit-check` 的每個 Ajv 都呼叫。

### 3.4 站別順序的來源（U8，S5）

daihui-kit 指出關鍵是「開單時凍結順序」的來源。建議：

1. Composer 輸出交付包時，對每條產線產生「站別順序」檔（依產線展開後的 AoV 拓撲順序，一個陣列），隨交付進入產出系統；Kit 不依賴 Composer，所以順序由交付時的設定帶入，不由 Kit 在執行時向 Composer 要。
2. 開單時，Kit 把當時的站別順序複製進批（daihui-kit 建議新欄位 `lf_lots.station_order`，JSONB）；之後判斷「前站已放行」只讀批上的凍結值。流程改版後進行中的批不改走新順序（daihui-kit 的預設，我同意）。
3. `lf_flows` 只留規則集合（無序）。

條件邊的影響：有 `pass`/`fail` 分支時順序不是單一陣列。第一版站別順序檔只在流程沒有條件分支時產生；有條件分支的流程，順序檔改記為「圖」（節點與先後）而不是陣列，並在 D249 的專案轉換支援之前回報尚未支援（與 D249 定稿一致：條件分支這次不轉成可執行計畫）。

### 3.5 子 AOV 作為 Kit 的內容或可替換實作（U7，S6）

- Kit 可附帶預設子流程文件（例如錫膏的檢驗步驟）；使用者在畫布選到該 Kit 的動作時，可以匯入這份預設子流程當起點。
- 「可替換」就是 3.1 的 `childGraphByLine`：某條產線換成另一張子流程，不改 Kit。
- 預設子流程是複本，匯入後屬於這份 AoV；Kit 升級不會悄悄改動已匯入的圖（避免追溯斷掉）。

## 4. 與其他工作的界線與先後

| 工作 | 界線 | 先後 |
|---|---|---|
| D248（已併入 main） | 節點與資料流連線用 `formIds`；本設計不動。 | 已完成 |
| D249（條件邊、回鍋倉） | D249 管「走哪一站」與倉儲邊界；本設計管產線與設定值。設定組不含回鍋。兩者同升 version 9。 | D249 在先；本設計的 schema 與 D249 同一次升版 |
| D255（明細表單交付，`layer`） | 用 version 8；本設計不碰 `layer`。 | D255 併入 main 後 version 8 封版，D249 與 D259 才升 9 |
| D253（單一表單來源） | 設定值以 `formId` 加 `fieldId` 指向欄位；兩套表單模型統一前，指向哪一套要在 D253 決定。表單定義是否帶時間或版本等 D253 再定，本設計不依賴它。 | D253 在 D249 之後討論 |
| D254（T1 至 T14 設定畫面與編譯，未開工，已請 daihui-kit 暫緩） | 建議併入：D254 的畫面與編譯改為「產線設定組」的實作，daihui-kit 的規則文件格式被原樣吸收成各樣板的值格式。歸屬由協調者與 user 決定（S7）。 | 本設計核定後才恢復 |
| D245（更新適配，未合併） | 設定組是資料不是程式；新產線理論上只要交付一份新設定組加（必要時）子流程。沒有實測，不宣稱。 | 獨立 |
| lot-flow-kit（daihui-kit 線） | 見第 5 節。 | 本設計核定後由 daihui-kit 做 |

## 5. 與 daihui-kit 已實作部分的對照（事實由 daihui-kit 提供，未重驗）

1. 站別順序目前在 `definition.stations` 陣列自帶；改成只讀 AoV 影響約 42 處（`lf_definition.py` 8、`routes_lf_flow.py` 7、`lf_flow.py` 2、`lf_gate.py` 2、`kit.contract.json` 2、`test_lf_rules.py` 6、`test_lot_flow.py` 15），邏輯不變，多為機械式。
2. 五個動作與已實作的落差：lot-flow-kit 只做開單、紀錄、檢驗，沒有領料與入庫。D249 定稿後領料（從 `location` 加 `material` 領）與入庫（含 `rework`、`scrap` 方向）可以處理，但不屬 lot-flow-kit，要定歸屬（待核定 Q4）。
3. 處置結果對外值：lot-flow-kit 要新增 `disposition`：`passed`、`concession`（通過加特採標記）、`scrapped`、未處置（null）；重測後以最新一次為準。D249 的 `StationOutcome` 與它一一對映：`passed` 對 `pass`、`concession` 對 `pass` 加標記、`scrapped` 對 `fail`、null 對 null。
4. 明細報廢（只報廢某列、同批其他列照常）：建議 disposition 是 `passed` 並標記「有明細報廢」，因為批會繼續走 `pass` 線；只有整批報廢才是 `scrapped`（走 `fail`）。設計者判斷，待核定（Q5）。
5. 批次模型缺的欄位（lf_lots）：報廢量與單位、`source_lot_id`（回鍋新工單的原批，與拆子批的 `parent_lot_id` 語意不同，不混用）、材料欄位（`model_id` 是成品型號不是材料）、`quantity` 的單位。新工單領料量與修改紀錄屬倉儲邊界，不在 lot-flow-kit。
6. 權限對齊（U4）：daihui 線已定「改流程規則只有 admin」，本設計是「設定組由開發者修改」，user 已說先視為同一人。設計上設定組的修改權限寫成可設定的角色鍵（例如 `line-profile-editor`），目前對應 admin，不把「開發者」與「admin」寫死為同一個角色，日後可以分開。Composer 沒有身分機制，這只是設定值，授權測試標為未涵蓋。

## 6. 預覽確認（U3）

沿用 `KitPreview`，三個確認點，都不發出正式寫入（預覽無副作用）：

| 確認點 | 預覽內容 | 確認的設定 |
|---|---|---|
| 開單 | 套用該產線設定組後的開單畫面，選型號後帶出規格、配比與批號 | 規格表、配比表、批號樣板 |
| 表單填寫 | 該站的表單，依條件顯示必填、照片與簽名要求 | 條件必填、照片、簽名 |
| 檢驗 | 輸入示範值，顯示判定結果、是否擋站、可用的解除方式 | 擋站規則、前置條件 |

預覽只能確認畫面與判定符合預期，不能確認後端真的擋得住，也不能確認權限；畫面與文件照實標示。預覽要能切換產線。

## 7. 實作切分（建議，核定後才動工）

1. version 9 的 AoV 部分：`lines`、`childGraphByLine`、`resolveLine`、檢查、8 到 9 無損載入、測試（與 D249 的 `condition` 同一次升版）。
2. 各處改吃展開後的文件：排序、甘特圖、模擬、`deriveKits`、`convertCanvas`；編輯器的產線切換與子流程替換畫面。
3. Kit 契約的 `settingTemplates` 宣告與檢查。
4. 產線設定組文件格式、載入、檢查（缺口、節點存在、樣板合法）。
5. 設定畫面與 Kit 預覽的三個確認點（與 D254 合併）。
6. 交付包帶出產線設定組與站別順序檔。
7. lot-flow-kit 的順序來源與 `disposition`（daihui-kit 做）。

每一步各自可驗證、各自一個提交。測試要寫進意圖，例如：「兩條產線的主節點相同、子流程不同時，各自展開後的排序與 Kit 集合不同，主節點共用」「設定組含順序欄位時被拒」「節點需要樣板而沒有值時列為缺口、不補預設」「同一張子流程被兩個產線引用時被拒」「舊文件（沒有 `lines`）載入結果與現在相同」。

## 8. 要對論文講的定義變動（給 a6）

- 流程文件新增「產線」維度，主節點可依產線替換子流程（子 AOV 可替換實作）。
- 設定值有時間維度：設定組有修訂版與生效時間，批開單時凍結；是否寫成 Time-Key-Value 與表單定義是否帶時間等 D253 再定。
- 邏輯：結構與參數分離，設定組不含順序，順序只有 AoV 一份來源。

## 9. 驗證方式與限制

- 驗證：以圓棒作為第二條產線的檢驗案例（a6 草案第 7 節）：錫膏做完後凍結樣板類型清單，取得圓棒需求清單並凍結，逐項歸入四類（只改值、改 AoV、新增樣板類型、改 Kit 程式），報告各類項數；「新增樣板類型」單獨揭露，不算設定完成。在圓棒做完之前，不能宣稱可以適配第二條產線。
- 限制：樣板是固定格式，表達力低於運算式；Composer 沒有身分機制；有條件分支的流程第一版不產生站別順序檔；本設計所有「可以做到」都是推論，沒有實測。
- 沒有查證的部分：現有 `kit.contract.json` 的確切格式、`config/actions.json` 中各動作與五個動作的對應、圓棒的需求（派工單規定不讀）、Composer 設定畫面現況。

## 10. user 核定的問題（2026-12-09，全部照建議）

1. S2：`childGraphByLine`（預設加依產線覆寫）與 `lines` 的形狀是否採用？建議：採用，舊文件與單線文件行為不變。
2. S3 與 S4：設定樣板宣告在 Kit 契約、設定值在獨立的 `config/lines/` 文件，是否採用？建議：採用。
3. S7：D254 併入本設計作為設定組的實作？建議：併入，歸屬由協調者與 user 決定，daihui-kit 的規則文件格式原樣吸收。
4. 領料與入庫（五個動作中 lot-flow-kit 沒做的兩個）由誰做、放哪個 Kit？建議：D249 的倉儲邊界定稿後另立項，不併進 D259 第一版。
5. 明細報廢的處置結果：建議 `passed` 加標記，不是 `scrapped`。
6. S5：站別順序由交付包帶入、開單時凍結進批，進行中的批不改走新順序？建議：採用。
7. U4 的角色鍵：設定組修改權限寫成可設定的角色鍵（目前對應 admin），是否採用？建議：採用。
8. 有條件分支的流程第一版不產生站別順序檔，是否接受？建議：接受，與 D249 一致。

## 11. 實作分段與檔案清單（核定後的計畫，實作前交協調者）

原則：先 AoV 契約，再讀取端，再 Kit 契約與設定組，再畫面與交付，最後 lot-flow-kit。每段各自可驗證、各自一個提交；schema 是 version 9，與 D249 的 `condition` 同一次升版，等 D255 階段 2 併入 main。D259 實作開新分支，待 D249 併入 main 後從最新 main 開（D249 已併入；段 3、4 在 feature/kit-line-settings 實作，2026-12-09）。

進度：段 1（version 9、`resolveLine`、檢查、8 到 9 載入）已實作於 feature/aov-version-9（2026-12-11 依審查修正）；整合包 schema 只改說明文字，內嵌版本由入口檢查（第 5 至 9 版）。段 3、4 已實作並依審查補強（秘密值、順序名稱、節點動作未知時拒絕、帶 $id 的值格式、路徑與大小寫、實際路徑、產線代碼與生效時間）；段 5 接畫面前還要做的：設定組的載入、值格式錯誤訊息改成業務語言（目前是 ajv 的英文與 JSON 路徑）、節點的實作 Kit 由動作目錄的 requiresKits 帶入。段 3、4 已實作（Kit 契約 `settingTemplates` 與 `kit-check.mjs` 的檢查、`schemas/line-profile.schema.json`、`libs/line-profile/`、`config/lines/`）；其餘段落尚未開始。段 4 的檢查把「Kit 宣告什麼」「流程有哪些節點」「動作需要哪些值」都由呼叫端傳入，所以不依賴 version 9；動作需要哪些樣板的對應表已由 D265 定在動作目錄（`config/actions.json` 動作項目的選填欄位 `requiresTemplates: [{ kitId, type }]`；`libs/line-profile/requirements.ts` 的 `lineRequirements` 由展開後的節點與動作目錄算出 `required` 與節點的 Kit，Kit 沒宣告的樣板列為辦不到的要求；`configConsistency` 的 C8 檢查 `kitId` 在同一動作的 `requiresKits`、不重複、`type` 是該 Kit 宣告過的）。目前沒有任何 Kit 宣告樣板，所以 `config/actions.json` 還沒有任何 `requiresTemplates` 項目，第一個項目要等 Kit 宣告樣板（`kits/` 改動另案請 user 核准）。設計中的角色鍵放在設定組的 `editorRole`，對應到哪個角色由部署決定。

**kits/ 既有產品程式：段 1 至 6 不改任何一個。** main 上沒有 lot-flow-kit（它在 feature/daihui-kit）；段 1 至 6 只動 schemas、libs、apps、services/package、config 與文件。需要核准的 kits/ 改動只在段 7（lot-flow-kit）與日後各 Kit 宣告 `settingTemplates` 時（各自的 `kit.contract.json`，屬 kits/ 檔案），逐項另案請 user 核准。

| 段 | 內容 | 誰做 | 會動的檔案 | 前置 |
|---|---|---|---|---|
| 1 | AoV version 9 的產線部分：`lines`、`childGraphByLine`、`resolveLine`、檢查、8 到 9 無損載入 | composer-refactor-66 | `schemas/aov.schema.json`、`schemas/aov-bundle.schema.json`（內嵌流程接受第 5 至 9 版）、`apps/composer-gui/src/workflowGraph.ts`、`canvasBundle.ts`、`canvasEditing.ts`、新檔 `apps/composer-gui/src/lines.ts`、各自的測試 | D255 階段 2 併入 main；與 D249 的 `condition` 同次升版 |
| 2 | 各處吃展開後的文件，編輯器的產線切換與子流程替換 | composer-refactor-66 | `workflowGraph.ts`（排序）、`graphGantt.ts`、`simulation.ts`、`libs/ui-runtime/actions.ts`（`deriveKits` 的呼叫端）、`libs/aov-integration/canvasToProject.ts`、`canvasView.ts`、`FlowPage`、`AovCanvasApp.tsx` 與測試 | 段 1 |
| 3 | Kit 契約的 `settingTemplates` 宣告與檢查 | composer-refactor-66 | `schemas/kit-contract.schema.json`（僅新增選填欄位）、`libs/ui-runtime/`（契約型別與檢查）、`services/package/kit-check.mjs` 與測試。先查 `kit.contract.json` 現行格式再定欄位名 | 段 1 不必須，可並行 |
| 4 | 產線設定組格式、載入、檢查（缺口、節點存在、樣板合法、不含順序、角色鍵） | composer-refactor-66 | 新檔 `schemas/line-profile.schema.json`、新檔 `libs/line-profile/`、`config/lines/README.md` 與範例（虛構）、測試 | 段 1、3 |
| 5 | 設定畫面與 Kit 預覽三個確認點（開單、表單填寫、檢驗）；吸收 daihui-kit 的規則文件格式（原 D254） | composer-refactor-66 做 Composer 端；規則文件格式與 T1 至 T14 的值格式由 daihui-kit 提供 | `apps/composer-gui/src/KitPreview.tsx`、`previewCatalog.ts`、新檔 `LineProfilePage.tsx`、`services/preview/`（若預覽後端要吃設定組）與測試 | 段 3、4；daihui-kit 的格式文件 |
| 6 | 交付包帶出產線設定組與站別順序檔（有條件分支時不產生） | composer-refactor-66 | `apps/composer-gui/src/deliveryPackage.ts`、`services/package/assemble-system.mjs`、`services/package/templates/`、`libs/aov-integration/`（順序檔產生）與測試 | 段 2、4 |
| 7 | lot-flow-kit：順序只讀交付包、開單時凍結進批（`lf_lots.station_order`）、`disposition`（passed、concession、scrapped、null）、`source_lot_id`、報廢量與單位、材料欄位 | daihui-kit | `lf_definition.py`、`routes_lf_flow.py`、`lf_flow.py`、`lf_gate.py`、`kit.contract.json`、資料庫遷移、`test_lf_rules.py`、`test_lot_flow.py`（約 42 處加新欄位） | 段 6 的順序檔格式；本設計核定後；kits/ 改動逐項請 user 核准 |

領料與入庫（五個動作中 lot-flow-kit 沒做的兩個）：D249 倉儲邊界完成後另立項，不在上表。

驗證：每段 typecheck 與全部測試；段 2 與 5 加瀏覽器實測並量主要操作區位置（D239）；段 7 由 daihui-kit 依自己的資料庫測試。

