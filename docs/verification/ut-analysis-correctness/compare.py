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


class Absent:
    """結果檔裡沒有的值。不等於任何參考值（含空值），所以一律記為不符，不會被當成 0、空值或空的集合而通過。"""

    def __repr__(self):
        return '（結果檔沒有這個值）'


ABSENT = Absent()
UNUSABLE = set()  # 讀不出來或最外層結構不對的結果檔


def dig(container, *keys):
    """從結果檔逐層取值。任何一層不存在或型別不對都回傳 ABSENT，不拋例外（缺漏要記成不符，不能讓報告中斷）。"""
    for key in keys:
        if isinstance(container, dict) and key in container:
            container = container[key]
        elif isinstance(container, list) and isinstance(key, int) and not isinstance(key, bool) and 0 <= key < len(container):
            container = container[key]
        else:
            return ABSENT
    return container


def mapping(value):
    return value if isinstance(value, dict) else {}


def read(path, kind):
    """讀不出來或最外層不是預期的結構時回傳空的結構：之後每個預期的值都取不到，逐一記為不符。"""
    try:
        content = json.load(io.open(path, encoding='utf-8'))
    except (ValueError, OSError):
        content = None
    if not isinstance(content, kind):
        UNUSABLE.add(os.path.basename(path))
        return kind()
    return content


def load(name, kind=dict):
    path = os.path.join(RESULTS, name)
    return read(path, kind) if os.path.isfile(path) else None


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def close(a, b, tolerance):
    if a is None or b is None:
        return a is None and b is None
    if not (is_number(a) and is_number(b)):
        return a == b
    if math.isnan(a) or math.isnan(b):
        return math.isnan(a) and math.isnan(b)
    if math.isinf(a) or math.isinf(b):
        return a == b  # 無窮大會讓容差也變成無窮大，任何值都會通過；只接受同號的無窮大
    return abs(a - b) <= tolerance[0] * max(abs(a), abs(b)) + tolerance[1]


def text(value):
    """情境欄位的比較：數字不分整數與小數的寫法，其餘以文字比較。"""
    if value is None or value is ABSENT:
        return value
    if isinstance(value, bool):
        return str(value)  # 真假值不當成數字 1、0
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
        if kit is ABSENT:
            where = '%s（結果檔沒有這個值）' % where
        if is_number(kit) and is_number(reference) and not (math.isnan(kit) or math.isnan(reference)):
            scale = max(abs(kit), abs(reference))
            # 兩邊都接近 0 的值不計入相對誤差（由絕對誤差門檻把關），否則 1e-17 對 0 會算成 100%。
            if scale > 1e-6:
                self.max_relative = max(self.max_relative, abs(kit - reference) / scale)
        ok = close(kit, reference, tolerance) if tolerance else kit == reference
        if isinstance(kit, bool) != isinstance(reference, bool):
            ok = False  # 真假值與數字不互相通用（True == 1 不算相符）
        if not ok:
            self.fail(where)
        return ok

    def fail(self, where):
        self.mismatched += 1
        if len(self.examples) < 5:
            self.examples.append(where)

    def wrong(self, where):
        """該有的東西不在結果檔裡（或不該有的出現了）：算一個比對過的值，記為不符。"""
        self.checked += 1
        self.fail(where)

    def exact(self, where, kit, reference):
        return self.value(where, kit, reference)

    def result(self):
        if self.missing:
            status = '沒有結果檔'
        elif self.mismatched:
            status = '不符'
        elif self.shape:
            status = '形狀不符'
        elif not self.checked:
            status = '沒有比對值'  # 一個值都沒有比對到，不能算通過
        elif self.borderline:
            status = '臨界'
        else:
            status = '通過'
        notes = self.notes + (['結果檔讀不出來或最外層結構不對'] if self.source in UNUSABLE and not self.missing else [])
        return {'id': self.code, 'name': self.name, 'file': self.source, 'status': status, 'checked': self.checked,
                'mismatched': self.mismatched, 'borderline': self.borderline, 'maxRelativeError': self.max_relative,
                'examples': self.examples, 'shape': self.shape, 'notes': notes}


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
# 檔案不存在記「沒有結果檔」；檔案在但推不出數字（空的、缺欄位）記不符。
totals = [dig(entry, 'total_count') for entry in mapping(next(iter(categorical.values()), None)).values()] if categorical is not None else []
for code, name, source, kit, expected in (
        ('P01', '清理後的資料列數', categorical, sum(totals) if totals and all(is_number(v) for v in totals) else ABSENT, prep['rowsAfterCleaning']),
        ('P02', '待查樣本數', spe_t2, len(spe_t2) if spe_t2 is not None else ABSENT, prep['sampleRows']),
        ('P03', '正常基準數', baseline, dig(next(iter(baseline.values()), None), 'count') if baseline is not None else ABSENT, prep['baselineRows']),
        ('P04', '資料中找不到的數值特徵數', baseline, len([c for c in ref['configuredNumerical'] if c not in baseline]) if baseline is not None else ABSENT,
         len(ref['configuredNumerical']) - len(FEATURES))):
    item = check(code, name, '由結果檔推得')
    item.missing = source is None
    if source is not None:
        item.exact(name, kit, expected)

