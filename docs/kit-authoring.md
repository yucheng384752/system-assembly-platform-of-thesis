# 添加新 Kit 規範

本文件說明新增一個 Kit 要做什麼、做到什麼程度才算完成。規則有兩種來源：已被自動檢查強制的（發布閘門、現場自檢、單元測試），以及人工審閱的。下面標明每一條屬於哪一種。決策記錄是 D182；Kit 的歷史與基線來源見 `kits/BASELINE.md`。

## 1. 開始之前

- 新 Kit 屬於新功能：開專屬分支（`feature/<name>`），不在 `main` 上開發；在 `docs/decision-log.md` 記下為什麼需要這個 Kit，以及它相對於既有 Kit 的邊界。
- Kit 的識別字是小寫英數字與連字號、以 `-kit` 結尾（例如 `inspection-kit`）。發布閘門只接受這個格式，`kit.schema.json`、契約與 manifest 的 schema 也用同一條規則（D217）。
- 先確認是否真的需要新 Kit：能放進既有 Kit 的功能不要另開。

## 2. 目錄結構

```text
kits/<kit-id>/
  kit.contract.json        契約：提供與需要的能力、入口權限、管理員專用路由
  manifest.json            安裝腳本與安裝順序
  workflow.aov.json        這個 Kit 的作業流程（給畫布與預覽用）
  install.sh / install.ps1
  src/backend/app/...      後端程式（與其他 Kit 合併成同一個 `app` 套件）
  src/frontend/src/...     前端頁面與樣式（有畫面的 Kit）
  tests/                   測試（必備，見第 6 節）
config/registry/<kit-id>.json   能力登錄（Kit 宣告的 API 與資料能力）
config/kits/overlay.json        顯示名稱、業務說明、額外相依
config/kits/pages.json          各 Kit 的頁面（有頁面才需要登記）
manuals/kits/<kit-id>/<版本>/{user,mis,developer}.md   手冊片段
```

後端檔案路徑決定它合併後的位置：`src/backend/app/api/routes_x.py` 會成為 `app.api.routes_x`。兩個 Kit 不可提供同名檔案。

`manifest.json` 的格式見 `schemas/kit-install-manifest.schema.json`（`npm test` 檢查，D217）：`kit`、`displayName`、`requires`、`runtimeEnv`、`scripts.windows`（`.ps1`）、`scripts.linux`（`.sh`）都必填，腳本檔必須存在；沒有 `installOrder`（見第 3 節規則 7）。`runtimeEnv` 只寫大寫的變數名稱，不寫值。

## 3. 契約 `kit.contract.json`

格式見 `schemas/kit-contract.schema.json`（`npm test` 檢查，D217）：不允許未知欄位，`kit`、`provides.api`、`consumes.api`、`consumes.db` 必填（沒有就寫空陣列），入口的 `routes` 與 `defaultRoles` 不可為空。schema 只檢查格式；下表的「強制方式」是另外由現場自檢檢查的一致性。

| 欄位 | 內容 | 強制方式 |
|---|---|---|
| `kit` | 與資料夾同名 | 現場自檢：契約宣告的 Kit 與安裝的 Kit 不符即失敗 |
| `provides.api` / `provides.db` | 提供的 API 能力（含 `method`、`path`）與資料能力名稱 | 現場自檢：別的 Kit 需要的能力必須有人提供 |
| `consumes.api` / `consumes.db` | 需要的能力 | 同上，缺少時錯誤訊息指名需要它的 Kit |
| `entryPoints` | 入口權限：每個入口有 `key`、`label`、`access`（read 或 write）、`defaultRoles`、`routes` | 現場自檢：宣告的路由必須存在；權限目錄必須與契約一致 |
| `adminRoutes` | 刻意只給內建管理員的路由（`method` 與 `path`） | 現場自檢：沒有被任何入口或這個清單涵蓋的路由會讓系統不啟動 |

規則：

