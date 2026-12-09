# config/lines

產線設定組（D259）：每條產線一份，放各 Kit 宣告的「設定樣板」的值。與 `config/kits/`（Kit 目錄與頁面）、`config/site/`（場域設定）並列，但**不進**現有的設定優先序（Function 預設、Kit 預設、System、Site、Runtime）：設定組的值沒有下層預設可覆寫，缺了就是缺口，不補預設值。

| 位置 | 內容 |
|---|---|
| `schemas/line-profile.schema.json` | 設定組的格式（只管形狀） |
| `libs/line-profile/` | 檢查：樣板由該 Kit 宣告、值符合樣板格式、節點存在於這條產線的流程且動作由該 Kit 實作、缺口、不帶站別順序、流程雜湊 |
| `kits/<kit>/kit.contract.json` 的 `settingTemplates` | Kit 宣告它接受哪些樣板（`type`、`scope`、`schemaRef`），目前沒有任何 Kit 宣告 |
| `config/lines/examples/` | 虛構範例（M01），不含任何真實產線或廠商的值 |

規則：

- 一筆設定以（Kit、樣板、節點）為鍵；整條產線一份的樣板（`scope: line`）節點為 `null`。
- 設定組**不含站別順序**，順序只讀 AoV；值裡出現 `stations`、`stationOrder`、`sequence` 會被拒絕。
- 每次修改產生新的 `revision`，舊版不改寫；`effectiveFrom` 之前建立的批用舊版。
- `editorRole` 是可修改這份設定組的角色鍵，對應到哪個角色（目前是管理員）由部署決定，不寫死在設定組。Composer 沒有身分機制，這只是設定值，授權測試標為「未涵蓋」。
- 實際進入產出系統的方式（交付包帶出設定組與站別順序檔）是 D259 的後續段落，尚未實作。