# ---- 3.2 摘要統計 ------------------------------------------------------------------------------------------------
SCALARS = (('A01', 'count', None), ('A02', 'mean', STAT), ('A03', 'median', STAT), ('A04', 'population_std', STAT), ('A05', 'sample_std', STAT),
           ('A06', 'cv', STAT), ('A07', 'min', STAT), ('A08', 'max', STAT))
for code, key, tolerance in SCALARS:
    item = check(code, key, 'baseline.json')
    item.missing = baseline is None
    # 以標準答案的特徵清單為準逐一比對：結果檔是空的或缺特徵、缺欄位時，每個取不到的值都記為不符。
    for feature in FEATURES if baseline is not None else []:
        item.value(feature, dig(baseline, feature, key), ref['statistics'][feature][key], tolerance)
    if baseline is not None and code == 'A01':
        item.exact('特徵的集合', sorted(baseline), sorted(FEATURES))
for code, key in (('A09', 'iqr'), ('A10', 'bound'), ('A11', 'skewness'), ('A12', 'kurtosis')):
    item = check(code, key, 'baseline.json')
    item.missing = baseline is None
    for feature in FEATURES if baseline is not None else []:
        kit, expected = dig(baseline, feature, key), ref['statistics'][feature][key]
        if not isinstance(kit, list):
            item.wrong('%s：結果檔沒有這組值' % feature)
            continue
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
        kit = {text(k): v for k, v in mapping(dig(categorical, column)).items()}
        item.exact('%s 的類別值集合' % column, sorted(kit), sorted(text(k) for k in expected))
        for value, entry in expected.items():
            for key, reference_value in entry.items():
                found = dig(kit, text(value), key)
                item.value('%s 的一個類別值的 %s' % (column, key), found, reference_value, None if key in ('total_count', 'count_0') else STAT)

# ---- 3.4 IQR 超界 ------------------------------------------------------------------------------------------------
outliers = load('compare_outliers_result.json')
flags = check('A14', 'IQR 超界判定', 'compare_outliers_result.json')
records = check('A15', '超界紀錄的值與範圍', 'compare_outliers_result.json')
flags.missing = records.missing = outliers is None
if outliers is not None:
    flags.exact('樣本的集合', sorted(outliers), sorted(IDS))
    for sample_id in IDS:
        kit = dig(outliers, sample_id)
        if not isinstance(kit, dict):
            flags.wrong('%s：結果檔沒有這個樣本' % LABEL[sample_id])
            for feature in ref['outliers'][sample_id]:
                records.wrong('%s／%s 應有超界紀錄卻不在輸出' % (LABEL[sample_id], feature))
            continue
        for feature in FEATURES:
            expected = ref['outliers'][sample_id].get(feature)
            flags.exact('%s／%s' % (LABEL[sample_id], feature), feature in kit, expected is not None)
            if expected is not None and feature not in kit:
                records.wrong('%s／%s 應有超界紀錄卻不在輸出' % (LABEL[sample_id], feature))
            elif expected is not None:
                records.value('%s／%s 的值' % (LABEL[sample_id], feature), dig(kit, feature, 'value'), expected['value'], STAT)
                for index in (0, 1):
                    records.value('%s／%s 的範圍[%d]' % (LABEL[sample_id], feature, index), dig(kit, feature, 'range', index), expected['range'][index], STAT)
        for feature in kit:
            if feature not in FEATURES:
                flags.wrong('%s／%s 不是設定的數值特徵' % (LABEL[sample_id], feature))