1. **每一條對外路由都必須屬於某個入口，或明列在 `adminRoutes`。** 沒有宣告的路由只有內建管理員能呼叫，現場自檢會把它當成錯誤並指名定義它的 Kit，避免作者忘了宣告而不自知。
2. 預設角色要照實寫：入口宣告與端點內的檢查是取交集，兩邊不一致時，較嚴的那邊生效。稽核事件曾因此出現入口開放、端點卻只准管理員的矛盾（D165）。
3. 路徑參數用 `{名稱}`，名稱可以和程式裡不同，比對時不看名稱。
4. 需要的能力若由必要 Kit 提供（例如平台的 `db.tenants.read`），也要在提供者的契約裡列出，否則現場自檢會報缺少相依。
5. 被依賴的 Kit 要放進相依：`config/kits/overlay.json` 的 `extraDependencies` 補契約沒寫出的相依（D163）；組裝與 Composer 目錄都讀這份。
6. **相依要涵蓋程式實際用到的 Kit（D217）。** 程式在檔案開頭匯入別的 Kit 的模組，或資料表的外鍵指向別的 Kit 的資料表，那個 Kit 必須是相依，或已在 Composer 一定會帶入的功能裡（目前是平台基礎、入口權限、通用表單、稽核修正、站點資料連結、檔案上傳驗證、匯入流程這 7 個）。只在缺少時才用到的匯入，要包在 `try` 裡並回報功能未安裝（例如回 501），才算有防護。`node services/package/kit-check.mjs <kit-id>` 會檢查這件事（`npm test` 也會跑），失敗時指名哪個 Kit 用到哪個 Kit 的哪個程式或資料表。不要宣告互相依賴：Composer 的目錄遇到相依循環會拒絕載入；兩個 Kit 互相用到時，讓它們都屬於一定會帶入的功能。
7. 不需要也不能寫安裝順序。系統包是整包安裝：所有 Python 套件合併成一份依賴檔，建映像時一次裝完；所有 Kit 的程式在啟動前合併完成。會讓安裝失敗的是缺少 Kit，不是順序。

### 設定樣板 `settingTemplates`（選填，D259）

Kit 可宣告它接受哪些產線設定（`type`、`scope: line | node`、`schemaRef`）。`schemaRef` 指向這個 Kit 資料夾內 `settings/` 底下的 JSON Schema 檔（Composer 畫面只打包 `kits/<kit>/settings/`；路徑不可含 `.` 或 `..` 片段；契約檔 `kit.contract.json` 本身必須是合法 JSON，壞掉會讓畫面在建置時失敗，由 kit-check 在交付前擋下），描述該種設定的值。`services/package/kit-check.mjs` 在宣告時檢查（`npm test` 也跑）：同一 `type` 不可兩次；`schemaRef` 必須在 Kit 資料夾內（含連結指向的真實位置，資料夾與檔名的大小寫須完全相同）；檔案存在、是可解析的 JSON、能編譯成 JSON Schema。值格式的限制：

