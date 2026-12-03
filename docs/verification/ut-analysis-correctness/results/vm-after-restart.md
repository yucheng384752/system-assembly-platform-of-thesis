### 同一輸入重跑

- 次數：2；每次比較的值：8894 個
- 每一次都與第 1 次逐位元相同的結果檔：6 個
- `categorical_statistics.json`：1 / 2 次與第 1 次逐位元相同
- `ut_bou_spe_t2_extraction_result.json`：1 / 2 次與第 1 次逐位元相同
- `ut_corr_pca_extraction_result.json`：1 / 2 次與第 1 次逐位元相同
- 事件檔名與第 1 次相同：1 / 2
- 各分類的差異個數（所有次數合計）：{"排序不穩定": 10, "其他": 2, "隨機識別碼": 11, "時間戳": 11}
- 浮點類差異的最大相對差：0.0e+00
- `ut_corr_pca_extraction_result.json / cumsum_ratio`：整組值相同，只是對應的鍵互換（1 次）

| 分類 | 欄位 | 出現的次數（幾次執行） | 差異個數 |
|---|---|---:|---:|
| 其他 | `ut_corr_pca_extraction_result.json / cumsum_ratio / <特徵>` | 1 | 2 |
| 排序不穩定 | `categorical_statistics.json / （鍵的順序）` | 1 | 1 |
| 排序不穩定 | `ut_bou_spe_t2_extraction_result.json / boundary_count / （鍵的順序）` | 1 | 1 |
| 排序不穩定 | `ut_bou_spe_t2_extraction_result.json / final_raw_score / （鍵的順序）` | 1 | 1 |
| 排序不穩定 | `ut_bou_spe_t2_extraction_result.json / spe_score / （鍵的順序）` | 1 | 1 |
| 排序不穩定 | `ut_bou_spe_t2_extraction_result.json / t2_score / （鍵的順序）` | 1 | 1 |
| 排序不穩定 | `ut_corr_pca_extraction_result.json / all_features / （元素的先後）` | 1 | 1 |
| 排序不穩定 | `ut_corr_pca_extraction_result.json / cumsum_ratio / （鍵的順序）` | 1 | 1 |
| 排序不穩定 | `ut_corr_pca_extraction_result.json / feature_pct / （鍵的順序）` | 1 | 1 |
| 排序不穩定 | `ut_corr_pca_extraction_result.json / feature_scores / （鍵的順序）` | 1 | 1 |
| 排序不穩定 | `ut_corr_pca_extraction_result.json / selected_features / （元素的先後）` | 1 | 1 |
| 時間戳 | `serialized_events / <樣本> / event_date` | 1 | 11 |
| 隨機識別碼 | `serialized_events / <樣本> / event_id` | 1 | 11 |
