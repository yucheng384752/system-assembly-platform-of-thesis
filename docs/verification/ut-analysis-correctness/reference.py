"""獨立參考實作：從定義重算 analytical-four 第一層（統計與異常診斷）與第二層每日模式的可驗算輸出。

用法：python reference.py <分析輸入資料夾> <輸出資料夾>
  分析輸入資料夾內需有 current_daily.csv 與 analysis_config.json（由 ut-deidentified-system-run/build_analysis.py 產生）。
  輸出 reference.json（標準答案）。輸出含去識別化資料的個別數值，請放在 repo 之外。

獨立性原則（D244）：
  - 不匯入 kits/ 之下的任何程式，也不匯入 pandas 與 scikit-learn。
  - CSV 以標準函式庫 csv 讀取；加總用 math.fsum；主成分用共變異數矩陣的特徵分解（numpy.linalg.eigh），
    不用奇異值分解；F 分布分位數由不完全 Beta 函數的反函數換算（scipy.special.betaincinv）。
  - 每一項都依 README 第 3 節寫下的定義計算，不參照 Kit 的實際輸出調整。
"""
import csv
import io
import json
import math
import os
import sys

import numpy as np
from scipy.special import betaincinv

# pandas.read_csv 預設會當成空值的字樣。參考實作只把空字串當空值，另外回報資料中有幾格是這些字樣，
# 讓「空值的認定不同」這個可能的差異來源看得見。
PANDAS_NA_TOKENS = {'#N/A', '#N/A N/A', '#NA', '-1.#IND', '-1.#QNAN', '-NaN', '-nan', '1.#IND', '1.#QNAN', '<NA>', 'N/A', 'NA',
                    'NULL', 'NaN', 'None', 'n/a', 'nan', 'null'}
CATEGORY_GROUPS = ('Man', 'Machine', 'Material', 'Method', 'Environment', 'Measurement')


def read_config(path):
    config = json.load(io.open(path, encoding='utf-8'))
    if config.get('observer') != 'All':
        raise SystemExit('參考實作只處理 observer 為 All 的設定')
    numerical, categorical, target, identifier = [], [], '', ''
    for stage in config['feature'].values():  # 依設定檔的順序合併各站
        numerical += stage.get('numerical', [])
        for group in stage.get('categorical', {}).values():
            categorical += [c for c in group if c not in categorical]
        target = stage.get('target') or target
        identifier = stage.get('id') or identifier
    return {'numerical': numerical, 'categorical': categorical, 'target': target, 'id': identifier,
            'method': config.get('method'), 'mode': config.get('mode')}


def read_rows(path):
    table = list(csv.reader(io.open(path, encoding='utf-8-sig', newline='')))
    return table[0], [dict(zip(table[0], row)) for row in table[1:]]


def number(text):
    value = float(text)
    return int(value) if value.is_integer() and '.' not in text and 'e' not in text.lower() else value


def clean(header, rows, feature):
    """選出分析欄位、去掉整欄皆空的欄位、去掉任一格為空的資料列（README 3.1）。"""
    wanted = feature['numerical'] + feature['categorical'] + [feature['target'], feature['id']]
    columns = [c for c in wanted if c in header]
    columns = [c for c in columns if any(row[c] != '' for row in rows)]
    kept = [row for row in rows if all(row[c] != '' for c in columns)]
    na_like = sum(1 for row in rows for c in columns if row[c] in PANDAS_NA_TOKENS)
    return columns, kept, {'rowsRead': len(rows), 'rowsAfterCleaning': len(kept), 'cellsThatPandasWouldReadAsEmpty': na_like,
                           'configuredColumnsMissing': [c for c in wanted if c not in header]}


def quartile_by_position(ordered, q):
    return ordered[int(len(ordered) * q)]


def quartile_linear(ordered, q):
    position = (len(ordered) - 1) * q
    low = math.floor(position)
    high = min(low + 1, len(ordered) - 1)
    return ordered[low] + (ordered[high] - ordered[low]) * (position - low)