1. **用 Ajv 預設的嚴格模式編譯**，宣告時與產線設定組檢查時用同一組選項。因此值格式不能用沒有載入的 `format`（例如 `date-time`）或未知的關鍵字；要限制字串請用 `pattern`。
2. **不可宣告像秘密值的欄位**：欄位名稱斷字後（駝峰、`DBPassword` 這類大寫縮寫、底線、數字，字尾的數字與複數 s 不計）含 password、passwd、pwd、secret、token、credential、dsn，或 api key、private key、access key、connection string 等詞，且後面不是只談它的詞（count、type、level、length、limit、size 等）就被擋；全小寫連寫的名稱（`dbpassword`、`sharedsecret`）以這些字結尾也被擋，`secretary`、`tokencount` 不受影響。以 `connection` 結尾的名稱一律被擋（`dbConnection`、`connectionUrl`，`pipeConnection` 也在內，分不出來；有這個意思請改用 connector、joint 之類）。要放祕密請用 `secret_ref` 外部引用。若欄位不是秘密，改用別的名稱。
3. **不可宣告站別順序的欄位**：`stations`、`station_order`、`sequence`、`steps`、`next`、`route` 等（不分大小寫與分隔符；清單在 `libs/line-profile/rules.mjs`）。順序只讀流程。只抓常見寫法，抓不到不代表沒有順序。
4. 只讀 `properties` 底下宣告的名稱；`enum`、`const`、`default`、`examples` 裡的資料不讀。
5. **適用節點清單**：值裡有一個欄位是「這條規則適用哪幾個節點」時，在值格式的該欄位寫 `"x-nodeList": true`，欄位必須是不重複的字串陣列（`type: array`、`items: { type: string }`、`uniqueItems: true`），名稱不可是站別順序用名。清單是一組，沒有先後意義；每個元素必須是這條產線流程裡存在的節點識別碼，空陣列允許（視為不適用任何節點，要至少一個請在值格式寫 `minItems`）。沒有標記的欄位若列出兩個以上流程節點，會被當成站別順序擋下，訊息會指向這個標記；`enum` 欄位沒有例外：值裡實際列出兩個以上這條產線的節點，一樣被當成順序擋下。已知取捨：選項剛好與兩個以上節點同名的一般 `enum`，值同時選到兩個時會被擋，請改選項用字或加標記；只選到一個、或選項與節點不同名都不受影響。標記的位置也受檢查：同一欄位在 `oneOf`／`anyOf` 各支必須一致，放在 `if`／`then`、`patternProperties`、`additionalProperties`、`prefixItems`、未被引用的 `$defs` 或根的標記會被 `kit-check` 指出無效。
6. **值格式必須在表單畫得出來的範圍內（D264）。** Composer 依值格式畫表單，使用者看到的只有業務語言，所以 `kit-check` 與設定組檢查都用同一份規則（`libs/line-profile/subset.mjs`）檢查，違反會在宣告時被擋，沒有「直接編輯 JSON」的退路：
   - 支援：`type` 為 string、number、integer、boolean（可加 `minimum`、`maximum`、`exclusiveMinimum`、`exclusiveMaximum`、`multipleOf`、`minLength`、`maxLength`、`pattern`、`default`；`default` 只有文字、數字、選項、是非的欄位可以寫，物件與清單不行）；`enum`；`object`（`properties`、`required`，`additionalProperties` 只能省略或寫 `false`）；`array`（`items` 單一格式，加 `minItems`、`maxItems`、`uniqueItems`，元素不可再是陣列）；`x-nodeList`；指向本檔 `$defs` 且不繞回自己的 `$ref`（`$ref` 旁邊只准 `title`、`description`，其他關鍵字寫在被引用的定義裡；沒有被引用的 `$defs` 項目一律被擋）；每一支都有同一個 `const` 判別欄位的 `oneOf`（判別欄位要列在每一支的 `required`，值不重複）；名稱剛好是 `secret_ref` 的字串欄位（不可帶 `pattern`，畫面統一檢查引用格式）。巢狀（物件、清單、oneOf 的各支各算一層）最多 4 層。適用節點清單（`x-nodeList`）的元素必須是字串；`oneOf` 的欄位 `type` 只能省略或寫 `object`。值格式本身必須是有效的 JSON Schema（例如 `minimum` 給數字、`pattern` 能解析），否則在檢查的第一步就被擋。
   - 擋下：遞迴、`allOf`、`anyOf`、`not`、`if`/`then`/`else`、`dependentSchemas`、`dependentRequired`、`patternProperties`、`prefixItems`、`contains`、`propertyNames`、`unevaluated*`、`format`、其他 `additionalProperties`、省略 `type` 或寫成陣列、`const`（判別欄位以外）、物件或清單的 `default`。
   - **每個欄位都要有 `title` 與 `description`**（根、每個 `properties` 底下的欄位、`oneOf` 的每一支；`title` 最多 40 字、`description` 最多 300 字），寫業務語言；畫面直接顯示它們。清單的元素若只是文字或選項，不必另寫。
   - **每個 `enum` 都要有 `x-enumLabels`**：`{ "kg": "公斤", "g": "公克" }`，涵蓋每一個值，也不可有 `enum` 沒有的值。代碼值可以維持穩定，畫面只顯示名稱。這個關鍵字與 `x-nodeList` 一樣不影響驗證結果，由 `registerFormKeywords` 註冊到每個 Ajv。
   - 值格式太複雜時請簡化（拆成兩種樣板、或攤平欄位），不要期待畫面提供原始 JSON 編輯。

