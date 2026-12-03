"""一致性測試：同一輸入重跑、輸入列順序打亂、分批與一次，並把不同之處逐欄位分類。

用法：
  python repeat.py run <分析輸入資料夾> <工作資料夾> <輸出資料夾> [--n 20] [--fixed 5] [--shuffles 5]
      以 run_kit.py 實際執行（每次一個新的行程），再比較。工作資料夾必須在 repo 之外且是空的。
  python repeat.py analyse <分析輸入資料夾> <工作資料夾> <輸出資料夾> [同上的選項]
      不重新執行，只用工作資料夾裡已有的結果重新比較（比較方式修改後用）。
  python repeat.py compare <輸出資料夾> <結果檔資料夾 1> <結果檔資料夾 2> ...
      只比較已經有的結果檔資料夾（第二階段：由系統介面取回的每一次結果），第 1 個當基準。
輸出 consistency.json 與 consistency.md：只有檔名、欄位路徑、分類與個數。路徑中的產品編號、特徵名稱與類別值
一律以 <樣本>、<特徵>、<值> 取代，不寫資料列與個別量測值。只用標準函式庫。
分類與判定規則見 README 第 5 節。
"""
import csv
import glob
import hashlib
import io
import json
import math
import os
import random
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
TOLERANCE = (1e-6, 1e-9)
TIMESTAMP, RANDOM_ID, ORDER, FLOAT, OTHER = '時間戳', '隨機識別碼', '排序不穩定', '浮點', '其他'
# 只有這些陣列是集合性質、先後沒有意義；其餘陣列（界限、四分位數、偏度、範圍等）每個位置有固定的意義，逐位置比較。
UNORDERED_LISTS = {'all_features', 'selected_features'}
PER_SAMPLE_FILES = ('compare_outliers_result.json', 'pca_spe_t2.json', 'weighted_contributions.json')


def read_json(path):
    return json.load(io.open(path, encoding='utf-8'))


def load(folder):
    """結果檔資料夾 -> {檔名: 內容}。事件檔名含隨機識別碼，改以情境中的產品編號當鍵。"""
    files, digests = {}, {}
    for path in sorted(glob.glob(os.path.join(folder, '*.json'))):
        name = os.path.basename(path)
        files[name], digests[name] = read_json(path), hashlib.sha256(open(path, 'rb').read()).hexdigest()
    events, event_names = {}, []
    for path in sorted(glob.glob(os.path.join(folder, 'serialized_events', '*.json'))):
        event = read_json(path)
        context = event.get('context') if isinstance(event, dict) else None
        key = str(context.get('Produce_No.')) if isinstance(context, dict) else 'None'
        # 同一個樣本有第二個事件（或事件沒有產品編號）時不可蓋掉前一個：另外給鍵，比較時鍵的集合就會不同。
        events[key if key not in events else '（重複的事件 %d）' % len(events)] = event
        event_names.append(os.path.basename(path))
    if events:
        files['serialized_events'] = dict(sorted(events.items()))  # 檔名的先後是隨機識別碼決定的，不拿來比
    return files, digests, event_names