def summary(values):
    """單一數值欄位的摘要統計（README 3.2）。"""
    n = len(values)
    ordered = sorted(values)
    mean = math.fsum(values) / n
    moment = lambda k: math.fsum((x - mean) ** k for x in values) / n
    m2, m3, m4 = moment(2), moment(3), moment(4)
    constant = ordered[0] == ordered[-1]
    population_std = 0.0 if constant else math.sqrt(m2)
    sample_std = 0.0 if constant or n < 2 else math.sqrt(math.fsum((x - mean) ** 2 for x in values) / (n - 1))
    median = ordered[n // 2] if n % 2 else (ordered[n // 2 - 1] + ordered[n // 2]) / 2
    q1, q2, q3 = (quartile_by_position(ordered, q) for q in (0.25, 0.5, 0.75))
    spread = q3 - q1
    return {
        'count': n, 'mean': mean, 'median': median, 'population_std': population_std, 'sample_std': sample_std,
        'cv': 0 if mean == 0 else population_std / mean, 'min': ordered[0], 'max': ordered[-1],
        'iqr': [q1, q2, q3], 'bound': [q3 + 1.5 * spread, q1 - 1.5 * spread],
        # 標準差為 0 時偏度與峰度沒有定義，依 Kit 文件的慣例記為 0。
        'skewness': [0, 0, 0] if constant else [m3 / population_std ** 3, m2, m3],
        'kurtosis': [0, 0] if constant else [m4 / population_std ** 4 - 3, m4],
        'constant': constant,
        # 對照用：教科書常見的線性內插四分位數（numpy 預設）算出的界限，不是 Kit 的定義。
        'boundLinear': [quartile_linear(ordered, .75) + 1.5 * (quartile_linear(ordered, .75) - quartile_linear(ordered, .25)),
                        quartile_linear(ordered, .25) - 1.5 * (quartile_linear(ordered, .75) - quartile_linear(ordered, .25))],
    }


def pearson(matrix):
    """各欄兩兩的皮爾森相關係數；任一欄沒有變異時為 None。"""
    centered = matrix - matrix.mean(axis=0)
    norm = np.sqrt((centered ** 2).sum(axis=0))
    varies = matrix.max(axis=0) != matrix.min(axis=0)
    size = matrix.shape[1]
    result = [[None] * size for _ in range(size)]
    for i in range(size):
        for j in range(size):
            if varies[i] and varies[j] and matrix.shape[0] > 1:
                result[i][j] = float((centered[:, i] * centered[:, j]).sum() / (norm[i] * norm[j]))
    return result


def f_quantile(p, d1, d2):
    x = betaincinv(d1 / 2.0, d2 / 2.0, p)
    return d2 * x / (d1 * (1 - x))


def percentile_linear(values, percent):
    return quartile_linear(sorted(values), percent / 100.0)


def ranks(scores):
    """名次 = 分數嚴格較高的特徵數加 1（同分同名次；Kit 對同分的先後沒有定義）。"""
    return [1 + sum(1 for other in scores if other > score) for score in scores]


def main():
    source, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    feature = read_config(os.path.join(source, 'analysis_config.json'))
    if feature['mode'] != 'daily' or feature['method'] != 'IQR Thresholds':
        raise SystemExit('參考實作只處理每日模式與 IQR 門檻')
    header, rows = read_rows(os.path.join(source, 'current_daily.csv'))
    columns, rows, preparation = clean(header, rows, feature)
    numerical = [c for c in feature['numerical'] if c in columns]
    categorical = [c for c in feature['categorical'] if c in columns]
    target, identifier = feature['target'], feature['id']

    # 3.1 切分：目標欄位的值由小到大，第一組是待查樣本，第二組是正常基準。
    groups = sorted({number(row[target]) for row in rows})
    if len(groups) != 2:
        raise SystemExit('目標欄位必須恰有兩種值，實際有 %d 種' % len(groups))
    sample = [row for row in rows if number(row[target]) == groups[0]]
    baseline = [row for row in rows if number(row[target]) == groups[1]]
    preparation.update({'targetValues': groups, 'sampleRows': len(sample), 'baselineRows': len(baseline),
                        'numericalFeatures': len(numerical), 'categoricalFeatures': len(categorical),
                        'sampleIdsUnique': len({row[identifier] for row in sample}) == len(sample)})
    ids = [row[identifier] for row in sample]

    # 3.2 基準統計
    statistics = {c: summary([number(row[c]) for row in baseline]) for c in numerical}

    # 3.3 類別分布：每個類別值之下，目標各值的比例、總筆數與目標為 0 的筆數（全部資料列）。
    distribution = {}
    for c in categorical:
        if c == target:
            continue
        distribution[c] = {}
        for value in sorted({row[c] for row in rows}):
            members = [row for row in rows if row[c] == value]
            entry = {str(g): sum(1 for row in members if number(row[target]) == g) / len(members) for g in groups}
            entry.update({'total_count': len(members), 'count_0': sum(1 for row in members if number(row[target]) == 0)})
            distribution[c][value] = entry

    # 3.4 IQR 超界
    outliers, outliers_linear = {}, {}
    for row in sample:
        found, found_linear = {}, []
        for c in numerical:
            value = number(row[c])
            upper, lower = statistics[c]['bound']
            if value < lower or value > upper:
                found[c] = {'value': value, 'range': [lower, upper], 'side': 'below' if value < lower else 'above'}
            upper, lower = statistics[c]['boundLinear']
            if value < lower or value > upper:
                found_linear.append(c)
        outliers[row[identifier]], outliers_linear[row[identifier]] = found, sorted(found_linear)

    # 3.5 相關係數
    x_sample = np.array([[float(row[c]) for c in numerical] for row in sample])
    x_base = np.array([[float(row[c]) for c in numerical] for row in baseline])
    corr_sample, corr_base = pearson(x_sample), pearson(x_base)
    as_dict = lambda m: {a: {b: m[j][i] for j, b in enumerate(numerical)} for i, a in enumerate(numerical)}
    difference = [[None if corr_base[i][j] is None or corr_sample[i][j] is None else corr_base[i][j] - corr_sample[i][j]
                   for j in range(len(numerical))] for i in range(len(numerical))]

    # 3.6 主成分：以基準的平均與母體標準差標準化（沒有變異的欄位除以 1），對基準做主成分分析。
    mean = x_base.mean(axis=0)
    scale = np.sqrt(((x_base - mean) ** 2).mean(axis=0))
    scale[x_base.max(axis=0) == x_base.min(axis=0)] = 1.0
    z_base, z_sample = (x_base - mean) / scale, (x_sample - mean) / scale
    centre = z_base.mean(axis=0)
    n = z_base.shape[0]
    covariance = (z_base - centre).T @ (z_base - centre) / (n - 1)
    eigenvalues, eigenvectors = np.linalg.eigh(covariance)
    order = np.argsort(eigenvalues)[::-1]
    eigenvalues, eigenvectors = np.clip(eigenvalues[order], 0, None), eigenvectors[:, order]
    ratio = eigenvalues / eigenvalues.sum()
    cumulative = np.cumsum(ratio)
    k = int(np.argmax(cumulative >= 0.95)) + 1
    p, lam, kept_ratio = eigenvectors[:, :k], eigenvalues[:k], ratio[:k]
    contribution = (p ** 2 * kept_ratio).sum(axis=1)
    contribution = contribution / contribution.sum()

    # 3.7 T2 與 SPE
    alpha = 0.05
    t2_limit = k * (n - 1) / (n - k) * f_quantile(1 - alpha, k, n - k) if n > k else math.inf
    base_scores = (z_base - centre) @ p
    spe_base = ((z_base - base_scores @ p.T) ** 2).sum(axis=1)
    spe_limit = percentile_linear(spe_base.tolist(), 100 * (1 - alpha))
    scores = (z_sample - centre) @ p
    t2 = (scores ** 2 / lam).sum(axis=1)
    t2_parts = ((scores / lam) @ p.T) * z_sample
    residual = (z_sample - scores @ p.T) ** 2
    spe = residual.sum(axis=1)
    diagnostics = {}
    for i, sample_id in enumerate(ids):
        t2_score = np.abs(t2_parts[i]) / np.abs(t2_parts[i]).max()
        spe_score = residual[i] / residual[i].max()
        diagnostics[sample_id] = {
            'T2': float(t2[i]), 'SPE': float(spe[i]), 'T2_UCL': float(t2_limit), 'SPE_UCL': float(spe_limit),
            'is_T2_Outlier': bool(t2[i] > t2_limit), 'is_SPE_Outlier': bool(spe[i] > spe_limit),
            'T2_feature': {c: {'raw': float(t2_parts[i][j]), 'score': float(t2_score[j]), 'rank': r}
                           for j, (c, r) in enumerate(zip(numerical, ranks(t2_score.tolist())))},
            'SPE_feature': {c: {'raw': float(residual[i][j]), 'score': float(spe_score[j]), 'rank': r}
                            for j, (c, r) in enumerate(zip(numerical, ranks(spe_score.tolist())))},
        }

    # 3.8 特徵重要性：相關差異（絕對值大於 0.5 的非對角項，取每個特徵的最大值）與主成分貢獻合併。
    delta_score = {}
    for i, a in enumerate(numerical):
        for j, b in enumerate(numerical):
            value = abs(difference[i][j]) if difference[i][j] is not None else 0.0
            if i != j and value > 0.5:
                delta_score[a] = max(delta_score.get(a, 0.0), value)
                delta_score[b] = max(delta_score.get(b, 0.0), value)
    pca_norm = {c: float(contribution[j] / contribution.max()) for j, c in enumerate(numerical)}
    if delta_score:
        low, high = min(delta_score.values()), max(delta_score.values())
        delta_norm = {c: (v - low) / (high - low) if high != low else 0.0 for c, v in delta_score.items()}
    else:
        delta_norm = {}
    importance = {c: 0.6 * pca_norm.get(c, 0) + 0.4 * delta_norm.get(c, 0) for c in numerical}
    ordered = sorted(importance.items(), key=lambda item: -item[1])
    total = math.fsum(v for _, v in ordered)
    percent = {c: v / total * 100 for c, v in ordered}
    running, cumulative_percent = 0.0, {}
    for c, _ in ordered:
        running += percent[c]
        cumulative_percent[c] = running
    reached = [index for index, (c, _) in enumerate(ordered) if cumulative_percent[c] >= 80]
    selected = [c for c, _ in ordered[:reached[0] + 1]] if reached else [c for c, _ in ordered]

    # 3.9 超界次數與 T2、SPE 分數彙總：只累計被判為 T2（或 SPE）異常的樣本。
    boundary_count, t2_total, spe_total = {}, {}, {}
    for sample_id in ids:
        for c in outliers[sample_id]:
            boundary_count[c] = boundary_count.get(c, 0) + 1
        record = diagnostics[sample_id]
        for flag, key, bucket in (('is_T2_Outlier', 'T2_feature', t2_total), ('is_SPE_Outlier', 'SPE_feature', spe_total)):
            if record[flag]:
                for c, info in record[key].items():
                    if info['rank'] <= 10:
                        bucket[c] = bucket.get(c, 0.0) + info['score']
    merged = {c: {'boundary_count': boundary_count.get(c, 0), 'spe_score': spe_total.get(c, 0), 't2_score': t2_total.get(c, 0),
                  'final_raw_score': 0.4 * boundary_count.get(c, 0) + 0.3 * spe_total.get(c, 0) + 0.3 * t2_total.get(c, 0)}
              for c in set(boundary_count) | set(t2_total) | set(spe_total)}

    # 3.10 加權排名：每個樣本取 T2、SPE 前 10 名的特徵，分數 = 調節係數 x 特徵分數 x max(權重 / 100, 0.01)，取前 5 名。
    clip = lambda value: max(0.3, min(value, 2.0))
    weighted = {}
    for sample_id in ids:
        record = diagnostics[sample_id]
        factors = {'T2_feature': clip(record['T2'] / record['T2_UCL']) if record['T2_UCL'] > 0 else 1.0,
                   'SPE_feature': clip((record['SPE'] / record['SPE_UCL']) ** 1.5) if record['SPE_UCL'] > 0 else 1.0}
        entry = {'x_T2': round(factors['T2_feature'], 3), 'x_SPE': round(factors['SPE_feature'], 3)}
        for key, factor in factors.items():
            candidates = [{'feature': c, 'raw_score': info['score'], 'weight': importance.get(c, 0.0),
                           'final_score': factor * info['score'] * max(importance.get(c, 0.0) / 100.0, 0.01)}
                          for c, info in record[key].items() if info['rank'] <= 10]
            candidates.sort(key=lambda item: -item['final_score'])
            top = candidates[:5]
            for item in top:
                item['final_rank'] = 1 + sum(1 for other in top if other['final_score'] > item['final_score'])
            entry[key] = top
        weighted[sample_id] = entry
    weight_matters = any(v / 100.0 > 0.01 for v in importance.values())

    # 3.11 事件的情境欄位（清理後仍在的欄位才有值）
    present = lambda row, c: row[c] if c in columns else None
    context = {row[identifier]: {
        'Produce_No.': row[identifier], 'Material': present(row, 'P1.Material'), 'Slitting machine': present(row, 'Slitting machine'),
        'Winder number': present(row, 'Winder number'), 'Quality inspection': present(row, 'Quality inspection'),
        'Quality control': present(row, 'Quality control'), 'P3.Machine_No.': present(row, 'P3.Machine_No.'),
        'P1.Machine_No.': present(row, 'P1.Machine_No.'), 'P3.NG_code': present(row, 'P3.NG_code')} for row in sample}

    # 4.1 第二層每日模式：依不良代碼累計的分布庫（確定性的計數規則）。
    invalid = {'', '0', 'null', 'nan', 'none'}
    fields = {'machine_profile': 'P1.Machine_No.', 'slitting_machine_profile': 'Slitting machine', 'winder_profile': 'Winder number',
              'quality_inspection_profile': 'Quality inspection', 'quality_control_profile': 'Quality control', 'p3_machine_profile': 'P3.Machine_No.'}
    tallies = {}
    for sample_id in ids:
        code = context[sample_id]['P3.NG_code']
        if code is None or code == '':
            continue
        tally = tallies.setdefault(code, {'sample_count': 0, 'anomaly_profile': {}, 't2_profile': {}, 'spe_profile': {}, **{k: {} for k in fields}})
        tally['sample_count'] += 1
        for c in outliers[sample_id]:
            tally['anomaly_profile'][c] = tally['anomaly_profile'].get(c, 0) + 1
        for key, profile in (('T2_feature', 't2_profile'), ('SPE_feature', 'spe_profile')):
            for position, item in enumerate(weighted[sample_id][key][:3]):
                tally[profile][item['feature']] = tally[profile].get(item['feature'], 0) + 3 - position
        for profile, column in fields.items():
            value = context[sample_id][column]
            if value is not None and value.strip().lower() not in invalid:
                tally[profile][value] = tally[profile].get(value, 0) + 1
    known_base = {}
    for code, tally in tallies.items():
        known_base[code] = {'sample_count': tally['sample_count']}
        for profile, counts in tally.items():
            if profile != 'sample_count':
                subtotal = sum(counts.values())
                known_base[code][profile] = {k: round(v / subtotal, 2) for k, v in counts.items()} if subtotal else {}

    reference = {
        'format': 'ut-analysis-reference', 'version': 1,
        'preparation': preparation, 'sampleIds': ids, 'configuredNumerical': feature['numerical'], 'numerical': numerical, 'categorical': categorical,
        'statistics': statistics, 'categoricalDistribution': distribution,
        'outliers': outliers, 'outliersWithLinearQuartiles': outliers_linear,
        'correlation': {'baseline': as_dict(corr_base), 'sample': as_dict(corr_sample), 'baselineMinusSample': as_dict(difference)},
        'pca': {'n_components': k, 'explained_variance_ratio': kept_ratio.tolist(), 'cumulative_variance': cumulative.tolist(),
                'contribution': {c: float(contribution[j]) for j, c in enumerate(numerical)},
                'loadings': {c: [float(v) for v in p[j]] for j, c in enumerate(numerical)}},
        'diagnostics': diagnostics,
        'importance': {'delta_score': delta_score, 'pca_norm': pca_norm, 'delta_norm': delta_norm, 'feature_scores': dict(ordered),
                       'feature_pct': percent, 'cumsum_ratio': cumulative_percent, 'selected_features': selected},
        'merged': merged, 'weighted': weighted, 'weightChangesAnyScore': weight_matters,
        'context': context, 'knownBase': known_base,
    }
    with io.open(os.path.join(out, 'reference.json'), 'w', encoding='utf-8') as stream:
        json.dump(reference, stream, ensure_ascii=False, indent=1)
    print(json.dumps({'preparation': preparation, 'n_components': k,
                      'samplesWithOutlier': sum(1 for v in outliers.values() if v),
                      't2Outliers': sum(1 for v in diagnostics.values() if v['is_T2_Outlier']),
                      'speOutliers': sum(1 for v in diagnostics.values() if v['is_SPE_Outlier']),
                      'constantBaselineFeatures': sum(1 for v in statistics.values() if v['constant']),
                      'weightChangesAnyScore': weight_matters}, ensure_ascii=False))


main()
