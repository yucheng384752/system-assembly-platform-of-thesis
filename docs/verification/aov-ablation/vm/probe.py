"""消融測試第二階段：在測試機上看已安裝系統的表單、紀錄與關聯，只留數量、雜湊與判定，不留資料值。

用法（都在測試機上執行；帳號檔是 abl.sh accounts 或 deploy.sh 建立的 browser-accounts.json）：
  python3 probe.py snap   <網址> <帳號檔> <輸出.json> [<資料庫查詢指令>]
      表單清單（名稱、發布版本、使用中的定義雜湊）、每張表單的紀錄數；給了資料庫查詢指令（例如 "sh abl.sh sql"）時，
      另外從資料庫讀每張表單的版本與建立者、紀錄各記在哪個版本、form-7 的 operator 欄的儲存位置。
  python3 probe.py seed   <網址> <帳號檔> <輸出.json> <資料夾> <表單代碼> <檔數>
      把資料夾裡前幾個 CSV 上傳到指定表單（v22 與關聯測試要在別張表單上先有紀錄）。
  python3 probe.py dry    <網址> <帳號檔> <輸出.json> <CSV 檔> <表單代碼>
      以試傳（dry_run，不寫入）看一個檔會得到什麼回應：狀態碼、錯誤數、只保存不讀入的欄。
  python3 probe.py link   <網址> <帳號檔> <輸出.json> <起點表單> <起點欄位鍵> <終點表單> <終點欄位鍵>
      建立一條關聯（已存在就沿用），再對起點表單的每筆紀錄查另一端有幾筆。
  python3 probe.py links  <網址> <帳號檔> <輸出.json>
      對系統裡已有的每條關聯重查一次（升級後用）。
只用標準函式庫。密碼只從帳號檔讀，不顯示。
"""
import hashlib
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
import uuid

MODE, BASE, ACCOUNTS, OUT = sys.argv[1], sys.argv[2].rstrip('/'), sys.argv[3], sys.argv[4]
REST = sys.argv[5:]


def sha(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode('utf-8')).hexdigest()[:16]


def call(method, path, token=None, body=None, files=None, fields=None):
    headers, data = {}, None
    if files is not None:
        boundary = uuid.uuid4().hex
        parts = [('--%s\r\nContent-Disposition: form-data; name="%s"\r\n\r\n%s\r\n' % (boundary, k, v)).encode() for k, v in (fields or {}).items()]
        for name, (filename, content) in files.items():
            parts.append(('--%s\r\nContent-Disposition: form-data; name="%s"; filename="%s"\r\nContent-Type: text/csv\r\n\r\n' % (boundary, name, filename)).encode() + content + b'\r\n')
        data = b''.join(parts) + ('--%s--\r\n' % boundary).encode()
        headers['Content-Type'] = 'multipart/form-data; boundary=' + boundary
    elif body is not None:
        data = json.dumps(body).encode()
        headers['Content-Type'] = 'application/json'
    if token:
        headers['Authorization'] = 'Bearer ' + token
    try:
        with urllib.request.urlopen(urllib.request.Request(BASE + path, method=method, headers=headers, data=data), timeout=180) as response:
            raw, status = response.read(), response.status
    except urllib.error.HTTPError as error:
        raw, status = error.read(), error.code
    try:
        return status, json.loads(raw) if raw else None
    except ValueError:
        return status, raw.decode('utf-8', 'replace')[:300]


def sign_in():
    password = json.load(open(ACCOUNTS, encoding='utf-8'))['pt_admin']['password']
    status, body = call('POST', '/api/auth/login', body={'username': 'pt_admin', 'password': password})
    if status != 200:
        raise SystemExit('登入失敗：HTTP %s' % status)
    return body['access_token']


def forms_of(token):
    status, listed = call('GET', '/api/forms', token)
    if status != 200:
        raise SystemExit('讀不到表單清單：HTTP %s' % status)
    return {form['code']: form for form in listed}


def records_of(token, station_id):
    """這張表單所有看得到的紀錄（分頁讀完）。"""
    rows, offset = [], 0
    while True:
        status, body = call('GET', '/api/form-records/%s?limit=200&offset=%d&sort=' % (station_id, offset), token)
        if status != 200:
            return status, None, rows
        rows += body['records']
        offset += len(body['records'])
        if not body['records'] or offset >= body['total']:
            return 200, body['total'], rows