class Diff:
    def __init__(self, samples, features):
        self.samples, self.features = set(samples), set(features)
        self.found = {}       # (分類, 概括後的路徑) -> 次數
        self.leaves = 0
        self.largest = 0.0    # 浮點類差異的最大相對差（兩邊都接近 0 的值不計，否則 1e-17 對 0 會算成 100%）
        self.swaps = {}       # 同一組值、只是對應的鍵互換的物件 -> 次數（調查「其他」類用）

    def label(self, path):
        parts = []
        for index, part in enumerate(path):
            if part in self.samples:
                parts.append('<樣本>')
            elif part in self.features:
                parts.append('<特徵>')
            elif re.fullmatch(r'PC\d+', part) or re.fullmatch(r'\[\d+\]', part):
                parts.append('<主成分>' if part.startswith('PC') else '[n]')
            elif path[0] == 'categorical_statistics.json' and index == 2 or path[0] == 'known_base.json' and index in (1, 3):
                parts.append('<值>')
            else:
                parts.append(part)
        return ' / '.join(parts)

    def note(self, category, path):
        key = (category, self.label(path))
        self.found[key] = self.found.get(key, 0) + 1

    def walk(self, a, b, path):
        if isinstance(a, dict) and isinstance(b, dict):
            if list(a) != list(b):
                self.note(ORDER if sorted(a) == sorted(b) else OTHER, path + ['（鍵的順序）' if sorted(a) == sorted(b) else '（鍵的集合）'])
            plain = all(not isinstance(v, (dict, list)) for v in list(a.values()) + list(b.values()))
            if plain and a != b and sorted(a) == sorted(b) and sorted(map(repr, a.values())) == sorted(map(repr, b.values())):
                self.swaps[self.label(path)] = self.swaps.get(self.label(path), 0) + 1
            for key in a:
                if key in b:
                    self.walk(a[key], b[key], path + [key])
            return
        if isinstance(a, list) and isinstance(b, list):
            # 不以整份清單的 == 提前返回：清單裡 True == 1 也成立，字典的鍵順序也不會被比較；一律逐項往下走。
            scalars = all(not isinstance(v, (dict, list)) for v in a + b)
            reordered = list(map(repr, a)) != list(map(repr, b)) and sorted(map(repr, a)) == sorted(map(repr, b))
            if path[-1] in UNORDERED_LISTS and scalars and len(a) == len(b) and reordered:
                self.note(ORDER, path + ['（元素的先後）'])
                return
            if len(a) != len(b):
                self.note(OTHER, path + ['（元素個數）'])
            for index, (x, y) in enumerate(zip(a, b)):
                self.walk(x, y, path + ['[%d]' % index])
            return
        self.leaves += 1
        if a == b and type(a) is type(b):
            return
        # 時間戳與隨機識別碼只在兩邊都有非空的文字時才豁免；一邊是空值或其他型別歸「其他」。
        both_text = isinstance(a, str) and isinstance(b, str) and a != '' and b != ''
        if path[-1] == 'event_date' and both_text:
            return self.note(TIMESTAMP, path)
        if path[-1] == 'event_id' and both_text:
            return self.note(RANDOM_ID, path)
        numbers = all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in (a, b))
        if numbers and a == b:
            return  # 整數與小數寫法不同、值相同
        # 只有兩邊都是有限值才用容差：無窮大會讓容差也變成無窮大，任何值都會被歸成浮點差異。
        if numbers and math.isfinite(a) and math.isfinite(b) and abs(a - b) <= TOLERANCE[0] * max(abs(a), abs(b)) + TOLERANCE[1]:
            if max(abs(a), abs(b)) > 1e-6:
                self.largest = max(self.largest, abs(a - b) / max(abs(a), abs(b)))
            return self.note(FLOAT, path)
        self.note(OTHER, path)

    def summary(self):
        by_category = {}
        for (category, _), times in self.found.items():
            by_category[category] = by_category.get(category, 0) + times
        return by_category


def feature_table(record, key):
    """一個樣本的 T2 或 SPE 特徵表；結構不對時回傳空的（差異本身由 Diff 記錄，這裡只做同分的調查）。"""
    table = record.get(key) if isinstance(record, dict) else None
    return {name: info for name, info in table.items() if isinstance(info, dict)} if isinstance(table, dict) else {}


def ties(base, other):
    """名次或前 10 名成員不同的特徵，它的分數與最接近的另一個特徵差多少（相對差）。
    差距都在浮點誤差的大小時，表示不同是同分的特徵之間取捨不同，不是分數不同。"""
    rank_changes = member_changes = 0
    widest = 0.0
    for sample, record in base.items() if isinstance(base, dict) and isinstance(other, dict) else []:
        for key in ('T2_feature', 'SPE_feature'):
            a, b = feature_table(record, key), feature_table(other.get(sample), key)
            everything = {**b, **a}
            for feature in set(a) | set(b):
                both = feature in a and feature in b
                if both and a[feature].get('rank') == b[feature].get('rank'):
                    continue
                rank_changes += both
                member_changes += not both
                score = everything[feature].get('score')
                if not isinstance(score, (int, float)):
                    continue
                others = [abs(score - info['score']) for name, info in everything.items() if name != feature and isinstance(info.get('score'), (int, float))]
                widest = max(widest, min(others) / abs(score) if others and score else 0.0)
    return rank_changes, member_changes, widest