## 4. 登錄

1. `config/kits/overlay.json` 的 `add`（新 Kit）：`id`、`version`、`displayName`、`category`、`required`、`businessCapability`、`dependencies`、`subfeatures`。顯示名稱與說明只寫業務語言，不出現程式或資料表名稱。
2. `config/registry/<kit-id>.json`：列出 Kit 的能力，路徑與契約一致（analytical-four 有測試比對兩者）。
3. 若 Kit 有畫面，確認頁面只在登入後呈現，並依 `DESIGN.md`。
4. 重新組裝一個含新 Kit 的系統包，確認能組出（`node services/package/assemble-system.mjs <目錄> --recipe <recipe>`）。

## 5. 後端與畫面的約定

- **資料先於邏輯**：先定資料表與 API，再寫邏輯。資料表由安裝的初始化步驟建立，後端啟動時不建立資料表（缺資料表時現場自檢會失敗並指名宣告它的 Kit）。
- **不靜默失敗**：外部輸入先驗證；失敗要有意義的訊息與適當的狀態碼（輸入錯誤是 4xx，不是 500）。轉型失敗拋出的例外要在端點接住轉成 422（audit-edit 曾漏接，編輯時填入非數字變成 500）。
- **操作要留下紀錄**：會改變資料的操作寫入稽核事件（`write_audit_event_best_effort`）與使用者操作日誌（`report_user_action`，要帶租戶代號，否則租戶查詢看不到）。稽核寫入失敗不可讓原操作失敗。
- **秘密不落地**：連線字串、密碼、token 只經由外部來源引用，不寫進程式、設定、手冊或測試資料。
- **畫面語言**：使用者看到的文字是業務語言；伺服器拒絕時顯示「您的角色沒有這項操作的權限，請洽管理者」這類提示，不顯示 HTTP 碼或內部名稱；成功要有提示。
- **範例資料一律是合成資料**，不放真實製造資料。

## 6. 測試（發布閘門強制）

**每個可選入系統的 Kit 都必須有 `tests/`，且至少一個測試通過。** 發布流程在建好後端映像後，會在映像裡逐個 Kit 執行測試；任何一個 Kit 沒有測試或測試失敗，就不產出安裝包，錯誤訊息指名該 Kit。

寫法：

1. 檔名 `test_*.py`，用 pytest 或 unittest 皆可（閘門以 pytest 執行）。
2. **從 `app.*` 匯入。** 閘門把合併後、實際出貨的後端放在 `PYTHONPATH`，所以測試驗的是出貨的程式，也能使用其他 Kit 的程式（例如需要通用表單的轉型函式）。不要在測試裡把自己 Kit 的 `src/backend` 插進 `sys.path`（舊的測試有，保持相容，新測試不要這樣寫）。
3. **不連資料庫、不連網路。** 用假的資料庫工作階段（`execute` 依序回傳準備好的資料）、FastAPI 的 `TestClient` 加 `dependency_overrides`、或直接呼叫純函式。需要時間、環境變數用 `monkeypatch`。
4. **自給自足。** 需要的資料檔放在 `tests/fixtures/`（可從 `fixtures/` 複製並註明來源）。唯讀的 `config/` 會掛在 `/config`，其他倉庫路徑不可用。
5. **寫業務理由，不只寫行為。** 檔案開頭的說明和測試名稱要讓人看出「為什麼這件事重要」（例如「未知的方案不授予任何權益」），而不是「函式回傳空清單」。規則：測試如果在業務邏輯改變時不會失敗，就是錯的。
6. 每個 Kit 在獨立的程序裡執行（所有 Kit 的後端都叫 `app`），測試之間不要依賴執行順序。
7. 不要用 `skip` 隱藏失敗；跳過的測試會被記入安裝包的測試證明。

