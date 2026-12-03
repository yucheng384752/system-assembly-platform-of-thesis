### C1 同一輸入重跑（雜湊種子不固定）

- 次數：20；每次比較的值：8945 個
- 每一次都與第 1 次逐位元相同的結果檔：7 個
- `categorical_statistics.json`：1 / 20 次與第 1 次逐位元相同
- `ut_bou_spe_t2_extraction_result.json`：1 / 20 次與第 1 次逐位元相同
- `ut_corr_pca_extraction_result.json`：1 / 20 次與第 1 次逐位元相同
- 事件檔名與第 1 次相同：1 / 20
- 各分類的差異個數（所有次數合計）：{"排序不穩定": 188, "其他": 41, "隨機識別碼": 209, "時間戳": 209}
- 浮點類差異的最大相對差：0.0e+00
- `ut_corr_pca_extraction_result.json / cumsum_ratio`：整組值相同，只是對應的鍵互換（17 次）

| 分類 | 欄位 | 出現的次數（幾次執行） | 差異個數 |
|---|---|---:|---:|
| 其他 | `ut_corr_pca_extraction_result.json / cumsum_ratio / <特徵>` | 17 | 41 |
| 排序不穩定 | `categorical_statistics.json / （鍵的順序）` | 19 | 19 |
| 排序不穩定 | `ut_bou_spe_t2_extraction_result.json / boundary_count / （鍵的順序）` | 19 | 19 |
| 排序不穩定 | `ut_bou_spe_t2_extraction_result.json / final_raw_score / （鍵的順序）` | 19 | 19 |
| 排序不穩定 | `ut_bou_spe_t2_extraction_result.json / spe_score / （鍵的順序）` | 19 | 19 |
| 排序不穩定 | `ut_bou_spe_t2_extraction_result.json / t2_score / （鍵的順序）` | 19 | 19 |
| 排序不穩定 | `ut_corr_pca_extraction_result.json / all_features / （元素的先後）` | 19 | 19 |
| 排序不穩定 | `ut_corr_pca_extraction_result.json / cumsum_ratio / （鍵的順序）` | 19 | 19 |
| 排序不穩定 | `ut_corr_pca_extraction_result.json / feature_pct / （鍵的順序）` | 19 | 19 |
| 排序不穩定 | `ut_corr_pca_extraction_result.json / feature_scores / （鍵的順序）` | 19 | 19 |
| 排序不穩定 | `ut_corr_pca_extraction_result.json / selected_features / （元素的先後）` | 17 | 17 |
| 時間戳 | `serialized_events / <樣本> / event_date` | 19 | 209 |
| 隨機識別碼 | `serialized_events / <樣本> / event_id` | 19 | 209 |

### C1 固定雜湊種子

- 次數：5；每次比較的值：9001 個
- 每一次都與第 1 次逐位元相同的結果檔：10 個
- 事件檔名與第 1 次相同：1 / 5
- 各分類的差異個數（所有次數合計）：{"隨機識別碼": 44, "時間戳": 44}
- 浮點類差異的最大相對差：0.0e+00

| 分類 | 欄位 | 出現的次數（幾次執行） | 差異個數 |
|---|---|---:|---:|
| 時間戳 | `serialized_events / <樣本> / event_date` | 4 | 44 |
| 隨機識別碼 | `serialized_events / <樣本> / event_id` | 4 | 44 |

### C2 輸入列順序打亂（第 1 個是原順序）

- 次數：6；每次比較的值：8942 個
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
- 各分類的差異個數（所有次數合計）：{"排序不穩定": 90, "浮點": 18610, "其他": 159, "隨機識別碼": 55, "時間戳": 55}
- 浮點類差異的最大相對差：1.7e-11
- T2、SPE 特徵名次不同 30 處、前 10 名成員不同 10 處；這些特徵的分數與最接近的另一個特徵的相對差最大 3.2e-14