# ---- 3.5 相關係數 ------------------------------------------------------------------------------------------------
correlation = load('correlation_comparison.json')


def matrix_mismatches(kit, expected, sign=1.0):
    count = 0
    for a in FEATURES:
        for b in FEATURES:
            reference_value = expected[a][b]
            count += not close(dig(kit, a, b), None if reference_value is None else sign * reference_value, MATRIX)
    return count


CORRELATION = (('A16', 'corr_normal（正常基準的相關係數）', 'corr_normal', 'baseline', 1.0, 'sample', 1.0),
               ('A17', 'corr_abnormal（待查樣本的相關係數）', 'corr_abnormal', 'sample', 1.0, 'baseline', 1.0),
               ('A18', 'delta_corr（待查樣本減正常基準）', 'delta_corr', 'baselineMinusSample', -1.0, 'baselineMinusSample', 1.0))
for code, name, key, expected_key, sign, other_key, other_sign in CORRELATION:
    item = check(code, name, 'correlation_comparison.json')
    item.missing = correlation is None
    if correlation is None:
        continue
    expected, matrix = ref['correlation'][expected_key], dig(correlation, key)
    for a in FEATURES:
        for b in FEATURES:
            reference_value = expected[a][b]
            # 沒有變異的欄位，標準答案是空值：結果檔要明白寫出空值才相符，整格不存在不算。
            item.value('%s × %s' % (a, b), dig(matrix, a, b), None if reference_value is None else sign * reference_value, MATRIX)
    if item.mismatched:
        swapped = matrix_mismatches(matrix, ref['correlation'][other_key], other_sign)
        item.notes.append('與對調後的定義（%s）比對：%d 格不符' % (
            {'sample': '待查樣本的相關係數', 'baseline': '正常基準的相關係數', 'baselineMinusSample': '正常基準減待查樣本'}[other_key], swapped))

# ---- 3.6 主成分 --------------------------------------------------------------------------------------------------
loadings = load('pca_loadings.json', list)
components = check('A19', '主成分數', 'pca_loadings.json')
loading_check = check('A20', '負荷量（整個主成分差一個正負號視為相同）', 'pca_loadings.json')
contribution = check('A21', 'contribution', 'pca_loadings.json')
components.missing = loading_check.missing = contribution.missing = loadings is None
if loadings is not None:
    listed = [dig(entry, 'feature') for entry in loadings]
    by_feature = {name: entry for name, entry in zip(listed, loadings) if isinstance(name, str)}
    detail = dig(loadings, 0, 'loadings_detail')
    components.exact('主成分數', len(detail) if isinstance(detail, dict) else ABSENT, ref['pca']['n_components'])
    loading_check.exact('特徵的個數', len(loadings), len(FEATURES))
    loading_check.exact('特徵的集合', sorted(by_feature), sorted(FEATURES))
    # 以標準答案的主成分數為準：結果檔少了主成分或少了特徵時，取不到的負荷量逐一記為不符。
    for k in range(ref['pca']['n_components']):
        kit_column = [dig(by_feature, f, 'loadings_detail', 'PC%d' % (k + 1)) for f in FEATURES]
        ref_column = [ref['pca']['loadings'][f][k] for f in FEATURES]
        sign = 1.0 if sum(a * b for a, b in zip(kit_column, ref_column) if is_number(a)) >= 0 else -1.0
        for feature, a, b in zip(FEATURES, kit_column, ref_column):
            loading_check.value('PC%d／%s' % (k + 1, feature), a, sign * b, MATRIX)
    for feature in FEATURES:
        contribution.value(feature, dig(by_feature, feature, 'contribution'), ref['pca']['contribution'][feature], MATRIX)