建議做變異檢查：故意把被測程式改壞（反向條件、改常數），確認至少有一個測試失敗；改了卻沒有測試失敗的，就是沒保護到。

本機執行（需要含鎖定相依的環境，開發機通常沒有；用發布流程的映像最準）：

```sh
docker run --rm --user 10001:10001 --tmpfs /tmp --env HOME=/tmp --env PYTHONPATH=/system/backend \
  -v "$PWD/kits:/kits:ro" -v "$PWD/config:/config:ro" --entrypoint sh <後端映像> -c \
  'pip install -q --user pytest==9.1.1 && cd /kits/<kit-id> && python -m pytest -q tests'
```

## 7. 現場自檢（自動，Kit 作者要知道它檢查什麼）

系統啟動時，後端的自檢會驗證下列各項，任何一項失敗，所有請求（`/healthz` 除外）都回 503，並指出 Kit 與原因；安裝引擎的 `apply` 會在啟動失敗時把這些原因帶進錯誤訊息：

| 檢查 | 失敗代表 |
|---|---|
| 安裝包完整性 | `backend/`、`kits/` 的檔案與簽章的清單不符（被改過、少了檔案） |
| 契約 | 契約讀不到，或宣告的 Kit 與安裝的不符 |
| 相依 | 某個 Kit 需要的能力沒有被選入的 Kit 提供 |
| 入口權限 | 權限目錄與契約宣告的入口不一致 |
| 路由 | 入口宣告的路由不存在，或存在的路由沒有被入口或 `adminRoutes` 涵蓋 |
| 資料庫 | 連不上、模型宣告的資料表不存在、預設租戶不存在 |

訊息只包含檔案、路由、資料表與能力的名稱，不含任何秘密值。自檢失敗時每 30 秒重新檢查一次，暫時性的資料庫問題恢復後系統自動繼續服務。

## 8. 手冊

手冊片段放在 `manuals/kits/<kit-id>/<版本>/`，分使用者、管理者（`mis`）與開發者三份，各有固定的六個章節與前言欄位（見 `schemas/manual.schema.json`）。內容來自實測：沒有實際操作過的步驟寫「尚未驗證」，不寫成已完成。`sources` 只能指向 `kits/` 或 `services/frontend/` 下的檔案。

## 9. 流程變更紀錄（CHANGELOG.md，測試強制）

每個有 `workflow.aov.json` 的 Kit 都要有 `CHANGELOG.md`，記下流程描述每次修改了哪些節點（`node_name`）、為什麼改、改前改後的畫布。決策記錄是 D190。這份紀錄也是資料：之後會用來學習「哪類修改常一起出現、通常為什麼改」，所以格式固定、原因分類是封閉清單。

規則：

1. **改了 `workflow.aov.json` 就要補一筆。** 指令：`node scripts/kit-changelog.mjs add <kit-id> --cause <分類> --reason "<為什麼改>"`。節點與連線的差異、前後畫布、雜湊都由指令算出，不用手寫。
2. **原因寫「為什麼」，不是「改了什麼」。** 改了什麼已由差異表記錄；原因要讓人（和模型）看出動機，例如「流程畫成平行，但程式實際是依序執行」。
3. **分類只能選下列之一**（`--cause`）：

| 分類 | 何時用 |
|---|---|
| initial | Kit 第一次建立流程描述（只有第 1 筆） |
| new-feature | Kit 多了能力，流程跟著補節點 |
| align-runtime | 流程描述與實際程式行為不符，修正它 |
| wording | 節點名稱改成更精確或更貼近業務的說法 |
| dependency | 調整哪一步必須先完成哪一步 |
| granularity | 節點拆分、合併或移除重複 |
| verification-finding | 在測試機實際操作後發現需要修改 |
| other | 以上都不是；原因要寫清楚。若同類的 other 變多，代表該新增分類（開決議） |

