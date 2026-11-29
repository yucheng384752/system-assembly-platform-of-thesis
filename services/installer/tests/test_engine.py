"""Standard-library tests. Run on Ubuntu/Python 3.10; never invokes Docker or sudo."""
import base64
import contextlib
import copy
import io
import ipaddress
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'engine'))
from common import Failure, Journal, Lock, Runner, canonical, check_plan, digest, init_reason, seal, write_json
import cli
import fsops
from detect import detect, fingerprint, universe_enabled
from install import Installer, LABEL, STEPS, make_plan, override, private_input
from package import safe_path, verify

TEST_SOURCES = [{'source': name, 'sha256': digest(('fixture-' + str(i)).encode())}
                for i, name in enumerate(('product_uuid', 'board_serial', 'disk:sda'))]


def fake_license(manifest_hash):
    def signed(payload):
        return {'payload': canonical(payload).decode(), 'signature': base64.b64encode(b'fixture-signature').decode(),
                'algorithm': 'RSA-PSS-SHA256'}
    cert = signed({'schemaVersion': '1.0', 'issuerKeyId': digest(b'fixture-der'), 'keyId': digest(b'fixture-der'),
                   'subjectPublicKey': 'FAKE TEST PUBLIC KEY', 'licensee': {'name': 'fixture'},
                   'notBefore': '2026-01-01T00:00:00Z', 'notAfter': '2026-01-02T00:00:00Z'})
    return dict(signed({'schemaVersion': '3.0', 'issuedAt': '2026-01-01T12:00:00Z', 'expiresAt': '2099-01-01T00:00:00Z',
                        'licensee': {'name': 'fixture'}, 'systemId': 'fixture', 'recipe': 'fixture',
                        'enabledKits': ['platform-core-kit'], 'packageManifestSha256': manifest_hash,
                        'fingerprint': {'minMatch': 2, 'sources': TEST_SOURCES}}), issuerCertificate=cert)


def tar_bytes(files):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode='w') as archive:
        for name, data in files.items():
            entry = tarfile.TarInfo(name)
            entry.size = len(data)
            archive.addfile(entry, io.BytesIO(data))
    return output.getvalue()


def fixture(directory, extra=None):
    root = directory / 'source'
    root.mkdir()
    template = Path(os.environ.get('INSTALLER_PACKAGE_TEMPLATES', str(Path(__file__).resolve().parents[2] / 'package/templates')))
    files = {'deployment/docker-compose.yml': (template / 'docker-compose.yml').read_bytes().replace(b'@@WEBHOOK_ENV@@', b'').replace(b'@@WEBHOOK_SECRET_REF@@', b'').replace(b'@@WEBHOOK_SECRET_DEF@@', b''),
             'deployment/.env.example': (template / 'env.example').read_bytes().replace(b'@@WEBHOOK_EXAMPLE@@', b''),
             'deployment/nginx.conf': (template / 'nginx.conf').read_bytes()}
    images = []
    for name, services in [('postgres', ['postgres']), ('backend', ['backend', 'init', 'guard']), ('proxy', ['proxy'])]:
        config = canonical({'fixture': name})
        config_name = digest(config) + '.json'
        tag = name + ':test'
        image = {'id': 'sha256:' + digest(config), 'tag': tag, 'archive': 'images/' + name + '.tar', 'services': services}
        files[image['archive']] = tar_bytes({config_name: config, 'manifest.json': canonical([
            {'Config': config_name, 'RepoTags': [tag], 'Layers': []}])})
        images.append(image)
    manifest = {'format': 'composer-system-assembly', 'schemaVersion': '1.0.0', 'systemVersion': '1.0.0', 'systemId': 'fixture', 'images': images,
                'kits': [{'kit': 'platform-core-kit', 'sourceSha256': 'source-1'}],
                'selftest': {'status': 'passed', 'kits': [{'kit': 'platform-core-kit', 'status': 'passed', 'passed': 3, 'sourceSha256': 'source-1'}]},
                'files': [{'path': name, 'bytes': len(data), 'sha256': digest(data), 'role': 'fixture'} for name, data in files.items()]}
    files['system-manifest.json'] = canonical(manifest)
    for name, data in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    archive_path = directory / 'package.tar.gz'
    with tarfile.open(archive_path, 'w:gz') as archive:
        for name, data in {**files, **(extra or {})}.items():
            entry = tarfile.TarInfo(name)
            entry.size = len(data)
            archive.addfile(entry, io.BytesIO(data))
    envelope = {'algorithm': 'RSA-PSS-SHA256', 'payload': canonical({
        'sha256': digest(archive_path.read_bytes()), 'systemManifestSha256': digest(files['system-manifest.json'])}).decode(),
        'signature': base64.b64encode(b'fixture-signature').decode()}
    signature = directory / 'signature.json'
    signature.write_bytes(canonical(envelope))
    key = directory / 'key.pem'
    key.write_text('FAKE TEST PUBLIC KEY')
    source = {'archive': str(archive_path), 'signature': str(signature), 'key': str(key), 'prefix': digest(b'fixture-der')[:8]}
    return root, manifest, source


class FakeRunner(Runner):
    def __init__(self):
        super().__init__()
        self.images, self.tags, self.resources = set(), {}, {'network': {}, 'volume': {}, 'container': {}}
        self.signature_ok = True
        self.fail = None
        self.wrong_id = False
        self.active_install_id = ''
        self.after = None
        self.owners = {}

    def fs(self, action, path, **kwargs):
        self.commands.append(['fs', action, str(path)])
        if self.fail == 'fs-remove' and action == 'remove':
            raise Failure(13, 'fixture failure')
        if 'owner' in kwargs:
            self.owners[str(path)] = kwargs.pop('owner')  # fsops would chown; the fixture cannot, so it records the request
        fsops.execute(dict(action=action, path=str(path), **kwargs))

    def run(self, args, *, privileged=False, data=None, check=True):
        self.commands.append(list(args))
        code, out = 0, b''
        if self.fail and self.fail != 'fs-remove' and self.fail in ' '.join(args):
            code = 1
        elif args[:2] == ['openssl', 'pkey']:
            out = b'Public-Key: (2048 bit)\nModulus:' if '-text' in args else b'fixture-der'
        elif args[:2] == ['openssl', 'dgst']:
            signature = Path(args[args.index('-signature') + 1]).read_bytes()
            code = 0 if self.signature_ok and signature == b'fixture-signature' else 1
        elif 'fingerprint' in args:
            out = canonical([dict(item, valid=True) for item in TEST_SOURCES])
        elif args[0] == 'apt-cache':
            out = b'Installed: (none)\nCandidate: 1.2.3\n'
        elif args[0] == 'dpkg-query':
            code = 1
        elif args[:3] == ['docker', 'image', 'ls']:
            out = '\n'.join(sorted(self.images)).encode()
        elif args[:3] == ['docker', 'image', 'inspect']:
            name = args[-1]
            image_id = self.tags.get(name, name if name in self.images else None)
            code = 0 if image_id else 1
            out = (('sha256:' + '0' * 64) if self.wrong_id else image_id or '').encode()
        elif args[:2] == ['docker', 'load']:
            with tarfile.open(args[-1]) as archive:
                item = json.load(archive.extractfile('manifest.json'))[0]
                # Like the containerd store, an OCI layout is identified by its index entry, not the config digest.
                if 'index.json' in archive.getnames():
                    image_id = json.load(archive.extractfile('index.json'))['manifests'][0]['digest']
                else:
                    image_id = 'sha256:' + digest(archive.extractfile(item['Config']).read())
                self.images.add(image_id)
                self.tags[item['RepoTags'][0]] = image_id
        elif args[:3] == ['docker', 'image', 'rm']:
            self.images.discard(args[-1])
        elif args[0] == 'docker' and len(args) > 2 and args[1] in self.resources:
            kind, action = args[1:3]
            objects = self.resources[kind]
            if action == 'ls':
                selected = list(objects)
                if '--filter' in args:
                    criterion = args[args.index('--filter') + 1]
                    if criterion.startswith('label='):
                        selected = [name for name in selected if objects[name].get(LABEL) == criterion.split('=', 2)[2]]
                    elif criterion.startswith('ancestor='):
                        selected = [name for name in selected if objects[name].get('image') == criterion.split('=', 1)[1]]
                out = '\n'.join(selected).encode()
            elif action == 'create':
                objects[args[-1]] = {args[n + 1].split('=', 1)[0]: args[n + 1].split('=', 1)[1]
                                    for n, arg in enumerate(args) if arg == '--label'}
            elif action == 'inspect':
                if args[-1] not in objects:
                    code = 1
                else:
                    info = {'Labels': objects[args[-1]]}
                    out = canonical([{'Config': info} if kind == 'container' else info])
            elif action == 'rm':
                objects.pop(args[-1], None)
        elif args[:2] == ['docker', 'compose'] and 'up' in args:
            name = args[-1]
            override_path = Path(args[args.index('-f', args.index('-f') + 1) + 1])
            config = json.loads(override_path.read_text())
            self.resources['container'][name] = config['services'][name]['labels']
        if self.after:
            self.after(args)
        if check and code:
            raise Failure(13, 'fixture command failed')
        return subprocess.CompletedProcess(args, code, out, b'')


class EngineTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        self.root, self.manifest, self.source = fixture(self.base)
        self.runner = FakeRunner()
        self.state_dir = self.base / 'state'
        self.state_dir.mkdir()
        self.extracted = self.base / 'extracted'
        self.extracted.mkdir()
        self.verified = verify(self.runner, **self.source, destination=self.extracted)
        self.detection = {'problems': [], 'packages': [{'name': name, 'version': '1.2.3', 'installed': '(none)'}
                                                     for name in ('docker.io', 'docker-compose-v2')]}
        self.license_path = self.base / 'license.lic'
        write_json(self.license_path, fake_license(self.verified['manifestSha256']))
        self.license_info = {'sha256': digest(self.license_path.read_bytes()), 'licensee': {'name': 'fixture'}, 'expiresAt': '2099-01-01T00:00:00Z'}
        self.plan = make_plan(self.verified, self.root, self.source, self.detection, self.base / 'installed', self.base / 'trust', self.license_info)
        self.events = []
        self.journal = Journal(self.state_dir, self.events.append)
        self.installer = Installer(self.runner, self.journal, self.plan, key_pem=self.verified['keyPem'], license_path=self.license_path)
        self.body = {'env': {'POSTGRES_USER': 'app', 'POSTGRES_DB': 'app', 'POSTGRES_PASSWORD': 'db$private',
                             'SECRET_KEY': 'S' * 40, 'ENTRY_PERMISSION_JWT_SECRET': 'J' * 40,
                             'DEFAULT_TENANT_ID': '12345678-1234-1234-1234-123456789abc'},
                     'admin': {'username': 'admin', 'password': 'Admin-private-123', 'display_name': 'Test Admin'}}

    def assert_code(self, code, call):
        with self.assertRaises(Failure) as caught:
            call()
        self.assertEqual(caught.exception.code, code)

    def verify_again(self):
        with tempfile.TemporaryDirectory(dir=self.base) as out:
            return verify(self.runner, **self.source, destination=out)

    def test_signature_rejected_before_extraction(self):
        self.runner.signature_ok = False
        with patch('package.tarfile.open', side_effect=AssertionError('extracted before signature')):
            self.assert_code(11, self.verify_again)

    @unittest.skipIf(os.name == 'nt', 'POSIX permission bits')
    def test_extraction_ignores_callers_restrictive_umask(self):
        # The backend runs as a non-root user; a 0600 manifest made it report manifest-missing.
        old = os.umask(0o077)
        try:
            out = self.base / 'umask-out'
            out.mkdir()
            verify(self.runner, **self.source, destination=out)
        finally:
            os.umask(old)
        files = [p for p in out.rglob('*') if p.is_file()]
        self.assertTrue(files)
        for path in files:
            self.assertTrue(path.stat().st_mode & 0o004, path.name + ' is not world-readable')
        for path in [out, *[p for p in out.rglob('*') if p.is_dir()]]:
            self.assertEqual(path.stat().st_mode & 0o777, 0o755, str(path))

    def test_tar_hash_rejected_before_extraction(self):
        with open(self.source['archive'], 'ab') as stream:
            stream.write(b'tamper')
        with patch('package.tarfile.open', side_effect=AssertionError('extracted before hash')):
            self.assert_code(11, self.verify_again)

    def test_traversal_and_unlisted_files_rejected(self):
        for name in ('../escape', '/absolute', 'a\\escape', 'unlisted.txt'):
            with self.subTest(name=name), tempfile.TemporaryDirectory(dir=self.base) as tmp:
                _, _, source = fixture(Path(tmp), {name: b'bad'})
                with tempfile.TemporaryDirectory(dir=self.base) as out:
                    self.assert_code(11, lambda: verify(self.runner, **source, destination=out))
        self.assertFalse((self.base / 'escape').exists())

    def test_path_guard(self):
        for name in ('../escape', '/absolute', 'a/../b', 'a\\b', 'C:/file'):
            self.assert_code(11, lambda: safe_path(name))

    def test_link_rejected(self):
        archive_path = Path(self.source['archive'])
        with tarfile.open(archive_path, 'w:gz') as archive:
            entry = tarfile.TarInfo('escape')
            entry.type, entry.linkname = tarfile.SYMTYPE, '/tmp'
            archive.addfile(entry)
        signature = json.loads(Path(self.source['signature']).read_text())
        payload = json.loads(signature['payload'])
        payload['sha256'] = digest(archive_path.read_bytes())
        signature['payload'] = json.dumps(payload)
        Path(self.source['signature']).write_text(json.dumps(signature))
        self.assert_code(11, self.verify_again)

    def test_key_prefix_and_manifest_hash_rejected(self):
        self.source['prefix'] = '00000000'
        self.assert_code(11, self.verify_again)
        self.source['prefix'] = digest(b'fixture-der')[:8]
        signature = json.loads(Path(self.source['signature']).read_text())
        payload = json.loads(signature['payload'])
        payload['systemManifestSha256'] = '0' * 64
        signature['payload'] = json.dumps(payload)
        Path(self.source['signature']).write_text(json.dumps(signature))
        self.assert_code(11, self.verify_again)

    def test_signature_bytes_and_listed_file_hash(self):
        signature_path = Path(self.source['signature'])
        signature = json.loads(signature_path.read_text())
        signature['signature'] = base64.b64encode(b'tampered-signature').decode()
        signature_path.write_text(json.dumps(signature))
        self.assert_code(11, self.verify_again)
        signature['signature'] = base64.b64encode(b'fixture-signature').decode()
        archive_path = Path(self.source['archive'])
        with tarfile.open(archive_path, 'w:gz') as archive:
            for path in self.root.rglob('*'):
                if path.is_file():
                    name = path.relative_to(self.root).as_posix()
                    data = b'tampered' if name == 'deployment/nginx.conf' else path.read_bytes()
                    entry = tarfile.TarInfo(name)
                    entry.size = len(data)
                    archive.addfile(entry, io.BytesIO(data))
        payload = json.loads(signature['payload'])
        payload['sha256'] = digest(archive_path.read_bytes())
        signature['payload'] = json.dumps(payload)
        signature_path.write_text(json.dumps(signature))
        self.assert_code(11, self.verify_again)

    def test_plan_hash_and_order(self):
        check_plan(self.plan, self.plan['planSha256'])
        self.assertEqual([s['id'] for s in self.plan['steps']], STEPS)
        bad = copy.deepcopy(self.plan)
        bad['target']['installDir'] += '-tampered'
        self.assert_code(12, lambda: check_plan(bad, self.plan['planSha256']))
        self.assertEqual(canonical({'z': 1, 'a': '測試'}), '{"a":"測試","z":1}'.encode())

    def test_apply_and_no_secret_copies(self):
        original = (self.root / 'deployment/docker-compose.yml').read_bytes()
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        target = self.base / 'installed'
        self.assertEqual((target / 'deployment/docker-compose.yml').read_bytes(), original)
        config = json.loads((target / 'compose.override.yml').read_text())
        for group in ('services', 'networks', 'volumes'):
            for resource in config[group].values():
                self.assertEqual(resource['labels'][LABEL], self.installer.install_id)
        self.assertEqual((target / '.env').stat().st_mode & 0o777, 0o600)
        # D138: private values live only in the 0400 files under secrets/, never in .env or any other file.
        env_text = (target / '.env').read_text()
        for private in ('db$private', 'S' * 40, 'J' * 40, 'Admin-private-123', 'postgresql+asyncpg'):
            self.assertNotIn(private, env_text)
        self.assertIn("LICENSE_DIR='" + str(target / 'license') + "'", env_text)
        self.assertIn("ROOT_KEY_FILE='" + str(self.base / 'trust/root.pem') + "'", env_text)
        self.assertIn("MANIFEST_FILE='" + str(target / 'system-manifest.json') + "'", env_text)
        secrets = target / 'secrets'
        self.assertEqual(sorted(p.name for p in secrets.iterdir()),
                         ['database_url', 'entry_permission_jwt_secret', 'postgres_password', 'secret_key'])
        self.assertEqual((secrets / 'postgres_password').read_text(), 'db$private')
        self.assertEqual((secrets / 'secret_key').read_text(), 'S' * 40)
        self.assertTrue((secrets / 'database_url').read_text().startswith('postgresql+asyncpg://app:db%24private@postgres:5432/app'))
        self.assertTrue(all((secrets / n).stat().st_mode & 0o777 == 0o400 for n in ('secret_key', 'database_url')))
        # The backend user must own what the backend reads; PostgreSQL's file stays root-owned.
        for name in ('database_url', 'secret_key', 'entry_permission_jwt_secret'):
            self.assertEqual(self.runner.owners.get(str(secrets / name)), [10001, 10001], name)
        self.assertNotIn(str(secrets / 'postgres_password'), self.runner.owners)
        self.assertEqual(self.runner.owners.get(str(target / 'license')), [10001, 10001])
        self.assertEqual(self.runner.owners.get(str(target / 'license/license.lic')), [10001, 10001])
        allowed = {secrets / 'postgres_password', secrets / 'database_url'}
        for path in self.base.rglob('*'):
            if path.is_file() and path not in allowed:
                self.assertNotIn(b'db$private', path.read_bytes(), str(path))
                self.assertNotIn(b'db%24private', path.read_bytes(), str(path))
                self.assertNotIn(b'Admin-private-123', path.read_bytes(), str(path))
        self.assertNotIn('db$private', json.dumps(self.runner.commands))
        # create_admin must run through the secret loader, otherwise it cannot see DATABASE_URL.
        self.assertTrue(any('app.secret_files' in c and 'app.entry_permission.create_admin' in c for c in self.runner.commands))
        self.assertTrue(any('urlopen(' in ' '.join(c) and '/api/license/status' in ' '.join(c) for c in self.runner.commands),
                        'health-check must confirm the running backend accepts the license')
        self.assertTrue(any('app.entry_permission.create_admin' in c for c in self.runner.commands))
        self.assertTrue(all('build' not in c for c in self.runner.commands))
        loaded = self.installer.state['steps']['images-load']['undo']
        self.assertTrue(all(item['loadedId'] == item['id'] and not item['existed'] for item in loaded))

    def mod_input(self):
        compose = self.root / 'deployment/docker-compose.yml'
        compose.write_text(compose.read_text() + '\n# MOD_WEBHOOK_SECRET_FILE\n')
        self.plan = make_plan(self.verified, self.root, self.source, self.detection,
                              self.base / 'installed', self.base / 'trust', self.license_info)
        self.installer.plan = self.plan
        self.body['env']['MOD_WEBHOOK_SECRET'] = 'synthetic-webhook-key'

    def test_mod_settings_rejected_without_kit_and_url_validated_before_writes(self):
        for name in ('MOD_API_BASE_URL', 'MOD_API_KEY'):
            body = copy.deepcopy(self.body)
            body['env'][name] = 'https://example.invalid'
            self.assert_code(10, lambda: private_input(body, self.plan))
        self.mod_input()
        for value in (' ', '\n', None, 123):
            self.body['env']['MOD_API_KEY'] = value
            self.assert_code(10, lambda: self.installer.apply(self.root, self.body))
            self.assertFalse(self.installer.target.exists())
        del self.body['env']['MOD_API_KEY']
        for value in ('ftp://example.invalid', 'https://user:pass@example.invalid', 'https://@example.invalid',
                      'https://', 'https://example.invalid:bad', 'https://example.invalid/\tpath',
                      'https://example.invalid\\@other.invalid', 'https://[broken'):
            self.body['env']['MOD_API_BASE_URL'] = value
            self.assert_code(10, lambda: self.installer.apply(self.root, self.body))
            self.assertFalse(self.installer.target.exists())
        for value in ('http://example.invalid', 'https://example.invalid/api'):
            self.body['env']['MOD_API_BASE_URL'] = value
            self.assertEqual(private_input(self.body, self.plan)[0]['MOD_API_BASE_URL'], value)

    def test_mod_optional_key_absent_creates_no_file_or_compose_reference(self):
        self.mod_input()
        empty = copy.deepcopy(self.body)
        empty['env'].update(MOD_API_BASE_URL='', MOD_API_KEY='')
        env, _ = private_input(empty, self.plan)
        self.assertNotIn('MOD_API_KEY', env)
        self.assertNotIn('MOD_API_BASE_URL', env)
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        self.assertFalse((self.installer.target / 'secrets/mod_api_key').exists())
        self.assertNotIn('mod_api_key', (self.installer.target / 'compose.override.yml').read_text())

    def test_mod_key_reaches_backend_only_by_file_and_never_records_or_commands(self):
        self.mod_input()
        key = 'synthetic-mod-key-$-123'
        self.body['env'].update(MOD_API_BASE_URL='https://example.invalid/api', MOD_API_KEY=key)
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        target = self.installer.target
        secret = target / 'secrets/mod_api_key'
        self.assertEqual(secret.read_text(), key)
        self.assertEqual(self.runner.owners[str(secret)], [10001, 10001])
        if os.name != 'nt':
            self.assertEqual(secret.stat().st_mode & 0o777, 0o400)
        config = json.loads((target / 'compose.override.yml').read_text())
        self.assertEqual(config['secrets']['mod_api_key'], {'file': '../secrets/mod_api_key'})
        for name in ('backend', 'init'):
            self.assertEqual(config['services'][name]['environment']['MOD_API_KEY_FILE'], '/run/secrets/mod_api_key')
            self.assertIn('mod_api_key', config['services'][name]['secrets'])
        self.assertIn("MOD_API_BASE_URL='https://example.invalid/api'", (target / '.env').read_text())
        self.assertNotIn('MOD_API_KEY', (target / '.env').read_text())
        self.journal.event('test', 'failed', key)
        for path in self.base.rglob('*'):
            if path.is_file() and path != secret:
                self.assertNotIn(key.encode(), path.read_bytes(), str(path))
        self.assertNotIn(key, json.dumps(self.runner.commands))
        self.assertNotIn(key, json.dumps(self.events))

    def test_redaction_at_event_and_state_boundary(self):
        self.journal.secrets = ['known-secret']
        self.journal.event('test', 'failed', 'exception contains known-secret')
        self.journal.save({'nested': ['known-secret']})
        for name in ('events.jsonl', 'state.json'):
            text = (self.state_dir / name).read_text()
            self.assertNotIn('known-secret', text)
            self.assertIn('[REDACTED]', text)

    def test_cancel_at_step_boundary(self):
        def after(args):
            if args[:2] == ['docker', 'load']:
                (self.state_dir / 'cancel.request').write_text('{}')
        self.runner.after = after
        self.assertEqual(self.installer.apply(self.root, self.body), 15)
        self.assertEqual(self.installer.state['steps']['images-load']['status'], 'ok')
        self.assertNotIn('network-volumes', self.installer.state['steps'])

    def test_step_failure_and_rollback_failure(self):
        self.runner.fail = 'docker load'
        self.assertEqual(self.installer.apply(self.root, self.body), 13)
        self.assertEqual(self.installer.state['steps']['trust-store']['status'], 'ok')
        # A separate rollback failure preserves the installation directory for investigation.
        self.runner.fail = 'fs-remove'
        rollback = self.installer.rollback_plan()
        self.assertEqual(self.installer.rollback(rollback, rollback['planSha256']), 14)
        self.assertTrue((self.base / 'installed').exists())

    def test_loaded_id_mismatch_rejected(self):
        self.runner.wrong_id = True
        self.assertEqual(self.installer.apply(self.root, self.body), 14)
        self.assertEqual(self.installer.state['steps']['images-load']['status'], 'rolled-back')

    def test_preexisting_image_survives_rollback(self):
        existing = self.manifest['images'][0]['id']
        self.runner.images.add(existing)
        self.runner.after = lambda args: (self.state_dir / 'cancel.request').write_text('{}') if args[:2] == ['docker', 'load'] else None
        self.assertEqual(self.installer.apply(self.root, self.body), 15)
        self.runner.after = None
        rollback = self.installer.rollback_plan()
        self.assertEqual(self.installer.rollback(rollback, rollback['planSha256']), 14)
        self.assertIn(existing, self.runner.images)
        self.assertFalse(any(c[:3] == ['docker', 'image', 'rm'] and c[-1] == existing for c in self.runner.commands))

    def test_rollback_label_boundary_and_nonempty_volumes(self):
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        victim = self.installer.project + '_edge'
        self.runner.resources['network'][victim] = {LABEL: 'other-install'}
        rollback = self.installer.rollback_plan()
        self.assertEqual(self.installer.rollback(rollback, rollback['planSha256']), 14)
        self.assertIn(victim, self.runner.resources['network'])
        self.assertTrue(self.runner.resources['volume'])
        self.assertTrue((self.base / 'installed/.env').exists())
        self.assertFalse(any(c[:3] == ['docker', 'network', 'rm'] and c[-1] == victim for c in self.runner.commands))

    def test_rollback_hash_and_checkpoint(self):
        self.runner.fail = 'docker load'
        self.assertEqual(self.installer.apply(self.root, self.body), 13)
        rollback = self.installer.rollback_plan('trust-store')
        self.assertEqual(rollback['steps'], [])
        self.assert_code(12, lambda: self.installer.rollback(rollback, 'wrong'))
        self.installer.state['status'] = 'changed'
        self.assert_code(12, lambda: self.installer.rollback(rollback, rollback['planSha256']))
        self.assert_code(10, lambda: self.installer.rollback_plan('missing'))

    @unittest.skipUnless(sys.platform == 'linux', 'flock requires target Ubuntu; 由 Claude 執行')
    def test_lock_rejection(self):
        path = self.base / 'lock'
        with Lock(path, 'apply'):
            self.assert_code(16, lambda: Lock(path, 'rollback').__enter__())
        with Lock(path, 'rollback'):
            pass

    def test_fingerprint_and_detect(self):
        sysroot, etc, proc = self.base / 'sys', self.base / 'etc', self.base / 'proc'
        (sysroot / 'class/dmi/id').mkdir(parents=True)
        (sysroot / 'class/dmi/id/product_uuid').write_text('00000000-0000-0000-0000-000000000000')
        (sysroot / 'class/dmi/id/board_serial').write_text('To Be Filled By O.E.M.')
        (sysroot / 'class/net/virtual').mkdir(parents=True)
        (sysroot / 'class/net/virtual/address').write_text('12:34:56:78:90:ab')
        self.assertEqual(fingerprint(sysroot)['validCount'], 0)
        self.assertTrue(fingerprint(sysroot)['warnings'])
        (sysroot / 'class/net/physical/device').mkdir(parents=True)
        (sysroot / 'class/net/physical/address').write_text('12:34:56:78:90:ac')
        self.assertEqual(fingerprint(sysroot)['validCount'], 1)
        (etc / 'apt').mkdir(parents=True)
        (etc / 'os-release').write_text('ID=ubuntu\nVERSION_ID="22.04"\n')
        (etc / 'apt/sources.list').write_text('deb https://archive.ubuntu.com/ubuntu jammy main universe\n')
        proc.mkdir()
        (proc / 'meminfo').write_text('MemTotal: 4096000 kB\n')
        result = detect(self.runner, sys_root=sysroot, etc_root=etc, proc_root=proc, target=self.base, port=0)
        self.assertEqual(result['problems'], [])
        (etc / 'apt/sources.list').write_text('# deb https://example.invalid jammy universe\n')
        (etc / 'apt/sources.list.d').mkdir()
        deb822 = etc / 'apt/sources.list.d/ubuntu.sources'
        deb822.write_text('Types: deb\nComponents: universe\nEnabled: no\n')
        self.assertFalse(universe_enabled(etc / 'apt'))
        deb822.write_text('Types: deb\nComponents: universe\nEnabled: yes\n')
        self.assertTrue(universe_enabled(etc / 'apt'))
        (etc / 'os-release').write_text('ID=other\nVERSION_ID=1\n')
        self.assertTrue(detect(self.runner, sys_root=sysroot, etc_root=etc, proc_root=proc, target=self.base, port=0)['problems'])

    def test_input_rejected_without_mutation(self):
        self.body['env']['POSTGRES_PASSWORD'] = "bad\nINJECT=value"
        self.assert_code(10, lambda: self.installer.apply(self.root, self.body))
        self.assertFalse((self.base / 'installed').exists())

    def call_cli(self, *arguments, body=None):
        output = io.StringIO()
        with contextlib.redirect_stdout(output), patch('cli.detect', return_value=self.detection):
            result = cli.main([*arguments, '--json', '--system-id', 'fixture', '--state-dir', str(self.state_dir),
                               '--lock-file', str(self.base / 'lock')], self.runner, io.StringIO(json.dumps(body or self.body)))
        values = [json.loads(line) for line in output.getvalue().splitlines()]
        return result, values

    def test_cli_verify_and_plan(self):
        args = sum(([('--confirm-key-prefix' if k == 'prefix' else '--' + k), v] for k, v in self.source.items()), [])
        self.assertEqual(self.call_cli('verify', *args)[0], 0)
        code, output = self.call_cli('verify', *args, '--license', str(self.license_path))
        self.assertEqual(code, 0)
        self.assertEqual(output[0]['license'], 'ok')
        plan_path = self.base / 'plan.json'
        self.assertEqual(self.call_cli('plan', *args, '--license', str(self.license_path), '--plan', str(plan_path), '--install-dir', str(self.base / 'out'),
                                       '--trust-dir', str(self.base / 'trust'))[0], 0)
        self.assertTrue(plan_path.exists())
        self.runner.signature_ok = False
        self.assertEqual(self.call_cli('verify', *args)[0], 11)
        self.assertEqual(self.call_cli('plan')[0], 11)

    def test_license_install_recheck_and_rollback(self):
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        directory = self.base / 'installed/license'
        self.assertEqual((directory / 'license.lic').read_bytes(), self.license_path.read_bytes())
        self.assertTrue(all(item['created'] for item in self.installer.state['steps']['license-install']['undo']))
        self.installer.undo_step('license-install')
        self.assertFalse(directory.exists())
        plan_text = json.dumps(self.plan)
        self.assertIn(self.license_info['sha256'], plan_text)
        for source in TEST_SOURCES:
            self.assertNotIn(source['sha256'], plan_text)

    def test_license_install_drift_is_code_12(self):
        def after(args):
            # license-install now runs right after the migration step, before the services start.
            if args[:2] == ['docker', 'compose'] and 'app.entry_permission.create_admin' in args:
                with self.license_path.open('ab') as stream:
                    stream.write(b'\n')
        self.runner.after = after
        self.assertEqual(self.installer.apply(self.root, self.body), 12)
        self.assertFalse((self.base / 'installed/license/license.lic').exists())
        self.assertEqual(self.installer.state['steps']['migration']['status'], 'ok')
        self.assertNotIn('compose-up', self.installer.state['steps'], 'services must not start without a verified license')

    def failing_start(self, report):
        """The backend refuses to start (compose --wait fails); `report` is what its self-check wrote, or None when it wrote nothing."""
        original = self.runner.run

        def run(args, **kwargs):
            if args[:2] == ['docker', 'compose'] and 'up' in args and args[-1] == 'backend':
                raise Failure(13, 'fixture command failed')
            if args[:2] == ['docker', 'compose'] and 'exec' in args and any('selfcheck.json' in str(a) for a in args):
                if report is None:
                    return subprocess.CompletedProcess(args, 1, b'', b'')
                return subprocess.CompletedProcess(args, 0, canonical(report), b'')
            return original(args, **kwargs)
        self.runner.run = run

    def failed_message(self):
        return next(e['message'] for e in self.events if e.get('status') == 'failed' and e.get('step') == 'compose-up')

    def test_a_backend_that_refuses_to_start_reports_which_kit_failed_its_self_check(self):
        self.failing_start({'status': 'failed', 'findings': [
            {'kit': 'upload-validation-kit', 'check': 'route-missing', 'reason': '入口宣告的 POST /api/upload 在系統中不存在'},
            {'kit': None, 'check': 'database-table-missing', 'reason': '資料表「x」不存在'}]})
        self.assertEqual(self.installer.apply(self.root, self.body), 13)
        message = self.failed_message()
        self.assertIn('現場自檢未通過', message)
        self.assertIn('upload-validation-kit：入口宣告的 POST /api/upload 在系統中不存在', message)
        self.assertIn('系統：資料表「x」不存在', message)

    def test_a_start_failure_without_a_self_check_report_keeps_the_plain_message(self):
        self.failing_start(None)
        self.assertEqual(self.installer.apply(self.root, self.body), 13)
        self.assertNotIn('現場自檢', self.failed_message())

    def test_a_passed_or_unreadable_report_is_not_blamed_for_a_start_failure(self):
        for report in ({'status': 'passed', 'findings': []}, {'status': 'failed', 'findings': 'garbage'}):
            self.failing_start(report)
            self.assertEqual(self.installer.apply(self.root, self.body), 13)
            self.assertNotIn('現場自檢', self.failed_message())
            self.setUp()

    # ---- why the initialization stopped (D232)
    INIT_SECRET = 'postgresql://app:db$private@postgres/app'

    def failing_init(self, stdout):
        """The system's initialization exits 1 having printed `stdout`; its stderr holds a credential, as a traceback can."""
        original = self.runner.run

        def run(args, **kwargs):
            if args[:2] == ['docker', 'compose'] and args[-1] == 'app.system_init':
                self.runner.commands.append(list(args))
                return subprocess.CompletedProcess(args, 1, stdout, ('Traceback\n' + self.INIT_SECRET).encode())
            return original(args, **kwargs)
        self.runner.run = run

    def init_message(self):
        message = next(e['message'] for e in self.events if e.get('status') == 'failed' and e.get('step') == 'migration')
        self.assertTrue(message.endswith('；正在還原此步驟'), message)
        return message[:-len('；正在還原此步驟')]

    @staticmethod
    def reason_line(value):
        return ('SYSTEM_INIT_REASON ' + (value if isinstance(value, str) else json.dumps(value)) + '\n').encode()

    def test_an_initialization_that_says_which_forms_it_could_not_publish_is_shown_to_the_engineer(self):
        # "docker failed" sends the engineer to rerun the step by hand, and after an upgrade there is nothing left to
        # rerun. The one line the initialization writes for this is the only output that reaches the event log.
        reason = '設定交付包的表單無法套用，這次沒有寫入任何表單：表單「P2 分條檢驗」（form-3）：這張表單在現場已改過'
        noise = ('connecting to ' + self.INIT_SECRET + '\n').encode()
        self.failing_init(noise + self.reason_line({'version': 1, 'kind': 'forms', 'reason': reason}) + noise)
        self.assertEqual(self.installer.apply(self.root, self.body), 14)  # the database may hold data: kept for a person
        self.assertEqual(self.init_message(), '初始化未完成：' + reason)
        journal = (self.state_dir / 'events.jsonl').read_text(encoding='utf-8')
        self.assertIn('form-3', journal)
        self.assertNotIn('db$private', journal + json.dumps(self.events), 'the rest of the output is still thrown away')

    def test_only_a_line_of_the_agreed_shape_is_shown(self):
        # Anything else the child printed may be an exception with a connection string in it: it keeps the plain message.
        secret = self.INIT_SECRET
        for printed in (
            b'',
            (secret + '\n').encode(),
            self.reason_line('not json ' + secret),
            self.reason_line([secret]),
            self.reason_line({'version': 1, 'kind': 'database', 'reason': secret}),
            self.reason_line({'version': 2, 'kind': 'forms', 'reason': secret}),
            self.reason_line({'version': True, 'kind': 'forms', 'reason': secret}),
            self.reason_line({'version': 1.0, 'kind': 'forms', 'reason': secret}),
            self.reason_line({'version': '1', 'kind': 'forms', 'reason': secret}),
            self.reason_line({'version': 1, 'kind': 'forms', 'reason': secret, 'detail': secret}),
            self.reason_line({'version': 1, 'kind': 'forms'}),
            self.reason_line({'version': 1, 'kind': 'forms', 'reason': ['a', secret]}),
            self.reason_line({'version': 1, 'kind': 'forms', 'reason': '   '}),
            self.reason_line({'version': 1, 'kind': 'forms', 'reason': 'line one\nTraceback ' + secret}),
            (' SYSTEM_INIT_REASON ' + json.dumps({'version': 1, 'kind': 'forms', 'reason': secret}) + '\n').encode(),
            b'\xff\xfe' + self.reason_line({'version': 1, 'kind': 'forms', 'reason': secret}),
        ):
            with self.subTest(printed=printed[:40]):
                self.failing_init(printed)
                self.assertEqual(self.installer.apply(self.root, self.body), 14)  # the database may hold data: kept for a person
                self.assertEqual(self.init_message(), '外部命令失敗：docker')
                self.assertNotIn('db$private', json.dumps(self.events))
            self.setUp()

    def test_a_name_with_characters_that_break_a_line_cannot_damage_the_event_log_or_stop_the_rollback(self):
        # A form's name is typed by people. A line separator written into events.jsonl would cut the event in two for
        # every later reader (status, the next run); an unpaired surrogate cannot be written at all, and the failure
        # event comes before the rollback.
        reason = '表單「甲\u2028乙\u0085丙\u202e丁\ud800戊\u3000己\u2029庚」（form-3）：這張表單在現場已改過'
        self.failing_init(self.reason_line({'version': 1, 'kind': 'forms', 'reason': reason}))
        self.assertEqual(self.installer.apply(self.root, self.body), 14, 'the step is still rolled back')
        self.assertEqual(self.init_message(), '初始化未完成：表單「甲\ufffd乙\ufffd丙\ufffd丁\ufffd戊\u3000己\ufffd庚」（form-3）：這張表單在現場已改過')
        lines = (self.state_dir / 'events.jsonl').read_text(encoding='utf-8').splitlines()
        self.assertEqual([json.loads(line)['seq'] for line in lines], list(range(1, len(lines) + 1)), 'every line is one event')
        self.assertEqual(Journal(self.state_dir).seq, len(lines), 'and the log can be opened again')
        self.assertTrue(any(e.get('step') == 'rollback' or e.get('status') == 'rolled-back' for e in self.events), self.events[-3:])

    def test_the_last_reason_is_the_one_shown_and_a_long_one_is_cut(self):
        long = '表' * 5000
        self.failing_init(self.reason_line({'version': 1, 'kind': 'forms', 'reason': 'first'})
                          + self.reason_line({'version': 1, 'kind': 'forms', 'reason': long}))
        self.assertEqual(self.installer.apply(self.root, self.body), 14)  # the database may hold data: kept for a person
        self.assertEqual(self.init_message(), '初始化未完成：' + '表' * 2000)

    def test_an_initialization_that_succeeds_shows_nothing_of_what_it_printed(self):
        original = self.runner.run

        def run(args, **kwargs):
            if args[:2] == ['docker', 'compose'] and args[-1] == 'app.system_init':
                self.runner.commands.append(list(args))
                return subprocess.CompletedProcess(args, 0, self.reason_line({'version': 1, 'kind': 'forms', 'reason': 'stale'}), b'')
            return original(args, **kwargs)
        self.runner.run = run
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        self.assertNotIn('stale', json.dumps(self.events))

    def test_the_line_the_initialization_writes_is_the_line_the_engine_reads(self):
        # The two sides are separate programs (the template runs in the system's container): this holds them together.
        template = (Path(__file__).resolve().parents[2] / 'package/templates/system_init.py').read_text(encoding='utf-8')
        source = template[template.index('REASON_MARK ='):template.index('async def versions')]
        scope = {'json': json}
        exec(compile(source, 'system_init.py', 'exec'), scope)
        reason = '表單「P1 擠出紀錄」（form-1）：名稱改為「現場的 "名稱"」'
        printed = io.StringIO()
        with contextlib.redirect_stdout(printed):
            scope['report_reason']('forms', ValueError(reason))
        self.assertEqual(printed.getvalue().count('\n'), 1, 'one line')
        self.assertEqual(init_reason(subprocess.CompletedProcess([], 1, printed.getvalue().encode('utf-8'), b'')), reason)

    def test_fingerprint_drift_before_license_install(self):
        original = self.runner.run
        def changed(args, **kwargs):
            if 'fingerprint' in args:
                return subprocess.CompletedProcess(args, 0, canonical([]), b'')
            return original(args, **kwargs)
        self.runner.run = changed
        self.assertEqual(self.installer.apply(self.root, self.body), 12)
        self.assertFalse((self.base / 'installed/license').exists())

    def test_license_rollback_preserves_unowned_files(self):
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        directory = self.base / 'installed/license'
        (directory / 'foreign').write_text('keep')
        with self.assertRaises(OSError):
            self.installer.undo_step('license-install')
        self.assertTrue((directory / 'foreign').exists())
        self.assertFalse((directory / 'license.lic').exists())

    def test_missing_license_apply_refused_before_mutation(self):
        self.assertEqual(self.call_cli('apply')[0], 11)
        self.assertFalse((self.base / 'installed').exists())

    def test_cli_apply_rechecks_license_before_side_effects(self):
        plan_path = self.base / 'plan.json'
        write_json(plan_path, self.plan)
        arguments = ('apply', '--license', str(self.license_path), '--plan', str(plan_path),
                     '--plan-sha256', self.plan['planSha256'])
        raw = self.license_path.read_bytes()
        self.license_path.write_text('{}')
        with patch('cli.Lock', return_value=contextlib.nullcontext()):
            self.assertEqual(self.call_cli(*arguments)[0], 12)
            self.license_path.write_bytes(raw)
            with patch('cli.current_sources', return_value=[]):
                self.assertEqual(self.call_cli(*arguments)[0], 12)
        self.assertFalse((self.base / 'installed').exists())
        self.assertFalse((self.state_dir / 'state.json').exists())

    def test_issue_secrets_cannot_be_arguments(self):
        for option, value in (('--passphrase', 'raw-private-password'), ('--expiresAt', '2099-01-01T00:00:00Z')):
            code, output = self.call_cli('issue-license', option, value)
            self.assertEqual(code, 10)
            self.assertNotIn(value, json.dumps(output))
        code, output = self.call_cli('issue-license', body={'passphrase': 'raw-private-password', 'expiresAt': 'invalid'})
        self.assertEqual(code, 17)
        self.assertNotIn('raw-private-password', json.dumps(output))

    def test_detect_sudo_unavailable_warning(self):
        with patch('detect.os.geteuid', return_value=1000, create=True):
            self.runner.fail = 'sudo'
            result = detect(self.runner, sys_root=self.base, proc_root=self.base, etc_root=self.base,
                            target=self.base, port=0)
        self.assertIn('未取得 root，DMI 來源不可讀', result['fingerprint']['warnings'])

    @unittest.skipUnless(sys.platform == 'linux', 'CLI mutation lock requires Ubuntu; 由 Claude 執行')
    def test_cli_apply_status_cancel_rollback(self):
        plan_path = self.base / 'plan.json'
        write_json(plan_path, self.plan)
        self.assertEqual(self.call_cli('apply', '--license', str(self.license_path), '--plan', str(plan_path), '--plan-sha256', 'wrong')[0], 12)
        self.assertEqual(self.call_cli('apply', '--license', str(self.license_path), '--plan', str(plan_path), '--plan-sha256', self.plan['planSha256'])[0], 0)
        self.assertEqual(self.call_cli('status')[0], 0)
        self.assertEqual(self.call_cli('cancel')[0], 10)
        state = json.loads((self.state_dir / 'state.json').read_text())
        state['status'] = 'running'
        write_json(self.state_dir / 'state.json', state)
        self.assertEqual(self.call_cli('cancel')[0], 0)
        rollback = self.base / 'rollback.json'
        self.assertEqual(self.call_cli('rollback', '--plan', str(plan_path), '--rollback-plan', str(rollback))[0], 0)
        self.assertEqual(self.call_cli('rollback', '--plan', str(plan_path), '--rollback-plan', str(rollback), '--plan-sha256', 'wrong')[0], 12)
        rollback_hash = json.loads(rollback.read_text())['planSha256']
        self.assertEqual(self.call_cli('rollback', '--plan', str(plan_path), '--rollback-plan', str(rollback), '--plan-sha256', rollback_hash)[0], 14)

    def test_cli_detect_and_unavailable(self):
        self.assertEqual(self.call_cli('unknown-command')[0], 10)
        self.assertEqual(self.call_cli('detect')[0], 0)
        self.detection['problems'] = ['fixture unsupported']
        self.assertEqual(self.call_cli('detect')[0], 10)
        self.assertEqual(self.call_cli('issue-license')[0], 17)
        for command in ('license-install', 'guard-up'):
            code, output = self.call_cli(command)
            self.assertEqual(code, 10)
            self.assertIn('尚未提供', output[0]['message'])
        self.assertEqual(self.call_cli('status')[0], 10)
        self.assertEqual(self.call_cli('cancel')[0], 10)

    @unittest.skipUnless(sys.platform == 'linux', 'POSIX input file permissions; 由 Claude 執行')
    def test_private_file_consumed_and_permissions(self):
        path = self.base / 'private.json'
        path.write_text(json.dumps(self.body))
        path.chmod(0o600)
        args = cli.parser().parse_args(['apply', '--input-file', str(path)])
        self.assertEqual(cli.input_body(args, io.StringIO('')), self.body)
        self.assertFalse(path.exists())
        path.write_text('{}')
        path.chmod(0o644)
        self.assert_code(10, lambda: cli.input_body(args, io.StringIO('')))
        self.assertFalse(path.exists())

    def test_empty_install_rollback_succeeds(self):
        self.runner.after = lambda args: (self.state_dir / 'cancel.request').write_text('{}') if args[:2] == ['docker', 'load'] else None
        self.assertEqual(self.installer.apply(self.root, self.body), 15)
        self.runner.after = None
        rollback = self.installer.rollback_plan()
        self.assertEqual(self.installer.rollback(rollback, rollback['planSha256']), 0)
        self.assertFalse(self.runner.images)
        self.assertFalse((self.base / 'installed').exists())

    def test_used_image_retained(self):
        self.runner.after = lambda args: (self.state_dir / 'cancel.request').write_text('{}') if args[:2] == ['docker', 'load'] else None
        self.assertEqual(self.installer.apply(self.root, self.body), 15)
        self.runner.after = None
        image_id = self.manifest['images'][0]['id']
        self.runner.resources['container']['foreign'] = {LABEL: 'other', 'image': image_id}
        rollback = self.installer.rollback_plan()
        self.assertEqual(self.installer.rollback(rollback, rollback['planSha256']), 14)
        self.assertIn(image_id, self.runner.images)

    def test_unexpected_image_archive_tag_rejected(self):
        from package import validate_manifest
        manifest = copy.deepcopy(self.manifest)
        manifest['images'][0]['tag'] = 'unexpected:tag'
        self.assert_code(11, lambda: validate_manifest(manifest, self.root))

    def test_a_package_without_the_kit_test_proof_is_refused(self):
        from package import validate_manifest
        manifest = copy.deepcopy(self.manifest)
        del manifest['selftest']
        self.assert_code(11, lambda: validate_manifest(manifest, self.root))
        manifest = copy.deepcopy(self.manifest)
        manifest['selftest']['status'] = 'skipped'
        self.assert_code(11, lambda: validate_manifest(manifest, self.root))

    def test_a_kit_whose_tests_are_missing_or_failed_is_named_in_the_refusal(self):
        from package import validate_manifest
        manifest = copy.deepcopy(self.manifest)
        manifest['kits'].append({'kit': 'extra-kit', 'sourceSha256': 'source-2'})
        with self.assertRaises(Failure) as caught:
            validate_manifest(manifest, self.root)
        self.assertEqual(caught.exception.code, 11)
        self.assertIn('extra-kit', str(caught.exception))
        self.assertNotIn('platform-core-kit', str(caught.exception))
        manifest['selftest']['kits'].append({'kit': 'extra-kit', 'status': 'failed', 'passed': 0, 'sourceSha256': 'source-2'})
        with self.assertRaises(Failure) as caught:
            validate_manifest(manifest, self.root)
        self.assertIn('extra-kit', str(caught.exception))

    def test_a_proof_for_other_source_than_the_package_holds_is_refused(self):
        from package import validate_manifest
        manifest = copy.deepcopy(self.manifest)
        manifest['selftest']['kits'][0]['sourceSha256'] = 'source-other'
        with self.assertRaises(Failure) as caught:
            validate_manifest(manifest, self.root)
        self.assertIn('platform-core-kit', str(caught.exception))
        self.assertIn('原始碼不符', str(caught.exception))

    def oci_archive(self, image, root_blob=b'{"mediaType": "application/vnd.oci.image.index.v1+json"}', index_digest=None, extra_entries=0, stored_blob=None):
        """Archive as written by the containerd image store: docker-style manifest.json plus an OCI index."""
        root_id = 'sha256:' + digest(root_blob)
        config = canonical({'fixture': image['tag']})
        config_name = 'blobs/sha256/' + digest(config)
        entries = [{'mediaType': 'application/vnd.oci.image.index.v1+json', 'digest': index_digest or root_id, 'size': len(root_blob)}] * (1 + extra_entries)
        data = tar_bytes({config_name: config, 'blobs/sha256/' + root_id[7:]: stored_blob or root_blob,
                          'index.json': canonical({'schemaVersion': 2, 'manifests': entries}),
                          'manifest.json': canonical([{'Config': config_name, 'RepoTags': [image['tag']], 'Layers': []}])})
        (self.root / image['archive']).write_bytes(data)
        return root_id

    def test_containerd_oci_archive_is_identified_by_its_index_digest(self):
        from package import validate_manifest
        manifest = copy.deepcopy(self.manifest)
        for image in manifest['images']:
            image['id'] = self.oci_archive(image)
            entry = next(f for f in manifest['files'] if f['path'] == image['archive'])
            data = (self.root / image['archive']).read_bytes()
            entry.update(sha256=digest(data), bytes=len(data))
        validate_manifest(manifest, self.root)

    def test_oci_archive_whose_root_blob_does_not_hash_to_its_digest_is_rejected(self):
        from package import validate_manifest
        # A forged ID must not pass just because a blob of that name exists: its bytes have to hash to the name.
        for variant in (dict(stored_blob=b'{"swapped": true}'), dict(index_digest='sha256:' + 'e' * 64)):
            manifest = copy.deepcopy(self.manifest)
            image = manifest['images'][0]
            image['id'] = self.oci_archive(image, **variant)
            entry = next(f for f in manifest['files'] if f['path'] == image['archive'])
            data = (self.root / image['archive']).read_bytes()
            entry.update(sha256=digest(data), bytes=len(data))
            self.assert_code(11, lambda: validate_manifest(manifest, self.root))

    def test_oci_archive_with_more_than_one_index_entry_is_rejected(self):
        from package import validate_manifest
        manifest = copy.deepcopy(self.manifest)
        image = manifest['images'][0]
        image['id'] = self.oci_archive(image, extra_entries=1)
        entry = next(f for f in manifest['files'] if f['path'] == image['archive'])
        data = (self.root / image['archive']).read_bytes()
        entry.update(sha256=digest(data), bytes=len(data))
        self.assert_code(11, lambda: validate_manifest(manifest, self.root))

    def test_manifest_must_assign_an_image_to_the_guard_too(self):
        from package import validate_manifest
        manifest = copy.deepcopy(self.manifest)
        backend = next(image for image in manifest['images'] if 'backend' in image['services'])
        backend['services'].remove('guard')
        self.assert_code(11, lambda: validate_manifest(manifest, self.root))

    def test_guard_starts_before_the_backend_and_health_check_waits_for_a_hardware_match(self):
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        started = [c[-1] for c in self.runner.commands if c[:2] == ['docker', 'compose'] and 'up' in c]
        self.assertLess(started.index('guard'), started.index('backend'))
        self.assertLess(STEPS.index('license-install'), STEPS.index('guard-up'))
        self.assertLess(STEPS.index('guard-up'), STEPS.index('compose-up'))
        probe = ' '.join(next(c for c in self.runner.commands if 'api/license/status' in ' '.join(c)))
        self.assertIn("['hardware']['status'] == 'match'", probe)
        self.assertIn("status.get('valid') is True", probe)

    def seed_state(self, **changes):
        state = {'installId': 'abc123', 'status': 'rolled-back', 'retained': [], 'steps': {'docker-ensure': {'status': 'rolled-back'}}}
        state.update(changes)
        (self.state_dir / 'state.json').write_text(json.dumps(state), encoding='utf-8')
        (self.state_dir / 'events.jsonl').write_text(json.dumps({'seq': 7}) + chr(10), encoding='utf-8')

    def test_state_with_nothing_left_behind_is_archived_so_apply_can_run_again(self):
        from cli import archive_rolled_back_state
        from common import Journal
        self.seed_state()
        journal = Journal(self.state_dir)
        self.assertEqual(journal.seq, 7)
        archive_rolled_back_state(self.state_dir, journal)
        self.assertFalse((self.state_dir / 'state.json').exists())
        self.assertTrue((self.state_dir / 'archive/abc123/state.json').exists())
        self.assertTrue((self.state_dir / 'archive/abc123/events.jsonl').exists())
        self.assertEqual(journal.seq, 0)

    def test_state_that_may_hold_data_or_is_unfinished_is_never_archived(self):
        from cli import archive_rolled_back_state
        from common import Journal
        cases = [dict(retained=[{'kind': 'database', 'name': 'x_database'}]), dict(status='ok'), dict(status='running'),
                 dict(steps={'docker-ensure': {'status': 'rolled-back'}, 'trust-store': {'status': 'failed'}}), dict(steps={})]
        for changes in cases:
            self.seed_state(**changes)
            self.assert_code(10, lambda: archive_rolled_back_state(self.state_dir, Journal(self.state_dir)))
            self.assertTrue((self.state_dir / 'state.json').exists(), changes)
            self.assertFalse((self.state_dir / 'archive').exists(), changes)

    def test_compose_run_uses_only_flags_the_ubuntu_package_supports(self):
        # Ubuntu 22.04 ships docker-compose-v2 2.40.3, whose `run` has --pull but no --no-build (found in the WP5 real-machine run).
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        runs = [c for c in self.runner.commands if c[:2] == ['docker', 'compose'] and 'run' in c]
        self.assertEqual(len(runs), 2)
        for command in runs:
            self.assertNotIn('--no-build', command)
            self.assertIn('--pull', command)

    def test_guard_container_is_removed_by_rollback_like_the_other_services(self):
        self.runner.fail = None
        self.runner.after = lambda args: (self.state_dir / 'cancel.request').write_text('{}') if args[-1:] == ['guard'] and 'up' in args else None
        self.assertEqual(self.installer.apply(self.root, self.body), 15)
        self.assertEqual(self.installer.state['steps']['guard-up']['status'], 'ok')
        self.runner.after = None
        rollback = self.installer.rollback_plan()
        self.assertIn('guard-up', rollback['steps'])

    def test_block_window_and_time_zone_are_validated_and_written_only_when_given(self):
        for key, bad in (('LICENSE_BLOCK_WINDOW', 'funday 09:00-10:00'), ('LICENSE_BLOCK_WINDOW', 'mon-fri 15:00-09:00'),
                         ('LICENSE_BLOCK_WINDOW', 'mon-fri 09:00-09:00'), ('LICENSE_BLOCK_WINDOW', 'nonsense'),
                         ('LICENSE_TIMEZONE', 'Mars/Base')):
            body = copy.deepcopy(self.body)
            body['env'][key] = bad
            self.assert_code(10, lambda: private_input(body, self.plan))
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        self.assertNotIn('LICENSE_BLOCK_WINDOW', (self.base / 'installed/.env').read_text())

    @unittest.skipUnless(os.path.exists('/usr/share/zoneinfo/Asia/Tokyo'), 'needs the system time zone database; 由 Claude 在 Ubuntu 執行')
    def test_block_window_and_time_zone_reach_the_compose_environment_file(self):
        self.body['env'].update(LICENSE_BLOCK_WINDOW='mon,wed 10:00-11:30', LICENSE_TIMEZONE='Asia/Tokyo')
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        text = (self.base / 'installed/.env').read_text()
        self.assertIn("LICENSE_BLOCK_WINDOW='mon,wed 10:00-11:30'", text)
        self.assertIn("LICENSE_TIMEZONE='Asia/Tokyo'", text)

    def test_the_proxy_network_prefix_is_validated_and_written_only_when_given(self):
        # Compose builds the proxy's fixed address from it, and that address is the one peer whose forwarded client
        # address the backend believes. A value Compose cannot build a private network from must stop here.
        for bad in ('10.255', '10.255.77.0', '10.255.77.', '10.300.1', '8.8.8', 'a.b.c', '10.255.77/29'):
            body = copy.deepcopy(self.body)
            body['env']['EDGE_NETWORK_PREFIX'] = bad
            with self.subTest(bad=bad):
                self.assert_code(10, lambda: private_input(body, self.plan))
        compose = (self.root / 'deployment/docker-compose.yml').read_text()
        self.assertIn('      FORWARDED_ALLOW_IPS: ${EDGE_NETWORK_PREFIX:-10.255.77}.6\n', compose)
        self.assertIn('        ipv4_address: ${EDGE_NETWORK_PREFIX:-10.255.77}.6\n', compose)
        self.body['env']['EDGE_NETWORK_PREFIX'] = '192.168.250'
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        self.assertIn("EDGE_NETWORK_PREFIX='192.168.250'\n", (self.base / 'installed/.env').read_text())

    def test_without_a_proxy_network_prefix_the_environment_file_does_not_name_it(self):
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        self.assertNotIn('EDGE_NETWORK_PREFIX', (self.base / 'installed/.env').read_text())

    def edge_network_as_the_deployment_declares_it(self, prefix):
        """The subnet and range of the edge network, read from the Compose file the package ships."""
        compose = (self.root / 'deployment/docker-compose.yml').read_text()
        found = dict(re.findall(r'^ +(?:- )?(subnet|ip_range): (\S+)$', compose[compose.index('\nnetworks:\n'):], re.M))
        self.assertEqual(set(found), {'subnet', 'ip_range'})
        return {key: value.replace('${EDGE_NETWORK_PREFIX:-10.255.77}', prefix) for key, value in found.items()}

    def created_network(self, name):
        commands = [c for c in self.runner.commands if c[:3] == ['docker', 'network', 'create'] and c[-1].endswith('_' + name)]
        self.assertEqual(len(commands), 1)
        return commands[0]

    def test_the_engine_creates_the_proxy_network_with_the_subnet_the_deployment_fixes_the_proxy_in(self):
        # Compose adopts the network the engine created and does not change it. The deployment gives the proxy the
        # fixed address <prefix>.6, which Docker refuses on a network that has no subnet containing it; a network
        # created without the subnet therefore makes every installation fail when the proxy starts. The range keeps
        # the other containers off the proxy's address, whatever order they start in.
        for prefix, given in (('10.255.77', {}), ('192.168.250', {'EDGE_NETWORK_PREFIX': '192.168.250'})):
            with self.subTest(prefix=prefix):
                self.setUp()
                self.body['env'].update(given)
                self.assertEqual(self.installer.apply(self.root, self.body), 0)
                declared = self.edge_network_as_the_deployment_declares_it(prefix)
                self.assertEqual(declared, {'subnet': prefix + '.0/29', 'ip_range': prefix + '.0/30'})
                edge = self.created_network('edge')
                self.assertIn('--subnet', edge)
                self.assertIn('--ip-range', edge)
                self.assertEqual(edge[edge.index('--subnet') + 1], declared['subnet'])
                self.assertEqual(edge[edge.index('--ip-range') + 1], declared['ip_range'])
                self.assertIn(ipaddress.ip_address(prefix + '.6'), ipaddress.ip_network(edge[edge.index('--subnet') + 1]))
                self.assertNotIn(ipaddress.ip_address(prefix + '.6'), ipaddress.ip_network(edge[edge.index('--ip-range') + 1]))
                # The database network stays internal and is left to Docker's own addressing.
                data = self.created_network('data')
                self.assertIn('--internal', data)
                self.assertNotIn('--subnet', data)
                self.assertNotIn('--internal', edge)

    def test_rollback_removes_the_proxy_network_the_engine_created(self):
        self.body['env']['EDGE_NETWORK_PREFIX'] = '192.168.250'
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        edge = self.created_network('edge')[-1]
        self.assertIn(edge, self.runner.resources['network'])
        plan = self.installer.rollback_plan()
        self.installer.rollback(plan, plan['planSha256'])
        self.assertNotIn(edge, self.runner.resources['network'])

    ATTEMPT_CASE = {'ENTRY_PERMISSION_LOGIN_THROTTLE': 'on', 'ENTRY_PERMISSION_LOGIN_THROTTLE_WINDOW_SECONDS': '60',
                    'ENTRY_PERMISSION_LOGIN_THROTTLE_MAX_FAILURES': '5', 'ENTRY_PERMISSION_LOGIN_THROTTLE_BY_ADDRESS': 'on',
                    'ENTRY_PERMISSION_LOGIN_THROTTLE_UNKNOWN_ACCOUNTS': 'on', 'ENTRY_PERMISSION_PASSWORD_THROTTLE': 'on',
                    'ENTRY_PERMISSION_PASSWORD_THROTTLE_WINDOW_SECONDS': '60', 'ENTRY_PERMISSION_PASSWORD_THROTTLE_MAX_FAILURES': '10',
                    'ENTRY_PERMISSION_WRONG_CURRENT_PASSWORD_STATUS': '401', 'ENTRY_PERMISSION_ACCOUNT_LOCKOUT': 'off'}

    def test_attempt_settings_the_backend_could_not_start_on_are_refused_before_anything_is_written(self):
        # The backend stops at startup on an unreadable or incomplete set; finding that out after the install is too late.
        for key, bad in (('ENTRY_PERMISSION_LOGIN_THROTTLE', 'yes'), ('ENTRY_PERMISSION_ACCOUNT_LOCKOUT', 'true'),
                         ('ENTRY_PERMISSION_LOGIN_THROTTLE_WINDOW_SECONDS', '0'), ('ENTRY_PERMISSION_LOGIN_THROTTLE_WINDOW_SECONDS', '86401'),
                         ('ENTRY_PERMISSION_LOGIN_THROTTLE_MAX_FAILURES', '1001'), ('ENTRY_PERMISSION_PASSWORD_THROTTLE_MAX_FAILURES', '5.0'),
                         ('ENTRY_PERMISSION_PASSWORD_THROTTLE_WINDOW_SECONDS', ' 60'), ('ENTRY_PERMISSION_WRONG_CURRENT_PASSWORD_STATUS', '403')):
            body = copy.deepcopy(self.body)
            body['env'].update(self.ATTEMPT_CASE)
            body['env'][key] = bad
            with self.subTest(key=key, bad=bad):
                self.assert_code(10, lambda: private_input(body, self.plan))
        for missing in ('ENTRY_PERMISSION_LOGIN_THROTTLE_WINDOW_SECONDS', 'ENTRY_PERMISSION_LOGIN_THROTTLE_MAX_FAILURES',
                        'ENTRY_PERMISSION_LOGIN_THROTTLE_BY_ADDRESS', 'ENTRY_PERMISSION_LOGIN_THROTTLE_UNKNOWN_ACCOUNTS',
                        'ENTRY_PERMISSION_PASSWORD_THROTTLE_WINDOW_SECONDS', 'ENTRY_PERMISSION_PASSWORD_THROTTLE_MAX_FAILURES'):
            body = copy.deepcopy(self.body)
            body['env'].update({key: value for key, value in self.ATTEMPT_CASE.items() if key != missing})
            with self.subTest(missing=missing):
                self.assert_code(10, lambda: private_input(body, self.plan))
        self.assertFalse((self.base / 'installed').exists())
        # A switch that is off, or a single independent choice, needs nothing else.
        body = copy.deepcopy(self.body)
        body['env'].update(ENTRY_PERMISSION_LOGIN_THROTTLE='off', ENTRY_PERMISSION_PASSWORD_THROTTLE='off')
        private_input(body, self.plan)
        # The lockout may go only where the login throttle takes its place: otherwise guessing a password is free.
        for throttle in ({'ENTRY_PERMISSION_LOGIN_THROTTLE': 'off'}, {}):
            off = copy.deepcopy(self.body)
            off['env'].update(throttle, ENTRY_PERMISSION_ACCOUNT_LOCKOUT='off')
            with self.subTest(throttle=throttle):
                self.assert_code(10, lambda: private_input(off, self.plan))
        # A value given for a throttle that is off is still checked, as the backend checks it.
        body['env']['ENTRY_PERMISSION_LOGIN_THROTTLE_WINDOW_SECONDS'] = '0'
        self.assert_code(10, lambda: private_input(body, self.plan))

    def test_an_empty_attempt_setting_means_not_given_as_it_does_in_the_backend(self):
        self.body['env'].update({name: '' for name in self.ATTEMPT_CASE})
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        self.assertNotIn('ENTRY_PERMISSION_', (self.base / 'installed/.env').read_text())
        # Empty is not a way around the rule that a throttle switched on needs its limits.
        body = copy.deepcopy(self.body)
        body['env'].update(self.ATTEMPT_CASE, ENTRY_PERMISSION_LOGIN_THROTTLE_MAX_FAILURES='')
        self.assert_code(10, lambda: private_input(body, self.plan))

    def test_attempt_settings_are_written_only_when_given_and_reach_the_backend(self):
        compose = (self.root / 'deployment/docker-compose.yml').read_text()
        for name in self.ATTEMPT_CASE:
            self.assertIn('      ' + name + ': ${' + name + ':-}\n', compose)
        self.body['env'].update(self.ATTEMPT_CASE)
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        text = (self.base / 'installed/.env').read_text()
        for name, value in self.ATTEMPT_CASE.items():
            self.assertIn(name + "='" + value + "'\n", text)

    def test_the_settings_file_of_the_reproduction_case_is_accepted_and_is_what_the_case_was_measured_with(self):
        # The values the Form-analysis case installs with (user decision 2026-11-17: given through the install input).
        # They hold no secret, so they sit in the repository; a value the installer refuses would only be found on site.
        case = json.loads((Path(__file__).resolve().parents[3] / 'docs/thesis-case/form-analysis-install-settings.example.json').read_text('utf-8'))
        self.assertEqual(case, self.ATTEMPT_CASE)
        self.body['env'].update(case)
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        for name, value in case.items():
            self.assertIn(name + "='" + value + "'", (self.base / 'installed/.env').read_text())

    def test_without_attempt_settings_the_environment_file_names_none_of_them(self):
        self.assertEqual(self.installer.apply(self.root, self.body), 0)
        self.assertNotIn('ENTRY_PERMISSION_', (self.base / 'installed/.env').read_text())

    def test_unknown_deployment_or_upgrade_rejected(self):
        (self.base / 'installed').mkdir()
        self.assert_code(10, lambda: make_plan(self.verified, self.root, self.source, self.detection,
                                             self.base / 'installed', self.base / 'trust', self.license_info))
        (self.root / 'deployment/docker-compose.yml').write_text('services: {}')
        self.assert_code(11, lambda: make_plan(self.verified, self.root, self.source, self.detection,
                                             self.base / 'different', self.base / 'trust', self.license_info))

    @unittest.skipUnless(sys.platform == 'linux', 'sudo boundary targets Ubuntu; 由 Claude 執行')
    def test_runner_uses_arrays_and_does_not_record_stdin(self):
        runner = Runner()
        result = subprocess.CompletedProcess([], 0, b'ok', b'')
        with patch('common.os.geteuid', return_value=1000), patch('common.subprocess.run', return_value=result) as spawn:
            runner.run(['docker', 'info'], privileged=True, data=b'private-input')
        self.assertEqual(spawn.call_args.args[0], ['sudo', '--', 'docker', 'info'])
        self.assertNotIn('shell', spawn.call_args.kwargs)
        self.assertNotIn('private-input', json.dumps(runner.commands))

    def test_unconfirmed_file_creation_is_preserved(self):
        path = self.base / 'installed'
        path.mkdir()
        (path / 'existing-data').write_text('keep')
        self.installer.state['steps']['trust-store'] = {'status': 'failed', 'undo': [
            {'kind': 'directory', 'path': str(path), 'created': False}]}
        self.installer.undo_step('trust-store')
        self.assertTrue((path / 'existing-data').exists())
        self.assertTrue(self.installer.state['retained'])


if __name__ == '__main__':
    unittest.main()
