"""Upgrade of an installed system (D213). Standard library only; never invokes Docker or sudo.

Why it matters: an upgrade runs on a machine that holds a customer's data and is serving it. Three things must hold
whatever happens: an upgrade this stage cannot carry out is refused before anything is touched; nothing is stopped
before everything that can be checked has been checked; and after any failure the site is back on the version it had,
with the data it had, without anyone having to work out what was half done.

Docker is a stand-in that keeps the few facts these tests are about: which containers run from which directory and
image, what the database holds, what the permissions volume holds.
"""
import base64
import copy
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'engine'))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import Failure, Journal, canonical, digest, file_digest, read_json, write_json
import cli
import fsops
from install import Installer, make_plan
from package import verify
from upgrade import KEPT_ENTRY_POINTS, SCRATCH, STEPS, Upgrader, installed, make_upgrade_plan
from test_engine import FakeRunner, fake_license, tar_bytes

TEMPLATES = Path(os.environ.get('INSTALLER_PACKAGE_TEMPLATES', str(Path(__file__).resolve().parents[2] / 'package/templates')))
SCHEMA_1 = {'platform-core-kit': 'platform_core_kit_0003'}
SCHEMA_2 = {'platform-core-kit': 'platform_core_kit_0004'}
BODY = {'env': {'POSTGRES_USER': 'app', 'POSTGRES_DB': 'app', 'POSTGRES_PASSWORD': 'db$private', 'SECRET_KEY': 'S' * 40,
                'ENTRY_PERMISSION_JWT_SECRET': 'J' * 40, 'DEFAULT_TENANT_ID': '12345678-1234-1234-1234-123456789abc'},
        'admin': {'username': 'admin', 'password': 'Admin-private-123', 'display_name': 'Test Admin'}}


def package(directory, version, schema, origin=None, change=None):
    """A signed package of the fixture system. The backend image differs per version; PostgreSQL and the proxy do not."""
    directory.mkdir()
    compose = (TEMPLATES / 'docker-compose.yml').read_bytes()
    for mark in (b'@@WEBHOOK_ENV@@', b'@@WEBHOOK_SECRET_REF@@', b'@@WEBHOOK_SECRET_DEF@@'):
        compose = compose.replace(mark, b'')
    files = {'deployment/docker-compose.yml': compose, 'deployment/nginx.conf': (TEMPLATES / 'nginx.conf').read_bytes(),
             'deployment/.env.example': (TEMPLATES / 'env.example').read_bytes().replace(b'@@WEBHOOK_EXAMPLE@@', b''),
             'backend/app/marker.txt': ('backend of ' + version).encode()}
    images = []
    for name, services in [('postgres', ['postgres']), ('backend', ['backend', 'init', 'guard']), ('proxy', ['proxy'])]:
        config = canonical({'fixture': name, **({'version': version} if name == 'backend' else {})})
        tag = name + ':' + (version if name == 'backend' else 'test')
        image = {'id': 'sha256:' + digest(config), 'tag': tag, 'archive': 'images/' + name + '.tar', 'services': services}
        files[image['archive']] = tar_bytes({digest(config) + '.json': config, 'manifest.json': canonical([
            {'Config': digest(config) + '.json', 'RepoTags': [tag], 'Layers': []}])})
        images.append(image)
    manifest = {'format': 'composer-system-assembly', 'schemaVersion': '1.0.0', 'systemVersion': version, 'systemId': 'fixture',
                'images': images, 'kits': [{'kit': 'platform-core-kit', 'sourceSha256': 'source-' + version}], 'schemaVersions': schema,
                'selftest': {'status': 'passed', 'kits': [{'kit': 'platform-core-kit', 'status': 'passed', 'passed': 3, 'sourceSha256': 'source-' + version}]}}
    if origin:
        manifest['upgradeFrom'] = origin
    if change:
        change(manifest, files)
    manifest['files'] = [{'path': name, 'bytes': len(data), 'sha256': digest(data), 'role': 'fixture'} for name, data in files.items()]
    files['system-manifest.json'] = canonical(manifest)
    archive_path = directory / 'package.tar.gz'
    with tarfile.open(archive_path, 'w:gz') as archive:
        for name, data in files.items():
            entry = tarfile.TarInfo(name)
            entry.size = len(data)
            archive.addfile(entry, io.BytesIO(data))
    signature = directory / 'signature.json'
    signature.write_bytes(canonical({'algorithm': 'RSA-PSS-SHA256', 'signature': base64.b64encode(b'fixture-signature').decode(),
                                     'payload': canonical({'sha256': digest(archive_path.read_bytes()),
                                                           'systemManifestSha256': digest(files['system-manifest.json'])}).decode()}))
    key = directory / 'key.pem'
    key.write_text('FAKE TEST PUBLIC KEY')
    return {'archive': str(archive_path), 'signature': str(signature), 'key': str(key), 'prefix': digest(b'fixture-der')[:8]}


def origin_of(verified):
    return {'systemVersion': verified['manifest']['systemVersion'], 'manifestSha256': verified['manifestSha256'],
            'schemaVersions': verified['manifest']['schemaVersions']}


def tree(directory):
    """Every file of a directory with its bytes and mode: what must be the same when a directory was not touched."""
    return {str(path.relative_to(directory)): (digest(path.read_bytes()), path.stat().st_mode & 0o777)
            for path in sorted(directory.rglob('*')) if path.is_file()}


SECRET_IN_OUTPUT = 'a-password-the-backend-printed'