| 分類 | 欄位 | 出現的次數（幾次執行） | 差異個數 |
|---|---|---:|---:|
| 其他 | `known_base.json / <值> / t2_profile / <特徵>` | 3 | 7 |
| 其他 | `pca_spe_t2.json / <樣本> / SPE_feature / <特徵> / rank` | 4 | 18 |
| 其他 | `pca_spe_t2.json / <樣本> / SPE_feature / （鍵的集合）` | 3 | 3 |
| 其他 | `pca_spe_t2.json / <樣本> / T2_feature / <特徵> / rank` | 4 | 12 |
| 其他 | `pca_spe_t2.json / <樣本> / T2_feature / （鍵的集合）` | 2 | 2 |
| 其他 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / feature` | 4 | 4 |
| 其他 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / original_rank` | 1 | 1 |
| 其他 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / feature` | 4 | 15 |
| 其他 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / final_rank` | 5 | 13 |
| 其他 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / original_rank` | 5 | 10 |
| 其他 | `ut_bou_spe_t2_extraction_result.json / final_raw_score / <特徵>` | 3 | 7 |
| 其他 | `ut_bou_spe_t2_extraction_result.json / spe_score / <特徵>` | 3 | 6 |
| 其他 | `ut_bou_spe_t2_extraction_result.json / t2_score / <特徵>` | 2 | 4 |
| 其他 | `ut_corr_pca_extraction_result.json / cumsum_ratio / <特徵>` | 5 | 14 |
| 其他 | `weighted_contributions.json / <樣本> / SPE_feature / [n] / feature` | 4 | 4 |
| 其他 | `weighted_contributions.json / <樣本> / SPE_feature / [n] / original_rank` | 1 | 1 |
| 其他 | `weighted_contributions.json / <樣本> / T2_feature / [n] / feature` | 4 | 15 |
| 其他 | `weighted_contributions.json / <樣本> / T2_feature / [n] / final_rank` | 5 | 13 |
| 其他 | `weighted_contributions.json / <樣本> / T2_feature / [n] / original_rank` | 5 | 10 |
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
| 排序不穩定 | `ut_corr_pca_extraction_result.json / selected_features / （元素的先後）` | 5 | 5 |
| 排序不穩定 | `weighted_contributions.json / （鍵的順序）` | 5 | 5 |
| 時間戳 | `serialized_events / <樣本> / event_date` | 5 | 55 |
| 浮點 | `correlation_comparison.json / corr_abnormal / <特徵> / <特徵>` | 5 | 3204 |
| 浮點 | `correlation_comparison.json / corr_normal / <特徵> / <特徵>` | 5 | 2920 |
| 浮點 | `correlation_comparison.json / delta_corr / <特徵> / <特徵>` | 5 | 2956 |
| 浮點 | `pca_loadings.json / [n] / contribution` | 5 | 159 |
| 浮點 | `pca_loadings.json / [n] / loadings_detail / <主成分>` | 5 | 2186 |
| 浮點 | `pca_spe_t2.json / <樣本> / SPE` | 5 | 55 |
| 浮點 | `pca_spe_t2.json / <樣本> / SPE_UCL` | 5 | 55 |
| 浮點 | `pca_spe_t2.json / <樣本> / SPE_feature / <特徵> / raw` | 5 | 533 |
| 浮點 | `pca_spe_t2.json / <樣本> / SPE_feature / <特徵> / score` | 5 | 491 |
| 浮點 | `pca_spe_t2.json / <樣本> / T2` | 5 | 51 |
| 浮點 | `pca_spe_t2.json / <樣本> / T2_feature / <特徵> / raw` | 5 | 531 |
| 浮點 | `pca_spe_t2.json / <樣本> / T2_feature / <特徵> / score` | 5 | 487 |
| 浮點 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / contribution_value` | 5 | 265 |
| 浮點 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / feature_score` | 5 | 219 |
| 浮點 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / final_score` | 5 | 226 |
| 浮點 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / global_weight(%)` | 5 | 266 |
| 浮點 | `serialized_events / <樣本> / ranked_features / SPE_feature / [n] / weighted_raw_score` | 5 | 219 |
| 浮點 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / contribution_value` | 5 | 266 |
| 浮點 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / feature_score` | 5 | 214 |
| 浮點 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / final_score` | 5 | 229 |
| 浮點 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / global_weight(%)` | 5 | 272 |
| 浮點 | `serialized_events / <樣本> / ranked_features / T2_feature / [n] / weighted_raw_score` | 5 | 214 |
| 浮點 | `serialized_events / <樣本> / ranked_features / summary / SPE` | 5 | 55 |
| 浮點 | `serialized_events / <樣本> / ranked_features / summary / SPE_UCL` | 5 | 55 |
| 浮點 | `serialized_events / <樣本> / ranked_features / summary / T2` | 5 | 51 |
| 浮點 | `ut_bou_spe_t2_extraction_result.json / final_raw_score / <特徵>` | 5 | 106 |
| 浮點 | `ut_bou_spe_t2_extraction_result.json / spe_score / <特徵>` | 5 | 99 |
| 浮點 | `ut_bou_spe_t2_extraction_result.json / t2_score / <特徵>` | 5 | 104 |
| 浮點 | `ut_corr_pca_extraction_result.json / cumsum_ratio / <特徵>` | 5 | 134 |
| 浮點 | `ut_corr_pca_extraction_result.json / delta_norm / <特徵>` | 5 | 85 |
| 浮點 | `ut_corr_pca_extraction_result.json / feature_pct / <特徵>` | 5 | 164 |
| 浮點 | `ut_corr_pca_extraction_result.json / feature_scores / <特徵>` | 5 | 157 |
| 浮點 | `ut_corr_pca_extraction_result.json / pca_norm / <特徵>` | 5 | 156 |
| 浮點 | `weighted_contributions.json / <樣本> / SPE_feature / [n] / final_score` | 5 | 226 |
| 浮點 | `weighted_contributions.json / <樣本> / SPE_feature / [n] / global_weight(%)` | 5 | 266 |
| 浮點 | `weighted_contributions.json / <樣本> / SPE_feature / [n] / raw_score` | 5 | 219 |
| 浮點 | `weighted_contributions.json / <樣本> / T2_feature / [n] / final_score` | 5 | 229 |
| 浮點 | `weighted_contributions.json / <樣本> / T2_feature / [n] / global_weight(%)` | 5 | 272 |
| 浮點 | `weighted_contributions.json / <樣本> / T2_feature / [n] / raw_score` | 5 | 214 |
| 隨機識別碼 | `serialized_events / <樣本> / event_id` | 5 | 55 |

### C3 每日模式與客訴模式一次全送

- 次數：2；每次比較的值：1588 個
- 每一次都與第 1 次逐位元相同的結果檔：3 個
- 事件檔名與第 1 次相同：2 / 2
- 各分類的差異個數（所有次數合計）：沒有差異
- 浮點類差異的最大相對差：0.0e+00

### C3 一次全送與分 3 批

- 次數：2；每次比較的值：1588 個
- 每一次都與第 1 次逐位元相同的結果檔：2 個
- `weighted_contributions.json`：1 / 2 次與第 1 次逐位元相同
- 事件檔名與第 1 次相同：2 / 2
- 各分類的差異個數（所有次數合計）：{"其他": 99}
- 浮點類差異的最大相對差：0.0e+00

| 分類 | 欄位 | 出現的次數（幾次執行） | 差異個數 |
|---|---|---:|---:|
| 其他 | `weighted_contributions.json / <樣本> / SPE_feature / [n] / global_weight(%)` | 1 | 49 |
| 其他 | `weighted_contributions.json / <樣本> / T2_feature / [n] / global_weight(%)` | 1 | 50 |

### C3 一次全送與每列一批

- 次數：2；每次比較的值：1588 個
- 每一次都與第 1 次逐位元相同的結果檔：1 個
- `pca_spe_t2.json`：1 / 2 次與第 1 次逐位元相同
- `weighted_contributions.json`：1 / 2 次與第 1 次逐位元相同
- 事件檔名與第 1 次相同：2 / 2
- 各分類的差異個數（所有次數合計）：{"浮點": 478, "其他": 96}
- 浮點類差異的最大相對差：1.0e-14
- T2、SPE 特徵名次不同 4 處、前 10 名成員不同 0 處；這些特徵的分數與最接近的另一個特徵的相對差最大 1.7e-16

| 分類 | 欄位 | 出現的次數（幾次執行） | 差異個數 |
|---|---|---:|---:|
| 其他 | `pca_spe_t2.json / <樣本> / SPE_feature / <特徵> / rank` | 1 | 2 |
| 其他 | `pca_spe_t2.json / <樣本> / T2_feature / <特徵> / rank` | 1 | 2 |
| 其他 | `weighted_contributions.json / <樣本> / SPE_feature / [n] / global_weight(%)` | 1 | 44 |
| 其他 | `weighted_contributions.json / <樣本> / T2_feature / [n] / feature` | 1 | 3 |
| 其他 | `weighted_contributions.json / <樣本> / T2_feature / [n] / final_rank` | 1 | 2 |
| 其他 | `weighted_contributions.json / <樣本> / T2_feature / [n] / global_weight(%)` | 1 | 41 |
| 其他 | `weighted_contributions.json / <樣本> / T2_feature / [n] / original_rank` | 1 | 2 |
| 浮點 | `pca_spe_t2.json / <樣本> / SPE` | 1 | 8 |
| 浮點 | `pca_spe_t2.json / <樣本> / SPE_feature / <特徵> / raw` | 1 | 91 |
| 浮點 | `pca_spe_t2.json / <樣本> / SPE_feature / <特徵> / score` | 1 | 97 |
| 浮點 | `pca_spe_t2.json / <樣本> / T2` | 1 | 8 |
| 浮點 | `pca_spe_t2.json / <樣本> / T2_feature / <特徵> / raw` | 1 | 66 |
| 浮點 | `pca_spe_t2.json / <樣本> / T2_feature / <特徵> / score` | 1 | 68 |
| 浮點 | `weighted_contributions.json / <樣本> / SPE_feature / [n] / final_score` | 1 | 44 |
| 浮點 | `weighted_contributions.json / <樣本> / SPE_feature / [n] / raw_score` | 1 | 43 |
| 浮點 | `weighted_contributions.json / <樣本> / T2_feature / [n] / final_score` | 1 | 27 |
| 浮點 | `weighted_contributions.json / <樣本> / T2_feature / [n] / raw_score` | 1 | 26 |

### 內容完全相同的數值欄位

- `Actual Temp_C1(℃)`、`Actual Temp_C2(℃)`
- `Actual Temp_Top(℃)`、`Actual Temp_Mid(℃)`、`Actual Temp_Bottom(℃)`
- `Heat gun temperature`、`Rewind torque`
