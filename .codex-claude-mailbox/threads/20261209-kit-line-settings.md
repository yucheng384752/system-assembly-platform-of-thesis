# D259 Kit 產線細部設定（段 3、4）

- 設計：`docs/kit-line-settings.md`。實作：`schemas/kit-contract.schema.json` 的 `settingTemplates`、`services/package/kit-check.mjs`、`schemas/line-profile.schema.json`、`libs/line-profile/`、`config/lines/`。
- 複審修正（2026-12-09）：秘密值（欄位名依最後一個字判斷，不用子字串；值依帶帳密的網址、憑證區塊、權杖長度的 Bearer、`password=`；訊息說明出路）、順序名稱（`libs/line-profile/rules.mjs`，kit-check 對值格式同一份規則）、節點動作未知時拒絕、`$id` 值格式每次新 Ajv、值格式嚴格度統一（兩邊都用 Ajv 預設嚴格，已寫進 `docs/kit-authoring.md`）、路徑用真實位置與精確大小寫、解析錯誤不帶檔案內容、`orderNamesIn` 不讀 enum/default 等資料、時區位移檢查。
- 待 user 回覆（協調者詢問中）：B10「適用節點清單」這類設定是否允許；目前規則照舊（列出兩個以上流程節點的陣列被視為順序），只改了訊息。
- B14（第三輪）：秘密值規則補回 main 既有兩處檢查會擋的寫法（大寫縮寫、全小寫連寫、數字與複數、秘密字不在最後、connection 結尾、前面接底線或字母的賦值、只有密碼的網址、短的 Bearer），保留誤擋修正；欄位名與值各一張表式測試（擋與不擋），刻意拿掉 password= 規則與 dsn 會失敗。已知取捨：以 connection 結尾一律擋（pipeConnection 也被擋），max_tokens 這類以 token 結尾也擋。
- B17（第四輪）：連寫的名稱只要含秘密字就擋（passwordtext、mypasswordvalue），再用小的放行表排除 secretary、tokenizer 與「秘密字加純量詞」（tokencount、passwordlength）；connection 之後只放行最後一個字是 type、count 這類量詞；放行詞必須是名稱的最後一個字（passwordTypeValue 仍擋）。已知接受的誤擋：max_tokens、pipeConnection、reconnection。
- 適用節點清單（3.3.1）已實作：值格式 x-nodeList、registerNodeListKeyword、collectFields、node-list-missing、node-list-duplicate。審查後修正（2026-12-10，F1 至 F5）：撤回 enum 免檢與 enum-looks-like-node-list 提示，enum 欄位值列出兩個以上節點一樣報 order-info；路徑表示法跳脫 `.`、`[`、`]`、`\`；oneOf／anyOf 同名欄位標記不一致與標記放在讀不到的位置由 kit-check 報錯；補 $ref 與 allOf／anyOf／oneOf 的測試；標記在 items 上為已知極限。
- 已知限制：順序檢查只抓清單內的名稱與節點列表；設定組的載入屬段 5，目前只有檢查；值格式錯誤訊息仍是 ajv 英文與 JSON 路徑，段 5 接畫面前轉業務語言；節點的實作 Kit 由動作目錄 requiresKits 帶入也屬段 5。