# ---- 3.7 T2 與 SPE -----------------------------------------------------------------------------------------------
t2_value, t2_limit, t2_flag = check('A22', 'T2', 'pca_spe_t2.json'), check('A23', 'T2_UCL', 'pca_spe_t2.json'), check('A24', 'is_T2_Outlier', 'pca_spe_t2.json')
spe_value, spe_limit, spe_flag = check('A25', 'SPE', 'pca_spe_t2.json'), check('A26', 'SPE_UCL', 'pca_spe_t2.json'), check('A27', 'is_SPE_Outlier', 'pca_spe_t2.json')
t2_feature, spe_feature = check('A28', 'T2_feature 前 10 名（raw、score、名次）', 'pca_spe_t2.json'), check('A29', 'SPE_feature 前 10 名（raw、score、名次）', 'pca_spe_t2.json')
for item in (t2_value, t2_limit, t2_flag, spe_value, spe_limit, spe_flag, t2_feature, spe_feature):
    item.missing = spe_t2 is None


def flag(item, where, kit_flag, value, limit, reference_flag):
    """value 與 limit 一律傳標準答案的值與上限（不取自待驗的輸出）：是否落在門檻上由標準答案決定。
    判定必須是真假值或 True、False 的文字；缺漏或其他型別直接記不符，不列為臨界。"""
    item.checked += 1
    valid = isinstance(kit_flag, (bool, str)) and str(kit_flag) in ('True', 'False')
    if valid and str(kit_flag) == str(reference_flag):
        return
    if valid and close(value, limit, MATRIX):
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
    if not isinstance(kit, dict):
        item.wrong('%s：結果檔沒有前 %d 名的清單' % (where, limit))
        return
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
        item.value('%s／%s 的 raw' % (where, feature), dig(kit, feature, 'raw'), expected[feature]['raw'], MATRIX)
        item.value('%s／%s 的 score' % (where, feature), dig(kit, feature, 'score'), expected[feature]['score'], MATRIX)
        item.checked += 1
        rank = dig(kit, feature, 'rank')
        valid = isinstance(rank, int) and not isinstance(rank, bool) and 1 <= rank <= len(ordered)
        if not (valid and (rank == expected[feature]['rank'] or close(expected[feature]['score'], ordered[rank - 1], MATRIX))):
            item.fail('%s／%s 的名次' % (where, feature))


for sample_id in IDS if spe_t2 is not None else []:
    kit, expected, where = dig(spe_t2, sample_id), ref['diagnostics'][sample_id], LABEL[sample_id]
    if not isinstance(kit, dict):
        # 少了樣本時 A22 至 A29 八項都沒有值可驗，每一項都記不符（不能只記在 T2 一項）。
        for item in (t2_value, t2_limit, t2_flag, spe_value, spe_limit, spe_flag, t2_feature, spe_feature):
            item.wrong('%s：結果檔沒有這個樣本' % where)
        continue
    t2_value.value(where, dig(kit, 'T2'), expected['T2'], MATRIX)
    t2_limit.value(where, dig(kit, 'T2_UCL'), expected['T2_UCL'], MATRIX)
    flag(t2_flag, where, dig(kit, 'is_T2_Outlier'), expected['T2'], expected['T2_UCL'], expected['is_T2_Outlier'])
    spe_value.value(where, dig(kit, 'SPE'), expected['SPE'], MATRIX)
    spe_limit.value(where, dig(kit, 'SPE_UCL'), expected['SPE_UCL'], MATRIX)
    flag(spe_flag, where, dig(kit, 'is_SPE_Outlier'), expected['SPE'], expected['SPE_UCL'], expected['is_SPE_Outlier'])
    ranked(t2_feature, where, dig(kit, 'T2_feature'), expected['T2_feature'], 10)
    ranked(spe_feature, where, dig(kit, 'SPE_feature'), expected['SPE_feature'], 10)

