# 自來源系統搬入的程式

依論文主案例（`docs/handoff-product-and-thesis.md` 第 4 節）自來源系統搬入。來源：`Form-analysis-server-specify-kit`，commit `362cc7cdd6253b01886e75f9ad3ab273950ad7a7`，路徑相對於 `form-analysis-server/backend/app/`。

| 本功能的檔案 | 來源檔 | 改動 |
|---|---|---|
| `src/backend/app/services/product_id_generator.py` | `services/product_id_generator.py` | 內容不變，只在開頭加兩行來源註記並統一換行 |

用途：產品追溯（`query-traceability-kit` 的 `routes_traceability.py`）用它解析與檢查產品編號。基線版的 Kit 清單原本就把這個檔列在本功能下，但磁碟上沒有。
