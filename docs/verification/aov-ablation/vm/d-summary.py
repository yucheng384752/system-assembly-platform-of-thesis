"""消融測試第二階段 D 組：把 d-run.sh 每一輪的結果資料夾整理成一份 JSON（只有數量、雜湊、狀態與系統的訊息）。

用法：python3 d-summary.py <結果的上層資料夾> <名稱> [<名稱> ...]   結果寫到標準輸出
"""
import json
import os
import re
import sys

ROOT, NAMES = sys.argv[1], sys.argv[2:]


def load(folder, name):
    try:
        return json.load(open(os.path.join(folder, name + '.json'), encoding='utf-8'))
    except (OSError, ValueError):
        return None


def text(folder, name):
    try:
        return open(os.path.join(folder, name + '.txt'), encoding='utf-8').read()
    except OSError:
        return ''


def uploads(result):
    return None if result is None else {u['folder']: '%d/%d/%d' % (u['accepted'], u['files'], u['records']) for u in result['uploads']}


def forms(snap):
    return {code: (f['name'], f['publishedVersion'], f['records'], f['recordsSha'], f['inUseSha']) for code, f in snap['forms'].items()}


out = {}
for name in NAMES:
    folder = os.path.join(ROOT, name)
    before, after, final = load(folder, 'snap-before'), load(folder, 'snap-after'), load(folder, 'snap-final')
    entry = {'steps': dict(re.findall(r'^(\S+) (\d+)s', text(folder, 'steps'), re.M)),
             'uploadBefore': uploads(load(folder, 'upload-before')), 'uploadAfter': uploads(load(folder, 'upload-after')),
             'installDirs': text(folder, '../%s/install-dirs' % name).split()}
    upgrade = text(folder, 'upgrade')
    if upgrade:
        code = re.search(r'^EXIT (\d+)', upgrade, re.M)
        entry['upgrade'] = {'exit': int(code.group(1)) if code else None,
                            'steps': re.findall(r'^(u-[a-z-]+|-) (ok|failed|warn|rolled-back)', upgrade, re.M),
                            'messages': [line[:900] for line in upgrade.splitlines() if ' failed ' in line or 'rolled-back' in line or line.startswith('- ') or 'PLAN-EXIT' in line]}
    if before and after:
        b, a = forms(before), forms(after)
        entry['formsBefore'], entry['formsAfter'] = len(b), len(a)
        entry['formsAdded'] = sorted(set(a) - set(b))
        entry['formsGone'] = sorted(set(b) - set(a))
        entry['definitionChanged'] = {code: {'name': [b[code][0], a[code][0]], 'publishedVersion': [b[code][1], a[code][1]]}
                                      for code in sorted(set(a) & set(b)) if (b[code][0], b[code][1], b[code][4]) != (a[code][0], a[code][1], a[code][4])}
        entry['recordsBefore'], entry['recordsAfter'] = before['totalRecords'], after['totalRecords']
        # 升級前後每張表單的紀錄（識別碼、所記的版本、值、附帶內容）雜湊是否都相同
        # 升級前有的表單升級後不見了，它的紀錄就不算「還在」：兩個判定都不成立（不可只比還在的表單）。
        # 任何一張表單的紀錄沒讀成（升級前或升級後不是 200），就是沒量到，不可當成「沒變」。
        entry['recordsReadFailed'] = sorted(code for code in b if before['forms'][code].get('recordsHttp') != 200
                                            or (code in a and after['forms'][code].get('recordsHttp') != 200))
        kept = not entry['formsGone'] and not entry['recordsReadFailed']
        entry['recordsUnchanged'] = kept and all(b[code][2:4] == a[code][2:4] for code in b)
        entry['recordsStillOnOldVersion'] = kept and all(before['forms'][c]['recordsByVersionId'] == after['forms'][c]['recordsByVersionId'] for c in b)
        entry['form7Before'] = {'watched': before['forms']['form-7']['watched'], 'uniqueKeys': before['forms']['form-7']['uniqueKeys'], 'field24': before['forms']['form-7']['field24'], 'db': before.get('db', {}).get('form7')}
        entry['form7After'] = {'watched': after['forms']['form-7']['watched'], 'uniqueKeys': after['forms']['form-7']['uniqueKeys'], 'field24': after['forms']['form-7']['field24'], 'db': after.get('db', {}).get('form7')}
        entry['versionsAfter'] = [v for v in after.get('db', {}).get('versions', []) if isinstance(v, list) and (v[1] != '1' or v[2] != 'published')]
        for code in ('form-13', 'form-16'):
            entry[code] = {'before': b.get(code, [None] * 3)[:3], 'after': a.get(code, [None] * 3)[:3], 'final': forms(final).get(code, [None] * 3)[:3] if final else None}
    if final:
        entry['recordsFinal'] = final['totalRecords']
        entry['form7Final'] = {'records': final['forms']['form-7']['records'], 'byVersion': final['forms']['form-7']['recordsByVersionId'],
                               'field24': final['forms']['form-7']['field24'], 'extrasKeys': final['forms']['form-7']['extrasKeys'], 'db': final.get('db', {}).get('form7')}
    for key in ('dry-before', 'dry-after', 'link-before', 'links-after', 'links-final'):
        entry[key] = load(folder, key)
    out[name] = entry
json.dump(out, sys.stdout, ensure_ascii=False, indent=1)