# ---- 3.8 特徵重要性 ----------------------------------------------------------------------------------------------
extraction = load('ut_corr_pca_extraction_result.json')
importance = ref['importance']
for code, key in (('A30', 'delta_norm'), ('A31', 'pca_norm'), ('A32', 'feature_scores')):
    item = check(code, key, 'ut_corr_pca_extraction_result.json')
    item.missing = extraction is None
    if extraction is not None:
        kit = dig(extraction, key)
        item.exact('特徵的集合', sorted(kit) if isinstance(kit, dict) else ABSENT, sorted(importance[key]))
        for feature, reference_value in importance[key].items():
            item.value(feature, dig(kit, feature), reference_value, MATRIX)
item = check('A33', 'feature_pct、cumsum_ratio', 'ut_corr_pca_extraction_result.json')
item.missing = extraction is None
if extraction is not None:
    for feature, reference_value in importance['feature_pct'].items():
        item.value('feature_pct／' + feature, dig(extraction, 'feature_pct', feature), reference_value, MATRIX)
    # 同分特徵的先後沒有定義，累積百分比先以整個序列比較（以標準答案的個數為準，結果檔少了就記不符）。
    cumsum = mapping(dig(extraction, 'cumsum_ratio'))
    kit_values = sorted(v for v in cumsum.values() if is_number(v) and not math.isnan(v))
    for index, b in enumerate(sorted(importance['cumsum_ratio'].values())):
        item.value('cumsum_ratio 由小到大第 %d 個' % (index + 1), kit_values[index] if index < len(kit_values) else ABSENT, b, MATRIX)
    item.exact('cumsum_ratio 的個數', len(cumsum), len(importance['cumsum_ratio']))
    # 再逐特徵驗：每個特徵的值只能是它自己、或與它同分的特徵在標準答案中的累積百分比。
    # 只比整個序列的話，把值分給錯的特徵（例如整組倒過來）也會通過。
    scores = importance['feature_scores']
    for feature in importance['cumsum_ratio']:
        allowed = [v for other, v in importance['cumsum_ratio'].items() if close(scores.get(other), scores.get(feature), MATRIX)]
        found = dig(cumsum, feature)
        item.checked += 1
        if not any(close(found, v, MATRIX) for v in allowed):
            item.fail('cumsum_ratio／%s 不是它或與它同分的特徵應有的值' % feature)
item = check('A34', 'selected_features', 'ut_corr_pca_extraction_result.json')
item.missing = extraction is None
if extraction is not None:
    listed = dig(extraction, 'selected_features')
    names = [name for name in (listed if isinstance(listed, list) else []) if isinstance(name, str)]
    kit, expected = set(names), set(importance['selected_features'])
    item.exact('清單中的特徵不重複', len(kit), len(listed) if isinstance(listed, list) else ABSENT)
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
        for feature, info in mapping(dig(spe_t2, sample_id, key)).items():
            if is_number(dig(info, 'score')):
                everything.setdefault(feature, {'t2_score': 0.0, 'spe_score': 0.0})[bucket] += info['score']