def compare_runs(folders, per_sample_only=False):
    """第 1 個資料夾當基準。回傳逐檔的逐位元相同次數與分類後的差異。"""
    base, base_digests, base_names = load(folders[0])
    samples = list(base.get('pca_spe_t2.json') or {})
    features = set(base.get('baseline.json') or {})
    for folder in folders:
        diagnostics = load(folder)[0].get('pca_spe_t2.json')
        for record in diagnostics.values() if isinstance(diagnostics, dict) else []:
            features.update(feature_table(record, 'T2_feature'), feature_table(record, 'SPE_feature'))
    tie = {'rankDifferences': 0, 'top10MembershipDifferences': 0, 'largestRelativeGapToNearestScore': 0.0}
    swaps = {}
    identical = {name: 1 for name in base_digests}
    event_names_same, runs, fields, totals, largest, leaves = 1, [], {}, {}, 0.0, 0
    for folder in folders[1:]:
        other, digests, names = load(folder)
        event_names_same += names == base_names
        for name in base_digests:
            identical[name] += digests.get(name) == base_digests[name]
        diff = Diff(samples, features)
        wanted = [n for n in base if not per_sample_only or n in PER_SAMPLE_FILES]
        if sorted(n for n in other if not per_sample_only or n in PER_SAMPLE_FILES) != sorted(wanted):
            diff.note(OTHER, ['（結果檔的集合）'])
        for name in wanted:
            if name in other:
                diff.walk(base[name], other[name], [name])
        if not diff.leaves:
            # 資料夾是空的或路徑不對時兩邊都沒有檔案：一個值都沒有比到，不可以顯示成「沒有差異」。
            diff.note(OTHER, ['（沒有比對到任何值）'])
        runs.append(diff.summary())
        for path, times in diff.swaps.items():
            swaps[path] = swaps.get(path, 0) + times
        if 'pca_spe_t2.json' in base and 'pca_spe_t2.json' in other:
            changed, members, widest = ties(base['pca_spe_t2.json'], other['pca_spe_t2.json'])
            tie['rankDifferences'] += changed
            tie['top10MembershipDifferences'] += members
            tie['largestRelativeGapToNearestScore'] = max(tie['largestRelativeGapToNearestScore'], widest)
        leaves, largest = diff.leaves, max(largest, diff.largest)
        for key, times in diff.found.items():
            fields.setdefault(key, {'runs': 0, 'occurrences': 0})
            fields[key]['runs'] += 1
            fields[key]['occurrences'] += times
        for category, times in diff.summary().items():
            totals[category] = totals.get(category, 0) + times
    return {
        'runs': len(folders), 'valuesComparedPerRun': leaves,
        'filesByteIdenticalInAllRuns': sorted(n for n, c in identical.items() if c == len(folders)),
        'filesNotByteIdentical': {n: '%d / %d 次與第 1 次逐位元相同' % (c, len(folders)) for n, c in sorted(identical.items()) if c != len(folders)},
        'eventFileNamesSameAsFirst': '%d / %d' % (event_names_same, len(folders)),
        'differencesByCategory': totals, 'runsWithOther': sum(1 for r in runs if r.get(OTHER)),
        'largestRelativeFloatDifference': largest,
        'tiesInT2AndSpeFeatureRanks': tie, 'objectsWithSameValuesUnderDifferentKeys': swaps,
        'fields': [{'category': c, 'path': p, 'runs': v['runs'], 'occurrences': v['occurrences']} for (c, p), v in sorted(fields.items())],
    }


