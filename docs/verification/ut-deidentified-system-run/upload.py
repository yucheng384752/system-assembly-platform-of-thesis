"""Uploads the de-identified UT forms to a deployed system through its import jobs and records what each job said.
usage: python upload.py <base url> <accounts.json> <data folder> <result.json>
The data folder has P1/, P2/ and P3/ (output of tools/ut-deidentify). Passwords are read from the accounts file and
never printed. Standard library only."""
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid

BASE, ACCOUNTS, DATA, OUT = sys.argv[1].rstrip('/'), sys.argv[2], sys.argv[3], sys.argv[4]


def call(method, path, token=None, body=None, files=None, fields=None):
    headers = {}
    data = None
    if files is not None:
        boundary = uuid.uuid4().hex
        parts = []
        for name, value in (fields or {}).items():
            parts.append(('--%s\r\nContent-Disposition: form-data; name="%s"\r\n\r\n%s\r\n' % (boundary, name, value)).encode())
        for name, (filename, content) in files.items():
            parts.append(('--%s\r\nContent-Disposition: form-data; name="%s"; filename="%s"\r\nContent-Type: text/csv\r\n\r\n' % (boundary, name, filename)).encode() + content + b'\r\n')
        data = b''.join(parts) + ('--%s--\r\n' % boundary).encode()
        headers['Content-Type'] = 'multipart/form-data; boundary=' + boundary
    elif body is not None:
        data = json.dumps(body).encode()
        headers['Content-Type'] = 'application/json'
    if token:
        headers['Authorization'] = 'Bearer ' + token
    request = urllib.request.Request(BASE + path, method=method, headers=headers, data=data)
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            raw, status = response.read(), response.status
    except urllib.error.HTTPError as error:
        raw, status = error.read(), error.code
    try:
        return status, json.loads(raw) if raw else None
    except ValueError:
        return status, raw.decode('utf-8', 'replace')[:500]


def sign_in():
    accounts = json.load(open(ACCOUNTS, encoding='utf-8'))
    account = accounts['pt_admin'] if 'pt_admin' in accounts else accounts
    password = account['password'] if isinstance(account, dict) else account
    status, body = call('POST', '/api/auth/login', body={'username': 'pt_admin', 'password': password})
    if status != 200:
        raise SystemExit('sign-in failed: HTTP %s' % status)
    return body['access_token']


def wait(token, job_id, wanted, seconds=180):
    job = {}
    for _ in range(seconds * 2):
        status, job = call('GET', '/api/v2/import/jobs/' + job_id, token)
        if status != 200:
            return {'status': 'HTTP %s' % status, 'detail': job}
        if job.get('status') in wanted:
            return job
        time.sleep(0.5)
    return job


def brief(job):
    keep = ('status', 'total_rows', 'valid_rows', 'invalid_rows', 'error_count', 'error_message', 'detail', 'imported_rows', 'skipped_rows')
    return {k: job[k] for k in keep if isinstance(job, dict) and k in job}


def main():
    token = sign_in()
    results = []
    for table in ('P1', 'P2', 'P3'):
        folder = os.path.join(DATA, table)
        for name in sorted(os.listdir(folder)):
            if not name.endswith('.csv'):
                continue
            content = open(os.path.join(folder, name), 'rb').read()
            status, started = call('POST', '/api/v2/import/jobs', token, files={'files': (name, content)}, fields={'table_code': table})
            entry = {'table': table, 'file': name, 'create': status}
            if status == 201:
                entry['jobId'] = started['id']
                checked = wait(token, started['id'], ('READY', 'FAILED'))
                entry['checked'] = brief(checked)
                if checked.get('status') == 'READY':
                    status, body = call('POST', '/api/v2/import/jobs/%s/commit' % started['id'], token)
                    entry['commit'] = status
                    if status == 200:
                        entry['final'] = brief(wait(token, started['id'], ('COMPLETED', 'FAILED')))
                    else:
                        entry['commitDetail'] = body
                if entry.get('final', {}).get('status') != 'COMPLETED':
                    status, errors = call('GET', '/api/v2/import/jobs/%s/errors?limit=5' % started['id'], token)
                    entry['errors'] = {'http': status, 'body': errors}
            else:
                entry['detail'] = started
            results.append(entry)
            print(table, name, entry.get('final', entry.get('checked', {})).get('status', 'HTTP %s' % entry['create']), flush=True)
            if status == 429:
                time.sleep(20)
    os.makedirs(os.path.dirname(os.path.abspath(OUT)), exist_ok=True)
    json.dump(results, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    done = sum(1 for r in results if r.get('final', {}).get('status') == 'COMPLETED')
    print('completed %d of %d' % (done, len(results)))


main()
