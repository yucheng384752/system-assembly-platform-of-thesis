"""Uploads the analysis configuration and data to analytical-four on a deployed system, starts one run and records
what the system answered at each step.
usage: python run_a4.py <base url> <accounts.json> <input folder> <out folder>
The input folder holds analysis_config.json and current_daily.csv (build_analysis.py). Result files of the run are
saved under <out folder>/results. Passwords are read from the accounts file and never printed. Standard library only."""
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

BASE, ACCOUNTS, INPUT, OUT = sys.argv[1].rstrip('/'), sys.argv[2], sys.argv[3], sys.argv[4]
os.makedirs(os.path.join(OUT, 'results'), exist_ok=True)


def call(method, path, token=None, body=None, raw=None):
    headers, data = {}, None
    if raw is not None:
        data, headers['Content-Type'] = raw, 'application/octet-stream'
    elif body is not None:
        data, headers['Content-Type'] = json.dumps(body).encode(), 'application/json'
    if token:
        headers['Authorization'] = 'Bearer ' + token
    request = urllib.request.Request(BASE + path, method=method, headers=headers, data=data)
    try:
        with urllib.request.urlopen(request, timeout=180) as response:
            content, status = response.read(), response.status
    except urllib.error.HTTPError as error:
        content, status = error.read(), error.code
    try:
        return status, json.loads(content) if content else None
    except ValueError:
        return status, content


def main():
    password = json.load(open(ACCOUNTS, encoding='utf-8'))['pt_admin']['password']
    status, body = call('POST', '/api/auth/login', body={'username': 'pt_admin', 'password': password})
    if status != 200:
        raise SystemExit('sign-in failed: HTTP %s' % status)
    token = body['access_token']
    log = {}

    def step(name, status, body, keep=None):
        log[name] = {'http': status, 'body': keep(body) if keep and isinstance(body, (dict, list)) else body}
        print(name, status, flush=True)
        return body

    step('status before', *call('GET', '/api/analytical-four/status', token))
    settings = step('settings before', *call('GET', '/api/analytical-four/settings', token))
    wanted = dict(settings) if isinstance(settings, dict) else {}
    wanted.update({'layers': {'a': True, 'b': False, 'c': False}, 'mode': 'daily'})
    step('settings put', *call('PUT', '/api/analytical-four/settings', token, body=wanted))
    for kind, name in (('analysis-config', 'analysis_config.json'), ('current-data', 'current_daily.csv')):
        content = open(os.path.join(INPUT, name), 'rb').read()
        upload = step('upload ' + kind, *call('POST', '/api/analytical-four/uploads?kind=%s&filename=%s' % (kind, name), token, raw=content))
        if isinstance(upload, dict) and upload.get('uploadId'):
            accepted = step('accept ' + kind, *call('POST', '/api/analytical-four/uploads/%s/accept' % upload['uploadId'], token, body={'replace': False}))
            if log['accept ' + kind]['http'] == 409:
                step('accept ' + kind + ' (replace)', *call('POST', '/api/analytical-four/uploads/%s/accept' % upload['uploadId'], token, body={'replace': True}))
    # A run after a refused file would analyse whatever was in place before: stop instead.
    placed = all(any(log.get(name, {}).get('http') == 200 for name in ('accept ' + kind, 'accept ' + kind + ' (replace)')) for kind in ('analysis-config', 'current-data'))
    if not placed:
        log['stopped'] = 'a file was not accepted; no run was started'
        print(log['stopped'], flush=True)
        json.dump(log, open(os.path.join(OUT, 'a4-run.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
        return
    step('data check', *call('GET', '/api/analytical-four/data-check', token))
    step('status ready', *call('GET', '/api/analytical-four/status', token))
    began = time.time()
    run = step('run create', *call('POST', '/api/analytical-four/runs', token))
    if isinstance(run, dict) and run.get('runId'):
        run_id, state = run['runId'], {}
        for _ in range(900):
            status, state = call('GET', '/api/analytical-four/runs/' + run_id, token)
            if status != 200 or state.get('state') in ('succeeded', 'failed'):
                break
            time.sleep(2)
        log['run end'] = {'http': status, 'seconds': round(time.time() - began, 1), 'body': state}
        print('run', state.get('state') if isinstance(state, dict) else status, log['run end']['seconds'], 's', flush=True)
        status, names = call('GET', '/api/analytical-four/runs/%s/results' % run_id, token)
        log['results'] = {'http': status, 'body': names}
        listed = names.get('results', names) if isinstance(names, dict) else names
        saved = 0
        for item in listed if isinstance(listed, list) else []:
            name = item['name'] if isinstance(item, dict) else item
            status, content = call('GET', '/api/analytical-four/runs/%s/result?name=%s' % (run_id, urllib.parse.quote(name)), token)
            if status == 200:
                target = os.path.join(OUT, 'results', name.replace('/', os.sep))
                os.makedirs(os.path.dirname(target), exist_ok=True)
                with open(target, 'w', encoding='utf-8') as stream:
                    json.dump(content, stream, ensure_ascii=False, indent=1) if isinstance(content, (dict, list)) else stream.write(content.decode('utf-8', 'replace') if isinstance(content, bytes) else str(content))
                saved += 1
        log['results saved'] = saved
        print('results saved', saved)
    json.dump(log, open(os.path.join(OUT, 'a4-run.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)


main()
