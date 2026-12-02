### 同一輸入重跑

- 次數：6；每次比較的值：8184 個
- 每一次都與第 1 次逐位元相同的結果檔：1 個
- `categorical_statistics.json`：1 / 6 次與第 1 次逐位元相同
- `compare_outliers_result.json`：1 / 6 次與第 1 次逐位元相同
- `correlation_comparison.json`：1 / 6 次與第 1 次逐位元相同
- `known_base.json`：1 / 6 次與第 1 次逐位元相同
- `pca_loadings.json`：1 / 6 次與第 1 次逐位元相同
- `pca_spe_t2.json`：1 / 6 次與第 1 次逐位元相同
- `ut_bou_spe_t2_extraction_result.json`：1 / 6 次與第 1 次逐位元相同
- `ut_corr_pca_extraction_result.json`：1 / 6 次與第 1 次逐位元相同
- `weighted_contributions.json`：1 / 6 次與第 1 次逐位元相同
- 事件檔名與第 1 次相同：1 / 6
- 各分類的差異個數（所有次數合計）：{"排序不穩定": 85, "浮點": 17500, "隨機識別碼": 55, "時間戳": 55}
- 浮點類差異的最大相對差：1.7e-11

| 分類 | 欄位 | 出現的次數（幾次執行） | 差異個數 |
|---|---|---:|---:|
| 排序不穩定 | `categorical_statistics.json / （鍵的順序）` | 5 | 5 |
| 排序不穩定 | `compare_outliers_result.json / （鍵的順序）` | 5 | 5 |
| 排序不穩定 | `known_base.json / <值> / anomaly_profile / <值>` | 5 | 5 |
| 排序不穩定 | `known_base.json / <值> / p3_machine_profile / <值>` | 5 | 5 |
| 排序不穩定 | `known_base.json / <值> / spe_profile / <值>` | 5 | 5 |
| 排序不穩定 | `known_base.json / <值> / t2_profile / <值>` | 5 | 5 |
| 排序不穩定 | `known_base.json / <值> / winder_profile / <值>` | 5 | 5 |
| 排序不穩定 | `pca_spe_t2.json / （鍵的順序）` | 5 | 5 |
| 排序不穩定 | `ut_bou_spe_t2_extraction_result.json / boundary_count / （鍵的順序）` | 5 | 5 |
| 排序不穩定 | `ut_bou_spe_t2_extraction_result.json / final_raw_score / （鍵的順序）` | 5 | 5 |
| 排序不穩定 | `ut_bou_spe_t2_extraction_result.json / spe_score / （鍵的順序）` | 5 | 5 |
| 排序不穩定 | `ut_bou_spe_t2_extraction_result.json / t2_score / （鍵的順序）` | 5 | 5 |
| 排序不穩定 | `ut_corr_pca_extraction_result.json / all_features / （元素的先後）` | 5 | 5 |
| 排序不穩定 | `ut_corr_pca_extraction_result.json / cumsum_ratio / （鍵的順序）` | 5 | 5 |
| 排序不穩定 | `ut_corr_pca_extraction_result.json / feature_pct / （鍵的順序）` | 5 | 5 |
| 排序不穩定 | `ut_corr_pca_extraction_result.json / feature_scores / （鍵的順序）` | 5 | 5 |
| 排序不穩定 | `weighted_contributions.json / （鍵的順序）` | 5 | 5 |
| 時間戳 | `serialized_events / <樣本> / event_date` | 5 | 55 |
| 浮點 | `correlation_comparison.json / corr_abnormal / <特徵> / <特徵>` | 5 | 2748 |
| 浮點 | `correlation_comparison.json / corr_normal / <特徵> / <特徵>` | 5 | 2484 |
| 浮點 | `correlation_comparison.json / delta_corr / <特徵> / <特徵>` | 5 | 2520 |
| 浮點 | `pca_loadings.json / [n] / contribution` | 5 | 159 |
| 浮點 | `pca_loadings.json / [n] / loadings_detail / <主成分>` | 5 | 2318 |
| 浮點 | `pca_spe_t2.json / <樣本> / SPE` | 5 | 55 |
| 浮點 | `pca_spe_t2.json / <樣本> / SPE_UCL` | 5 | 55 |
| 浮點 | `pca_spe_t2.json / <樣本> / SPE_feature / <特徵> / raw` | 5 | 541 |
| 浮點 | `pca_spe_t2.json / <樣本> / SPE_feature / <特徵> / score` | 5 | 492 |
| 浮點 | `pca_spe_t2.json / <樣本> / T2` | 5 | 53 |
| 浮點 | `pca_spe_t2.json / <樣本> / T2_feature / <特徵> / raw` | 5 | 542 |
| 浮點 | `pca_spe_t2.json / <樣本> / T2_feature / <特徵> / score` | 5 | 487 |
| 浮點 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / contribution_value` | 5 | 267 |
| 浮點 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / feature_score` | 5 | 220 |
| 浮點 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / final_score` | 5 | 220 |
| 浮點 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / global_weight(%)` | 5 | 275 |
| 浮點 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / weighted_raw_score` | 5 | 220 |
| 浮點 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / contribution_value` | 5 | 270 |
| 浮點 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / feature_score` | 5 | 218 |
| 浮點 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / final_score` | 5 | 242 |
| 浮點 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / global_weight(%)` | 5 | 275 |
| 浮點 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / weighted_raw_score` | 5 | 218 |
| 浮點 | `serialized_events / <樣本> / ranked_features / summary / SPE` | 5 | 55 |
| 浮點 | `serialized_events / <樣本> / ranked_features / summary / SPE_UCL` | 5 | 55 |
| 浮點 | `serialized_events / <樣本> / ranked_features / summary / T2` | 5 | 53 |
| 浮點 | `ut_bou_spe_t2_extraction_result.json / final_raw_score / <特徵>` | 5 | 99 |
| 浮點 | `ut_bou_spe_t2_extraction_result.json / spe_score / <特徵>` | 5 | 95 |
| 浮點 | `ut_bou_spe_t2_extraction_result.json / t2_score / <特徵>` | 5 | 90 |
| 浮點 | `ut_corr_pca_extraction_result.json / cumsum_ratio / <特徵>` | 5 | 170 |
| 浮點 | `ut_corr_pca_extraction_result.json / delta_norm / <特徵>` | 5 | 75 |
| 浮點 | `ut_corr_pca_extraction_result.json / feature_pct / <特徵>` | 5 | 165 |
| 浮點 | `ut_corr_pca_extraction_result.json / feature_scores / <特徵>` | 5 | 159 |
| 浮點 | `ut_corr_pca_extraction_result.json / pca_norm / <特徵>` | 5 | 155 |
| 浮點 | `weighted_contributions.json / <樣本> / SPE_feature / [n] / final_score` | 5 | 220 |
| 浮點 | `weighted_contributions.json / <樣本> / SPE_feature / [n] / global_weight(%)` | 5 | 275 |
| 浮點 | `weighted_contributions.json / <樣本> / SPE_feature / [n] / raw_score` | 5 | 220 |
| 浮點 | `weighted_contributions.json / <樣本> / T2_feature / [n] / final_score` | 5 | 242 |
| 浮點 | `weighted_contributions.json / <樣本> / T2_feature / [n] / global_weight(%)` | 5 | 275 |
| 浮點 | `weighted_contributions.json / <樣本> / T2_feature / [n] / raw_score` | 5 | 218 |
| 隨機識別碼 | `serialized_events / <樣本> / event_id` | 5 | 55 |
