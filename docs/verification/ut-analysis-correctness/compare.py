"""把 analytical-four 的結果檔與獨立參考實作的標準答案逐項比對，輸出通過與否的表。

用法：python compare.py <reference.json> <結果檔資料夾> <分析輸入資料夾> <輸出資料夾>
  - 結果檔資料夾：run_kit.py 的 <輸出>/results，或第二階段由系統介面取回的結果檔（同樣的檔名）。
  - 分析輸入資料夾：只用來核對事件裡的量測值（A44）。
  - 輸出 correctness.json 與 correctness.md。只寫項目、個數、欄位名稱與誤差，不寫資料列與個別量測值；
    樣本以「樣本 n」（在標準答案中的順序）表示，不寫產品編號。
項目編號、定義、容許誤差與判定規則見 README 第 3、4、6 節。只用標準函式庫。
"""
import csv
import glob
import io
import json
import math
import os
import sys

REFERENCE, RESULTS, SOURCE, OUT = sys.argv[1:5]
ref = json.load(io.open(REFERENCE, encoding='utf-8'))
STAT = (1e-9, 1e-12)      # 摘要統計與比例
MATRIX = (1e-6, 1e-9)     # 由矩陣運算得出的值
ROUNDED3 = (0.0, 1e-3 + 1e-12)
ROUNDED2 = (0.0, 1e-2 + 1e-12)
IDS = ref['sampleIds']
LABEL = {sample_id: '樣本 %d' % (index + 1) for index, sample_id in enumerate(IDS)}
FEATURES = ref['numerical']


def load(name):
    path = os.path.join(RESULTS, name)
    return json.load(io.open(path, encoding='utf-8')) if os.path.isfile(path) else None


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def close(a, b, tolerance):
    if a is None or b is None:
        return a is None and b is None
    if not (is_number(a) and is_number(b)):
        return a == b
    if math.isnan(a) or math.isnan(b):
        return math.isnan(a) and math.isnan(b)
    return abs(a - b) <= tolerance[0] * max(abs(a), abs(b)) + tolerance[1]


def text(value):
    """情境欄位的比較：數字不分整數與小數的寫法，其餘以文字比較。"""
    if value is None:
        return None
    try:
        return repr(float(value))
    except (TypeError, ValueError):
        return str(value)


class Check:
    def __init__(self, code, name, source):
        self.code, self.name, self.source = code, name, source
        self.checked = self.mismatched = self.borderline = 0
        self.max_relative = 0.0
        self.examples, self.notes, self.shape = [], [], []
        self.missing = False

    def value(self, where, kit, reference, tolerance=None):
        self.checked += 1
        if is_number(kit) and is_number(reference) and not (math.isnan(kit) or math.isnan(reference)):
            scale = max(abs(kit), abs(reference))
            # 兩邊都接近 0 的值不計入相對誤差（由絕對誤差門檻把關），否則 1e-17 對 0 會算成 100%。
            if scale > 1e-6:
                self.max_relative = max(self.max_relative, abs(kit - reference) / scale)
        ok = close(kit, reference, tolerance) if tolerance else kit == reference
        if not ok:
            self.fail(where)
        return ok

    def fail(self, where):
        self.mismatched += 1
        if len(self.examples) < 5:
            self.examples.append(where)

    def exact(self, where, kit, reference):
        return self.value(where, kit, reference)

    def result(self):
        if self.missing:
            status = '沒有結果檔'
        elif self.mismatched:
            status = '不符'
        elif self.shape:
            status = '形狀不符'
        elif self.borderline:
            status = '臨界'
        else:
            status = '通過'
        return {'id': self.code, 'name': self.name, 'file': self.source, 'status': status, 'checked': self.checked,
                'mismatched': self.mismatched, 'borderline': self.borderline, 'maxRelativeError': self.max_relative,
                'examples': self.examples, 'shape': self.shape, 'notes': self.notes}


checks = []


