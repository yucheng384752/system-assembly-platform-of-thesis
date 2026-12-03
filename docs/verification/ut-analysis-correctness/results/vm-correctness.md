| 編號 | 輸出 | 結果 | 比對的值 | 不符 | 臨界 | 最大相對誤差 | 說明 |
|---|---|---|---:|---:|---:|---:|---|
| P01 | 清理後的資料列數 | 通過 | 1 | 0 | 0 | 0.0e+00 |  |
| P02 | 待查樣本數 | 通過 | 1 | 0 | 0 | 0.0e+00 |  |
| P03 | 正常基準數 | 通過 | 1 | 0 | 0 | 0.0e+00 |  |
| P04 | 資料中找不到的數值特徵數 | 通過 | 1 | 0 | 0 | 0.0e+00 |  |
| A01 | count | 通過 | 38 | 0 | 0 | 0.0e+00 |  |
| A02 | mean | 通過 | 37 | 0 | 0 | 0.0e+00 |  |
| A03 | median | 通過 | 37 | 0 | 0 | 0.0e+00 |  |
| A04 | population_std | 通過 | 37 | 0 | 0 | 0.0e+00 |  |
| A05 | sample_std | 通過 | 37 | 0 | 0 | 1.1e-16 |  |
| A06 | cv | 通過 | 37 | 0 | 0 | 0.0e+00 |  |
| A07 | min | 通過 | 37 | 0 | 0 | 0.0e+00 |  |
| A08 | max | 通過 | 37 | 0 | 0 | 0.0e+00 |  |
| A09 | iqr | 通過 | 111 | 0 | 0 | 0.0e+00 |  |
| A10 | bound | 通過 | 74 | 0 | 0 | 0.0e+00 |  |
| A11 | skewness | 形狀不符 | 111 | 0 | 0 | 0.0e+00 | 11 個特徵的值個數與定義不同（都是基準中沒有變異的特徵：是）；Semi-finished Sheet Width(mm)：4 個值，定義是 3 個；Actual Temp_C1(℃)：4 個值，定義是 3 個；Actual Temp_C2(℃)：4 個值，定義是 3 個；...共 11 個 |
| A12 | kurtosis | 通過 | 74 | 0 | 0 | 0.0e+00 |  |
| A13 | 類別分布 | 通過 | 136 | 0 | 0 | 0.0e+00 |  |
| A14 | IQR 超界判定 | 通過 | 408 | 0 | 0 | 0.0e+00 |  |
| A15 | 超界紀錄的值與範圍 | 通過 | 42 | 0 | 0 | 0.0e+00 |  |
| A16 | corr_normal（正常基準的相關係數） | 不符 | 1369 | 645 | 0 | 2.0e+00 | 與對調後的定義（待查樣本的相關係數）比對：0 格不符；例：Semi-finished Length(M) × Weight(Kg)、Semi-finished Length(M) × Actual Temp_C3(℃)、Semi-finished Length(M) × Actual Temp_C4(℃) |
| A17 | corr_abnormal（待查樣本的相關係數） | 不符 | 1369 | 645 | 0 | 2.0e+00 | 與對調後的定義（正常基準的相關係數）比對：0 格不符；例：Semi-finished Length(M) × Weight(Kg)、Semi-finished Length(M) × Actual Temp_C3(℃)、Semi-finished Length(M) × Actual Temp_C4(℃) |
| A18 | delta_corr（待查樣本減正常基準） | 不符 | 1369 | 594 | 0 | 2.0e+00 | 與對調後的定義（正常基準減待查樣本）比對：0 格不符；例：Semi-finished Length(M) × Weight(Kg)、Semi-finished Length(M) × Actual Temp_C3(℃)、Semi-finished Length(M) × Actual Temp_C4(℃) |
| A19 | 主成分數 | 通過 | 1 | 0 | 0 | 0.0e+00 |  |
| A20 | 負荷量（整個主成分差一個正負號視為相同） | 通過 | 520 | 0 | 0 | 7.5e-12 |  |
| A21 | contribution | 通過 | 37 | 0 | 0 | 1.3e-14 |  |
| A22 | T2 | 通過 | 11 | 0 | 0 | 4.0e-15 |  |
| A23 | T2_UCL | 通過 | 11 | 0 | 0 | 4.2e-16 |  |
| A24 | is_T2_Outlier | 通過 | 11 | 0 | 0 | 0.0e+00 |  |
| A25 | SPE | 通過 | 11 | 0 | 0 | 4.1e-13 |  |
| A26 | SPE_UCL | 通過 | 11 | 0 | 0 | 2.1e-13 |  |
| A27 | is_SPE_Outlier | 通過 | 11 | 0 | 0 | 0.0e+00 |  |
| A28 | T2_feature 前 10 名（raw、score、名次） | 通過 | 549 | 0 | 0 | 1.9e-12 |  |
| A29 | SPE_feature 前 10 名（raw、score、名次） | 通過 | 548 | 0 | 0 | 1.2e-11 |  |
| A30 | delta_norm | 通過 | 21 | 0 | 0 | 4.4e-13 |  |
| A31 | pca_norm | 通過 | 38 | 0 | 0 | 1.2e-14 |  |
| A32 | feature_scores | 通過 | 38 | 0 | 0 | 1.1e-13 |  |
| A33 | feature_pct、cumsum_ratio | 通過 | 112 | 0 | 0 | 1.0e-13 |  |
| A34 | selected_features | 通過 | 2 | 0 | 0 | 0.0e+00 |  |
| A35 | boundary_count | 通過 | 25 | 0 | 0 | 0.0e+00 |  |
| A36 | t2_score、spe_score（只累計異常樣本） | 不符 | 50 | 43 | 0 | 1.0e+00 | 與「所有樣本都累加，不只異常樣本」的算法比對：0 個值不符；例：t2_score／Actual Temp_Bottom(℃)、t2_score／Actual Temp_C3(℃)、t2_score／Actual Temp_C4(℃) |
| A37 | final_raw_score | 不符 | 25 | 24 | 0 | 1.0e+00 | 與「所有樣本都累加，不只異常樣本」的算法比對：0 個值不符；例：final_raw_score／Actual Temp_Bottom(℃)、final_raw_score／Actual Temp_C3(℃)、final_raw_score／Actual Temp_C4(℃) |
| A38 | x_T2、x_SPE | 通過 | 22 | 0 | 0 | 0.0e+00 |  |
| A39 | 加權前 5 名特徵與 final_score | 通過 | 462 | 0 | 0 | 6.5e-13 |  |
| A40 | final_rank | 通過 | 110 | 0 | 0 | 0.0e+00 |  |
| A41 | 事件數與對應的樣本 | 通過 | 4 | 0 | 0 | 0.0e+00 |  |
| A42 | 事件的情境欄位 | 通過 | 99 | 0 | 0 | 0.0e+00 |  |
| A43 | 事件內的 IQR 超界與 T2、SPE 摘要 | 通過 | 99 | 0 | 0 | 4.1e-13 |  |
| A44 | 事件內各特徵的 csv_measurement | 通過 | 132 | 0 | 0 | 0.0e+00 |  |
| B01 | 分布庫的不良代碼與 sample_count | 沒有結果檔 | 0 | 0 | 0 | 0.0e+00 |  |
| B02 | anomaly_profile | 沒有結果檔 | 0 | 0 | 0 | 0.0e+00 |  |
| B03 | t2_profile、spe_profile | 沒有結果檔 | 0 | 0 | 0 | 0.0e+00 |  |
| B04 | 分條機、卷號、檢驗、品管、機台的分布 | 沒有結果檔 | 0 | 0 | 0 | 0.0e+00 |  |
