---
title: 已定規格總覽（Composer、AoV、Kit）
date: 2026-11-13
status: draft
---

# 已定規格總覽（Composer、AoV、Kit）

本文件是索引，不是新的規格。每一條都指向 `docs/project-spec.md`（下稱 spec）的章節或 `docs/decision-log.md` 的決議編號（D 開頭）；條文有出入時以那兩份為準。整理依據為 2026-11-13 的 `main`（最後提交 0f5a742，決議至 D205）。

收錄原則：

- 只列已決議且目前仍有效的規格。被後續決議取代者只在「演進」欄簡述，不再展開。
- 「待決」與「建議」不列入正文，集中在第 5 節。
- 分類以「規格管的是什麼」為準：Composer 管設定端介面、Recipe、交付與發行；AoV 管流程文件、畫布與流程衍生物；Kit 管能力單位、契約、登錄與個別 Kit。跨三類的共同規範放第 1 節。

## 1. 共同規範

| 項目 | 內容 | 來源 |
|---|---|---|
| 專案定位 | 基線版 Form System Kit Composer 的改良版，成果寫成論文；每項設計須能說明相對基線版的差異與理由 | D01、spec §1 |
| 命名 | 與基線版同概念者沿用舊名，只有新機制才取新名 | D02 |
| 論文 | 基線版未發表、無智財限制；論文以整套系統為成果、基線版為對照組；章節依「科技八股論文自我檢核表」、IEEE 格式；問題範圍不收斂 | D06 至 D09 |
| 去識別化 | 必做項目 M01：只用 mock 或已去識別化資料，未去識別化資料不得進 repo、論文、fixture 或任何外部服務（含 LLM） | D10、decision-log「必做項目」 |
| 技術棧 | Composer 預覽與產出系統前端皆為 React 18 + TypeScript，共用同一套解析與 renderer；Composer GUI 以 React 重寫 | D13、spec §6 |
| 秘密值 | 連線字串、密碼、token 只以外部引用（`secret_ref`、`*_FILE`、環境變數名稱）出現，不寫進設定、Recipe、文件、手冊或指令列 | spec §5、§9、D40、D59、D138 |
| 角色只是提示 | Composer 無身分機制，`allowed_roles` 與 User／MIS／Developer 僅作顯示；授權測試標為「未涵蓋」 | spec §3（WP6） |
| 預覽無副作用 | 預覽與 mock action 不發正式寫入；使用者可編輯文字一律純文字呈現 | spec §6、D92、D118 |
| 確定性優先 | 推導、關聯候選、功能建議、驗證一律由程式規則判斷，不交給 LLM | D19、D61、D65、D76 |
| 不靜默失敗 | 匯入失敗整份拒絕並列出全部原因、不部分覆寫；缺口、未驗證、未提供一律明示 | spec §6、D25、D53、D104、D109 |
| 版本庫 | 提交不加 Claude／Anthropic 署名；作者為 `yucheng384752`；遠端為 GitHub `system-assembly-platform-of-thesis` | D147、D148 |

## 2. Composer

### 2.1 使用者與修改層級

| 項目 | 內容 | 來源 |
|---|---|---|
| 三級使用者 | L1 User、L2 MIS、L3 Developer；角色是操作資格，與修改層級獨立 | spec §3、R01 |
| 三種修改層級 | A GUI、B Technical、C Code（Requires Developer Extension） | spec §3、R02 |
| 可修改項目 metadata | `editable`、`allowed_roles`、`change_level`、`risk`、`impact`、`restart_required`、`migration_required`、`breaking_change`、`rollback_strategy`；風險分 low／medium／high／critical | spec §3、R09 |

### 2.2 導覽與步驟

| 項目 | 內容 | 來源 |
|---|---|---|
| 左側導覽 | 首頁、流程、案例庫、發布準備、資料集、執行記錄、系統設定；未實作頁只做骨架並標「尚未提供」 | D63、D171、D181、`docs/usage-flow-composer-aov-manage.md` §2.1 |
| 「流程」頁五步驟 | 01 流程畫布、02 節點細項、03 功能選配、04 參數設定、05 輸出；每步必填且有驗證，錯誤擋住該步確認 | D170（演進：D14 → D15 → D17 → D30 → D77 → D111 → D170） |
| 視覺 | 主色 #075e54、無陰影、無動畫、文字對比至少 4.6:1、44px 觸控區、禁止 emoji；詳見 `DESIGN.md` | D64 |
| 側欄與版面 | 側欄不顯示專案與場域，可由右緣圖示按鈕收合；畫布寬度不受 100rem 上限限制 | D83 |
| 第二個入口 | 同一 Vite 專案的 `aov-canvas.html` 為獨立 AoV 畫布，不依賴 `App.tsx`（內容規範見 §3.8） | D186 |

### 2.3 功能選配（步驟 03）

| 項目 | 內容 | 來源 |
|---|---|---|
| 推導取代選配 | Kit 由流程節點的 Action 推導，使用者檢視並調整；Kit 仍是 capability 的封裝單位 | D62 |
| 推導來源三種 | Action 所需 capability 的實作者、Action 的必帶 Kit、已選 Kit 的 consumes 所需實作者；多實作者不自動選，列為待決；缺口與未登錄 Kit 列出不略過 | D69、spec §4.3 |
| 必帶規則 | 表格相關 Action 一律帶出通用表格管理與站點資料串聯，不可取消 | D69、D203 |
| 畫面 | 顯示推導的功能與原因，必帶功能鎖定；移除「相依功能」區塊；Registry 未涵蓋者維持手動選配 | D77、D88 |
| 目錄相依補充 | 基線 manifest 未宣告但組裝需要的相依放 `config/kits/overlay.json` 的 `extraDependencies`（upload-validation → generic-forms、generic-forms → audit-edit） | D164、D149(4) |
| 預覽標籤 | 逐畫面計算；後端連線、Recipe 已套用、該 Kit 開放、屬第一批四項同時成立才標「真實預覽」，否則「模擬資料」 | D116 |
| 逐站模擬 | 讀流程表單與驗證規則依序演練填寫；不執行 AoV、不寫資料、不連後端；狀態只存工作階段 | D112 |

