"""消融測試第二階段 C、B 組：對 deploy.sh 帶起來的堆疊（~/pt-<名稱>）以 HTTP 與資料庫查詢回答各變體的問題，在測試機上執行。

用法：python3 c-probe.py <堆疊資料夾，例如 ~/pt-abl> <輸出.json> <一個要上傳的 CSV 檔> <表單代碼>

做的事（對每個變體都做同一套，結果由呼叫的人與該變體的預期比對）：
1. 以管理員身分呼叫一組固定的介面（日誌、分析、工廠、訂閱），記下狀態碼；再不帶登入呼叫其中幾個。
2. 把一個 CSV 檔上傳到指定表單兩次，記下兩次的狀態碼與筆數（操作紀錄要有東西可記；也回答「同一個檔傳兩次」）。
3. 從資料庫讀：有沒有 system_logs 表、上傳前後它的列數與 forms.upload 的列數、稽核事件的列數、表單關聯的列數。
只記狀態碼與數量。密碼只從帳號檔讀，不顯示。只用標準函式庫。
"""
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

STACK, OUT, FILE, CODE = Path(sys.argv[1]).expanduser(), sys.argv[2], sys.argv[3], sys.argv[4]
env = dict(line.split('=', 1) for line in (STACK / 'pkg' / '.env').read_text(encoding='utf-8').splitlines() if '=' in line)
BASE = 'http://127.0.0.1:' + env.get('HTTP_PORT', '8080').strip("'")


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
        with urllib.request.urlopen(urllib.request.Request(BASE + path, method=method, headers=headers, data=data), timeout=120) as response:
            raw, status = response.read(), response.status
    except urllib.error.HTTPError as error:
        raw, status = error.read(), error.code
    try:
        return status, json.loads(raw) if raw else None
    except ValueError:
        return status, None


def sql(query):
    stack = dict(os.environ, SLICE4_ROOT=str(STACK), SLICE4_PROJECT=STACK.name)
    done = subprocess.run(['sh', str(STACK / 'e2e' / 'up.sh'), 'compose', 'exec', '-T', 'postgres', 'sh', '-c',
                           'psql -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$0"', query], capture_output=True, text=True, env=stack)
    return done.stdout.strip() if done.returncode == 0 else 'error: ' + done.stderr.strip()[-200:]


def counts():
    has_logs = sql("select to_regclass('public.system_logs') is not null")
    return {'systemLogsTable': has_logs,
            'systemLogs': sql('select count(*) from system_logs') if has_logs == 't' else None,
            'systemLogsUpload': sql("select count(*) from system_logs where action like 'forms.upload%'") if has_logs == 't' else None,
            'systemLogsUserActions': sql("select count(*) from system_logs where log_type = 'user_action'") if has_logs == 't' else None,
            'auditEvents': sql('select count(*) from audit_events'),
            'auditEventsUpload': sql("select count(*) from audit_events where path like '%/upload'"),
            'formLinks': sql('select count(*) from form_links')}


password = json.loads((STACK / 'private' / 'browser-accounts.json').read_text(encoding='utf-8'))['pt_admin']['password']
status, body = call('POST', '/api/auth/login', body={'username': 'pt_admin', 'password': password})
if status != 200:
    raise SystemExit('登入失敗：HTTP %s' % status)
token = body['access_token']
result = {'signedIn': {}, 'anonymous': {}}
for method, path in (('GET', '/api/logs/'), ('GET', '/api/logs/summary'), ('GET', '/api/logs/files'), ('GET', '/api/logs/stats'),
                     ('DELETE', '/api/logs/cleanup'), ('GET', '/api/logs/download/app'),
                     ('GET', '/api/analytics/upload-history'), ('GET', '/api/factory/plans'), ('GET', '/api/factory/alarms'),
                     ('GET', '/api/mod/subscriptions/abl-none'), ('GET', '/api/mod/subscriptions/abl-none/entitlements'),
                     ('GET', '/api/form-links'), ('GET', '/api/forms')):
    result['signedIn']['%s %s' % (method, path)] = call(method, path, token)[0]
for method, path, body in (('POST', '/api/mod/subscriptions/webhook', {}), ('GET', '/api/factory/plans', None), ('GET', '/api/logs/', None),
                           ('GET', '/api/analytics/upload-history', None)):
    result['anonymous']['%s %s' % (method, path)] = call(method, path, None, body)[0]
# 下載的路由在不在：沒有這個路由時框架回 {"detail": "Not Found"}，有路由而沒有檔案時是路由自己的訊息
status, body = call('GET', '/api/logs/download/app', token)
result['downloadDetail'] = body.get('detail') if isinstance(body, dict) else None
status, listed = call('GET', '/api/logs/files', token)
result['logFiles'] = len(listed.get('files', listed) if isinstance(listed, dict) else listed or []) if status == 200 else None
# 系統裡的表單關聯：已發布表單的關聯（form-links）與舊機制的資料流連結（dataflows/links）各有幾條
for name, path in (('formLinksListed', '/api/form-links'), ('dataflowLinksListed', '/api/dataflows/links')):
    status, body = call('GET', path, token)
    result[name] = len(body) if status == 200 and isinstance(body, list) else 'HTTP %s' % status
result['before'] = counts()
status, scopes = call('GET', '/api/forms/%s/upload-scopes' % CODE, token)
scope = ('default' if 'default' in scopes.get('scopes', []) else (scopes.get('scopes') or [None])[0]) if isinstance(scopes, dict) else None
content = open(FILE, 'rb').read()
result['uploads'] = []
for _ in range(2):
    status, body = call('POST', '/api/forms/%s/upload' % CODE, token, files={'file': (os.path.basename(FILE), content)}, fields={'scope_code': scope} if scope else {})
    result['uploads'].append({'http': status, 'records': body.get('imported_records') if status == 200 and isinstance(body, dict) else None})
time.sleep(3)   # 操作紀錄由背景執行緒寫入
result['after'] = counts()
status, body = call('GET', '/api/logs/?action=forms.upload', token)
result['logsApiUploadRows'] = (body.get('total') if isinstance(body, dict) else None) if status == 200 else 'HTTP %s' % status
json.dump(result, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print(json.dumps(result, ensure_ascii=False))