def check(code, name, source):
    item = Check(code, name, source)
    checks.append(item)
    return item


# ---- 資料整理 ----------------------------------------------------------------------------------------------------
baseline = load('baseline.json')
categorical = load('categorical_statistics.json')
spe_t2 = load('pca_spe_t2.json')
prep = ref['preparation']
first_category = next(iter(categorical.values())) if categorical else {}
for code, name, kit, expected in (
        ('P01', '清理後的資料列數', sum(v['total_count'] for v in first_category.values()) if categorical else None, prep['rowsAfterCleaning']),
        ('P02', '待查樣本數', len(spe_t2) if spe_t2 is not None else None, prep['sampleRows']),
        ('P03', '正常基準數', next(iter(baseline.values()))['count'] if baseline else None, prep['baselineRows']),
        ('P04', '資料中找不到的數值特徵數', len([c for c in ref['configuredNumerical'] if c not in baseline]) if baseline else None,
         len(ref['configuredNumerical']) - len(FEATURES))):
    item = check(code, name, '由結果檔推得')
    item.missing = kit is None
    if kit is not None:
        item.exact(name, kit, expected)

# ---- 3.2 摘要統計 ------------------------------------------------------------------------------------------------
SCALARS = (('A01', 'count', None), ('A02', 'mean', STAT), ('A03', 'median', STAT), ('A04', 'population_std', STAT), ('A05', 'sample_std', STAT),
           ('A06', 'cv', STAT), ('A07', 'min', STAT), ('A08', 'max', STAT))
for code, key, tolerance in SCALARS:
    item = check(code, key, 'baseline.json')
    item.missing = baseline is None
    for feature in FEATURES if baseline else []:
        if feature not in baseline:
            item.fail('%s：結果檔沒有這個特徵' % feature)
            continue
        item.value(feature, baseline[feature][key], ref['statistics'][feature][key], tolerance)
for code, key in (('A09', 'iqr'), ('A10', 'bound'), ('A11', 'skewness'), ('A12', 'kurtosis')):
    item = check(code, key, 'baseline.json')
    item.missing = baseline is None
    for feature in FEATURES if baseline else []:
        kit, expected = list(baseline[feature][key]), ref['statistics'][feature][key]
        if len(kit) != len(expected):
            item.shape.append('%s：%d 個值，定義是 %d 個' % (feature, len(kit), len(expected)))
        for index, reference_value in enumerate(expected):
            if index < len(kit):
                item.value('%s[%d]' % (feature, index), kit[index], reference_value, STAT)
    if item.shape:
        item.notes.append('%d 個特徵的值個數與定義不同（都是基準中沒有變異的特徵：%s）' % (
            len(item.shape), '是' if all(ref['statistics'][s.split('：')[0]]['constant'] for s in item.shape) else '否'))
        item.shape = item.shape[:3] + (['...共 %d 個' % len(item.shape)] if len(item.shape) > 3 else [])

# ---- 3.3 類別分布 ------------------------------------------------------------------------------------------------
item = check('A13', '類別分布', 'categorical_statistics.json')
item.missing = categorical is None
if categorical is not None:
    item.exact('類別欄位的集合', sorted(categorical), sorted(ref['categoricalDistribution']))
    for column, expected in ref['categoricalDistribution'].items():
        kit = {text(k): v for k, v in categorical.get(column, {}).items()}
        item.exact('%s 的類別值集合' % column, sorted(kit), sorted(text(k) for k in expected))
        for value, entry in expected.items():
            for key, reference_value in entry.items():
                found = kit.get(text(value), {}).get(key)
                item.value('%s 的一個類別值的 %s' % (column, key), found, reference_value, None if key in ('total_count', 'count_0') else STAT)