REUSE = False  # analyse：不重新執行，只用工作資料夾裡已有的結果重新比較


def kit(source, out, extra=(), env=None):
    if REUSE:
        done = os.path.isfile(os.path.join(out, 'run-meta.json'))
        return {'ok': True, 'meta': read_json(os.path.join(out, 'run-meta.json'))} if done else {'ok': False, 'reason': ['工作資料夾裡沒有這一次的結果']}
    command = [sys.executable, os.path.join(HERE, 'run_kit.py'), source, out, *extra]
    done = subprocess.run(command, capture_output=True, text=True, encoding='utf-8', errors='replace', env={**os.environ, 'PYTHONUTF8': '1', **(env or {})})
    if done.returncode != 0:
        # 失敗要留下原因；不輸出資料內容，只留最後幾行訊息。
        return {'ok': False, 'reason': (done.stderr or done.stdout).strip().splitlines()[-3:]}
    return {'ok': True, 'meta': read_json(os.path.join(out, 'run-meta.json'))}


def write_csv(path, header, rows):
    with io.open(path, 'w', encoding='utf-8', newline='') as stream:
        writer = csv.writer(stream, lineterminator='\n')
        writer.writerow(header)
        writer.writerows(rows)


def merge_batches(folders, target):
    """把各批的逐樣本結果檔合成一份，放進 target（當成一次的結果來比）。"""
    os.makedirs(target, exist_ok=True)
    for name in PER_SAMPLE_FILES:
        merged = {}
        for folder in folders:
            merged.update(read_json(os.path.join(folder, name)))
        json.dump(merged, io.open(os.path.join(target, name), 'w', encoding='utf-8'), ensure_ascii=False)


def per_sample(folder, target, order):
    """只留逐樣本的結果檔，並依給定的樣本順序排列（比較時不受樣本先後影響）。
    回傳結果檔裡找不到的樣本數（各檔合計）；呼叫端要把它記進 failures，不可以悄悄略過。"""
    os.makedirs(target, exist_ok=True)
    absent = 0
    for name in PER_SAMPLE_FILES:
        content = read_json(os.path.join(folder, name))
        absent += sum(1 for k in order if k not in content)
        json.dump({k: content[k] for k in order if k in content}, io.open(os.path.join(target, name), 'w', encoding='utf-8'), ensure_ascii=False)
    return absent


