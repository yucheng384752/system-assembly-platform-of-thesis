"""Builds the input of an analytical-four run from the de-identified UT forms: one row per P3 row, joined to its P2
row (lot and winder number) and its P1 row (lot), with the column names the analysis engine reads, and the analysis
configuration that names those columns.
usage: python build_analysis.py <data folder> <out folder>
Writes current_daily.csv, analysis_config.json and build-summary.json. Standard library only."""
import csv
import glob
import io
import json
import os
import re
import sys
from collections import Counter

DATA, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)


def rows_of(pattern):
    for path in sorted(glob.glob(os.path.join(DATA, pattern))):
        table = list(csv.reader(io.open(path, encoding='utf-8-sig')))
        header = [h.strip() for h in table[0]]
        for row in table[1:]:
            if any(cell.strip() for cell in row):
                yield os.path.basename(path), dict(zip(header, (cell.strip() for cell in row)))


def lot_key(value):
    match = re.match(r'^(\d{7})\s*[-_](\d{2})(?:_(\d{1,2}))?$', value)
    return (match.group(1) + '_' + match.group(2), int(match.group(3)) if match.group(3) else None) if match else (None, None)


def ymd(value):
    """The date of a P3 row as YYYYMMDD (it is written with the year of the Republic of China)."""
    match = re.match(r'^(\d{2,3})年\s*(\d{1,2})月\s*(\d{1,2})日', value)
    return '%04d%02d%02d' % (1911 + int(match.group(1)), int(match.group(2)), int(match.group(3))) if match else ''


# A lot (P1) or a lot and winder (P2) that appears twice would be joined to whichever row was read last: counted.
p1, p2, repeated = {}, {}, Counter()
for _, row in rows_of('P1/*.csv'):
    lot = lot_key(row['LOT NO.'])[0]
    repeated['P1 lot'] += lot in p1
    p1[lot] = row
for _, row in rows_of('P2/*.csv'):
    lot, _ = lot_key(row['Semi-finished productsLOT NO'])
    if lot and re.fullmatch(r'\d+', row['Winder number']):
        repeated['P2 lot and winder'] += (lot, int(row['Winder number'])) in p2
        p2[(lot, int(row['Winder number']))] = row
    else:
        repeated['P2 row without a usable lot and winder'] += 1

# Numeric features: columns that hold a number in the data. Columns that are empty in every P1 file are left out.
P1_NUM = ['Semi-finished Sheet Width(mm)', 'Semi-finished Length(M)', 'Weight(Kg)'] + ['Actual Temp_C%d(℃)' % i for i in range(1, 9)] + \
    ['Actual Temp_A bucket(℃)', 'Actual Temp_Top(℃)', 'Actual Temp_Mid(℃)', 'Actual Temp_Bottom(℃)', 'Line Speed(M/min)', 'Current(A)', 'Extruder Speed (rpm)', 'Frame (cm)']
P2_NUM = ['Heat gun temperature', 'Rubber wheel gasket thickness (in)', 'Rubber wheel gasket thickness (out)', 'Rewind torque', 'Slitting speed',
          'Meters completed', 'Board Width(mm)', 'Thicknessss High(μm)', 'Thicknessss Low(μm)', 'Thickness diff']
P3_NUM = ['paste iron temp', 'blow iron temp', 'first A size', 'last A size', 'first B size', 'last B size', 'E Value', 'Burr']
# The UT forms hold no defect code. The upload check of analytical-four refuses a data file without this column even
# when only the first layer is switched on, so the column is there and says "no code" in every row (0, as in the
# Kit's own example data). No defect type is made up.
NO_CODE = '0'
number = re.compile(r'^-?\d+(\.\d+)?$')