# ---- 3.4 IQR 超界 ------------------------------------------------------------------------------------------------
outliers = load('compare_outliers_result.json')
flags = check('A14', 'IQR 超界判定', 'compare_outliers_result.json')
records = check('A15', '超界紀錄的值與範圍', 'compare_outliers_result.json')
flags.missing = records.missing = outliers is None
if outliers is not None:
    flags.exact('樣本的集合', sorted(outliers), sorted(IDS))
    for sample_id in IDS:
        kit = outliers.get(sample_id, {})
        for feature in FEATURES:
            expected = ref['outliers'][sample_id].get(feature)
            flags.exact('%s／%s' % (LABEL[sample_id], feature), feature in kit, expected is not None)
            if expected is not None and feature in kit:
                records.value('%s／%s 的值' % (LABEL[sample_id], feature), kit[feature]['value'], expected['value'], STAT)
                for index in (0, 1):
                    records.value('%s／%s 的範圍[%d]' % (LABEL[sample_id], feature, index), kit[feature]['range'][index], expected['range'][index], STAT)

# ---- 3.5 相關係數 ------------------------------------------------------------------------------------------------
correlation = load('correlation_comparison.json')


def matrix_mismatches(kit, expected, sign=1.0):
    count = 0
    for a in FEATURES:
        for b in FEATURES:
            reference_value = expected[a][b]
            count += not close(kit.get(a, {}).get(b), None if reference_value is None else sign * reference_value, MATRIX)
    return count


CORRELATION = (('A16', 'corr_normal（正常基準的相關係數）', 'corr_normal', 'baseline', 1.0, 'sample', 1.0),
               ('A17', 'corr_abnormal（待查樣本的相關係數）', 'corr_abnormal', 'sample', 1.0, 'baseline', 1.0),
               ('A18', 'delta_corr（待查樣本減正常基準）', 'delta_corr', 'baselineMinusSample', -1.0, 'baselineMinusSample', 1.0))
for code, name, key, expected_key, sign, other_key, other_sign in CORRELATION:
    item = check(code, name, 'correlation_comparison.json')
    item.missing = correlation is None
    if correlation is None:
        continue
    expected = ref['correlation'][expected_key]
    for a in FEATURES:
        for b in FEATURES:
            reference_value = expected[a][b]
            item.value('%s × %s' % (a, b), correlation[key].get(a, {}).get(b), None if reference_value is None else sign * reference_value, MATRIX)
    if item.mismatched:
        swapped = matrix_mismatches(correlation[key], ref['correlation'][other_key], other_sign)
        item.notes.append('與對調後的定義（%s）比對：%d 格不符' % (
            {'sample': '待查樣本的相關係數', 'baseline': '正常基準的相關係數', 'baselineMinusSample': '正常基準減待查樣本'}[other_key], swapped))

# ---- 3.6 主成分 --------------------------------------------------------------------------------------------------
loadings = load('pca_loadings.json')
components = check('A19', '主成分數', 'pca_loadings.json')
loading_check = check('A20', '負荷量（整個主成分差一個正負號視為相同）', 'pca_loadings.json')
contribution = check('A21', 'contribution', 'pca_loadings.json')
components.missing = loading_check.missing = contribution.missing = loadings is None
if loadings is not None:
    by_feature = {entry['feature']: entry for entry in loadings}
    kit_count = len(loadings[0]['loadings_detail'])
    components.exact('主成分數', kit_count, ref['pca']['n_components'])
    for k in range(min(kit_count, ref['pca']['n_components'])):
        kit_column = [by_feature[f]['loadings_detail']['PC%d' % (k + 1)] for f in FEATURES]
        ref_column = [ref['pca']['loadings'][f][k] for f in FEATURES]
        sign = 1.0 if sum(a * b for a, b in zip(kit_column, ref_column)) >= 0 else -1.0
        for feature, a, b in zip(FEATURES, kit_column, ref_column):
            loading_check.value('PC%d／%s' % (k + 1, feature), a, sign * b, MATRIX)
    for feature in FEATURES:
        contribution.value(feature, by_feature[feature]['contribution'], ref['pca']['contribution'][feature], MATRIX)

