# 自來源系統搬入的程式

依論文主案例（`docs/handoff-product-and-thesis.md` 第 4 節、決定 Q2「全部要補」、Q3「有來源搬來源」）自來源系統搬入。來源：`Form-analysis-server-specify-kit`，commit `362cc7cdd6253b01886e75f9ad3ab273950ad7a7`，路徑相對於 `form-analysis-server/backend/app/`。只搬程式碼。

| 本功能的檔案 | 來源檔 | 改動 |
|---|---|---|
| `src/backend/app/api/routes_log_files.py` | `api/routes_logs.py` | 六條路由全部保留。唯一的改動：日誌資料夾由固定的 `logs` 改為讀 `LOG_DIR`（預設仍是 `logs`），並為此多匯入 `os`。原因是產出系統把日誌寫到 `LOG_DIR` 指定的位置，固定讀 `logs` 會找不到任何檔案。檔名改為 `routes_log_files.py`，因為本功能已有同名的 `routes_logs.py`（查資料庫中的日誌，保留不動） |

權限：來源在每條路由內檢查「管理員或角色為 manager」，其餘回 403；這段檢查原樣保留，入口的預設角色也照此設定。

尚未驗證：還沒有在部署後的系統上執行過。