### 2.4 Recipe 與設定解析

| 項目 | 內容 | 來源 |
|---|---|---|
| 優先序 | Function default → Kit default → System（Recipe）→ Site → 授權的 Runtime override；物件遞迴合併、純量取高層、陣列整體取代；未知欄位、型別錯誤、越界、禁止覆寫一律拒絕；有效值須能追溯來源層 | spec §5、D56 |
| Recipe 0.3.0 | `selectedSubfeatureOptions` 保存覆寫值；`uiOverrides` 只保存版本；0.2.0 匯入補版本並顯示遷移來源；匯入失敗整份拒絕 | spec §6 |
| 選填引用 | `workflowRef { path, sha256 }`、`siteRef { path, sha256 }`；sha256 為去 BOM 後 UTF-8 位元組 | D29、D60 |
| 生產設定 | `productionSettings` version 1：批號格式（只可用 `{廠區}`、`{產品}`、`{類別}`、`{日期}`、`{流水號}`）、預設格式、產品規格（檢驗表單、數值欄位、上下限、單位）；下限大於上限或綁定欄位不存在整份拒絕；批號只示意不發號 | D111 |
| 匯出範圍 | 只含已選 Kit 的 UI 設定；不含資料列、連線設定、秘密值；取消的 Kit 暫留草稿但不匯出 | spec §6 |

### 2.5 Site Profile

| 項目 | 內容 | 來源 |
|---|---|---|
| 形式 | 匯入式 JSON `composer-site-profile` version 1（`schemas/site-profile.schema.json`）；一個交付包對應一個 Site；不做編輯 GUI | D54 |
| 內容 | `siteId`、`siteVersion`、`displayName`、`domain`、`optionOverrides`、`optionLimits`、`fieldSemantics`、`dataSources`（只含 `sourceRef`／`secretRef`）；分析偏好與站點對應暫不做 | D55 |
| 解析 | Site 設定的選項在 GUI 為「由場域鎖定」；`optionLimits` 套用所有層，超出即報錯不截斷 | D56、D57 |
| 語意 | 別名唯一，歧義回報；不自動換算單位；`confirmed: true` 才生效 | D58 |
| 秘密 | 整份不得出現連線字串、帳密、金鑰、憑證，欄名與值型態雙重檢查 | D59 |
| 工廠不等於場域 | AoV 的工廠層與 Site Profile 是不同概念 | D78 |

### 2.6 真實預覽後端

| 項目 | 內容 | 來源 |
|---|---|---|
| 環境 | Docker + PostgreSQL，Windows 與 Linux 同一組合；後端只綁本機、固定假值、不連外；宿主埠預設 18000（`PREVIEW_API_PORT`）；網路分 `data` 與 `edge` | D105、D106 |
| 身分替身 | 固定假金鑰與 `X-Preview-Role` 標頭，只為測試角色端點，不是驗證機制 | D106、D117 |
| 選配閘門 | 唯一來源為 Composer 的 Recipe；schema 錯誤、未知 Kit、已納入 Kit 間依賴缺漏為 422；預覽無來源或未納入映像的 Kit 回 403 並列在 `unavailable`；`verified: false` 的契約端點一律 403 | D108、D109、D120、D121 |
| 組裝檢查 | 有保護的可選匯入放行並逐項揭露；字串外鍵閉包；`table_registry` 判斷改為「已登記且實體表存在」 | D122、D123 |
| 畫面接線 | 只經同源代理 `/preview-api/` 探測 `/healthz`；Recipe 變更防抖 400 毫秒推送；第一批真實畫面為通用表單、上傳驗證、追溯查詢 | D116 至 D119 |
| 測試 | 預覽 Node 測試納入 `npm test`；Python 靜態測試獨立指令 | D115 |

### 2.7 手冊組裝

| 項目 | 內容 | 來源 |
|---|---|---|
| 組裝器 | 純函式；只含已啟用 Kit 與子功能、依相依排序；「可設定項目」取自選項定義；缺片段、版本不符、缺章節時列出 Kit、角色與路徑並阻擋正式發佈 | D51、spec §11 |
| 狀態 | 正式發佈只接受 `reviewed`；設定交付包接受 `draft` 並在首頁標示草稿 | D50 |
| 缺手冊 | 不阻擋設定交付包，列於 `notProvided`；齊全時加入 `docs/manual-{user,mis,developer}.md` | D34、D52 |

手冊片段本身的契約屬 Kit，見 §4.6。

### 2.8 輸出：設定交付包