def scope_of(token, code):
    status, scopes = call('GET', '/api/forms/%s/upload-scopes' % code, token)
    if not isinstance(scopes, dict):
        return None
    return 'default' if 'default' in scopes.get('scopes', []) else (scopes.get('scopes') or [None])[0]


def sql(command, query):
    done = subprocess.run(command.split() + [query], capture_output=True, text=True)
    if done.returncode != 0:
        return {'error': done.stderr.strip()[-300:]}
    return [line.split('|') for line in done.stdout.splitlines() if line]


def snap(token):
    forms = forms_of(token)
    result = {'forms': {}, 'formCount': len(forms)}
    for code in sorted(forms):
        form = forms[code]
        in_use = form.get('in_use') or {}
        status, total, rows = records_of(token, form['id'])
        entry = {'name': form['name'], 'publishedVersion': form.get('published_version'), 'status': form.get('status'),
                 'latestVersion': form.get('schema_version'), 'inUseFields': len(in_use.get('fields') or []),
                 'inUseSha': sha(in_use) if in_use else None, 'uniqueKeys': in_use.get('unique_key_fields'),
                 'recordsHttp': status, 'records': total,
                 # 紀錄各記在哪個版本（版本的識別碼縮寫），以及整批紀錄內容的雜湊（值不留）
                 'recordsByVersionId': {}, 'recordsSha': sha(sorted((r['id'], r['schema_version_id'], r['values'], r['extras']) for r in rows)) if rows else None}
        for row in rows:
            key = row['schema_version_id'][:8]
            entry['recordsByVersionId'][key] = entry['recordsByVersionId'].get(key, 0) + 1
        if code == 'form-7':
            fields = {f['fieldKey']: f for f in in_use.get('fields') or []}
            entry['watched'] = {key: {k: fields[key].get(k) for k in ('label', 'sourceName', 'type', 'required', 'min', 'max')} if key in fields else None
                                for key in ('field_12', 'field_15', 'field_23', 'field_24', 'field_25')}
            # operator 欄（field_24）：值以哪個鍵讀回、有值的筆數、值的雜湊；附帶內容裡有哪些鍵各幾筆
            entry['field24'] = {'recordsWithKeyInValues': sum('field_24' in r['values'] for r in rows),
                                'nonEmpty': sum(r['values'].get('field_24') not in (None, '') for r in rows),
                                'sha': sha(sorted((r['id'], r['values'].get('field_24')) for r in rows)),
                                'valueKeys': sorted({k for r in rows for k in r['values']})[:40]}
            extras = {}
            for row in rows:
                for key in row['extras'] or {}:
                    extras[key] = extras.get(key, 0) + 1
            entry['extrasKeys'] = extras
        result['forms'][code] = entry
    result['totalRecords'] = sum(e['records'] or 0 for e in result['forms'].values())
    if REST:
        command = REST[0]
        result['db'] = {
            'versions': sql(command, "select s.code, ss.version, ss.status, coalesce(ss.created_by,''), left(coalesce(ss.reason_text,''),24), left(ss.id::text,8) from station_schemas ss join stations s on s.id=ss.station_id order by s.code, ss.version"),
            'tables': sql(command, "select s.code, ft.record_table, ft.version from form_tables ft join stations s on s.id=ft.station_id order by s.code"),
            'links': sql(command, "select count(*) from form_links"),
        }
        tables = result['db']['tables']
        if isinstance(tables, list):
            seven = next((t[1] for t in tables if t[0] == 'form-7'), None)
            if seven:
                result['db']['form7'] = {
                    'columns': sql(command, "select column_name, data_type from information_schema.columns where table_name='%s' and column_name in ('f_field_12','f_field_23','f_field_24','f_field_25') order by 1" % seven),
                    'field24NonNull': sql(command, 'select count(*) from "%s" where f_field_24 is not null' % seven),
                    'extrasOperator': sql(command, "select count(*) from \"%s\" where extras ? 'operator'" % seven),
                    'byVersion': sql(command, 'select left(schema_version_id::text,8), count(*) from "%s" group by 1 order by 1' % seven),
                }
    return result


