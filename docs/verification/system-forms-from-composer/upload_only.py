"""Checks the forms a delivery package brought into a deployed system, then uploads the de-identified UT files to three
of them (D229, completion conditions 1 and 2). Creates, changes and publishes no form: if a form is missing, that is
the result.

usage: python upload_only.py <base url> <accounts.json> <workflow.aov.json of the delivery> <data folder> <result.json>

1. For every form of the flow document: the system lists a form under its id with a version in use (D218), and each
   field of that version (label, type, required mark, key mark, column title: sourceName, or the field name when it has
   none, D228) is that of the flow document. Field keys are the field ids with hyphens as underscores (D229). Any
   difference, or a form missing or without a version in use, ends the script with a non-zero exit code.
2. Files of the data folder P1/, P2/, P3/ go into form-1, form-3, form-7 through the upload page's route, as
   load_forms.py does in section 9 of docs/verification/ut-deidentified-system-run/README.md (same scope choice, same
   counting: a file is accepted when the answer is 200 with no row refused).
Passwords are read from the accounts file and never printed. Standard library only.
"""
import json
import os
import sys
import urllib.error
import urllib.request
import uuid

BASE, ACCOUNTS, WORKFLOW, DATA, OUT = sys.argv[1].rstrip('/'), sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5]
TYPES = {'text': 'string', 'integer': 'integer', 'decimal': 'decimal', 'date': 'date', 'boolean': 'boolean'}
TARGETS = {'P1': 'form-1', 'P2': 'form-3', 'P3': 'form-7'}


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
        return status, raw.decode('utf-8', 'replace')[:500]


def expected(form):
    """What the system should hold for one form of the flow document, field key -> what the comparison reads."""
    return {f['id'].replace('-', '_'): {'label': f['name'], 'type': TYPES[f['type']], 'required': f['required'], 'key': f['isKey'],
                                        'sourceName': f.get('sourceName', f['name'])} for f in form['fields']}


def held(listed):
    """The same, from the version in use (D218: the top-level fields of the list may be a draft). None without one."""
    in_use = listed.get('in_use')
    if not in_use:
        return None
    keys = set(in_use.get('unique_key_fields') or [])
    return {f.get('fieldKey'): {'label': f.get('label'), 'type': f.get('type'), 'required': bool(f.get('required')), 'key': f.get('fieldKey') in keys,
                                'sourceName': f.get('sourceName')} for f in in_use.get('fields') or []}


def main():
    password = json.load(open(ACCOUNTS, encoding='utf-8'))['pt_admin']['password']
    status, body = call('POST', '/api/auth/login', body={'username': 'pt_admin', 'password': password})
    if status != 200:
        raise SystemExit('sign-in failed: HTTP %s' % status)
    token = body['access_token']
    workflow = json.load(open(WORKFLOW, encoding='utf-8'))
    status, listed = call('GET', '/api/forms', token)
    by_code = {form['code']: form for form in listed} if status == 200 else {}
    result = {'forms': [], 'uploads': []}
    for form in workflow['forms']:
        found = by_code.get(form['id'])
        entry = {'code': form['id'], 'name': form['name'], 'listed': found is not None}
        if found:
            want, got = expected(form), held(found)
            entry.update(published=found.get('published_version'), status=found.get('status'), inUse=got is not None,
                         fields=len(got or {}), differences=[{'field': key, 'flow document': want.get(key), 'system': (got or {}).get(key)}
                                                             for key in sorted(set(want) | set(got or {})) if want.get(key) != (got or {}).get(key)])
        result['forms'].append(entry)
    same = [f for f in result['forms'] if f['listed'] and f.get('inUse') and not f['differences']]
    print('forms of the flow document: %d; in use in the system as defined: %d' % (len(workflow['forms']), len(same)), flush=True)
    wrong = [form for form in result['forms'] if form not in same]
    for form in wrong:
        print('  not as defined: %s %s' % (form['code'], json.dumps({k: form.get(k) for k in ('listed', 'inUse', 'published', 'status')}, ensure_ascii=False)), flush=True)
    result['formsAsDefined'] = not wrong
    for folder, code in TARGETS.items():
        status, scopes = call('GET', '/api/forms/%s/upload-scopes' % code, token)
        scope = 'default' if isinstance(scopes, dict) and 'default' in scopes.get('scopes', []) else (scopes.get('scopes') or [None])[0] if isinstance(scopes, dict) else None
        uploads = []
        for name in sorted(os.listdir(os.path.join(DATA, folder))):
            if not name.endswith('.csv'):
                continue
            content = open(os.path.join(DATA, folder, name), 'rb').read()
            status, body = call('POST', '/api/forms/%s/upload' % code, token, files={'file': (name, content)}, fields={'scope_code': scope} if scope else {})
            upload = {'file': name, 'http': status}
            if status == 200 and isinstance(body, dict):
                upload.update({k: body.get(k) for k in ('total', 'imported', 'imported_records', 'skipped')})
                upload['errors'] = len(body.get('errors') or [])
                upload['firstErrors'] = (body.get('errors') or [])[:2]
            else:
                upload['body'] = body
            uploads.append(upload)
        accepted = [u for u in uploads if u['http'] == 200 and not u.get('errors')]
        summary = {'folder': folder, 'code': code, 'scope': scope, 'files': len(uploads), 'accepted': len(accepted),
                   'records': sum(u.get('imported_records') or 0 for u in accepted), 'uploads': uploads}
        result['uploads'].append(summary)
        print('%s -> %s: accepted %d of %d files, %d records' % (folder, code, summary['accepted'], summary['files'], summary['records']), flush=True)
    os.makedirs(os.path.dirname(os.path.abspath(OUT)), exist_ok=True)
    json.dump(result, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
    # A form missing, without a version in use, or different from the flow document fails the check (the uploads above
    # are still recorded, to show what happened).
    if not result['formsAsDefined']:
        raise SystemExit('the forms in the system are not those of the flow document; see %s' % OUT)


main()