4. **不要手改 `CHANGELOG.md`。** 它由指令產生，文字與機器可讀的 JSON 必須一致；改錯了就修正後執行 `node scripts/kit-changelog.mjs render <kit-id>`。
5. **強制方式：** `npm test` 會逐個 Kit 檢查，缺檔、流程描述與最後一筆結果不同（錯誤訊息會指名未記錄的節點或連線）、紀錄被改過、原因空白或分類不合法，都會失敗。檢查指令：`node scripts/kit-changelog.mjs check`。
6. 沒有歷史的既有流程用 `backfill` 從 git 歷史補寫；每個非初版提交需人工指定分類與原因。

## 10. 完成清單

- [ ] 決議記錄與專屬分支
- [ ] `kit.contract.json`：每條路由有入口或在 `adminRoutes`；提供與需要的能力一致
- [ ] `manifest.json`、`workflow.aov.json`、安裝腳本
- [ ] `config/kits/overlay.json` 與 `config/registry/<kit-id>.json`
- [ ] `node services/package/kit-check.mjs <kit-id>` 通過：格式正確、相依涵蓋程式實際用到的 Kit、已登記在功能目錄（`config/kits/overlay.json`）、有頁面時每一頁都登記在頁面清單（`config/kits/pages.json`）（D223）。「頁面」指 `src/frontend/src/pages/` 直接底下、檔名以 `Page.tsx` 結尾的檔案：這個名稱保留給分頁，被其他頁面引用的元件請用別的名稱（例如 `…Panel.tsx`）或放進子資料夾，否則會被要求登記。`pages` 的鍵是 Kit 的 id，`file` 是相對於 `pages/`、不含副檔名的路徑，大小寫須與檔名完全相同
- [ ] `tests/` 至少一個測試，通過，並做過變異檢查
- [ ] 組出含這個 Kit 的系統包（含發布閘門與測試證明）
- [ ] 在測試機安裝並實際操作，記錄結果
- [ ] 手冊片段（只寫實測過的內容）
- [ ] `CHANGELOG.md`：流程描述每次修改都有一筆（`npm test` 檢查）
- [ ] 沒有秘密值、真實資料；畫面是業務語言

## 11. 資料表結構版本（D213）

以共用的 `Base` 宣告資料表的 Kit，必須附上結構版本檔，否則裝得起來、升不上去。Kit 測試會擋下沒有版本檔的 Kit。

- 位置：`kits/<kit-id>/src/backend/app/schema_migrations/<kit_id 底線寫法>/NNNN_<說明>.py`，Alembic 格式。每個 Kit 是一條分支，第一個檔的 `branch_labels` 是 Kit 的 id，`revision` 是 `<kit_id 底線寫法>_NNNN`；同一個 Kit 的先後用 `down_revision`，參照別的 Kit 的資料表時用 `depends_on`。
- 不要手寫。改了模型之後，以組裝後的後端對一個空的 PostgreSQL 執行 `services/package/schema_revision.py`，它會先跑完既有的版本檔，再把模型多出來的部分寫成各 Kit 的下一個版本檔；讀過後提交。Kit 之間互相參照時，一個 Kit 一次可能得到不只一個檔。
- 只能新增：新資料表、新欄位（可為空，或有 `server_default`）、新索引。改名、刪除、改型別、原生 SQL 都會被拒絕，工具不會寫出這種檔，系統也不會執行。
- 全新安裝以模型建表後直接標記為最新版本；升級才逐版執行。資料庫測試 `services/dbtests/test_schema_versions.py` 保證兩條路得到相同的結構：改了模型卻沒有版本檔，這項測試會失敗。
- 表單自己的資料表（發布時建立的 `form_*`）不屬於這裡，由發布服務管理。
- 發行下一版時，`bundle-images.mjs` 加 `--upgrade-from <上一版已發行的 system-manifest.json>`，新包才能用來升級；映像內跑的 Kit 測試取自執行該指令的 repo，所以要在新版的原始碼上執行。