| 項目 | 內容 | 來源 |
|---|---|---|
| 名稱與定位 | Composer 輸出的 zip 稱「設定交付包」，是設定不是可安裝系統；交給發行端建置系統包 | D21、D150(3) |
| 檔名與格式 | `<Recipe name>-delivery-<manifest sha256 前 12 碼>.zip`；自寫 store 格式 zip、固定順序與時間戳，相同設定產出相同位元組；不支援整包匯入 | D31、D36 |
| 內容 | `package-manifest.json`、`README.md`、`config/system.recipe.json`、`aov/workflow.aov.json`、`validation/report.json`；有則加 `config/site/site.profile.json`、`docs/manual-*.md`、`aov/kit-workflows.{json,md}`、`aov/project-details.json`、`aov/form-library.json`；未提供者列 `notProvided`，不建空目錄、不附安裝腳本 | D32、D52、D60、D100、D173 |
| manifest | 沿用基線名稱；不記產生時間，記各產物 role、sha256、bytes；`installable` 固定 false；檔案上限 12 | D33、D52、D100、D150、D173 |
| 驗證報告 | 靜態檢查（schema、`workflowRef`／`siteRef` 相符、敏感鍵名掃描）；測試環境演練與現場驗證標「未執行」；任一靜態檢查未過即不產生 | D35 |
| 輸出頁 | 主要按鈕為「下載設定交付包」；個別檔案下載與載入收在「進階」；「檔案內容」欄說明包含與不包含項目 | D86、D114、D173 |

### 2.9 發行端：系統包、安裝、授權

| 項目 | 內容 | 來源 |
|---|---|---|
| 流程 | Composer 設定交付包 → `assemble-system.mjs` 組裝 → `bundle-frontend.mjs` → `merge-delivery.mjs`（Recipe 必須相同）→ `bundle-images.mjs` 離線映像 → 發布前測試閘門 → 打包並以離線根金鑰簽章；客戶現場只收一個簽章後的 tar.gz | D124、D139、D144、D149、D150、D182 |
| 部署 | Ubuntu 22.04，Docker Compose（自帶 `docker.io` 與 `docker-compose-v2`），後端、PostgreSQL 16、反向代理、guard 以容器執行；映像以 `docker save` 打進安裝包並記 digest | D126、D133、D139、D144 |
| 前端 | 基線共用檔放 `services/frontend/base/`，`App.tsx` 依所選 Kit 產生；登入頁與 JWT 放 `sessionStorage`；分頁不依角色隱藏，權限由後端決定 | D149 |
| 安裝引擎 | 子命令 `detect`、`verify`、`plan`、`apply`、`status`、`cancel`、`rollback`；秘密值只走標準輸入或 0600 檔；特權步驟用 sudo，不加 docker 群組；解壓固定檔案權限；還原後可封存重跑 | D126、D138、D141、D146、D166、`docs/install-engine-contract.md` |
| 簽章與金鑰 | RSA-PSS-SHA256；兩層金鑰：根金鑰離線只簽安裝包與子金鑰憑證，工程師 USB 帶加密子金鑰（限客戶與有效期，預設 24 小時）於客機記憶體簽出授權；授權帶 `issuerCertificate` | D37、D130、D138 |
| 機器綁定 | 系統 UUID、主機板序號、磁碟序號、網卡 MAC 符合 2 項以上；執行中由獨立 guard 容器定期重算，後端比對；不符先警告、寬限 24 小時、再於封鎖生效時段（預設平日 09:00 至 15:00）停止服務；被擋期間保留授權狀態頁 | D129、D136、D137、D142、D143 |
| 信任起點 | `install.sh` 與根公鑰的 sha256 由手冊提供，工程師以客機 `sha256sum` 手動核對；精靈另要求根公鑰 keyId 前 8 碼 | D131、D137、D140 |
| manifest 與授權綁定 | 單一 `system-manifest.json`；簽章簽 tar.gz；授權綁確切 manifest 雜湊，升級重簽；啟動核對已安裝 manifest 雜湊 | D132 |
| 兩層自檢 | 發布前在正式映像內逐 Kit 跑測試，通過才產出；現場只驗環境與一致性（完整性、契約、相依、入口、路由、資料庫），失敗回 503 並指名 Kit | D182 |
| 通訊 | 資料庫與後端同機只監聽 127.0.0.1、不啟用資料庫 TLS；他機必須 TLS 且 `sslmode=verify-full`；後端只經反向代理；預設只供內網 | D45、D46 |
| 威脅模型 | 可防一般使用者改設定、搬機；無法防本機管理員改程式或複製整機；USB 被調包不列入；根金鑰輪替需到場 | D44、D130、D131 |
| 不得宣稱 | 沒有 TLS、沒有機器 API key、沒有升級遷移；分頁不依角色隱藏；品牌機指紋穩定性未驗證 | spec §12 |

## 3. AoV

### 3.1 定義與範圍

| 項目 | 內容 | 來源 |
|---|---|---|
| 定義 | 描述工作流的架構，由節點與有向連線構成；縮寫全名未知，不自行編造 | decision-log 名詞對照 |
| 兩種文件 | 基線版 AoV 分 Workflow（業務視圖，本專案主體）與 Dataflow（技術視圖，即 §4 四層）；不混用 | D18 |
| 只做設定期 | 在 Composer 內以 Workflow 組織表單、關聯與功能推導；執行期派工列為未來工作 | D16 |
| 設定入口 | AoV 必填且排最前，是整個 Composer 流程的入口 | D17 |
| 不執行 | AoV 定義架構，不執行 API、Function、條件或迴圈；畫布可宣告條件（D249）但不執行；無條件的多條出線視為平行 | D18、D70 |

### 3.2 文件格式（`composer-aov-list` version 5）