class Site(FakeRunner):
    """Docker of one machine, reduced to what an upgrade changes."""

    def __init__(self):
        super().__init__()
        self.running = {}          # service -> (install directory, image)
        self.database = {'versions': {}, 'rows': []}
        self.volume = {}           # the permissions volume: file name -> content
        self.packaged_permissions = {}  # backend image -> its /system/permissions files
        self.in_container = None   # the dump file inside the database container
        self.fail_when = None      # callable(args, directory) -> True to fail this command
        self.migration_breaks_after_writing = False
        self.migration_prints = b''  # what the schema step of an upgrade writes to stdout
        self.downtime = []         # every moment a request would not be answered: the commands that stopped a service
        self.backend_output = {}   # install directory -> what its backend container printed; gone once it is removed
        self.scratch = None        # the database a backup is restored into before it replaces the real one
        self.backup_unreadable = False
        self.data_room = 1 << 40   # bytes free where the database keeps its data

    def fs(self, action, path, **kwargs):
        if self.fail_when and self.fail_when(['fs', action, str(path)], None):
            self.commands.append(['fs', action, str(path)])
            raise Failure(13, 'fixture failure')
        if action in ('clone', 'env'):
            self.commands.append(['fs', action, str(path)])
            with patch.object(os, 'chown', lambda *a, **k: None, create=True):
                fsops.execute(dict(action=action, path=str(path), **kwargs))
            return
        super().fs(action, path, **kwargs)

    def directory_of(self, args):
        return Path(args[args.index('--project-directory') + 1]).parent if '--project-directory' in args else None

    def run(self, args, *, privileged=False, data=None, check=True):
        args = list(args)
        directory = self.directory_of(args)
        text = ' '.join(args)
        out, code, handled = b'', 0, True
        if self.fail_when and self.fail_when(args, directory):
            code = 1
        elif args[:2] == ['docker', 'compose'] and 'run' in args and 'app.system_init' in args:
            heads = json.loads((directory / 'system-manifest.json').read_text())['schemaVersions']
            mode = args[args.index('app.system_init') + 1] if args[-1] != 'app.system_init' else 'install'
            if mode == 'versions':
                out = (json.dumps({'current': self.database['versions'], 'heads': heads}) + '\n').encode()
            elif mode == 'upgrade':
                self.database = {'versions': dict(heads), 'rows': self.database['rows'] + ['written by the upgrade']}
                code = 1 if self.migration_breaks_after_writing else 0
                out = self.migration_prints
            else:
                self.database['versions'] = dict(heads)
        elif args[:2] == ['docker', 'compose'] and 'exec' in args and 'postgres' in args:
            script = args[-1]
            if 'pg_database_size' in script:
                out = b'1000\n'
            elif 'df -Pk' in script:
                out = b'/dev/sda1 9 1 %d 1%% /var/lib/postgresql/data\n' % (self.data_room // 1024)  # the line `tail -n 1` leaves
            elif 'pg_dump' in script:
                self.in_container = copy.deepcopy(self.database)
            else:
                # As PostgreSQL does, in the order of the line: a dropped database is gone whether or not the restore
                # that follows it works.
                if 'DROP DATABASE \\"$POSTGRES_DB' in script:
                    self.database = {'versions': {}, 'rows': []}
                if 'pg_restore' in script:
                    if self.backup_unreadable:
                        code = 1
                    elif SCRATCH in script.split('pg_restore')[1]:
                        self.scratch = copy.deepcopy(self.in_container)
                    else:
                        self.database = copy.deepcopy(self.in_container)
                if 'RENAME TO' in script and not code:
                    self.database, self.scratch = self.scratch, None
        elif args[:2] == ['docker', 'compose'] and 'ps' in args:
            out = (b'database-container\n' if args[-1] == 'postgres' else args[-1].encode() + b'-container\n') if args[-1] in self.running else b''
        elif args[:2] == ['docker', 'inspect']:
            out = self.running[{'database-container': 'postgres'}.get(args[-1], args[-1][:-len('-container')])][1].encode() + b'\n'
        elif args[:2] == ['docker', 'cp']:
            if args[2].startswith('database-container:'):
                Path(args[3]).write_text(json.dumps(self.in_container))
            else:
                self.in_container = json.loads(Path(args[2]).read_text())
        elif args[:3] == ['docker', 'run', '--rm'] and '/target' in text:
            image, script = args[args.index('sh') + 1], args[-1]
            packaged = self.packaged_permissions.get(image, {})
            if script.startswith('cmp '):
                code = 0 if packaged.get('endpoint_permissions.json') == self.volume.get('endpoint_permissions.json') else 1
            elif script.startswith('test ') and ' cmp ' in script:
                code = 0 if self.volume.get(KEPT_ENTRY_POINTS, self.volume['entry_points.json']) == self.volume['entry_points.json'] else 1
            elif script.startswith('test '):
                if KEPT_ENTRY_POINTS in self.volume:
                    self.volume['entry_points.json'] = self.volume[KEPT_ENTRY_POINTS]
            else:
                self.volume[KEPT_ENTRY_POINTS] = self.volume['entry_points.json']
                self.volume['entry_points.json'] = packaged['entry_points.json']
        elif args[:2] == ['docker', 'compose'] and 'logs' in args:
            out = self.backend_output.get(str(directory), b'')
        elif args[:2] == ['docker', 'compose'] and 'rm' in args:
            if 'backend' in args[args.index('--force') + 1:]:
                self.backend_output.pop(str(directory), None)  # as Docker does: the output goes with the container
            for service in args[args.index('--force') + 1:]:
                if self.running.pop(service, None):
                    self.downtime.append(service)
        elif args[:2] == ['docker', 'compose'] and 'exec' in args and 'backend' in args:
            code = 0 if 'backend' in self.running and 'proxy' in self.running or 'selfcheck.json' in text else 1
            out = b'{"status": "passed", "findings": []}' if 'selfcheck.json' in text else b''
        else:
            handled = False
        if handled:
            self.commands.append(args)
            if check and code:
                raise Failure(13, 'fixture command failed')
            return subprocess.CompletedProcess(args, code, out, b'')
        result = super().run(args, privileged=privileged, data=data, check=check)
        if args[:2] == ['docker', 'compose'] and 'up' in args and result.returncode == 0:
            override = json.loads((directory / 'compose.override.yml').read_text())
            image = override['services'][args[-1]]['image']
            # As Compose does: a running container whose image is the same is kept, with the mounts it was created with.
            if '--force-recreate' in args or self.running.get(args[-1], (None, None))[1] != image:
                self.running[args[-1]] = (str(directory), image)
        return result


class UpgradeCase(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name)
        self.site = Site()
        self.state_dir = self.base / 'state'
        self.state_dir.mkdir()
        self.events = []
        self.journal = Journal(self.state_dir, self.events.append)
        # 1.0.0 is installed by the installation engine itself.
        self.source_1 = package(self.base / 'p1', '1.0.0', SCHEMA_1)
        self.verified_1, root_1 = self.verified(self.source_1, 'x1')
        detection = {'problems': [], 'packages': []}
        self.old = self.base / 'opt/fixture-1.0.0'
        self.old.parent.mkdir()
        self.installed_plan = make_plan(self.verified_1, root_1, self.source_1, detection, self.old, self.base / 'trust',
                                        self.license_for(self.verified_1, 'license-1.lic')[1])
        installer = Installer(self.site, self.journal, self.installed_plan, key_pem=self.verified_1['keyPem'],
                              license_path=self.base / 'license-1.lic')
        self.assertEqual(installer.apply(root_1, copy.deepcopy(BODY)), 0)
        self.state = installer.state
        self.image_1 = self.backend_image(self.verified_1)
        self.site.packaged_permissions[self.image_1] = {'entry_points.json': 'entries of 1.0.0', 'endpoint_permissions.json': '{}'}
        self.site.volume = {'entry_points.json': 'entries of 1.0.0', 'endpoint_permissions.json': '{}'}
        self.site.database['rows'] = ['a record of the customer']
        # 1.1.0 is the package to upgrade to.
        self.source_2 = package(self.base / 'p2', '1.1.0', SCHEMA_2, origin_of(self.verified_1))
        self.verified_2, self.root_2 = self.verified(self.source_2, 'x2')
        self.image_2 = self.backend_image(self.verified_2)
        self.site.packaged_permissions[self.image_2] = {'entry_points.json': 'entries of 1.1.0', 'endpoint_permissions.json': '{}'}
        self.new = self.base / 'opt/fixture-1.1.0'
        self.license_2, self.license_info_2 = self.license_for(self.verified_2, 'license-2.lic')
        self.before = {'old': tree(self.old), 'database': copy.deepcopy(self.site.database), 'volume': dict(self.site.volume),
                       'running': dict(self.site.running)}
        self.site.commands.clear()
        self.site.downtime.clear()

    def verified(self, source, name):
        destination = self.base / name
        destination.mkdir()
        return verify(self.site, **source, destination=destination), destination

    def license_for(self, verified, name):
        path = self.base / name
        write_json(path, fake_license(verified['manifestSha256']))
        return path, {'sha256': digest(path.read_bytes()), 'licensee': {'name': 'fixture'}, 'expiresAt': '2099-01-01T00:00:00Z'}

    @staticmethod
    def backend_image(verified):
        return next(image['id'] for image in verified['manifest']['images'] if 'backend' in image['services'])

    def plan(self, verified=None, root=None, source=None, **changes):
        values = dict(state=self.state, installed_plan=self.installed_plan, new_dir=self.new, license_info=self.license_info_2,
                      backup_root=self.base / 'backup')
        values.update(changes)
        return make_upgrade_plan(verified or self.verified_2, root or self.root_2, source or self.source_2, **values)

    def upgrader(self, plan=None):
        upgrader = Upgrader(self.site, self.journal, plan or self.plan(), self.state, key_pem=self.verified_2['keyPem'],
                            license_path=self.license_2)
        upgrader.free_bytes = lambda path: 1 << 40
        return upgrader

    def refused(self, code, call, part):
        with self.assertRaises(Failure) as caught:
            call()
        self.assertEqual(caught.exception.code, code, str(caught.exception))
        self.assertIn(part, str(caught.exception))

    def assert_back_on_the_installed_version(self):
        self.assertEqual(self.site.database, self.before['database'], 'the data is what it was')
        self.assertEqual(self.site.volume['entry_points.json'], 'entries of 1.0.0')
        self.assertEqual(self.site.running, self.before['running'], 'every service runs from the old directory and image')
        self.assertEqual(tree(self.old), self.before['old'], 'the old directory was never changed')
        self.assertFalse(self.new.exists(), 'nothing of the new version is left in place')
        self.assertNotIn('current', self.state)
        self.assertNotIn('upgrades', self.state)


class SuccessfulUpgradeTests(UpgradeCase):
    def test_the_system_ends_on_the_new_version_with_its_data_and_the_old_directory_untouched(self):
        self.assertEqual(self.upgrader().run(self.root_2), 0)
        self.assertEqual({service: where for service, where in self.site.running.items()},
                         {'postgres': (str(self.new), self.before['running']['postgres'][1]), 'guard': (str(self.new), self.image_2),
                          'backend': (str(self.new), self.image_2), 'proxy': (str(self.new), self.before['running']['proxy'][1])})
        self.assertEqual(self.site.database, {'versions': SCHEMA_2, 'rows': ['a record of the customer', 'written by the upgrade']})
        self.assertEqual(self.site.volume['entry_points.json'], 'entries of 1.1.0')
        self.assertEqual(tree(self.old), self.before['old'])
        self.assertEqual(self.state['current'], {'systemVersion': '1.1.0', 'manifestSha256': self.verified_2['manifestSha256'],
                                                 'installDir': str(self.new), 'images': self.verified_2['manifest']['images']})
        self.assertEqual([(u['from'], u['to'], u['previousInstallDir']) for u in self.state['upgrades']], [('1.0.0', '1.1.0', str(self.old))])
        self.assertEqual(self.state['upgrade']['status'], 'ok')
        self.assertEqual(read_json(self.state_dir / 'state.json')['current']['systemVersion'], '1.1.0')

    def test_the_new_directory_keeps_the_identity_settings_and_secrets_of_the_installation(self):
        self.assertEqual(self.upgrader().run(self.root_2), 0)
        old, new = (json.loads((d / 'compose.override.yml').read_text()) for d in (self.old, self.new))
        # Same project, labels, network and volume names: the data volumes are the ones the installation created.
        self.assertEqual(new['networks'], old['networks'])
        self.assertEqual(new['volumes'], old['volumes'])
        self.assertEqual({n: s['labels'] for n, s in new['services'].items()}, {n: s['labels'] for n, s in old['services'].items()})
        self.assertEqual({n: s['image'] for n, s in new['services'].items()},
                         {name: image['id'] for image in self.verified_2['manifest']['images'] for name in image['services']})
        old_env, new_env = ((d / '.env').read_text().splitlines() for d in (self.old, self.new))
        changed = {a.split('=')[0]: b for a, b in zip(old_env, new_env) if a != b}
        self.assertEqual(changed, {'LICENSE_DIR': "LICENSE_DIR='%s'" % (self.new / 'license'),
                                   'MANIFEST_FILE': "MANIFEST_FILE='%s'" % (self.new / 'system-manifest.json')})
        self.assertEqual(len(old_env), len(new_env))
        self.assertEqual((self.new / '.env').stat().st_mode & 0o777, (self.old / '.env').stat().st_mode & 0o777)
        self.assertEqual(tree(self.new / 'secrets'), tree(self.old / 'secrets'))
        self.assertEqual((self.new / 'license/license.lic').read_bytes(), self.license_2.read_bytes())
        self.assertEqual((self.old / 'license/license.lic').read_bytes(), (self.base / 'license-1.lic').read_bytes(), 'the old license stays for going back')
        self.assertEqual(self.site.owners.get(str(self.new / 'license/license.lic')), [10001, 10001])

    def test_no_secret_value_passes_through_the_engine(self):
        self.assertEqual(self.upgrader().run(self.root_2), 0)
        seen = json.dumps(self.site.commands) + (self.state_dir / 'state.json').read_text() + (self.state_dir / 'events.jsonl').read_text()
        for private in ('db$private', 'S' * 40, 'J' * 40, 'Admin-private-123', 'db%24private'):
            self.assertNotIn(private, seen)

    def test_everything_that_can_be_checked_is_checked_before_the_service_stops(self):
        self.assertEqual(self.upgrader().run(self.root_2), 0)
        commands = [' '.join(command) for command in self.site.commands]
        position = lambda part: next(i for i, command in enumerate(commands) if part in command)
        stopped = position('rm --stop')
        for earlier in ('docker load', 'fs clone', 'app.system_init versions', 'pg_database_size'):
            self.assertLess(position(earlier), stopped, earlier)
        # The backup is taken after the last write is possible and before anything changes the database or the volume.
        self.assertLess(stopped, position('pg_dump'))
        self.assertLess(position('pg_dump'), position('cp /system/permissions/entry_points.json'))
        self.assertLess(position('pg_dump'), position('app.system_init upgrade'))
        self.assertLess(position('app.system_init upgrade'), position(' up '))
        self.assertEqual(self.site.downtime, ['proxy', 'backend'], 'the database and the guard are not stopped')
        self.assertEqual(json.loads((self.base / 'backup/1.0.0-to-1.1.0-1/database.dump').read_text()), self.before['database'])
        self.assertEqual((self.base / 'backup/1.0.0-to-1.1.0-1').stat().st_mode & 0o777 if os.name != 'nt' else 0o700, 0o700)

    def test_a_site_that_changed_its_endpoint_permissions_keeps_them_and_is_told(self):
        self.site.volume['endpoint_permissions.json'] = '{"/api/x": "manager"}'
        self.assertEqual(self.upgrader().run(self.root_2), 0)
        self.assertEqual(self.site.volume['endpoint_permissions.json'], '{"/api/x": "manager"}')
        self.assertTrue(any(e['step'] == 'u-permissions' and e['status'] == 'warn' and 'endpoint_permissions.json' in e['message'] for e in self.events))

    def test_the_next_upgrade_starts_from_what_the_last_one_installed(self):
        self.assertEqual(self.upgrader().run(self.root_2), 0)
        source_3 = package(self.base / 'p3', '1.2.0', SCHEMA_2, origin_of(self.verified_2))
        verified_3, root_3 = self.verified(source_3, 'x3')
        _, info_3 = self.license_for(verified_3, 'license-3.lic')
        plan = make_upgrade_plan(verified_3, root_3, source_3, self.state, self.installed_plan, self.base / 'opt/fixture-1.2.0', info_3, self.base / 'backup')
        self.assertEqual((plan['from']['systemVersion'], plan['from']['installDir']), ('1.1.0', str(self.new)))
        # And the package that was just installed cannot be applied again.
        self.refused(12, lambda: self.plan(new_dir=self.base / 'opt/again'), '已安裝的是 1.1.0')


class RefusedBeforeAnythingIsTouchedTests(UpgradeCase):
    def tearDown(self):
        self.assertEqual(self.site.commands, [], 'a refused plan runs nothing')
        self.assertEqual(tree(self.old), self.before['old'])
        self.assertFalse(self.new.exists())

    def other(self, name, version='1.1.0', schema=SCHEMA_2, origin='installed', change=None):
        source = package(self.base / name, version, schema, origin_of(self.verified_1) if origin == 'installed' else origin, change)
        verified, root = self.verified(source, name + '-x')
        self.site.commands.clear()
        return verified, root, source

    def test_a_package_that_only_installs(self):
        self.refused(11, lambda: self.plan(*self.other('q', origin=None)), '只能全新安裝')

    def test_a_package_made_for_another_version_names_both_versions(self):
        origin = dict(origin_of(self.verified_1), systemVersion='0.9.0', manifestSha256='0' * 64)
        self.refused(12, lambda: self.plan(*self.other('q', origin=origin)), '只能從 0.9.0 升級；已安裝的是 1.0.0')

    def test_a_package_made_for_another_build_of_the_same_version(self):
        origin = dict(origin_of(self.verified_1), manifestSha256='0' * 64)
        self.refused(12, lambda: self.plan(*self.other('q', origin=origin)), '不是同一份安裝包')

    def test_a_package_of_another_system(self):
        def rename(manifest, files):
            manifest['systemId'] = 'other'
        self.refused(12, lambda: self.plan(*self.other('q', change=rename)), '另一個系統')

    def test_an_installation_that_is_not_complete_or_was_rolled_back(self):
        for status in ('failed', 'running', 'rolled-back', 'cancelled'):
            with self.subTest(status=status):
                self.refused(10, lambda: self.plan(state=dict(self.state, status=status)), '已安裝且未還原')

    def test_an_upgrade_that_was_neither_finished_nor_restored_blocks_the_next(self):
        for status in ('running', 'restore-failed'):
            with self.subTest(status=status):
                self.refused(10, lambda: self.plan(state=dict(self.state, upgrade={'status': status})), '需先人工處理')
        for status in ('ok', 'restored'):
            self.plan(state=dict(self.state, upgrade={'status': status}))

    def test_an_installation_plan_that_is_not_the_one_that_was_carried_out(self):
        self.refused(12, lambda: self.plan(installed_plan=dict(self.installed_plan, planSha256='0' * 64)), '安裝計畫與安裝狀態不符')
        changed = copy.deepcopy(self.installed_plan)
        changed['target']['installDir'] = str(self.base / 'elsewhere')
        self.refused(12, lambda: self.plan(installed_plan=changed), '安裝計畫與安裝狀態不符')

    def test_an_installed_directory_whose_manifest_is_not_the_installed_one(self):
        manifest = self.old / 'system-manifest.json'
        original = manifest.read_bytes()
        manifest.write_bytes(original + b' ')
        try:
            self.refused(12, self.plan, '清單與安裝紀錄不符')
        finally:
            manifest.write_bytes(original)

    def test_a_new_directory_that_already_exists_or_is_not_safe(self):
        self.refused(10, lambda: self.plan(new_dir=self.old), '已存在')
        self.refused(10, lambda: self.plan(new_dir=Path('relative/place')), '不安全')

    def test_no_license_for_the_new_package(self):
        self.refused(11, lambda: self.plan(license_info=None), '重新簽發')

    def test_another_network_layout(self):
        def renumber(manifest, files):
            files['deployment/docker-compose.yml'] = files['deployment/docker-compose.yml'].replace(b'.0/29', b'.0/28')
        self.refused(11, lambda: self.plan(*self.other('q', change=renumber)), '內部網路設定')

    def test_another_database_image(self):
        def replace(manifest, files):
            config = canonical({'fixture': 'postgres', 'release': 'another'})
            image = next(image for image in manifest['images'] if 'postgres' in image['services'])
            image['id'] = 'sha256:' + digest(config)
            files[image['archive']] = tar_bytes({digest(config) + '.json': config, 'manifest.json': canonical([
                {'Config': digest(config) + '.json', 'RepoTags': [image['tag']], 'Layers': []}])})
        self.refused(11, lambda: self.plan(*self.other('q', change=replace)), '資料庫映像')

    def test_a_package_without_schema_versions(self):
        def strip(manifest, files):
            del manifest['schemaVersions']
        self.refused(11, lambda: self.plan(*self.other('q', change=strip)), '只能全新安裝')


class FailureTests(UpgradeCase):
    """Whatever step fails, the site ends on the version it had."""

    def fail_at(self, step, when=None, code=13):
        upgrader = self.upgrader()
        self.site.fail_when = when
        result = upgrader.run(self.root_2)
        self.site.fail_when = None
        self.assertEqual(result, code)
        record = self.state['upgrade']
        self.assertEqual(record['status'], 'restored')
        self.assertEqual([name for name, entry in record['steps'].items() if entry['status'] == 'failed'], [step])
        self.assertEqual(list(record['steps']), STEPS[:STEPS.index(step) + 1], 'no step runs after the one that failed')
        self.assert_back_on_the_installed_version()
        self.assertTrue(any(e['status'] == 'rolled-back' and '1.0.0' in e['message'] for e in self.events))
        return upgrader

    def test_loading_an_image_fails(self):
        self.fail_at('u-images-load', lambda args, directory: args[:2] == ['docker', 'load'])
        self.assertEqual(self.site.downtime, [])

    def test_preparing_the_new_directory_fails_and_what_was_copied_is_removed(self):
        self.fail_at('u-stage', lambda args, directory: args[:2] == ['fs', 'clone'])
        self.assertEqual(self.site.downtime, [])
        self.assertNotIn(self.image_2, self.site.images, 'an image only this upgrade loaded is removed again')

    def test_a_database_that_is_not_at_the_version_the_package_starts_from_is_found_before_the_service_stops(self):
        self.site.database['versions'] = {'platform-core-kit': 'platform_core_kit_0002'}
        self.before['database'] = copy.deepcopy(self.site.database)
        self.fail_at('u-precheck', code=12)
        self.assertEqual(self.site.downtime, [], 'nobody was interrupted')
        self.assertTrue(any('platform_core_kit_0002' in e['message'] for e in self.events))

    def test_a_database_that_was_never_stamped_is_found_before_the_service_stops(self):
        self.site.database['versions'] = {}
        self.before['database'] = copy.deepcopy(self.site.database)
        self.fail_at('u-precheck', code=12)
        self.assertEqual(self.site.downtime, [])
        self.assertTrue(any('未標記' in e['message'] for e in self.events))

    def test_an_image_whose_schema_versions_are_not_the_manifests_is_found_before_the_service_stops(self):
        manifest = self.root_2 / 'system-manifest.json'
        plan = self.plan()
        plan['to']['schemaVersions'] = {'platform-core-kit': 'platform_core_kit_0009'}
        upgrader = self.upgrader(plan)
        self.assertEqual(upgrader.run(self.root_2), 12)
        self.assertEqual(self.site.downtime, [])
        self.assert_back_on_the_installed_version()
        self.assertTrue(manifest.exists())

    def test_too_little_room_for_the_backup_is_found_before_the_service_stops(self):
        upgrader = self.upgrader()
        upgrader.free_bytes = lambda path: 1000
        self.assertEqual(upgrader.run(self.root_2), 13)
        self.assertEqual(self.site.downtime, [])
        self.assert_back_on_the_installed_version()
        self.assertTrue(any('磁碟空間不足' in e['message'] for e in self.events))

    def test_too_little_room_to_go_back_is_found_before_the_service_stops(self):
        # Going back restores the backup beside the database that is there; without room for both it could not.
        self.site.data_room = 1000
        self.assertEqual(self.upgrader().run(self.root_2), 13)
        self.assertEqual(self.site.downtime, [])
        self.assert_back_on_the_installed_version()
        self.assertTrue(any('不足以在失敗時還原' in e['message'] for e in self.events))

    def test_stopping_fails(self):
        self.fail_at('u-stop', lambda args, directory: 'rm' in args and '--stop' in args and directory == self.old and 'guard' not in args)

    def test_the_backup_fails_and_nothing_was_changed_yet(self):
        self.fail_at('u-backup', lambda args, directory: 'pg_dump' in args[-1])
        self.assertEqual(self.site.volume, self.before['volume'])

    def test_copying_the_backup_out_fails(self):
        self.fail_at('u-backup', lambda args, directory: args[:2] == ['docker', 'cp'] and args[2].startswith('database-container:'))

    def test_updating_the_entry_directory_fails(self):
        self.fail_at('u-permissions', lambda args, directory: 'cp /system/permissions/entry_points.json' in args[-1])

    def test_a_schema_step_that_fails_after_writing_is_undone_from_the_backup(self):
        self.site.migration_breaks_after_writing = True
        self.fail_at('u-migrate')
        self.assertIn('pg_restore', ' '.join(' '.join(c) for c in self.site.commands))

    def test_a_schema_step_that_says_which_forms_it_could_not_publish_is_shown_after_the_restore(self):
        # After an upgrade is undone the new version is gone: there is nothing left to run again to see why (D232).
        reason = '設定交付包的表單無法套用，這次沒有寫入任何表單：表單「P2 分條檢驗」（form-3）：這張表單在現場已改過'
        self.site.migration_breaks_after_writing = True
        self.site.migration_prints = (SECRET_IN_OUTPUT + '\nSYSTEM_INIT_REASON ' + json.dumps({'version': 1, 'kind': 'forms', 'reason': reason}) + '\n').encode()
        self.fail_at('u-migrate')
        failed = [e['message'] for e in self.events if e['status'] == 'failed' and e['step'] == 'u-migrate']
        self.assertEqual(failed, ['初始化未完成：' + reason + '；正在還原到升級前的版本'])
        journal = (self.state_dir / 'events.jsonl').read_text(encoding='utf-8') + (self.state_dir / 'state.json').read_text(encoding='utf-8')
        self.assertIn('form-3', journal)
        self.assertNotIn(SECRET_IN_OUTPUT, journal + json.dumps(self.events))

    def test_a_schema_step_that_fails_without_a_reason_keeps_the_plain_message(self):
        self.site.migration_breaks_after_writing = True
        self.site.migration_prints = (SECRET_IN_OUTPUT + '\n').encode()
        self.fail_at('u-migrate')
        self.assertEqual([e['message'] for e in self.events if e['status'] == 'failed' and e['step'] == 'u-migrate'], ['外部命令失敗：docker；正在還原到升級前的版本'])

    def test_a_license_for_another_package_is_refused_and_the_migrated_database_is_put_back(self):
        write_json(self.license_2, fake_license('0' * 64))
        upgrader = Upgrader(self.site, self.journal, self.plan(), self.state, key_pem=self.verified_2['keyPem'], license_path=self.license_2)
        upgrader.free_bytes = lambda path: 1 << 40
        self.assertEqual(upgrader.run(self.root_2), 12)
        self.assertEqual(self.state['upgrade']['status'], 'restored')
        self.assert_back_on_the_installed_version()

    def test_a_valid_license_that_is_not_the_one_in_the_confirmed_plan_is_refused(self):
        # The engineer confirmed a plan that names one license file; another one, even a good one, is not what was confirmed.
        plan = self.plan()
        self.license_2.write_text(json.dumps(fake_license(self.verified_2['manifestSha256']), indent=2))
        self.assertEqual(self.upgrader(plan).run(self.root_2), 12)
        self.assertEqual(self.state['upgrade']['status'], 'restored')
        self.assert_back_on_the_installed_version()

    def test_the_new_backend_does_not_start(self):
        self.fail_at('u-start', lambda args, directory: 'up' in args and args[-1] == 'backend' and directory == self.new)

    def test_the_new_system_does_not_pass_its_health_check(self):
        self.fail_at('u-health', lambda args, directory: 'exec' in args and 'backend' in args and directory == self.new and 'selfcheck.json' not in ' '.join(args))

    def output_kept_after_failing_at(self, step, when):
        # "docker failed" tells the engineer nothing, and the restore removes the container that could have told more.
        printed = 'ModuleNotFoundError: No module named app.missing\npostgresql://app:' + SECRET_IN_OUTPUT + '@postgres/app\n'
        self.site.backend_output[str(self.new)] = printed.encode()
        self.fail_at(step, when)
        kept = Path(self.state['upgrade']['backupDir']) / 'backend-output.log'
        self.assertEqual(kept.read_text(encoding='utf-8'), printed, 'what the backend printed is still there after the restore')
        self.assertEqual(kept.stat().st_mode & 0o777, 0o600, 'only root reads it: container output can contain credentials')
        failed = [e['message'] for e in self.events if e['status'] == 'failed']
        self.assertTrue(any(str(kept) in message for message in failed), 'the engineer is told where it is')
        journal = (self.state_dir / 'events.jsonl').read_text(encoding='utf-8') + (self.state_dir / 'state.json').read_text(encoding='utf-8')
        self.assertNotIn(SECRET_IN_OUTPUT, journal + json.dumps(self.events), 'none of the output reaches the journal or the screen')
        self.assertNotIn('ModuleNotFoundError', journal)

    def test_the_output_of_a_backend_that_does_not_start_is_kept_for_the_engineer_and_not_journalled(self):
        self.output_kept_after_failing_at('u-start', lambda args, directory: 'up' in args and args[-1] == 'backend' and directory == self.new)

    def test_the_output_of_a_backend_that_fails_its_health_check_is_kept_too(self):
        self.output_kept_after_failing_at('u-health', lambda args, directory: 'exec' in args and 'backend' in args and directory == self.new and 'selfcheck.json' not in ' '.join(args))

    def test_a_step_that_never_started_the_new_backend_keeps_no_output_file(self):
        self.site.migration_breaks_after_writing = True
        self.site.backend_output[str(self.new)] = b'left from somewhere else\n'
        self.fail_at('u-migrate')
        self.assertFalse((Path(self.state['upgrade']['backupDir']) / 'backend-output.log').exists())

    def test_output_that_cannot_be_read_or_stored_does_not_stop_the_restore(self):
        start = lambda args, directory: 'up' in args and args[-1] == 'backend' and directory == self.new
        for broken in (lambda args, directory: 'logs' in args, lambda args, directory: args[:2] == ['fs', 'write'] and args[2].endswith('backend-output.log')):
            with self.subTest():
                self.site.backend_output[str(self.new)] = b'something\n'
                self.fail_at('u-start', lambda args, directory: start(args, directory) or broken(args, directory))

    def test_after_an_upgrade_that_was_restored_the_next_attempt_succeeds_and_keeps_both_backups(self):
        # Found on a real machine: the second attempt met the backup directory of the first and failed on it.
        self.site.migration_breaks_after_writing = True
        self.fail_at('u-migrate')
        self.site.migration_breaks_after_writing = False
        first = self.state['upgrade']['backupDir']
        plan = self.plan()
        self.assertNotEqual(plan['backupDir'], first)
        self.assertEqual(self.upgrader(plan).run(self.root_2), 0)
        self.assertEqual(self.state['current']['systemVersion'], '1.1.0')
        self.assertTrue((Path(first) / 'database.dump').exists() and (Path(plan['backupDir']) / 'database.dump').exists())

    def test_a_plan_made_before_another_attempt_ran_is_no_longer_the_plan(self):
        stale = self.plan()
        self.site.migration_breaks_after_writing = True
        self.fail_at('u-migrate')
        self.assertNotEqual(self.plan(), stale)

    def test_when_going_back_fails_too_the_site_is_left_as_it_is_and_the_backup_is_named(self):
        upgrader = self.upgrader()
        self.site.fail_when = lambda args, directory: ('up' in args and args[-1] == 'backend')
        self.assertEqual(upgrader.run(self.root_2), 14)
        self.site.fail_when = None
        self.assertEqual(self.state['upgrade']['status'], 'restore-failed')
        self.assertTrue(any('需人工處理' in e['message'] and str(self.base / 'backup') in e['message'] for e in self.events))
        self.assertEqual(tree(self.old), self.before['old'])
        self.assertNotIn('current', self.state)
        # And the next upgrade is refused until someone has looked.
        self.site.commands.clear()
        self.refused(10, self.plan, '需先人工處理')


    def test_a_backup_that_cannot_be_restored_does_not_cost_the_database_that_is_there(self):
        # Found on a real machine (2026-11-20): the database was dropped first, the backup turned out to be cut short,
        # and what was left had every table and part of the data. Now the data of the site is whatever the failed
        # upgrade left, complete, and nothing is dropped before a whole restore has worked.
        self.site.migration_breaks_after_writing = True
        self.site.backup_unreadable = True
        self.assertEqual(self.upgrader().run(self.root_2), 14)
        self.assertEqual(self.state['upgrade']['status'], 'restore-failed')
        self.assertEqual(self.site.database, {'versions': SCHEMA_2, 'rows': ['a record of the customer', 'written by the upgrade']})
        self.assertNotIn('backend', self.site.running, 'the service is not started on data nobody has looked at')


class CommandLineTests(UpgradeCase):
    def call(self, *arguments):
        output = io.StringIO()
        import contextlib
        with contextlib.redirect_stdout(output), patch.object(Upgrader, 'free_bytes', lambda self, path: 1 << 40):
            code = cli.main([*arguments, '--json', '--system-id', 'fixture', '--state-dir', str(self.state_dir),
                             '--lock-file', str(self.base / 'lock')], self.site, io.StringIO(''))
        return code, [json.loads(line) for line in output.getvalue().splitlines()]

    def source_arguments(self, source):
        return sum(([('--confirm-key-prefix' if k == 'prefix' else '--' + k), v] for k, v in source.items()), [])

    def setUp(self):
        super().setUp()
        self.installed_plan_file = self.base / 'installed-plan.json'
        write_json(self.installed_plan_file, self.installed_plan)
        self.plan_file = self.base / 'upgrade-plan.json'
        self.common = ['--license', str(self.license_2), '--plan', str(self.installed_plan_file), '--upgrade-plan', str(self.plan_file),
                       '--install-dir', str(self.new)]

    def test_a_plan_is_written_then_carried_out_only_with_its_hash(self):
        code, output = self.call('upgrade-plan', *self.source_arguments(self.source_2), *self.common)
        self.assertEqual(code, 0, output)
        plan = read_json(self.plan_file)
        self.assertEqual((plan['from']['systemVersion'], plan['to']['systemVersion'], plan['steps']), ('1.0.0', '1.1.0', STEPS))
        self.assertEqual(self.site.running, self.before['running'], 'planning changes nothing')
        self.assertFalse(self.new.exists())
        self.assertEqual(self.call('upgrade', *self.common)[0], 12, 'no hash, no upgrade')
        self.assertEqual(self.call('upgrade', *self.common, '--plan-sha256', '0' * 64)[0], 12)
        self.assertEqual(self.site.running, self.before['running'])
        code, output = self.call('upgrade', *self.common, '--plan-sha256', plan['planSha256'])
        self.assertEqual(code, 0, output)
        self.assertEqual(self.site.running['backend'], (str(self.new), self.image_2))
        self.assertEqual(read_json(self.state_dir / 'state.json')['current']['systemVersion'], '1.1.0')
        # The same confirmed plan cannot be carried out twice.
        self.assertEqual(self.call('upgrade', *self.common, '--plan-sha256', plan['planSha256'])[0], 12)

    def test_a_plan_made_before_the_package_was_replaced_is_not_carried_out(self):
        self.assertEqual(self.call('upgrade-plan', *self.source_arguments(self.source_2), *self.common)[0], 0)
        plan = read_json(self.plan_file)
        Path(self.source_2['signature']).write_bytes(b'{}')
        self.assertNotEqual(self.call('upgrade', *self.common, '--plan-sha256', plan['planSha256'])[0], 0)
        self.assertEqual(self.site.running, self.before['running'])
        self.assertFalse(self.new.exists())

    def test_a_system_that_was_not_installed_by_the_engine(self):
        (self.state_dir / 'state.json').unlink()
        code, output = self.call('upgrade-plan', *self.source_arguments(self.source_2), *self.common)
        self.assertEqual(code, 10)
        self.assertIn('找不到安裝狀態', output[-1]['message'])


class RepairedByHandTests(UpgradeCase):
    """After exit code 14 an engineer repairs the site; the engine has to be told, and has to check what it can (D215).

    Why it matters: without this the only way to upgrade again was to edit the state file by hand, and an engine that
    simply believed 'it is fixed' would plan the next upgrade on a site that runs the wrong version or half a schema.
    """
    call = CommandLineTests.call

    def setUp(self):
        super().setUp()
        self.installed_plan_file = self.base / 'installed-plan.json'
        write_json(self.installed_plan_file, self.installed_plan)
        self.site.migration_breaks_after_writing = True
        self.site.backup_unreadable = True
        self.assertEqual(self.upgrader().run(self.root_2), 14)
        self.site.migration_breaks_after_writing = self.site.backup_unreadable = False
        self.assertTrue(self.new.exists())

    def repair(self):
        """What the manual tells the engineer to do: the database from the backup, the entry declaration, the old version started."""
        self.site.database = copy.deepcopy(self.before['database'])
        self.site.volume['entry_points.json'] = self.site.volume[KEPT_ENTRY_POINTS]
        self.site.running = dict(self.before['running'])

    def resolve(self):
        code, output = self.call('upgrade-resolve', '--plan', str(self.installed_plan_file))
        self.state = read_json(self.state_dir / 'state.json')
        return code, output[-1]['message']

    def refused(self, part):
        code, message = self.resolve()
        self.assertEqual(code, 10, message)
        self.assertIn(part, message)
        self.assertEqual(self.state['upgrade']['status'], 'restore-failed')
        self.assertTrue(self.new.exists(), 'a refusal removes nothing')

    def test_a_repaired_site_can_be_upgraded_again(self):
        self.repair()
        code, message = self.resolve()
        self.assertEqual(code, 0, message)
        self.assertIn('資料是否完整由工程師確認', message)
        self.assertEqual(self.state['upgrade']['status'], 'restored-by-hand')
        self.assertFalse(self.new.exists(), 'what the failed attempt staged is removed, as a restore would have')
        self.assertEqual(self.site.database, self.before['database'])
        self.assertEqual(self.site.running, self.before['running'])
        self.assertEqual(tree(self.old), self.before['old'])
        self.assertEqual(self.upgrader().run(self.root_2), 0)
        self.assertEqual(self.state['current']['systemVersion'], '1.1.0')

    def test_saying_it_is_repaired_is_not_enough_while_the_service_is_down(self):
        self.refused('沒有以已安裝版本的映像執行')

    def test_a_site_that_runs_the_new_backend_is_not_repaired(self):
        self.repair()
        self.site.running['backend'] = (str(self.new), self.image_2)
        self.refused('backend')

    def test_a_database_left_at_the_schema_of_the_new_version_is_not_repaired(self):
        self.repair()
        self.site.database['versions'] = dict(SCHEMA_2)
        self.refused('結構版本')

    def test_an_entry_declaration_of_the_new_version_is_not_repaired(self):
        self.repair()
        self.site.volume['entry_points.json'] = 'entries of 1.1.0'
        self.refused('入口宣告')

    def test_a_system_that_does_not_answer_is_not_repaired(self):
        self.repair()
        self.site.fail_when = lambda args, directory: 'exec' in args and 'backend' in args
        self.refused('沒有以已安裝的版本正常執行')

    def test_there_is_nothing_to_resolve_after_an_upgrade_that_restored_itself(self):
        self.repair()
        self.assertEqual(self.resolve()[0], 0)
        code, message = self.resolve()
        self.assertEqual(code, 10)
        self.assertIn('沒有等待人工處理的升級', message)


class PrivilegedFileOperationTests(unittest.TestCase):
    """The two operations that let an upgrade move secrets and settings without ever reading them."""

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.base = Path(temporary.name).resolve()
        patcher = patch.object(os, 'chown', lambda *a, **k: None, create=True)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_clone_copies_each_file_with_its_bytes_and_mode_and_refuses_anything_else(self):
        source = self.base / 'secrets'
        source.mkdir(mode=0o700)
        (source / 'a').write_bytes(b'one\n')
        (source / 'b').write_bytes(b'')
        os.chmod(source / 'a', 0o400)
        fsops.execute({'action': 'clone', 'path': str(self.base / 'copy'), 'source': str(source)})
        self.assertEqual(tree(self.base / 'copy'), tree(source))
        with self.assertRaises(FileExistsError):
            fsops.execute({'action': 'clone', 'path': str(self.base / 'copy'), 'source': str(source)})
        (source / 'nested').mkdir()
        with self.assertRaises(ValueError):
            fsops.execute({'action': 'clone', 'path': str(self.base / 'copy2'), 'source': str(source)})
        self.assertFalse((self.base / 'copy2').exists())

    def test_env_sets_only_the_named_lines_and_keeps_every_other_byte(self):
        source = self.base / '.env'
        source.write_bytes(b"A='1'\nLICENSE_DIR='/old/license'\nB='x=y'\nMANIFEST_FILE='/old/m.json'\n")
        os.chmod(source, 0o600)
        fsops.execute({'action': 'env', 'path': str(self.base / 'new.env'), 'source': str(source),
                       'set': {'LICENSE_DIR': '/new/license', 'MANIFEST_FILE': '/new/m.json'}})
        self.assertEqual((self.base / 'new.env').read_bytes(), b"A='1'\nLICENSE_DIR='/new/license'\nB='x=y'\nMANIFEST_FILE='/new/m.json'\n")
        for bad in ({'MISSING': '/x'}, {'LICENSE_DIR': "/x' ; rm"}, {'LICENSE_DIR': '/x\ny'}, {'LICENSE_DIR': ''}):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                fsops.execute({'action': 'env', 'path': str(self.base / 'bad.env'), 'source': str(source), 'set': bad})
            self.assertFalse((self.base / 'bad.env').exists())


if __name__ == '__main__':
    unittest.main()