def seed(token):
    folder, code, count = REST[0], REST[1], int(REST[2])
    scope = scope_of(token, code)
    uploads = []
    for name in sorted(n for n in os.listdir(folder) if n.endswith('.csv'))[:count]:
        content = open(os.path.join(folder, name), 'rb').read()
        status, body = call('POST', '/api/forms/%s/upload' % code, token, files={'file': (name, content)}, fields={'scope_code': scope} if scope else {})
        uploads.append({'file': name, 'http': status, 'records': body.get('imported_records') if status == 200 and isinstance(body, dict) else None})
    return {'code': code, 'files': len(uploads), 'accepted': sum(u['http'] == 200 for u in uploads), 'records': sum(u['records'] or 0 for u in uploads), 'uploads': uploads}


def dry(token):
    path, code = REST[0], REST[1]
    scope = scope_of(token, code)
    content = open(path, 'rb').read()
    header = content.decode('utf-8-sig').splitlines()[0].split(',')
    fields = {'dry_run': 'true'}
    if scope:
        fields['scope_code'] = scope
    status, body = call('POST', '/api/forms/%s/upload' % code, token, files={'file': (os.path.basename(path), content)}, fields=fields)
    result = {'code': code, 'file': os.path.basename(path), 'http': status, 'fileHasOperatorColumn': 'operator' in [h.strip() for h in header]}
    if status == 200 and isinstance(body, dict):
        result.update(total=body.get('total'), wouldImport=body.get('imported_records'), errors=len(body.get('errors') or []), storedOnly=body.get('stored_only'))
    else:
        # 被拒時的訊息只取文字說明，不取逐列內容
        detail = body.get('detail') if isinstance(body, dict) else body
        result['detail'] = (detail.get('message') if isinstance(detail, dict) else str(detail))[:400]
        if isinstance(detail, dict):
            result['firstRowErrors'] = (detail.get('errors') or [{}])[0].get('errors')
    return result


def measure(token, link, forms):
    """起點表單每筆紀錄在另一端找到幾筆。"""
    by_id = {form['id']: code for code, form in forms.items()}
    read_status, total, rows = records_of(token, link['from_station_id'])
    # 起點的紀錄沒有讀完（第一頁就失敗，或讀到一半失敗）時，下面的數字只涵蓋讀到的那一部分：明白標出來，不可當成完整的量測。
    complete = read_status == 200 and total == len(rows)
    counts = []
    for row in sorted(rows, key=lambda r: r['id']):
        status, body = call('GET', '/api/form-links/%s/records/%s?direction=forward&limit=1' % (link['id'], row['id']), token)
        counts.append((row['id'], body.get('total') if status == 200 else 'HTTP %s' % status))
    numbers = [c for _, c in counts if isinstance(c, int)]
    return {'id': link['id'][:8], 'from': by_id.get(link['from_station_id']), 'to': by_id.get(link['to_station_id']), 'rules': link['rules'],
            'fromRecords': len(rows), 'answered': len(numbers), 'recordsWithMatches': sum(n > 0 for n in numbers), 'matchesTotal': sum(numbers),
            'failed': len(counts) - len(numbers), 'sha': sha(counts),
            'fromReadStatus': read_status, 'fromReadComplete': complete}


def link(token):
    forms = forms_of(token)
    from_code, from_key, to_code, to_key = REST
    status, existing = call('GET', '/api/form-links', token)
    found = next((one for one in existing if one['from_station_id'] == forms[from_code]['id'] and one['to_station_id'] == forms[to_code]['id']), None) if status == 200 else None
    created = None
    if found is None:
        created, found = call('POST', '/api/form-links', token, {'from_station_id': forms[from_code]['id'], 'to_station_id': forms[to_code]['id'],
                                                                 'rules': [{'from': from_key, 'to': to_key}]})
        if created != 201:
            return {'createHttp': created, 'detail': str(found)[:300]}
    return {'createHttp': created, 'link': measure(token, found, forms)}


def links(token):
    forms = forms_of(token)
    status, existing = call('GET', '/api/form-links', token)
    return {'listHttp': status, 'links': [measure(token, one, forms) for one in existing] if status == 200 else []}


result = {'snap': snap, 'seed': seed, 'dry': dry, 'link': link, 'links': links}[MODE](sign_in())
json.dump(result, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(json.dumps({k: v for k, v in result.items() if k not in ('forms', 'uploads', 'db')}, ensure_ascii=False)[:600])