for code, name, keys in (('A35', 'boundary_count', ('boundary_count',)), ('A36', 't2_score、spe_score（只累計異常樣本）', ('t2_score', 'spe_score')),
                         ('A37', 'final_raw_score', ('final_raw_score',))):
    item = check(code, name, 'ut_bou_spe_t2_extraction_result.json')
    item.missing = merged is None
    if merged is None:
        continue
    alternative = 0
    for key in keys:
        column = dig(merged, key)
        if not isinstance(column, dict):
            item.wrong('%s：結果檔沒有這組值' % key)
            continue
        # 分數為 0 的特徵兩邊都可以不列（沒有的當 0）；整組不存在則在上面記不符。
        for feature in sorted(set(column) | set(ref['merged'])):
            expected = ref['merged'].get(feature, {}).get(key, 0)
            kit = column.get(feature, 0)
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
    kit, expected, where = dig(weighted, sample_id), ref['weighted'][sample_id], LABEL[sample_id]
    for key in ('x_T2', 'x_SPE'):
        factor.value('%s／%s' % (where, key), dig(kit, key), expected[key], ROUNDED3)
    for key in ('T2_feature', 'SPE_feature'):
        kit_list, expected_list = dig(kit, key), expected[key]
        if not isinstance(kit_list, list):
            top5.wrong('%s／%s：結果檔沒有這份清單' % (where, key))
            final_rank.wrong('%s／%s：結果檔沒有這份清單' % (where, key))
            continue
        top5.exact('%s／%s 的個數' % (where, key), len(kit_list), len(expected_list))
        if len(kit_list) < len(expected_list):
            final_rank.wrong('%s／%s 的名次少了 %d 個' % (where, key, len(expected_list) - len(kit_list)))
        expected_by = {entry['feature']: entry for entry in expected_list}
        ordered = [entry['final_score'] for entry in expected_list]
        # 每個特徵依標準答案算出的加權分數（不取自待驗的輸出）：調節係數 x 參考分數 x max(權重 / 100, 0.01)。
        record = ref['diagnostics'][sample_id]
        # 上限不是正數時係數為 1（與 reference.py 相同），先看上限再做除法，否則上限是 0 時整份報告產生不了。
        value, limit, power = (record['T2'], record['T2_UCL'], 1) if key == 'T2_feature' else (record['SPE'], record['SPE_UCL'], 1.5)
        multiplier = max(0.3, min((value / limit) ** power, 2.0)) if limit > 0 else 1.0
        candidates = {feature: {'feature': feature, 'raw_score': info['score'], 'weight': importance['feature_scores'].get(feature, 0.0),
                                'final_score': multiplier * info['score'] * max(importance['feature_scores'].get(feature, 0.0) / 100.0, 0.01)}
                      for feature, info in record[key].items()}
        names = [dig(entry, 'feature') for entry in kit_list]
        top5.exact('%s／%s 的特徵不重複' % (where, key), len({name for name in names if isinstance(name, str)}), len(kit_list))
        # 參考分數明顯高於第 5 名的特徵必須都在輸出（與 ranked() 相同）。加上個數正確、不重複、
        # 替補特徵必須與第 5 名同分，被換掉的才只可能是與第 5 名同分的特徵。
        for wanted in expected_list:
            if wanted['final_score'] > ordered[-1] and not close(wanted['final_score'], ordered[-1], MATRIX):
                top5.checked += 1
                if wanted['feature'] not in names:
                    top5.fail('%s／%s／%s 應在前 5 名卻不在輸出' % (where, key, wanted['feature']))
        for entry, name in zip(kit_list, names):
            if not isinstance(name, str):
                top5.wrong('%s／%s 有一筆沒有特徵名稱' % (where, key))
                final_rank.wrong('%s／%s 有一筆沒有特徵名稱' % (where, key))
                continue
            entry = {field: dig(entry, field) for field in ('feature', 'final_score', 'raw_score', 'global_weight(%)', 'final_rank')}
            if is_number(entry['global_weight(%)']):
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
events = [read(path, dict) for path in event_files]
count, context, inner, measurement = (check('A41', '事件數與對應的樣本', 'serialized_events/'), check('A42', '事件的情境欄位', 'serialized_events/'),
                                      check('A43', '事件內的 IQR 超界與 T2、SPE 摘要', 'serialized_events/'), check('A44', '事件內各特徵的 csv_measurement', 'serialized_events/'))
