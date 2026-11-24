# analytical-four-kit 來源

分析引擎複製自 Analytical-Four（`C:\Users\gslab\Desktop\Analytical-Four`，commit `f49cfd3`，Python 3.10）。來源專案未修改。複製日期：2026-11-01。

## 複製的檔案

`src/backend/app/analytical_four/engine/` 內：`analysis/models.py`、`analysis/descriptive/{statistical_calculator,categorical_analyzer}.py`、`analysis/diagnostic/{comparator,correlation,contribution,extraction}.py`、`analysis/prescriptive/{calculate_rank,ng_diagnosis,similar_searcher,topology_generator}.py`、`analysis/prescriptive/RAG/`、`serializer/`、`data_manager/`、`data_preprocessor/data_splitter.py`，以及 `config_manager.py`（原為 `data/raw/config/config_manager.py`）。

`src/backend/app/analytical_four/pipeline.py` 取自 `main.py` 中 `Analytical_Four_System` 類別的方法本體。

## 未複製

`data/`、`outputs/`、`my_project_v3_db/`、`llm_*.jsonl`（可能含真實製造資料）、`analysis/predictive`、`analysis/prescriptive/{gemini_analyzer,local_llm_server,error_analysis,indexer,diagnostic_aggregator}.py`、`standardizers/`、`data_preprocessor/` 其餘檔案、`services/`、`main.py` 的入口與 `event_feedback_record`。

## 對複製內容的修改

只改匯入路徑與下列行為：

| 檔案 | 修改 | 原因 |
|---|---|---|
| 全部 | 頂層匯入（`analysis`、`serializer`、`data_manager`、`data_preprocessor`、`data.raw.config.config_manager`）改為 `app.analytical_four.engine.*` | 放進系統後端的套件 |
| `analysis/diagnostic/contribution.py`、`correlation.py` | 刪除未使用的 `matplotlib`、`seaborn` 匯入 | 伺服器不需要繪圖套件，避免多兩個依賴 |
| `analysis/prescriptive/topology_generator.py` | 刪除 `summarize_serialized` 結尾寫 `topology_summary_output.json` 到工作目錄的除錯程式 | 容器工作目錄不可寫，且每個事件都覆寫同一檔 |
| `analysis/prescriptive/similar_searcher.py` | 機台限制比對時排除產品編號欄位（`Produce_No._or_Semi_produce_No.`） | 原寫法連產品編號一起比，只有同一個產品重新分析才找得到案例，新的客訴永遠找不到相似案例 |
| `pipeline.py` | 資料管理器失敗時丟 `PipelineError`；`output_data` 寫檔失敗時丟例外；每日模式分布庫寫到設定的路徑；LLM 呼叫加逾時、狀態碼與 JSON 檢查、金鑰標頭；`print` 改為記錄或錯誤；無效 JSONL 行改為中止（空白行仍略過）；移除 `diagnostic_aggregation`（依賴的模組未複製） | 失敗要大聲、不寫工作目錄 |
| `pipeline.py`（欄位對照與清理揭露） | `read_data` 在 CSV 讀入後依 `column_mapping` 改欄名；`prepare_data` 把清理刪掉的列數記入 `notes` | 讓場域欄名不必等於引擎欄名，並說出被刪的列 |
| `pipeline.py`（新增） | `prepare_data`、`descriptive_stage`、`diagnostic_stage`、`_post_llm` | 把 `main()` 拆成可由 A、B、C 層個別執行的階段 |

`tools/local_llm_adapter.py`：user 在 Analytical-Four 專案本機加的轉接層（該專案未提交此檔，不是原作者的程式），複製到這裡。與原檔的差異：Ollama 失敗時回 HTTP 502 不再回 200 加保底結果；預設綁 `127.0.0.1`，位址、埠與模型改由環境變數覆寫。

Kit 自己新增（不是複製）：`settings.py`、`runs.py`、`offline_vectors.py`、`seed_demo.py`、`demo_data/`、`api/routes_analytical_four.py`、`tests/`、`demo/generate_demo.py`。