# ---- 3.7 T2 與 SPE -----------------------------------------------------------------------------------------------
t2_value, t2_limit, t2_flag = check('A22', 'T2', 'pca_spe_t2.json'), check('A23', 'T2_UCL', 'pca_spe_t2.json'), check('A24', 'is_T2_Outlier', 'pca_spe_t2.json')
spe_value, spe_limit, spe_flag = check('A25', 'SPE', 'pca_spe_t2.json'), check('A26', 'SPE_UCL', 'pca_spe_t2.json'), check('A27', 'is_SPE_Outlier', 'pca_spe_t2.json')
t2_feature, spe_feature = check('A28', 'T2_feature 前 10 名（raw、score、名次）', 'pca_spe_t2.json'), check('A29', 'SPE_feature 前 10 名（raw、score、名次）', 'pca_spe_t2.json')
for item in (t2_value, t2_limit, t2_flag, spe_value, spe_limit, spe_flag, t2_feature, spe_feature):
    item.missing = spe_t2 is None


def flag(item, where, kit_flag, value, limit, reference_flag):
    item.checked += 1
    if str(kit_flag) == str(reference_flag):
        return
    if close(value, limit, MATRIX):
        item.borderline += 1
        item.notes.append('%s 的值與上限的差在容許誤差之內' % where)
    else:
        item.fail(where)


def ranked(item, where, kit, expected, limit):
    """名次遇到同分（分數在容許誤差內）時，互換不算不符。
    成員的判定：個數必須正好是前 limit 名的個數；參考分數明顯高於第 limit 名的特徵必須都在；
    輸出的每個特徵，參考分數都不得明顯低於第 limit 名。三者都成立時，與參考不同的成員只可能是
    與第 limit 名同分的特徵互相替換。"""
    ordered = sorted((info['score'] for info in expected.values()), reverse=True)
    size = min(limit, len(ordered))
    cutoff = ordered[size - 1] if size else -math.inf
    item.exact('%s 的前 %d 名個數' % (where, limit), len(kit), size)
    for feature, info in expected.items():
        above = info['score'] > cutoff and not close(info['score'], cutoff, MATRIX)
        if above:
            item.checked += 1
            if feature not in kit:
                item.fail('%s／%s 應在前 %d 名卻不在輸出' % (where, feature, limit))
    for feature in kit:
        if feature not in expected:
            item.checked += 1
            item.fail('%s／%s 不是設定的數值特徵' % (where, feature))
            continue
        reference_score = expected[feature]['score']
        item.checked += 1
        if reference_score < cutoff and not close(reference_score, cutoff, MATRIX):
            item.fail('%s／%s 的參考分數低於第 %d 名，不應在輸出' % (where, feature, limit))
            continue
        item.value('%s／%s 的 raw' % (where, feature), kit[feature]['raw'], expected[feature]['raw'], MATRIX)
        item.value('%s／%s 的 score' % (where, feature), kit[feature]['score'], expected[feature]['score'], MATRIX)
        item.checked += 1
        rank = kit[feature]['rank']
        valid = isinstance(rank, int) and not isinstance(rank, bool) and 1 <= rank <= len(ordered)
        if not (valid and (rank == expected[feature]['rank'] or close(expected[feature]['score'], ordered[rank - 1], MATRIX))):
            item.fail('%s／%s 的名次' % (where, feature))