def run(source, work, out, n, fixed, shuffles):
    work = os.path.abspath(work)
    os.makedirs(work, exist_ok=True)
    if os.listdir(work) and not REUSE:
        raise SystemExit('工作資料夾必須是空的')
    report = {'format': 'ut-analysis-consistency', 'version': 1, 'tolerance': TOLERANCE, 'failures': []}

    def many(label, count, extra=(), env=None, prepare=None):
        folders, seconds = [], []
        for index in range(1, count + 1):
            folder = os.path.join(work, label, 'run-%02d' % index)
            arguments = list(extra) + (prepare(index) if prepare else [])
            outcome = kit(source, folder, arguments, env)
            if not outcome['ok']:
                report['failures'].append({'set': label, 'run': index, 'reason': outcome['reason']})
                continue
            folders.append(os.path.join(folder, 'results'))
            seconds.append(sum(outcome['meta']['seconds'].values()))
            report.setdefault('environment', outcome['meta']['environment'])
        return folders, seconds

    # C1：同一輸入重跑（雜湊種子不固定）與固定雜湊種子
    same, seconds = many('same', n, ['--layers', 'ab'])
    report['c1'] = compare_runs(same) if len(same) > 1 else None
    if seconds:
        report['c1EngineSeconds'] = {'min': min(seconds), 'median': sorted(seconds)[len(seconds) // 2], 'max': max(seconds)}
    pinned, _ = many('fixed-hash-seed', fixed, ['--layers', 'ab'], env={'PYTHONHASHSEED': '0'})
    report['c1FixedHashSeed'] = compare_runs(pinned) if len(pinned) > 1 else None

    # C2：輸入列順序打亂
    table = list(csv.reader(io.open(os.path.join(source, 'current_daily.csv'), encoding='utf-8-sig', newline='')))
    header, rows = table[0], table[1:]

    def shuffled(seed):
        path = os.path.join(work, 'shuffled-%d.csv' % seed)
        mixed = list(rows)
        random.Random(seed).shuffle(mixed)
        write_csv(path, header, mixed)
        return ['--csv', path]
    mixed, _ = many('shuffled', shuffles, ['--layers', 'ab'], prepare=shuffled)
    report['c2'] = compare_runs([same[0]] + mixed) if same and mixed else None

    # C3：分批與一次（客訴模式，基準固定）
    target = header.index('Finish')
    identifier = header.index('Produce_No.')
    baseline_rows, sample_rows = [r for r in rows if r[target] == '1'], [r for r in rows if r[target] == '0']
    order = [r[identifier] for r in sample_rows]
    baseline_path = os.path.join(work, 'batch-baseline.csv')
    write_csv(baseline_path, header, baseline_rows)
    report['c3'] = {}

    def incomplete(label, absent):
        if absent:
            report['failures'].append({'set': label, 'run': '合併後', 'reason': ['逐樣本的結果檔缺少待查樣本，共 %d 處' % absent]})

    def batches(label, sizes):
        folders, start = [], 0
        for index, size in enumerate(sizes, start=1):
            path = os.path.join(work, '%s-part-%02d.csv' % (label, index))
            write_csv(path, header, sample_rows[start:start + size])
            start += size
            folder = os.path.join(work, label, 'part-%02d' % index)
            outcome = kit(source, folder, ['--csv', path, '--baseline', baseline_path])
            if not outcome['ok']:
                report['failures'].append({'set': label, 'run': index, 'reason': outcome['reason']})
                return None
            folders.append(os.path.join(folder, 'results'))
        merged = os.path.join(work, label, 'merged')
        merge_batches(folders, merged)
        ordered = os.path.join(work, label, 'ordered')
        incomplete(label, per_sample(merged, ordered, order))
        return ordered

    count = len(sample_rows)
    whole = batches('batch-all', [count])
    three = batches('batch-3', [count // 3 + (1 if index < count % 3 else 0) for index in range(3)] if count >= 3 else [count])
    single = batches('batch-each', [1] * count)
    if same:
        daily = os.path.join(work, 'daily-ordered')
        incomplete('daily', per_sample(same[0], daily, order))
        report['c3']['dailyVsComplainAllAtOnce'] = compare_runs([daily, whole], per_sample_only=True) if whole else None
    report['c3']['allAtOnceVsThreeBatches'] = compare_runs([whole, three], per_sample_only=True) if whole and three else None
    report['c3']['allAtOnceVsOnePerBatch'] = compare_runs([whole, single], per_sample_only=True) if whole and single else None
    report['c3']['samples'] = count
    # 內容完全相同的數值欄位：它們的分數必然同分，名次的先後沒有定義。
    numeric = json.load(io.open(os.path.join(source, 'analysis_config.json'), encoding='utf-8'))['feature']
    names = [c for stage in numeric.values() for c in stage.get('numerical', []) if c in header]
    groups = {}
    for name in names:
        groups.setdefault(tuple(r[header.index(name)] for r in rows), []).append(name)
    report['identicalNumericColumnGroups'] = [g for g in groups.values() if len(g) > 1]
    write(out, report)


def write(out, report):
    os.makedirs(out, exist_ok=True)
    json.dump(report, io.open(os.path.join(out, 'consistency.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    lines = []

    def section(title, result):
        lines.extend(['', '### ' + title, ''])
        if result is None:
            lines.append('沒有結果（執行失敗，見 consistency.json 的 failures）。')
            return
        lines.append('- 次數：%d；每次比較的值：%d 個' % (result['runs'], result['valuesComparedPerRun']))
        lines.append('- 每一次都與第 1 次逐位元相同的結果檔：%d 個' % len(result['filesByteIdenticalInAllRuns']))
        for name, text in result['filesNotByteIdentical'].items():
            lines.append('- `%s`：%s' % (name, text))
        lines.append('- 事件檔名與第 1 次相同：%s' % result['eventFileNamesSameAsFirst'])
        lines.append('- 各分類的差異個數（所有次數合計）：%s' % (json.dumps(result['differencesByCategory'], ensure_ascii=False) if result['differencesByCategory'] else '沒有差異'))
        lines.append('- 浮點類差異的最大相對差：%.1e' % result['largestRelativeFloatDifference'])
        tie = result['tiesInT2AndSpeFeatureRanks']
        if tie['rankDifferences'] or tie['top10MembershipDifferences']:
            lines.append('- T2、SPE 特徵名次不同 %d 處、前 10 名成員不同 %d 處；這些特徵的分數與最接近的另一個特徵的相對差最大 %.1e' % (
                tie['rankDifferences'], tie['top10MembershipDifferences'], tie['largestRelativeGapToNearestScore']))
        for path, times in result['objectsWithSameValuesUnderDifferentKeys'].items():
            lines.append('- `%s`：整組值相同，只是對應的鍵互換（%d 次）' % (path, times))
        if result['fields']:
            lines.extend(['', '| 分類 | 欄位 | 出現的次數（幾次執行） | 差異個數 |', '|---|---|---:|---:|'])
            for field in result['fields']:
                lines.append('| %s | `%s` | %d | %d |' % (field['category'], field['path'], field['runs'], field['occurrences']))

    if 'c1' in report:
        section('C1 同一輸入重跑（雜湊種子不固定）', report['c1'])
        section('C1 固定雜湊種子', report['c1FixedHashSeed'])
        section('C2 輸入列順序打亂（第 1 個是原順序）', report['c2'])
        section('C3 每日模式與客訴模式一次全送', report['c3'].get('dailyVsComplainAllAtOnce'))
        section('C3 一次全送與分 3 批', report['c3'].get('allAtOnceVsThreeBatches'))
        section('C3 一次全送與每列一批', report['c3'].get('allAtOnceVsOnePerBatch'))
    else:
        section('同一輸入重跑', report['compare'])
    if report.get('identicalNumericColumnGroups'):
        lines.extend(['', '### 內容完全相同的數值欄位', ''] + ['- ' + '、'.join('`%s`' % name for name in group) for group in report['identicalNumericColumnGroups']])
    if report.get('failures'):
        lines.extend(['', '### 執行失敗', ''] + ['- %s 第 %s 次：%s' % (f['set'], f['run'], ' / '.join(f['reason'])) for f in report['failures']])
    io.open(os.path.join(out, 'consistency.md'), 'w', encoding='utf-8', newline='\n').write('\n'.join(lines).lstrip('\n') + '\n')
    print(json.dumps({k: (v if not isinstance(v, dict) or 'differencesByCategory' not in v else v['differencesByCategory']) for k, v in report.items()
                      if k in ('c1', 'c1FixedHashSeed', 'c2', 'failures', 'compare')}, ensure_ascii=False))


def main():
    global REUSE
    REUSE = len(sys.argv) >= 2 and sys.argv[1] == 'analyse'
    if len(sys.argv) >= 5 and sys.argv[1] in ('run', 'analyse'):
        options = sys.argv[5:]
        value = lambda flag, default: int(options[options.index(flag) + 1]) if flag in options else default
        run(sys.argv[2], sys.argv[3], sys.argv[4], value('--n', 20), value('--fixed', 5), value('--shuffles', 5))
    elif len(sys.argv) >= 5 and sys.argv[1] == 'compare':
        write(sys.argv[2], {'format': 'ut-analysis-consistency', 'version': 1, 'tolerance': TOLERANCE, 'failures': [], 'compare': compare_runs(sys.argv[3:])})
    else:
        raise SystemExit(__doc__)


main()