## 自來源系統 Form-analysis 搬入：分析已匯入的紀錄

依論文主案例（`docs/handoff-product-and-thesis.md` 第 4 節；user 決定 Q2「全部要補」、Q3「有來源搬來源」、Q6 放進本功能且引擎只留一份）。來源：`Form-analysis-server-specify-kit`，commit `362cc7cdd6253b01886e75f9ad3ab273950ad7a7`，路徑相對於 `form-analysis-server/backend/app/`。搬入日期：2026-11-12。只搬程式碼，沒有讀取或搬入 `september_v2` 的設定檔、分析產出或任何資料檔。

| 本功能的檔案 | 來源檔 | 改動 |
|---|---|---|
| `src/backend/app/api/routes_analytics_records.py` | `api/routes_analytics.py` | 刪除 `/realtime-analysis` 路由（來源畫面不呼叫、不在凍結的步驟清單內）與因此不再被引用的 `RealtimeAnalysisRequest`、`_trace_rows_count`；產品追溯的匯入由 `app.api.traceability` 改為 `app.api.routes_traceability`（2 處）。其餘 12 條路由不變。檔名改為 `routes_analytics_records.py`，因為 `analytics-kit` 已有 `routes_analytics.py` |
| `src/backend/app/services/analytical_four_adapter.py` | `services/analytical_four_adapter.py` | 引擎的匯入由外部專案的頂層套件改為本功能內的 `app.analytical_four.engine.*`（8 處） |
| `src/backend/app/services/analytics_external.py` | `services/analytics_external.py` | 同上（2 處）；`_ensure_analytical_four_importable` 改為不做事：來源要把外部的 Analytical-Four 專案加進匯入路徑、找不到就報錯，本功能的引擎就在套件內 |
| `src/backend/app/services/analytics_data_fetcher.py` | `services/analytics_data_fetcher.py` | 不變 |
| `src/backend/app/services/traceability_flattener.py` | `services/traceability_flattener.py` | `from app.models import P1Record, P2Record, P3Record` 改為從各自的模組匯入（組裝後的 `app.models` 不匯出名稱） |
| `src/backend/app/config/analytics_config.py`、`analytics_field_mapping.py` | `config/` 下同名檔 | 不變 |

引擎版本：來源基準掛載的是 Analytical-Four commit f49cfd3，與本功能複製的引擎同一版；來源轉接層用到的引擎模組（類別分析、基本統計、比較器、貢獻分析、萃取、模型定義、序列化工廠）除匯入路徑外與 f49cfd3 相同（2026-11-12 逐檔比對原始碼，沒有執行比較）。

設定與檔案（行為與來源相同，尚待決定在產出系統從哪裡提供）：

- 分析設定檔：路徑由 `ANALYTICS_CONFIG_PATH` 指定，預設為 `SEPTEMBER_V2_PATH` 下的 `config/ut_config_v3.json`；找不到時請求失敗。
- 分析產出檔：資料夾由 `ANALYTICS_ARTIFACTS_DIR` 指定，預設為 `SEPTEMBER_V2_PATH`；只讀固定清單內的檔名，檔案不存在時回報找不到。
- 每分鐘請求上限：`ANALYTICS_RATE_LIMIT_REQUESTS_PER_MINUTE`，預設 90。

相依：三道製程的紀錄與明細模型在 `station-data-link-kit`；產品追溯在 `query-traceability-kit`；場域、資料庫連線、操作日誌在 `platform-core-kit`。

尚未驗證：這些檔案沒有在真的資料庫上執行過，也沒有與引擎一起跑過一次分析。測試分成兩個檔：`tests/test_imported_records_analysis.py` 只用本 Kit 的模組，Kit 單獨測試時也會執行；`tests/test_imported_records_routes.py` 需要其他 Kit 提供的資料庫工作階段與紀錄模型，只有在合併後的後端（發布閘門）才執行，Kit 單獨測試時整檔標為略過並說明原因。