for sample_id in IDS if spe_t2 is not None else []:
    kit, expected, where = spe_t2.get(sample_id), ref['diagnostics'][sample_id], LABEL[sample_id]
    if kit is None:
        t2_value.fail('%s：結果檔沒有這個樣本' % where)
        continue
    t2_value.value(where, kit['T2'], expected['T2'], MATRIX)
    t2_limit.value(where, kit['T2_UCL'], expected['T2_UCL'], MATRIX)
    flag(t2_flag, where, kit['is_T2_Outlier'], kit['T2'], kit['T2_UCL'], expected['is_T2_Outlier'])
    spe_value.value(where, kit['SPE'], expected['SPE'], MATRIX)
    spe_limit.value(where, kit['SPE_UCL'], expected['SPE_UCL'], MATRIX)
    flag(spe_flag, where, kit['is_SPE_Outlier'], kit['SPE'], kit['SPE_UCL'], expected['is_SPE_Outlier'])
    ranked(t2_feature, where, kit['T2_feature'], expected['T2_feature'], 10)
    ranked(spe_feature, where, kit['SPE_feature'], expected['SPE_feature'], 10)

# ---- 3.8 特徵重要性 ----------------------------------------------------------------------------------------------
extraction = load('ut_corr_pca_extraction_result.json')
importance = ref['importance']
for code, key in (('A30', 'delta_norm'), ('A31', 'pca_norm'), ('A32', 'feature_scores')):
    item = check(code, key, 'ut_corr_pca_extraction_result.json')
    item.missing = extraction is None
    if extraction is not None:
        item.exact('特徵的集合', sorted(extraction[key]), sorted(importance[key]))
        for feature, reference_value in importance[key].items():
            item.value(feature, extraction[key].get(feature), reference_value, MATRIX)
item = check('A33', 'feature_pct、cumsum_ratio', 'ut_corr_pca_extraction_result.json')
item.missing = extraction is None
if extraction is not None:
    for feature, reference_value in importance['feature_pct'].items():
        item.value('feature_pct／' + feature, extraction['feature_pct'].get(feature), reference_value, MATRIX)
    # 同分特徵的先後沒有定義，累積百分比以整個序列比較。
    for index, (a, b) in enumerate(zip(sorted(extraction['cumsum_ratio'].values()), sorted(importance['cumsum_ratio'].values()))):
        item.value('cumsum_ratio 由小到大第 %d 個' % (index + 1), a, b, MATRIX)
    item.exact('cumsum_ratio 的個數', len(extraction['cumsum_ratio']), len(importance['cumsum_ratio']))
item = check('A34', 'selected_features', 'ut_corr_pca_extraction_result.json')
item.missing = extraction is None
if extraction is not None:
    kit, expected = set(extraction['selected_features']), set(importance['selected_features'])
    item.checked += 1
    if kit != expected:
        scores = importance['feature_scores']
        edge = min(scores[f] for f in expected)
        if len(kit) == len(expected) and all(close(scores.get(f), edge, MATRIX) for f in kit ^ expected):
            item.borderline += 1
            item.notes.append('差別只在與最後一名同分的特徵')
        else:
            item.fail('選出的特徵集合（系統 %d 個，參考 %d 個）' % (len(kit), len(expected)))

# ---- 3.9 彙總 ----------------------------------------------------------------------------------------------------
merged = load('ut_bou_spe_t2_extraction_result.json')
# 對照用：所有樣本都累加（不只異常樣本）時的結果。用系統自己的 pca_spe_t2.json 累加，
# 這樣同分特徵誰進前 10 名的取捨與系統一致，只檢查「是否所有樣本都被累加」這一件事。
everything = {}
for sample_id in IDS if spe_t2 is not None else []:
    for key, bucket in (('T2_feature', 't2_score'), ('SPE_feature', 'spe_score')):
        for feature, info in spe_t2.get(sample_id, {}).get(key, {}).items():
            everything.setdefault(feature, {'t2_score': 0.0, 'spe_score': 0.0})[bucket] += info['score']
