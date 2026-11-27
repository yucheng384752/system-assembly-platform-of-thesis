"""Creates three forms in a deployed system from the form definitions of the Composer walkthrough package, publishes
them, and uploads the de-identified UT files to them. Records what the system answered.
usage: python load_forms.py <base url> <accounts.json> <workflow.aov.json> <data folder> <result.json> [relaxed|keyed]
With "relaxed": no field is required, whole numbers become decimals, and the P2 column whose header starts with a
space is read by that header (second attempt, after the inferred definitions refused files).
With "keyed": P2 only, as relaxed plus the winder number as a second key and the slitting machine as text.
With "d227" or "noted" the third argument is the output of infer_defs.mjs (what the Composer infers since D227)
instead of the walkthrough's flow document. "d227": those definitions as they are. "noted": the same after doing
what each reminder on the screen says, and nothing else (see NOTED below). "titled": as noted, and every field
that carries a column title of its own (sourceName) is required, so that a file is accepted only if that column
was found and held a value in every row.
Passwords are read from the accounts file and never printed. Standard library only."""
import json
import os
import sys
import urllib.error
import urllib.request
import uuid

BASE, ACCOUNTS, WORKFLOW, DATA, OUT = sys.argv[1].rstrip('/'), sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5]
RELAXED = len(sys.argv) > 6 and sys.argv[6] in ('relaxed', 'keyed')
KEYED = len(sys.argv) > 6 and sys.argv[6] == 'keyed'
MODE = sys.argv[6] if len(sys.argv) > 6 else ''
NOTED = MODE in ('noted', 'titled')
SUFFIX = {'keyed': 'k', 'relaxed': 'r', 'd227': 'n', 'noted': 'f', 'titled': 't'}.get(MODE, '')
# form of the walkthrough -> (code in the system, folder of files)
FORMS = {'form-1': ('utp1' + SUFFIX, 'P1'), 'form-3': ('utp2' + SUFFIX, 'P2'), 'form-7': ('utp3' + SUFFIX, 'P3')}
TYPES = {'text': 'string', 'integer': 'integer', 'decimal': 'decimal', 'date': 'date', 'boolean': 'boolean'}


def call(method, path, token=None, body=None, files=None, fields=None):
    headers, data = {}, None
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
        with urllib.request.urlopen(request, timeout=180) as response:
            raw, status = response.read(), response.status
    except urllib.error.HTTPError as error:
        raw, status = error.read(), error.code
    try:
        return status, json.loads(raw) if raw else None
    except ValueError:
        return status, raw.decode('utf-8', 'replace')[:500]