count.missing = context.missing = inner.missing = measurement.missing = not events
if events:
    table = list(csv.reader(io.open(os.path.join(SOURCE, 'current_daily.csv'), encoding='utf-8-sig', newline='')))
    position = table[0].index('Produce_No.')
    rows = {row[position]: dict(zip(table[0], row)) for row in table[1:]}
    by_id = {}
    for event in events:
        produce = dig(event, 'context', 'Produce_No.')
        by_id.setdefault(produce if isinstance(produce, str) else None, []).append(event)
    count.exact('事件數', len(events), len(IDS))
    count.exact('事件對應的樣本集合', sorted(k for k in by_id if k is not None), sorted(IDS))
    count.exact('一個樣本一個事件', all(len(v) == 1 for v in by_id.values()), True)
    identifiers = [dig(event, 'event_id') for event in events]
    count.exact('事件識別碼不重複', len({i for i in identifiers if isinstance(i, str) and i}), len(events))
    for sample_id in IDS:
        where = LABEL[sample_id]
        if sample_id not in by_id:
            # 少了事件時 A42 至 A44 都沒有值可驗，每一項都記不符（不能只記在 A41）。
            for item in (context, inner, measurement):
                item.wrong('%s：沒有對應的事件' % where)
            continue
        event, diagnostics = by_id[sample_id][0], ref['diagnostics'][sample_id]
        for key, reference_value in ref['context'][sample_id].items():
            context.exact('%s／%s' % (where, key), text(dig(event, 'context', key)), text(reference_value))
        detected = dig(event, 'detected_by_IQR')
        usable = isinstance(detected, (dict, list)) and all(isinstance(name, str) for name in detected)
        inner.exact('%s 的超界特徵集合' % where, sorted(detected) if usable else ABSENT, sorted(ref['outliers'][sample_id]))
        summary = dig(event, 'ranked_features', 'summary')
        for key in ('T2', 'SPE', 'T2_UCL', 'SPE_UCL'):
            inner.value('%s／%s' % (where, key), dig(summary, key), diagnostics[key], MATRIX)
        for key in ('is_T2_Outlier', 'is_SPE_Outlier'):
            flag(inner, '%s／%s' % (where, key), dig(summary, key), diagnostics[key[3:-8]], diagnostics[key[3:-8] + '_UCL'], diagnostics[key])
        for key in ('x_T2', 'x_SPE'):
            inner.value('%s／%s' % (where, key), dig(summary, key), ref['weighted'][sample_id][key], ROUNDED3)
        for key in ('T2_feature', 'SPE_feature'):
            entries = dig(event, 'ranked_features', key)
            if not isinstance(entries, list):
                measurement.wrong('%s／%s：事件裡沒有這份清單' % (where, key))
                continue
            # 事件裡的特徵清單就是加權前 5 名；個數不對（例如清單是空的）時不能因為沒有值可驗而通過。
            measurement.exact('%s／%s 的特徵個數' % (where, key), len(entries), len(ref['weighted'][sample_id][key]))
            for entry in entries:
                feature = dig(entry, 'feature')
                try:
                    source_value = float(rows[sample_id][feature])
                except (KeyError, TypeError, ValueError):
                    measurement.wrong('%s／%s 有一筆的特徵不是輸入資料的數值欄位' % (where, key))
                    continue
                measurement.value('%s／%s／%s' % (where, key, feature), dig(entry, 'csv_measurement'), source_value, STAT)

# ---- 4.1 第二層每日模式 ------------------------------------------------------------------------------------------
known = load('known_base.json')
# 沒有 known_base.json（第二層沒有執行）時，四個項目照樣列出並記「沒有結果檔」，不從報告中消失。
item = check('B01', '分布庫的不良代碼與 sample_count', 'known_base.json')
item.missing = known is None
if known is not None:
    item.exact('不良代碼的集合', sorted(known), sorted(ref['knownBase']))
    for code_value, expected in ref['knownBase'].items():
        item.exact('sample_count', dig(known, code_value, 'sample_count'), expected['sample_count'])
PROFILES = (('B02', 'anomaly_profile', ('anomaly_profile',)), ('B03', 't2_profile、spe_profile', ('t2_profile', 'spe_profile')),
            ('B04', '分條機、卷號、檢驗、品管、機台的分布', ('machine_profile', 'slitting_machine_profile', 'winder_profile', 'quality_inspection_profile',
                                                'quality_control_profile', 'p3_machine_profile')))
for code, name, keys in PROFILES:
    item = check(code, name, 'known_base.json')
    item.missing = known is None
    for code_value, expected in ref['knownBase'].items() if known is not None else []:
        for key in keys:
            profile = dig(known, code_value, key)
            if not isinstance(profile, dict):
                item.wrong('%s：結果檔沒有這組分布' % key)
                continue
            kit = {text(k): v for k, v in profile.items()}
            wanted = {text(k): v for k, v in expected[key].items()}
            item.exact('%s 的鍵' % key, sorted(kit), sorted(wanted))
            for name_key, reference_value in wanted.items():
                item.value('%s 的一個值' % key, dig(kit, name_key), reference_value, ROUNDED2)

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