| 項目 | 內容 | 來源 |
|---|---|---|
| 頂層 | `factories[]`（`id`、`name`、`logicGraphIds[]`）、`graphs[]`（`nodes[]`、`edges[]`）、`layout`、`forms`、`relations` | D70、D78 |
| 工廠 | 只是容器，無節點與連線，用清單管理；最多 20 個工廠、每工廠 20 個生產邏輯、整份 100 張圖 | D78 |
| 生產邏輯 | 工廠底下最上層的一張圖，算第 1 層；子流程最多 3 層，第 3 層不可再有子流程；graphs 為一棵樹不可共用；每圖最多 100 節點 | D71、D79 |
| 節點 | `id`、`name`、`when`、`owner`、`kind`（`start`／`end`／`node`）、`actionId`（可空）、`params`、`formId`（可空）、`childGraphId`（可空）、選填 `durationMin` | D70、D80、D174 |
| 開始與結束 | 每張圖恰一個開始與一個結束，不可刪除、改名、掛動作或表單；開始無入線、結束無出線；每個一般節點須在開始到結束的路徑上，每圖至少一個一般節點 | D80 |
| 連線 | 只表示先後；無文字、無條件、不得成環、自連、重複或跨 graph；選填 `transferMin` | D70、D174 |
| 預設不連線 | 新增節點不自動接線，刪除也不自動橋接 | D84 |
| 驗證兩類 | 結構錯誤（重複 id、斷裂引用、超層、成環、共用子圖、表單歸屬、未知參數、跨工廠關聯）拒絕匯入並保留原流程；完成度錯誤（未命名、必填參數缺值、越界、needs 未滿足、表單未指派、節點不在路徑上）畫面顯示並擋下匯出 | D73、D80、D81、spec §4.4 |
| 舊版升級 | `importWorkflow` 讀 version 1 至 5 一律回傳 5；v1 至 v3 先展開為圖再升級；v4 放入「預設工廠」並補開始結束；有損轉換逐項提示 | D75、D82 |
| 上限 | 表單最多 50 張；單檔 2 MB／100 欄／10000 筆；一次最多 10 檔、合計 20 MB | D25、D71 |

### 3.3 畫布規則

| 項目 | 內容 | 來源 |
|---|---|---|
| 套件與版面 | `@xyflow/react`（React Flow）；左工具箱、中畫布、右節點細項；細項只在選取節點時出現 | D74、D83 |
| 節點外觀 | 一律圓形、直徑 64px、只顯示名稱（最多兩行）；細項在右側 | D74、D83 |
| 連線外觀 | 單段直線、可右上右下斜線、不用曲線；實心箭頭確實接到連接點；連接點 12px 圓點加 44px 透明觸控環 | D84、D110 |
| 拖曳與點擊 | 移動 4px 以內是點擊，超過是拖曳；拖曳不選取、不打開細項 | D87 |
| 重新接線 | 保留連線 id；自連、違反開始結束約束、成環一律整筆拒絕並保留原線 | D110 |
| 子流程 | 建立後直接進入其畫布，以層級列「工廠 > 生產邏輯 > 子流程」返回；每圖獨立保留位置 | D79、D110 |
| 工具箱 | 先列類別（由動作 `category` 決定）預設收合，點開才列工具；加入為名稱右側圖示按鈕；業務節點歸「一般」；依案例庫現況停用已淘汰或已合併的動作並標示原因 | D85、D181 |
| 新增節點位置 | 開始與結束下方一列，每列六個 | D84 |
| 功能建議 | 有已確認關聯而缺「查詢追溯」節點時，右下角靜態提示加按鈕；不自動套用、不用 toast | D76 |
| 匯入 | 層級列旁按鈕，展開後顯示檔案選擇與進階貼上；`importAny` 辨識流程規格、Kit 流程檔、專案檔三種格式 | D83、D187 |
| 範例 | 「載入範例」新增固定 id 的「配料混合產線」範例工廠，不覆蓋既有資料；輸入框提示文字可關閉 | D99、`docs/example-scenario.md` |

### 3.4 表單與關聯（流程內）

| 項目 | 內容 | 來源 |
|---|---|---|
| 表單歸屬 | 節點最多一張標準表單；每張表單恰屬一個節點 | D23、D72 |
| 表單定義 | 只含欄位定義（`id`、`name`、`type`、`required`、`isKey`、`validation`），不含資料列；上傳建立時名稱預設為檔名並提醒去識別化 | D27、D72 |
| 欄位驗證 | 整數與小數 `minimum`／`maximum`；文字 `maxLength`／`allowedValues`；日期 `minimumDate`／`maximumDate`（ISO 8601 `YYYY-MM-DD`）；是／否無規則；最小不得大於最大 | D72 |
| 欄位設定版面 | 比照 CSV 的表格（欄位為列、設定項為行）；可展開全螢幕對話框 | D87、D88 |
| 關聯種類 | 首期只有「共用識別欄位」；候選規則確定性（去空白名稱相同、型別相同、至少一端 isKey）；一律需使用者確認，未確認不輸出 | D19 |
| 關聯限制 | 不記基數；同一對表單最多一條、不得自連、整體不成環、單一欄位對；只允許同一工廠內 | D22、D81 |
| 未成候選原因 | 只對識別欄位列兩種原因（名稱同型別異、名稱相近不相同）；只提示不生效，最多 10 項 | D61 |
| 可追溯性 | 任一表單紀錄可回答在哪個節點填寫、由哪個職務負責、經哪些已確認關聯連到前後紀錄 | spec §4.2、A23 |
| 執行期缺口 | 基線追溯查詢只比對 `lot_no`、不讀 `keyMappings`，非批號共用欄位在執行期不生效 | D24 |

### 3.5 動作目錄（`config/actions.json`）