def main():
    password = json.load(open(ACCOUNTS, encoding='utf-8'))['pt_admin']['password']
    status, body = call('POST', '/api/auth/login', body={'username': 'pt_admin', 'password': password})
    if status != 200:
        raise SystemExit('sign-in failed: HTTP %s' % status)
    token = body['access_token']
    status, reasons = call('GET', '/api/edit/reasons', token)
    reason = next(r['id'] for r in reasons if r.get('is_active', True))
    workflow = json.load(open(WORKFLOW, encoding='utf-8'))
    result = {'relaxed': RELAXED, 'keyed': KEYED, 'forms': []}
    for form_id, (code, folder) in FORMS.items():
        if KEYED and form_id != 'form-3':
            continue
        form = next(f for f in workflow['forms'] if f['id'] == form_id)
        fields = [{'name': f['name'], 'type': TYPES[f['type']], 'required': bool(f.get('required')) and not RELAXED, 'is_key': bool(f.get('isKey'))} for f in form['fields']]
        # The column title of the files, where the definition carries one (D228).
        for field, source in zip(fields, form['fields']):
            if source.get('sourceName') is not None:
                field['sourceName'] = source['sourceName']
        carried = sum('sourceName' in field for field in fields)
        if MODE == 'titled':
            for field in fields:
                field['required'] = 'sourceName' in field
        if RELAXED:
            # What a person would correct after the first attempt: whole numbers become decimals (other files hold
            # decimals in the same column), and the one column whose header starts with a space is read by that header.
            for field in fields:
                if field['type'] == 'integer':
                    field['type'] = 'decimal'
                if field['name'] == 'Qaulity inspecrion':
                    field['sourceName'] = ' Qaulity inspecrion'
        followed = []
        if NOTED:
            # One change per reminder, as a person who does what the reminders say and no more:
            # 1. "types are guessed, e.g. whole numbers here, decimals elsewhere": every whole number becomes a decimal.
            # 2. "these titles have spaces around them in the file": the field reads the title as the file writes it.
            #    The Composer has no place for this; it is set here, in the system's own field definition.
            # 3. "every key field repeats in the sample; another field may be needed": the winder number becomes a
            #    second key. Which field to add is the person's knowledge of the form; the reminder does not name it.
            # Not done, because no reminder asks for it: ticking any field as required, or changing any other type.
            notes = form['reminders']
            for field in fields:
                if field['type'] == 'integer':
                    field['type'] = 'decimal'
                    followed.append('decimal')
                if field['name'] in notes['writtenAs'] and 'sourceName' not in field:
                    field['sourceName'] = notes['writtenAs'][field['name']]
                    followed.append('written as')
                if notes['keysRepeat'] and field['name'] == 'Winder number':
                    field['is_key'] = True
                    followed.append('second key')
        if KEYED and form_id == 'form-3':
            # Third attempt, P2 only: a file holds twenty rows of one lot, one per winder, so the lot alone cannot
            # identify a record; and one file writes the slitting machine as text.
            for field in fields:
                if field['name'] == 'Winder number':
                    field['is_key'] = True
                if field['name'] == 'Slitting machine':
                    field['type'] = 'string'
        entry = {'mode': MODE, 'sourceNamesFromDefinition': carried, 'followed': {k: followed.count(k) for k in sorted(set(followed))}, 'walkthroughForm': form_id, 'name': form['name'], 'code': code, 'fields': len(fields),
                 'required': sum(f['required'] for f in fields), 'keys': [f['name'] for f in fields if f['is_key']]}
        status, body = call('POST', '/api/forms', token, {'code': code, 'name': form['name'] + ('（不設必填）' if RELAXED else '（D227 原樣）' if MODE == 'd227' else '（照提醒修改）' if NOTED else ''), 'sort_order': 0})
        entry['create'] = {'http': status, 'body': None if status in (200, 201) else body}
        status, body = call('PUT', '/api/forms/%s/schema' % code, token, {'fields': fields, 'reason_id': reason})
        entry['schema'] = {'http': status, 'body': None if status in (200, 201) else body}
        status, body = call('POST', '/api/forms/%s/publish' % code, token, {})
        entry['publish'] = {'http': status, 'body': body if status != 200 else {'version': body.get('version')}}
        status, scopes = call('GET', '/api/forms/%s/upload-scopes' % code, token)
        entry['scopes'] = scopes
        scope = 'default' if isinstance(scopes, dict) and 'default' in scopes.get('scopes', []) else (scopes.get('scopes') or [None])[0] if isinstance(scopes, dict) else None
        entry['scope'] = scope
        entry['uploads'] = []
        if entry['publish']['http'] == 200:
            for name in sorted(os.listdir(os.path.join(DATA, folder))):
                if not name.endswith('.csv'):
                    continue
                content = open(os.path.join(DATA, folder, name), 'rb').read()
                status, body = call('POST', '/api/forms/%s/upload' % code, token, files={'file': (name, content)}, fields={'scope_code': scope} if scope else {})
                upload = {'file': name, 'http': status}
                if status == 200 and isinstance(body, dict):
                    upload.update({k: body.get(k) for k in ('total', 'imported', 'imported_records', 'skipped')})
                    upload['errors'] = len(body.get('errors') or [])
                    # Columns kept beside the record because their field was switched off or renamed. A column no
                    # field is matched by is not listed here, so an empty list does not show that every column matched.
                    upload['storedOnly'] = body.get('stored_only')
                    upload['firstErrors'] = (body.get('errors') or [])[:2]
                else:
                    upload['body'] = body
                entry['uploads'].append(upload)
        result['forms'].append(entry)
        ok = sum(1 for u in entry['uploads'] if u['http'] == 200 and not u.get('errors'))
        print(code, 'create', entry['create']['http'], 'schema', entry['schema']['http'], 'publish', entry['publish']['http'], 'scope', scope,
              'uploads accepted %d of %d' % (ok, len(entry['uploads'])), 'imported', sum(u.get('imported') or 0 for u in entry['uploads']), flush=True)
    os.makedirs(os.path.dirname(os.path.abspath(OUT)), exist_ok=True)
    json.dump(result, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)


main()