for code, name, keys in (('A35', 'boundary_count', ('boundary_count',)), ('A36', 't2_score、spe_score（只累計異常樣本）', ('t2_score', 'spe_score')),
                         ('A37', 'final_raw_score', ('final_raw_score',))):
    item = check(code, name, 'ut_bou_spe_t2_extraction_result.json')
    item.missing = merged is None
    if merged is None:
        continue
    alternative = 0
    for key in keys:
        for feature in sorted(set(merged[key]) | set(ref['merged'])):
            expected = ref['merged'].get(feature, {}).get(key, 0)
            kit = merged[key].get(feature, 0)
            item.value('%s／%s' % (key, feature), kit, expected, None if key == 'boundary_count' else MATRIX)
            if key in ('t2_score', 'spe_score'):
                alternative += not close(kit, everything.get(feature, {}).get(key, 0), MATRIX)
            if key == 'final_raw_score':
                everyone = everything.get(feature, {'t2_score': 0.0, 'spe_score': 0.0})
                alternative += not close(kit, 0.4 * ref['merged'].get(feature, {}).get('boundary_count', 0) + 0.3 * everyone['spe_score'] + 0.3 * everyone['t2_score'], MATRIX)
    if item.mismatched and code != 'A35':
        item.notes.append('與「所有樣本都累加，不只異常樣本」的算法比對：%d 個值不符' % alternative)

# ---- 3.10 加權排名 -----------------------------------------------------------------------------------------------
weighted = load('weighted_contributions.json')
factor, top5, final_rank = check('A38', 'x_T2、x_SPE', 'weighted_contributions.json'), check('A39', '加權前 5 名特徵與 final_score', 'weighted_contributions.json'), check('A40', 'final_rank', 'weighted_contributions.json')
factor.missing = top5.missing = final_rank.missing = weighted is None
largest_weight = 0.0
for sample_id in IDS if weighted is not None else []:
    kit, expected, where = weighted.get(sample_id, {}), ref['weighted'][sample_id], LABEL[sample_id]
    for key in ('x_T2', 'x_SPE'):
        factor.value('%s／%s' % (where, key), kit.get(key), expected[key], ROUNDED3)
    for key in ('T2_feature', 'SPE_feature'):
        kit_list, expected_list = kit.get(key, []), expected[key]
        top5.exact('%s／%s 的個數' % (where, key), len(kit_list), len(expected_list))
        expected_by = {entry['feature']: entry for entry in expected_list}
        ordered = [entry['final_score'] for entry in expected_list]
        # 每個特徵依標準答案算出的加權分數（不取自待驗的輸出）：調節係數 x 參考分數 x max(權重 / 100, 0.01)。
        record = ref['diagnostics'][sample_id]
        ratio = record['T2'] / record['T2_UCL'] if key == 'T2_feature' else (record['SPE'] / record['SPE_UCL']) ** 1.5
        multiplier = max(0.3, min(ratio, 2.0)) if record['T2_UCL' if key == 'T2_feature' else 'SPE_UCL'] > 0 else 1.0
        candidates = {feature: {'feature': feature, 'raw_score': info['score'], 'weight': importance['feature_scores'].get(feature, 0.0),
                                'final_score': multiplier * info['score'] * max(importance['feature_scores'].get(feature, 0.0) / 100.0, 0.01)}
                      for feature, info in record[key].items()}
        top5.exact('%s／%s 的特徵不重複' % (where, key), len({entry['feature'] for entry in kit_list}), len(kit_list))
        for entry in kit_list:
            largest_weight = max(largest_weight, entry['global_weight(%)'])
            match = expected_by.get(entry['feature'])
            if match is None:
                # 不在參考前 5 名的特徵：只有它依標準答案算出的分數與第 5 名同分時才算有效的替換，
                # 而且它的分數、權重與名次照樣要驗。
                match = candidates.get(entry['feature'])
                top5.checked += 1
                if match is None or not (ordered and close(match['final_score'], ordered[-1], MATRIX)):
                    top5.fail('%s／%s／%s 是否在前 5 名' % (where, key, entry['feature']))
                    final_rank.checked += 1
                    final_rank.fail('%s／%s／%s' % (where, key, entry['feature']))
                    continue
                match = dict(match, final_rank=None)
            top5.value('%s／%s／%s 的 final_score' % (where, key, entry['feature']), entry['final_score'], match['final_score'], MATRIX)
            top5.value('%s／%s／%s 的 raw_score' % (where, key, entry['feature']), entry['raw_score'], match['raw_score'], MATRIX)
            top5.value('%s／%s／%s 的權重' % (where, key, entry['feature']), entry['global_weight(%)'], match['weight'], MATRIX)
            final_rank.checked += 1
            rank = entry['final_rank']
            valid = isinstance(rank, int) and not isinstance(rank, bool) and 1 <= rank <= len(ordered)
            if not (valid and (rank == match['final_rank'] or close(match['final_score'], ordered[rank - 1], MATRIX))):
                final_rank.fail('%s／%s／%s' % (where, key, entry['feature']))