header = ['Produce_No.', 'timestamp', 'P1.Material', 'Slitting machine', 'Winder number', 'Quality inspection', 'Quality control', 'P3.Machine_No.'] + P1_NUM + P2_NUM + P3_NUM + ['P3.NG_code', 'Finish']
out_rows, seen, why = [], Counter(), Counter()
for name, row in rows_of('P3/*.csv'):
    lot, winder = lot_key(row.get('lot no', ''))
    if not lot or winder is None:
        why['P3 row without a lot and winder number'] += 1
        continue
    two, one = p2.get((lot, winder)), p1.get(lot)
    if two is None or one is None:
        why['no P2 row of that lot and winder' if two is None else 'no P1 row of that lot'] += 1
        continue
    if row.get('Finish') not in ('0', '1'):
        why['Finish is not 0 or 1'] += 1
        continue
    values = [one[c] for c in P1_NUM] + [two[c] for c in P2_NUM] + [row[c] for c in P3_NUM]
    if not all(number.match(v) for v in values):
        why['a feature is empty or not a number'] += 1
        continue
    date = ymd(row['year-month-day'])
    base = '%s_%s_%s_%s' % (date, row['Machine NO'], row['Mold NO'], row['lot'])
    seen[base] += 1
    # The source system numbers a repeated product id the same way (_dup2, _dup3, ...).
    produce = base if seen[base] == 1 else '%s_dup%d' % (base, seen[base])
    out_rows.append([produce, date, one['Material'], two['Slitting machine'], two['Winder number'], two['Qaulity inspecrion'], two['Qaulity control'], row['Machine NO']] + values + [NO_CODE, row['Finish']])

with io.open(os.path.join(OUT, 'current_daily.csv'), 'w', encoding='utf-8', newline='') as stream:
    writer = csv.writer(stream, lineterminator='\n')
    writer.writerow(header)
    writer.writerows(out_rows)

group = lambda numerical, categorical, target: {'numerical': numerical, 'categorical': {**{k: [] for k in ('Man', 'Machine', 'Material', 'Method', 'Environment', 'Measurement')}, **categorical}, 'target': target, 'id': 'Produce_No.'}
config = {
    'data_source': {
        'current_data': {'descriptive': 'data/current_daily.csv'},
        'baseline_data': {'descriptive': '', 'diagnostic': '', 'prescriptive': 'known_base.json', 'topology': '', 'rag_knowledge': '', 'prompts': '', 'ng_code': ''},
        'case_data': {'llm_records': '', 'llm_error_records': ''},
        'llm_setting': {'api_endpoint': ''},
        'rag_setting': {'builder_type': 'builtin-hash', 'db_path': 'rag/chroma', 'collection_name': 'ut_deidentified'},
    },
    'method': 'IQR Thresholds', 'mode': 'daily', 'serializer': 'UT', 'observer': 'All',
    'feature': {
        'P1': group(P1_NUM, {'Material': ['P1.Material']}, ''),
        'P2': group(P2_NUM, {'Man': ['Quality inspection', 'Quality control'], 'Machine': ['Slitting machine', 'Winder number']}, ''),
        'P3': group(P3_NUM, {'Machine': ['P3.Machine_No.'], 'Measurement': ['P3.NG_code']}, 'Finish'),
    },
    'datetime': [{'name': 'timestamp', 'format': '%Y%m%d', 'components': ['DayOfWeek', 'Month']}],
}
json.dump(config, io.open(os.path.join(OUT, 'analysis_config.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
summary = {'p1Rows': len(p1), 'p2Rows': len(p2), 'p3RowsRead': sum(1 for _ in rows_of('P3/*.csv')), 'rowsWritten': len(out_rows), 'leftOut': dict(why),
           'finish': dict(Counter(r[-1] for r in out_rows)), 'repeatedProductIds': sum(1 for v in seen.values() if v > 1), 'repeatedJoinKeys': {k: v for k, v in repeated.items() if v}, 'columns': len(header)}
json.dump(summary, io.open(os.path.join(OUT, 'build-summary.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
print(json.dumps(summary, ensure_ascii=False))
