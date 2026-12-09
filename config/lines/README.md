# config/lines

產線設定組（D259）：每條產線一份，放各 Kit 宣告的「設定樣板」的值。與 `config/kits/`（Kit 目錄與頁面）、`config/site/`（場域設定）並列，但**不進**現有的設定優先序（Function 預設、Kit 預設、System、Site、Runtime）：設定組的值沒有下層預設可覆寫，缺了就是缺口，不補預設值。

| 位置 | 內容 |
|---|---|
| `schemas/line-profile.schema.json` | 設定組的格式（只管形狀） |
| `libs/line-profile/` | 檢查：樣板由該 Kit 宣告、值符合樣板格式、節點存在於這條產線的流程且動作由該 Kit 實作、缺口、不帶站別順序、流程雜湊 |
| `kits/<kit>/kit.contract.json` 的 `settingTemplates` | Kit 宣告它接受哪些樣板（`type`、`scope`、`schemaRef`），目前沒有任何 Kit 宣告 |
| `config/lines/examples/` | 虛構範例（M01），不含任何真實產線或廠商的值。實際使用時一條產線一份，放 `config/lines/<產線代碼>/profile.json`；從這個位置載入設定組屬於段 5，目前只有檢查，沒有載入 |

規則：

- 值裡不可放秘密值：欄位名稱的最後一個字是密碼、權杖、憑證之類（或 api key、connection string 等兩字詞；`tokenCount`、`connectionType` 不算），或值是帶帳密的連線網址、憑證區塊、`Bearer` 加上權杖長度的字串、`password=…`，都被拒絕；只接受 `secret_ref` 外部引用（內容為單純的引用識別碼）。訊息會說明：若不是秘密值，請 Kit 改用別的欄位名稱。
- 節點樣板指定的節點，其動作必須由該 Kit 實作；節點還沒選動作或動作目錄沒指出實作它的 Kit 時，同樣拒絕（不略過）。
- 檢查會比對產線代碼與生效時間是否為存在的日期；呼叫端沒有流程雜湊可比對時，結果帶一則提示（不拒絕）。
- 一筆設定以（Kit、樣板、節點）為鍵；整條產線一份的樣板（`scope: line`）節點為 `null`。
- 設定組**不含站別順序**，順序只讀 AoV。檢查的範圍要說實：值的任何一層，屬性名稱（不分大小寫與分隔符，清單在 `libs/line-profile/rules.mjs`，如 `stations`、`station_order`、`sequence`、`steps`、`next`、`route`）是順序用名，或有一個列表點名了流程中兩個以上的節點，就被拒絕；`kit-check` 對 Kit 的值格式檔做同一份名稱檢查。清單以外的寫法與不是節點識別碼的順序表示（例如用位置或數字暗示先後）**抓不到**，這是防止常見寫法的護欄，不是沒有順序的證明。
- 每次修改產生新的 `revision`，舊版不改寫；`effectiveFrom` 之前建立的批用舊版。
- `editorRole` 是可修改這份設定組的角色鍵，對應到哪個角色（目前是管理員）由部署決定，不寫死在設定組。Composer 沒有身分機制，這只是設定值，授權測試標為「未涵蓋」。
- 實際進入產出系統的方式（交付包帶出設定組與站別順序檔）是 D259 的後續段落，尚未實作。
