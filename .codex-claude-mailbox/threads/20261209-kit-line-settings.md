# D259 Kit 產線細部設定（段 3、4）

- 設計：`docs/kit-line-settings.md`。實作：`schemas/kit-contract.schema.json` 的 `settingTemplates`、`services/package/kit-check.mjs`、`schemas/line-profile.schema.json`、`libs/line-profile/`、`config/lines/`。
- 複審修正（2026-12-09）：秘密值（欄位名依最後一個字判斷，不用子字串；值依帶帳密的網址、憑證區塊、權杖長度的 Bearer、`password=`；訊息說明出路）、順序名稱（`libs/line-profile/rules.mjs`，kit-check 對值格式同一份規則）、節點動作未知時拒絕、`$id` 值格式每次新 Ajv、值格式嚴格度統一（兩邊都用 Ajv 預設嚴格，已寫進 `docs/kit-authoring.md`）、路徑用真實位置與精確大小寫、解析錯誤不帶檔案內容、`orderNamesIn` 不讀 enum/default 等資料、時區位移檢查。
- 待 user 回覆（協調者詢問中）：B10「適用節點清單」這類設定是否允許；目前規則照舊（列出兩個以上流程節點的陣列被視為順序），只改了訊息。
- 已知限制：順序檢查只抓清單內的名稱與節點列表；設定組的載入屬段 5，目前只有檢查；值格式錯誤訊息仍是 ajv 英文與 JSON 路徑，段 5 接畫面前轉業務語言；節點的實作 Kit 由動作目錄 requiresKits 帶入也屬段 5。