| 項目 | 內容 | 來源 |
|---|---|---|
| ActionType | `id`、`name`、`description`、`category`、`requires`（capability）、`requiresKits`（附原因）、`parameters`（number／text／boolean，`required`、`default`、`minimum`、`maximum`）、`needs`（`form`、`relation`） | D66、D69、D73、D85 |
| 分類 | 依業務動作分類，類別是資料，新增動作不改程式 | D66、D85 |
| 上架條件 | 只轉「原始碼可驗證」的 Kit 能力；`requires` 只引用 `verified: true` 的實作；只有 `kind: api` 且已驗證的能力才新增動作，`db`／`model` 類不上架 | D89、D94、D203 |
| 參數 | 只宣告原始碼可查證者；新動作不填 `default`、不加 mock；首批 `allowDuplicate`、`flowCode` | D73、D92 |
| 寫入類動作 | 修正紀錄、權限設定等只作需求描述，Composer 內不執行 | D92 |
| 現況 | 55 個動作（含 analytical-four 13 個「分析」類、D203 新增 25 個）；schema 上限 100 | D199、D203 |
| 推導驗收 | 「不新增缺口」：新動作只可帶出既有的 `db.tenants.read` 缺口 | D94、D203 |
| 命名 | `import-records` 顯示「匯入資料列」；另有 `import-job-track`「匯入工作追蹤」 | D91 |

### 3.6 節點細項、表單庫與專案檔（aov-core 整合）

| 項目 | 內容 | 來源 |
|---|---|---|
| 三代合併路線 | 整合包另立 `composer-aov-bundle`（單一 JSON、10 MB 上限）；C 的 core 以固定快照複製為 `libs/aov-core/`（`sync-aov-core.mjs`、`VERSION.json`）；整合層 `libs/aov-integration` 不得值層級依賴 apps | D96、D101、D102、D103 |
| 轉換規則 | date 轉 datetime 不補時間；decimal 預設 number，有單位且用於數量才 quantity；單位須指定或標「無單位」；未知格式拒絕 | D97 |
| 混合執行 | 設計、驗證、編譯、模擬由 `libs/aov-core` 負責；工單、庫存、品檢、交易由 Python 工廠端負責；界線為內容定址、不可變的「可執行計畫」JSON；工廠不重新解讀 AoV | D134、第二個 D136、`docs/executable-plan-contract.md` |
| 可執行計畫 | 子 AoV 編譯期展開；系統邏輯 AoV 只顯示並標「待開發」；guard 只在工廠端求值；生產參數放計畫外、只增不改、工單開工時鎖定版本 | 第二個 D136 |
| 專案細項檔 | `composer-project-details` version 1，以畫布節點 id 為索引；物料型別 `lot.<識別碼>`（量綱加單位）；物料流類別：領料（來源）、填單（量測，物料穿過、表單為紀錄輸出）、入庫或出庫（終點，方向三選一，不預設） | D170、D172 |
| 轉換 | 只轉生產邏輯最上層，略過開始結束；未設定節點、順序不合、型別不合一律以業務語言指出不猜；專案檔只收所轉出生產邏輯用到的物料型別與表單 | D170、D191 |
| 表單庫 | `composer-form-library` version 1 與 `composer-form-requirement` version 1；流程只依賴「需要哪些欄位」（鍵、型別、單位、必要選項）；滿足判準：加欄位、改標籤、調必填、加選項仍滿足，刪欄位、改型別或單位、拿掉用到的選項不滿足；欄位鍵為英文識別碼、標籤另存；客戶 CSV 只轉草稿不留資料值 | D169、D172 |
| 發布準備 | 選一個生產邏輯、填名稱、英文識別碼、版本，產生計畫檔與表單檔包（`composer-form-bundle` version 1）；全程離線；領料、入庫、出庫節點標不可執行；表單隨系統包帶出（組裝器 `--forms`） | D171 |
| 納入交付包 | 細項與表單庫有內容時各成一檔放交付包，完整性由 manifest sha256 保證，不改 Recipe | D173 |
| 反向匯入 | `projectToCanvas` 由節點類別、物料型別、連線還原畫布與細項；專案檔沒有的 `when`、`owner`、`actionId`、`params` 不補並提示；反推不出類別整份拒絕 | D188 |
| 入庫單 | 入庫單是入庫前的獨立「填單」步驟（終點不能掛表單） | D171、D172 |

### 3.7 甘特圖

| 項目 | 內容 | 來源 |
|---|---|---|
| 範圍 | 只做基本「流程轉甘特圖」估算，不做資源排程、不引入 `ortools` | D135 |
| 契約 | 節點 `durationMin`、連線 `transferMin`（0 至 525600；未填即不存在，不補 0），不升版 | D174 |
| 規則 | 直接讀畫布單一流程；多出線預設平行，可指定只走一條；有效路徑上節點缺工時不產圖並可跳到節點；未填移轉時間以 0 計並標明；只輸出 SVG 不進交付包；移轉時間畫藍色斜線區段並附圖例 | D174 |

### 3.8 獨立畫布與 Kit 範例庫

| 項目 | 內容 | 來源 |
|---|---|---|
| 範例庫 | 隨產品提供的唯讀參考流程，由各 Kit 的 `workflow.aov.json` 即時轉換，不另存副本；只顯示 Kit 自標狀態，不宣稱已驗證；與案例庫區別 | D185、D187 |
| 轉換規則 | 一份 Kit 流程為一個工廠加一個生產邏輯；動作依 `requires` 與 `capabilityIds` 交集最大者對應，平手取目錄順序，無交集為業務節點；無前置接開始、無後續接結束；分層排版；列出無法對應的步驟 | D187 |
| 獨立畫布 | `aov-canvas.html`，`npm run aov-canvas`、`aov-canvas.cmd`；含畫布、匯入下載、範例庫、節點細項、專案檔下載；不含 Recipe、選配、站點、輸出、案例庫、預覽後端；狀態只在頁面內 | D186 |
| 專案檔下載 | `convertCanvas` 失敗逐條列原因不下載半成品；驗收以往返測試為準 | D188 |

### 3.9 案例庫（AoV 管理系統）