# ---- 3.11 事件 ---------------------------------------------------------------------------------------------------
event_files = sorted(glob.glob(os.path.join(RESULTS, 'serialized_events', '*.json')))
events = [json.load(io.open(path, encoding='utf-8')) for path in event_files]
count, context, inner, measurement = (check('A41', '事件數與對應的樣本', 'serialized_events/'), check('A42', '事件的情境欄位', 'serialized_events/'),
                                      check('A43', '事件內的 IQR 超界與 T2、SPE 摘要', 'serialized_events/'), check('A44', '事件內各特徵的 csv_measurement', 'serialized_events/'))
count.missing = context.missing = inner.missing = measurement.missing = not events
if events:
    table = list(csv.reader(io.open(os.path.join(SOURCE, 'current_daily.csv'), encoding='utf-8-sig', newline='')))
    position = table[0].index('Produce_No.')
    rows = {row[position]: dict(zip(table[0], row)) for row in table[1:]}
    by_id = {}
    for event in events:
        by_id.setdefault(event.get('context', {}).get('Produce_No.'), []).append(event)
    count.exact('事件數', len(events), len(IDS))
    count.exact('事件對應的樣本集合', sorted(k for k in by_id if k is not None), sorted(IDS))
    count.exact('一個樣本一個事件', all(len(v) == 1 for v in by_id.values()), True)
    count.exact('事件識別碼不重複', len({event['event_id'] for event in events}), len(events))
    for sample_id in IDS:
        if sample_id not in by_id:
            continue
        event, where = by_id[sample_id][0], LABEL[sample_id]
        for key, reference_value in ref['context'][sample_id].items():
            context.exact('%s／%s' % (where, key), text(event['context'].get(key)), text(reference_value))
        inner.exact('%s 的超界特徵集合' % where, sorted(event['detected_by_IQR']), sorted(ref['outliers'][sample_id]))
        summary = event['ranked_features'].get('summary', {})
        for key in ('T2', 'SPE', 'T2_UCL', 'SPE_UCL'):
            inner.value('%s／%s' % (where, key), summary.get(key), ref['diagnostics'][sample_id][key], MATRIX)
        for key in ('is_T2_Outlier', 'is_SPE_Outlier'):
            flag(inner, '%s／%s' % (where, key), summary.get(key), summary.get(key[3:-8]), summary.get(key[3:-8] + '_UCL'), ref['diagnostics'][sample_id][key])
        for key in ('x_T2', 'x_SPE'):
            inner.value('%s／%s' % (where, key), summary.get(key), ref['weighted'][sample_id][key], ROUNDED3)
        for key in ('T2_feature', 'SPE_feature'):
            for entry in event['ranked_features'].get(key, []):
                measurement.value('%s／%s／%s' % (where, key, entry['feature']), entry['csv_measurement'], float(rows[sample_id][entry['feature']]), STAT)

