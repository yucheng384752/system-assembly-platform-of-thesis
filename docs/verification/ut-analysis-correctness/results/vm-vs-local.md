### 同一輸入重跑

- 次數：2；每次比較的值：8888 個
- 每一次都與第 1 次逐位元相同的結果檔：0 個
- `baseline.json`：1 / 2 次與第 1 次逐位元相同
- `categorical_statistics.json`：1 / 2 次與第 1 次逐位元相同
- `compare_outliers_result.json`：1 / 2 次與第 1 次逐位元相同
- `correlation_comparison.json`：1 / 2 次與第 1 次逐位元相同
- `pca_loadings.json`：1 / 2 次與第 1 次逐位元相同
- `pca_spe_t2.json`：1 / 2 次與第 1 次逐位元相同
- `ut_bou_spe_t2_extraction_result.json`：1 / 2 次與第 1 次逐位元相同
- `ut_corr_pca_extraction_result.json`：1 / 2 次與第 1 次逐位元相同
- `weighted_contributions.json`：1 / 2 次與第 1 次逐位元相同
- 事件檔名與第 1 次相同：1 / 2
- 各分類的差異個數（所有次數合計）：{"排序不穩定": 10, "浮點": 1897, "其他": 49, "隨機識別碼": 11, "時間戳": 11}
- 浮點類差異的最大相對差：5.1e-12
- T2、SPE 特徵名次不同 12 處、前 10 名成員不同 4 處；這些特徵的分數與最接近的另一個特徵的相對差最大 1.7e-14

| 分類 | 欄位 | 出現的次數（幾次執行） | 差異個數 |
|---|---|---:|---:|
| 其他 | `pca_spe_t2.json / <樣本> / SPE_feature / <特徵> / rank` | 1 | 5 |
| 其他 | `pca_spe_t2.json / <樣本> / SPE_feature / （鍵的集合）` | 1 | 1 |
| 其他 | `pca_spe_t2.json / <樣本> / T2_feature / <特徵> / rank` | 1 | 7 |
| 其他 | `pca_spe_t2.json / <樣本> / T2_feature / （鍵的集合）` | 1 | 1 |
| 其他 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / feature` | 1 | 1 |
| 其他 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / feature` | 1 | 6 |
| 其他 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / final_rank` | 1 | 3 |
| 其他 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / original_rank` | 1 | 3 |
| 其他 | `ut_bou_spe_t2_extraction_result.json / final_raw_score / <特徵>` | 1 | 3 |
| 其他 | `ut_bou_spe_t2_extraction_result.json / spe_score / <特徵>` | 1 | 2 |
| 其他 | `ut_bou_spe_t2_extraction_result.json / t2_score / <特徵>` | 1 | 2 |
| 其他 | `ut_corr_pca_extraction_result.json / cumsum_ratio / <特徵>` | 1 | 2 |
| 其他 | `weighted_contributions.json / <樣本> / SPE_feature / [n] / feature` | 1 | 1 |
| 其他 | `weighted_contributions.json / <樣本> / T2_feature / [n] / feature` | 1 | 6 |
| 其他 | `weighted_contributions.json / <樣本> / T2_feature / [n] / final_rank` | 1 | 3 |
| 其他 | `weighted_contributions.json / <樣本> / T2_feature / [n] / original_rank` | 1 | 3 |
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
| 浮點 | `pca_loadings.json / [n] / contribution` | 1 | 28 |
| 浮點 | `pca_loadings.json / [n] / loadings_detail / <主成分>` | 1 | 420 |
| 浮點 | `pca_spe_t2.json / <樣本> / SPE` | 1 | 11 |
| 浮點 | `pca_spe_t2.json / <樣本> / SPE_UCL` | 1 | 11 |
| 浮點 | `pca_spe_t2.json / <樣本> / SPE_feature / <特徵> / raw` | 1 | 107 |
| 浮點 | `pca_spe_t2.json / <樣本> / SPE_feature / <特徵> / score` | 1 | 98 |
| 浮點 | `pca_spe_t2.json / <樣本> / T2` | 1 | 10 |
| 浮點 | `pca_spe_t2.json / <樣本> / T2_UCL` | 1 | 11 |
| 浮點 | `pca_spe_t2.json / <樣本> / T2_feature / <特徵> / raw` | 1 | 107 |
| 浮點 | `pca_spe_t2.json / <樣本> / T2_feature / <特徵> / score` | 1 | 96 |
| 浮點 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / contribution_value` | 1 | 53 |
| 浮點 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / feature_score` | 1 | 44 |
| 浮點 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / final_score` | 1 | 45 |
| 浮點 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / global_weight(%)` | 1 | 55 |
| 浮點 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / weighted_raw_score` | 1 | 44 |
| 浮點 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / contribution_value` | 1 | 54 |
| 浮點 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / feature_score` | 1 | 44 |
| 浮點 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / final_score` | 1 | 47 |
| 浮點 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / global_weight(%)` | 1 | 55 |
| 浮點 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / weighted_raw_score` | 1 | 44 |
| 浮點 | `serialized_events / <樣本> / ranked_features / summary / SPE` | 1 | 11 |
| 浮點 | `serialized_events / <樣本> / ranked_features / summary / SPE_UCL` | 1 | 11 |
| 浮點 | `serialized_events / <樣本> / ranked_features / summary / T2` | 1 | 10 |
| 浮點 | `serialized_events / <樣本> / ranked_features / summary / T2_UCL` | 1 | 11 |
| 浮點 | `ut_bou_spe_t2_extraction_result.json / final_raw_score / <特徵>` | 1 | 19 |
| 浮點 | `ut_bou_spe_t2_extraction_result.json / spe_score / <特徵>` | 1 | 19 |
| 浮點 | `ut_bou_spe_t2_extraction_result.json / t2_score / <特徵>` | 1 | 17 |
| 浮點 | `ut_corr_pca_extraction_result.json / cumsum_ratio / <特徵>` | 1 | 35 |
| 浮點 | `ut_corr_pca_extraction_result.json / feature_pct / <特徵>` | 1 | 28 |
| 浮點 | `ut_corr_pca_extraction_result.json / feature_scores / <特徵>` | 1 | 31 |
| 浮點 | `ut_corr_pca_extraction_result.json / pca_norm / <特徵>` | 1 | 31 |
| 浮點 | `weighted_contributions.json / <樣本> / SPE_feature / [n] / final_score` | 1 | 45 |
| 浮點 | `weighted_contributions.json / <樣本> / SPE_feature / [n] / global_weight(%)` | 1 | 55 |
| 浮點 | `weighted_contributions.json / <樣本> / SPE_feature / [n] / raw_score` | 1 | 44 |
| 浮點 | `weighted_contributions.json / <樣本> / T2_feature / [n] / final_score` | 1 | 47 |
| 浮點 | `weighted_contributions.json / <樣本> / T2_feature / [n] / global_weight(%)` | 1 | 55 |
| 浮點 | `weighted_contributions.json / <樣本> / T2_feature / [n] / raw_score` | 1 | 44 |
| 隨機識別碼 | `serialized_events / <樣本> / event_id` | 1 | 11 |