| 項目 | 內容 | 來源 |
|---|---|---|
| 用語 | 「案例」是一條已驗證可執行流程的歷次版本與修改原因；node 為最小單位；「組合」是至少兩個直接相連的 node；目的是證明長久使用性與彈性，不做相對基線版的改良說明 | D175 |
| 儲存 | 本機 SQLite 經 `node:sqlite`，不新增依賴；需 Node >= 22.13 | D176 |
| 版本只增不改 | `flow_version` 以觸發器拒絕 UPDATE／DELETE；內容為整合包 JSON 自描述 `format` 加 `version`；存版本門檻為伺服器自跑的驗證加報告；作者與原因自填；`schema_meta` 與按序 migration | D177、D180 |
| 生命週期 | 淘汰、重新啟用、合併皆為只增不改事件（`node_lifecycle`、`node_alias`、`combo_lifecycle`）；node_id 不做外鍵；合併須指定保留方並寫差異；舊 id 以別名解析只在新編輯時生效 | D178 |
| 服務 | `services/case-store/`，只綁 127.0.0.1、預設埠 18788（`CASE_STORE_PORT`）、拒絕外來 Host 與 Origin、請求上限 12 MB；備份為邏輯 JSON `composer-case-store-backup` v1，只能匯入空庫；`GET /lifecycle` 回全部現況 | D180、D181 |
| 畫面 | 導覽項「案例庫」：版本時間軸、保存新版本（只能選整合包檔，因畫布尚不能產整合包）、下載、淘汰、重新啟用、合併；服務連不上顯示啟動說明不降級 | D181 |
| 後續已決 | 每版本記變更原因分類與節點差異，沿用 `libs/kit-changelog` 的類別與 `NodeChange` 形狀（實作另開分支）；分離為獨立專案暫停 | D192、D193 |

### 3.10 小模型與論文案例

| 項目 | 內容 | 來源 |
|---|---|---|
| 小模型任務 | 動作與型別候選建議；規則負責硬性違規，模型只補語意候選與警示 | D194 |
| 訓練資料 | 須「認證為可用」（Claude 驗證加 user 覆核）；記來源 commit、雜湊、審查者；變異資料標明且不算認證 | D195 |
| 路線 | 先傳統基線再小型 encoder；允許拒答；評估分規則、模型、規則加模型三組 | D196 |
| 依賴與環境 | torch、transformers、scikit-learn；模型開發機構非中國來源並固定 revision；本機 RTX 5070 Ti | D197 |
| 現況 | 小模型內容改列未來可改善項目，分支暫停實作但已合併進 `main`（為讓 55 個動作先進 main） | D204、D205 |
| 論文案例 | 以 analytical-four-kit 做「使用 AoV 前後」結構比較；使用前為原專案流程轉 AoV（須標示來源），使用後為 Kit 的 `workflow.aov.json`（22 節點、23 連線）；速度比較暫緩 | D198、D200、D205 |
| 量測工具 | `tools/measure_kit.py` 獨立腳本，量系統回應時間不含人為操作；p95 樣本少於 20 標不可靠 | D201 |

## 4. Kit

### 4.1 階層與能力

| 項目 | 內容 | 來源 |
|---|---|---|
| 四層 | System → Kit → mService → Function；Kit 可單獨選取執行（有明確入口與相依，不代表零依賴）；mService 是邏輯集合不是網路微服務 | spec §4、R07 |
| 兩層能力 | Kit 層 capability（對外完整功能，經 `provides`／`consumes` 公開）；Function 層 primitive（原子能力，僅限同 Kit 內 mService 引用） | D04 |
| 完整性檢查 | Kit 宣告的每個 capability 所需 primitive 均有 Function 提供且 I/O 可依 mService 順序串接；缺少即組裝失敗並指出缺口（基線版只檢查 consumes 有無 provider） | D05、A18、A19 |
| 精簡描述 | Function 只暴露 `function_id`、`input_ref`、`output_ref`、`primitive`；參數完整規格留在 Function definition | spec §4.1 |

### 4.2 基線副本

| 項目 | 內容 | 來源 |
|---|---|---|
| `kits/` | 基線版 Kit 原樣副本（基線 commit `c4b2b7b`），來源與補檔記錄於 `kits/BASELINE.md`；目前不在 typecheck 範圍；基線版原目錄唯讀 | CLAUDE.md、D90 |
| 已廢除 | `tenant-auth-kit` 由 `entry-permission-kit` 取代 | D03 |
| 排除 | `station-admin-kit` 無正式來源（`routes_stations.py` 基線全域不存在），不上架、不進系統包 | D89、D125、D163 |
| 補檔 | 從基線 `dist/generated-system/backend/app` 逐檔原樣複製：upload-validation、import-pipeline 後端；platform-core 共用基底 15 檔、`tenant_user.py`、`tenant_api_key.py`；station-data-link 的 P1/P2/P3 轉接器 | D90、D104、D125 |
| 核准修改 | 基線副本原則上不改；已核准的例外：`license.py`、`DATABASE_URL` 讀檔、D152 與 D168 的介面與型別修正、`db.tenants.read` 改由 platform-core 契約提供、`adminRoutes` 宣告 | D41、D138、D152、D168、D182 |

### 4.3 Kit Registry（`config/registry/<kit-id>.json`）

| 項目 | 內容 | 來源 |
|---|---|---|
| 結構 | capability → mService → Function 三層；每個 capability 記 `declared`、`implementedBy`、`verified`，差異附 note，不悄悄修正 | D67 |
| 差異處理 | 契約宣告但原始碼找不到者 `declared: true, verified: false`；原始碼有而契約未宣告者 `declared: false, verified: true`；只差前綴或尾斜線者記 verified 並註明組裝前綴 | D94 |
| 契約未完整的 Kit | 不參與推導，推導結果列出被略過的 Kit | D68 |
| schema | capability `method` 含 `PATCH`；id 格式 `^[a-z0-9._-]+$` | D93 |
| `checkRegistry` | 引用斷裂、每個 mService 的 Function 能否串接；結果分 error、gap、note | spec §4.3 |
| 現況 | 已登錄 Kit 含 generic-forms、station-data-link、query-traceability、platform-core、upload-validation、import-pipeline、analytics、audit-edit、mod-subscription、logs-ops、factory-core、entry-permission、analytical-four | D68、D89、D153、D154 |