# ---- 4.1 第二層每日模式 ------------------------------------------------------------------------------------------
known = load('known_base.json')
if known is not None:
    item = check('B01', '分布庫的不良代碼與 sample_count', 'known_base.json')
    item.exact('不良代碼的集合', sorted(known), sorted(ref['knownBase']))
    for code_value, expected in ref['knownBase'].items():
        item.exact('sample_count', known.get(code_value, {}).get('sample_count'), expected['sample_count'])
    PROFILES = (('B02', 'anomaly_profile', ('anomaly_profile',)), ('B03', 't2_profile、spe_profile', ('t2_profile', 'spe_profile')),
                ('B04', '分條機、卷號、檢驗、品管、機台的分布', ('machine_profile', 'slitting_machine_profile', 'winder_profile', 'quality_inspection_profile',
                                                    'quality_control_profile', 'p3_machine_profile')))
    for code, name, keys in PROFILES:
        item = check(code, name, 'known_base.json')
        for code_value, expected in ref['knownBase'].items():
            for key in keys:
                kit = {text(k): v for k, v in known.get(code_value, {}).get(key, {}).items()}
                wanted = {text(k): v for k, v in expected[key].items()}
                item.exact('%s 的鍵' % key, sorted(kit), sorted(wanted))
                for name_key, reference_value in wanted.items():
                    item.value('%s 的一個值' % key, kit.get(name_key), reference_value, ROUNDED2)

# ---- 觀察（不計通過與否） ----------------------------------------------------------------------------------------
linear_changes = sum(len(set(ref['outliersWithLinearQuartiles'][s]) ^ set(ref['outliers'][s])) for s in IDS)
observations = {
    'samplesWithIqrOutlier': sum(1 for s in IDS if ref['outliers'][s]),
    't2Outliers': sum(1 for s in IDS if ref['diagnostics'][s]['is_T2_Outlier']),
    'speOutliers': sum(1 for s in IDS if ref['diagnostics'][s]['is_SPE_Outlier']),
    'constantBaselineFeatures': sum(1 for f in FEATURES if ref['statistics'][f]['constant']),
    'outlierFlagsThatChangeWithLinearQuartiles': linear_changes,
    'outlierFlagsTotal': len(IDS) * len(FEATURES),
    'largestGlobalWeightInKitOutput': largest_weight,
    'globalWeightChangesAnyScore': largest_weight / 100.0 > 0.01,
    'cellsThatPandasWouldReadAsEmpty': prep['cellsThatPandasWouldReadAsEmpty'],
}

rows_out = [item.result() for item in checks]
tally = {}
for row in rows_out:
    tally[row['status']] = tally.get(row['status'], 0) + 1
report = {'format': 'ut-analysis-correctness', 'version': 1, 'tolerance': {'statistics': STAT, 'matrix': MATRIX},
          'items': len(rows_out), 'byStatus': tally, 'valuesChecked': sum(r['checked'] for r in rows_out),
          'valuesMismatched': sum(r['mismatched'] for r in rows_out), 'observations': observations, 'checks': rows_out}
os.makedirs(OUT, exist_ok=True)
json.dump(report, io.open(os.path.join(OUT, 'correctness.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
lines = ['| 編號 | 輸出 | 結果 | 比對的值 | 不符 | 臨界 | 最大相對誤差 | 說明 |', '|---|---|---|---:|---:|---:|---:|---|']
for row in rows_out:
    remark = '；'.join(row['notes'] + row['shape'] + (['例：' + '、'.join(row['examples'][:3])] if row['examples'] else []))
    lines.append('| %s | %s | %s | %d | %d | %d | %.1e | %s |' % (row['id'], row['name'].replace('|', '\\|'), row['status'], row['checked'], row['mismatched'],
                                                               row['borderline'], row['maxRelativeError'], remark.replace('|', '\\|')))
io.open(os.path.join(OUT, 'correctness.md'), 'w', encoding='utf-8', newline='\n').write('\n'.join(lines) + '\n')
print(json.dumps({'items': len(rows_out), 'byStatus': tally, 'valuesChecked': report['valuesChecked'], 'valuesMismatched': report['valuesMismatched'],
                  'observations': observations}, ensure_ascii=False))