### 4.4 Kit 契約（`kit.contract.json`）與入口權限

| 項目 | 內容 | 來源 |
|---|---|---|
| 欄位 | `kit`、`provides.api`／`provides.db`、`consumes.api`／`consumes.db`、`entryPoints`（`key`、`label`、`access`、`defaultRoles`、`routes[]{capability, method, path}`）、`adminRoutes` | D127、D128、D182、`docs/kit-authoring.md` §3 |
| 路由全涵蓋 | 每條對外路由必屬某入口或列在 `adminRoutes`；現場自檢與 AST 覆蓋測試強制 | D128、D182 |
| 角色原則 | 讀取給 admin、manager、operator、audit；現場作業加 operator；改設計與資料給 admin、manager；刪資料列、平台設定、訂閱同步僅 admin；稽核事件查詢僅 admin | D128、D165 |
| 通用代理 | `POST /api/kit/call/{capability}` 為入口 `platform.kit_call`，預設僅 admin、manager | D128 |
| webhook | `POST /api/mod/subscriptions/webhook` 為公開例外，選入時 `MOD_WEBHOOK_SECRET` 必須存在 | D128 |
| 相依補充 | 契約沒寫的相依放 `config/kits/overlay.json` 的 `extraDependencies` | D164 |

### 4.5 新增 Kit 規範（`docs/kit-authoring.md`）

| 項目 | 內容 | 來源 |
|---|---|---|
| 識別字 | 小寫英數字與連字號、以 `-kit` 結尾；發布閘門強制 | kit-authoring §1 |
| 目錄 | `kit.contract.json`、`manifest.json`、`workflow.aov.json`、安裝腳本、`src/backend/app/...`、`src/frontend/src/...`、`tests/`；另有 registry、overlay、手冊片段 | kit-authoring §2 |
| 測試閘門 | 每個可選 Kit 必有 `tests/` 且至少一個測試通過；從 `app.*` 匯入；不連資料庫與網路；寫業務理由；不用 skip | D182、kit-authoring §6 |
| 後端約定 | 資料先於邏輯；輸入錯誤 4xx 不 500；改資料的操作寫稽核與操作日誌（帶租戶代號）；畫面業務語言；範例資料一律合成 | kit-authoring §5、D152、D168 |
| 現場自檢 | 安裝包完整性、契約、相依、入口權限、路由、資料庫；失敗回 503 並指名 Kit，每 30 秒重檢 | D182、kit-authoring §7 |
| 完成清單 | 決議與分支、契約、manifest 與流程與安裝腳本、overlay 與 registry、測試與變異檢查、組出系統包、測試機實測、手冊、CHANGELOG、無秘密與真實資料 | kit-authoring §10 |

### 4.6 Kit 流程描述與變更紀錄

| 項目 | 內容 | 來源 |
|---|---|---|
| `workflow.aov.json` | 格式 `composer-kit-workflow` v1（`schemas/kit-workflow.schema.json`）；只描述步驟與明確有向邊，不代表執行；選配後彙整為流程總表進交付包（role `kit-workflow`） | D100 |
| 連線原則 | 只畫來源明確要求的前置；失敗說明只寫來源可見的狀態碼；status 為 draft 不代表執行驗證 | D153 |
| 階段節點 | 同一次背景執行內的階段不掛能力（無對應動作的業務節點），須有入邊 | D199 |
| 涵蓋測試 | 所有 Kit 流程中的 API 能力必有動作涵蓋；只用內部函式的步驟不得被對應 | D203 |
| `CHANGELOG.md` | 每個有流程描述的 Kit 必有；由 `scripts/kit-changelog.mjs` 產生，不手改；每筆含被改節點、動作、差異、封閉分類（initial、new-feature、align-runtime、wording、dependency、granularity、verification-finding、other）、原因、前後 Mermaid 畫布；`npm test` 要求重播所有紀錄得到目前流程 | D190、kit-authoring §9 |
| 手冊片段 | `manuals/kits/<kit-id>/<kit-version>/{user,mis,developer}.md`；frontmatter `kitId`、`kitVersion`、`role`、`status`、`sources`（只可指向 `kits/` 或 `services/frontend/`）；六節：用途、前置條件、可設定項目、操作步驟、輸入輸出、常見錯誤與復原；只寫實測或原始碼可查者，查不到寫「尚未提供」；契約與原始碼不一致時以原始碼為準並分列契約宣告 | D48、D49、D53、D167 |

### 4.7 個別 Kit 的決議

| Kit | 內容 | 來源 |
|---|---|---|
| entry-permission-kit | 取代 tenant-auth-kit；單租戶多使用者；角色為資料表可設定，內建 admin、audit（唯讀）、manager、operator；入口目錄由各 Kit `entryPoints` 宣告並組裝為 `permissions/entry_points.json`；共用認證與入口授權中介層設定 `request.state`，`X-Admin-API-Key` 保留機器對機器；依賴 PyJWT、bcrypt；JWT 金鑰少於 32 字元啟動失敗；SSO、MFA 不做；未選此 Kit 須明確選替代，不得匿名全權 | D03、D127、D128、`docs/entry-permission-design.md` |
| analytical-four-kit | A／B／C 三層對應子功能 `layer-a/b/c`（B、C 需 A；客訴模式 C 需 B）；引擎自 Analytical-Four f49cfd3 複製（`SOURCE.md`）；LLM 位址為設定、金鑰只以環境變數名稱引用；分析背景執行、同時一次；只附合成示範資料；預覽排除；回饋與案例庫版本（只追加、編號版本、回復為發布新版本）；欄位對照與資料檢查；範本下載；格式檢查器；上傳與驗證報告（單檔 100 MB）；本機 LLM 轉接層放 `tools/` 不進系統包；系統前端四區塊涵蓋全部路由；驗證報告依介面語言顯示；依賴安裝用 `--extra-index-url` 取 PyTorch CPU | D154 至 D162、D183、D184、D202、`docs/analytical-four-kit.md` |
| factory-core-kit | 工廠端（工單、庫存、品檢、交易）；registry 15 項能力；表單檔包經 `POST /api/factory/forms` 登錄，啟動時冪等登錄系統包內表單 | D134、D153、D171 |
| generic-forms-kit | 必須搭配 audit-edit-kit；欄位型別轉型失敗整列列為錯誤；上傳頁改為匯入通用表格已定義欄位（先預覽、確認才寫入） | D149、D152、D164 |
| platform-core-kit | 提供 `db.*` 與 `db.tenants.read`；`license.py` 驗授權 3.0、核對 manifest 雜湊、讀 guard 結果；公鑰為佔位值時拒絕啟動 | D41、D67、D142、D182 |
| audit-edit-kit | 只有編輯有稽核；`audit.events_read` 僅 admin；編輯非數字回 422 | D152、D165、D182 |
| mod-subscription-kit | 契約 `subscriptions.manage` 找不到實作，實際為 `/api/mod` 下四個端點，依 D94 分列 | D94 |
| query-traceability-kit | 契約 `query.records.search` 無實作；直接 import generic-forms 的 `Station`、`StationLink`，記為未宣告相依 | D53、D67 |

### 4.8 系統包內的 Kit 驗證

| 項目 | 內容 | 來源 |
|---|---|---|
| 獨立執行性 | 必要功能加任一選配功能逐組組裝、簽章、在 Ubuntu VM 安裝並操作；9 個選配中 8 個通過 | D163 |
| 最小可獨立集合 | platform-core、generic-forms、audit-edit、station-data-link、upload-validation、import-pipeline（6 個） | D125 |
| 不進系統包 | tenant-auth、station-admin、entry-permission 無後端（D124 時）；analytical-four 排除於預覽但進系統包 | D124、D154 |

## 5. 仍待決或只有建議的項目

| 主題 | 現況 | 來源 |
|---|---|---|
| HTTPS 憑證來源 | 內網前提下四方案（維持 HTTP、每台自簽、內部 CA、公開 CA）待現場資訊 | D46、decision-log「HTTPS 憑證來源」 |
| LLM 在 Composer 的角色 | 討論中；初步原則為 LLM 只做判斷類工作並經規則驗證；納入哪些角色與模型選型未決 | decision-log「討論中」、D204 |
| DB Migration | spec §7 為建議流程；目標 DB、工具、格式（Alembic 或 up/down.sql）未決；確認前不產可執行 SQL | spec §7、§15 |
| analytics-kit／§10 | spec §10 為原始建議，與 Analytical-Four 實際內容（MSPC、RAG、LLM）不一致，待改寫；`analytical-four-kit` 已另行決議 | decision-log「規格與目錄」、D154 |
| Runtime override | 可修改清單、期限、授權待可執行組裝時設計 | D57、spec §15 |
| 執行期驅動 | 不在範圍 | D16 |
| primitive 正式名稱、mService 與 Function 版本規則 | 待確認 | spec §4.1、§4.3 |
| 名詞對照 | System configuration 與 Recipe、Site Profile 與 StationSchema、System Package 的對應只有建議 | decision-log「名詞對照」 |
| 案例庫版本分類與節點差異 | 已決方向（D192），實作未開工 | D192 |
| 從畫布直接存案例庫 | 整合包產生（M06 至 M10）未做 | D181 |
| 可執行計畫未決項 | 警報是否使節點 `held`、重送間隔位置、核准流程測試結果 | 第二個 D136 |
| 安裝引擎 | 映像來源已決（D139）；脫離終端機、狀態檔權限、精靈依賴等第 8 節項目在實作中逐項決定 | D126 |

## 6. 整理時發現的文件問題

這些是索引整理時看到的事實，尚未修正，待決定處理方式：

1. `docs/decision-log.md` 的 D136 出現兩次：2026-10-25「guard 容器」與 2026-10-25「可執行計畫取捨」。本文件以「第二個 D136」指後者。
2. 決議編號跳過 D151（D150 之後直接是 D152）。
3. D183 至 D193 的表格列只有三欄（缺「原因」與「寫入位置」），與其他列的五欄不一致。
4. 「2026-10-20：AoV 畫布新增規則」段落插在已決議表格中間（D115 之後、D116 之前），使表格被切成兩段。
5. `docs/project-spec.md` frontmatter 的 `version: 0.1.1`、`date: 2026-09-24` 自建檔後未更新，但正文已含 2026-10-29 的內容；§12.2 的 D38 流程仍以「尚未實作」標示修訂段。
6. spec §10 與 §15 的分析規格仍是 analytical_four 原始建議，與 D154 至 D162 已實作的 `analytical-four-kit` 無交叉引用。
7. `docs/usage-flow-composer-aov-manage.md` 第 5 節仍寫小模型「未合併到 main」，D205 已合併。
8. 下一個可用決議編號為 D206；取號前仍須依既有做法先查 `main` 與各分支。
