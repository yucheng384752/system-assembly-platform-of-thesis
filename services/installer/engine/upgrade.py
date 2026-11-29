"""Upgrade of an installed system to the next released package (D213). First stage: additions only, service stopped.

The installed system keeps its install id, so its Compose project, labels, network and volumes are the same before
and after. The new package goes to a directory of its own; the old directory is never changed, which is what makes
going back possible: restore the database backup, put the entry directory back, start from the old directory.

Nothing here reads a secret value. The secret files and the environment file are copied by the privileged file helper.
The output of a backend that did not start is passed on to a root-only file without being looked at or journalled.
"""
import json
import os
from pathlib import Path
import re
import time
from common import Failure, canonical, file_digest, plan_hash, run_init, seal
from install import BACKEND_UID, deployment_names
from license import checked_license
from detect import current_sources

STEPS = ['u-images-load', 'u-stage', 'u-precheck', 'u-stop', 'u-backup', 'u-permissions', 'u-migrate',
         'u-license', 'u-start', 'u-health']
SERVICES_UP = ['postgres', 'guard', 'backend', 'proxy']  # the order an installation starts them in
DUMP = '/tmp/composer-upgrade.dump'
SCRATCH = 'composer_upgrade_restore'  # the backup is restored into this database first
PSQL = 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres '
KEPT_ENTRY_POINTS = 'entry_points.json.before-upgrade'
OUTPUT_LINES = '60'  # of the new backend's output, kept when it does not start
INIT = ['--profile', 'init', 'run', '--rm', '-T', '--no-deps', '--pull', 'never', 'init', 'python', '-m', 'app.system_init']
UP = ['up', '-d', '--wait', '--wait-timeout', '180', '--no-build', '--pull', 'never']
HEALTH = ("import json, sys, time, urllib.request\n"
          "urllib.request.urlopen('http://proxy/healthz', timeout=10)\n"
          "for _ in range(30):\n"
          " status = json.load(urllib.request.urlopen('http://proxy/api/license/status', timeout=10))\n"
          " if status.get('valid') is True and status['hardware']['status'] == 'match':\n"
          "  sys.exit(0)\n"
          " time.sleep(2)\n"
          "sys.exit(1)")


def installed(state, plan):
    """What is installed now: the last successful upgrade, or else the first installation."""
    return state.get('current') or {'systemVersion': plan['package']['systemVersion'],
                                    'manifestSha256': plan['package']['manifestSha256'],
                                    'installDir': plan['target']['installDir'], 'images': plan['images']}


def networks_of(root):
    text = (Path(root) / 'deployment/docker-compose.yml').read_text(encoding='utf-8')
    match = re.search(r'^networks:\n(?:(?:[ #].*)?\n)*', text, re.M)
    return match.group(0) if match else ''


def make_upgrade_plan(verified, root, source, state, installed_plan, new_dir, license_info, backup_root):
    """Refuses, before anything is touched, every upgrade this stage cannot carry out or take back."""
    if state.get('format') != 'composer-install-state' or state.get('status') != 'ok':
        raise Failure(10, '沒有狀態為完成的安裝；升級只能用在已安裝且未還原的系統')
    if state.get('planSha256') != installed_plan.get('planSha256') or plan_hash(installed_plan) != state.get('planSha256'):
        raise Failure(12, '安裝計畫與安裝狀態不符')
    if state.get('upgrade', {}).get('status') not in (None, 'ok', 'restored', 'restored-by-hand'):
        raise Failure(10, '上一次升級沒有完成也沒有還原，需先人工處理')
    if not license_info:
        raise Failure(11, '需要新版的授權；每次升級都要重新簽發')
    manifest = verified['manifest']
    if manifest['systemId'] != installed_plan['package']['systemId']:
        raise Failure(12, '安裝包屬於另一個系統')
    origin = manifest.get('upgradeFrom')
    if not isinstance(origin, dict) or not isinstance(manifest.get('schemaVersions'), dict):
        raise Failure(11, '這個安裝包只能全新安裝，沒有記載可以從哪一版升級')
    now = installed(state, installed_plan)
    if origin.get('manifestSha256') != now['manifestSha256']:
        raise Failure(12, '這個安裝包只能從 %s 升級；已安裝的是 %s%s' % (
            origin.get('systemVersion'), now['systemVersion'],
            '（版本相同但不是同一份安裝包）' if origin.get('systemVersion') == now['systemVersion'] else ''))
    old, new = Path(now['installDir']), Path(new_dir)
    try:
        if file_digest(old / 'system-manifest.json') != now['manifestSha256']:
            raise Failure(12, '已安裝目錄的清單與安裝紀錄不符')
    except OSError:
        raise Failure(12, '找不到已安裝目錄的清單') from None
    if not new.is_absolute() or new == Path(new.anchor) or any(p.is_symlink() for p in (new, *new.parents)):
        raise Failure(10, '新版安裝目錄路徑不安全')
    if new.exists():
        raise Failure(10, '新版安裝目錄已存在')
    names = deployment_names(root)
    if names != installed_plan['names']:
        raise Failure(11, '新版的服務、網路或資料卷與已安裝的不同；這一階段的升級不支援')
    if networks_of(root) != networks_of(old):
        raise Failure(11, '新版的內部網路設定與已安裝的不同；請先依手冊更換網段，升級不代為處理')
    database = lambda images: next(image['id'] for image in images if 'postgres' in image['services'])
    if database(manifest['images']) != database(now['images']):
        raise Failure(11, '新版的資料庫映像與已安裝的不同；這一階段的升級不更換資料庫版本')
    return seal({'format': 'composer-upgrade-plan', 'version': 1, 'installId': state['installId'],
                 'installedPlanSha256': state['planSha256'],
                 'package': {'systemId': manifest['systemId'], 'archiveSha256': verified['archiveSha256'],
                             'keyFingerprint': verified['keyFingerprint']},
                 'from': {'systemVersion': now['systemVersion'], 'manifestSha256': now['manifestSha256'], 'installDir': str(old),
                          'schemaVersions': origin['schemaVersions']},
                 'to': {'systemVersion': manifest['systemVersion'], 'manifestSha256': verified['manifestSha256'],
                        'installDir': str(new), 'schemaVersions': manifest['schemaVersions']},
                 'source': source, 'license': license_info, 'trustDir': installed_plan['target']['trustDir'],
                 'names': names, 'images': manifest['images'],
                 # One directory per attempt: the backup of an attempt that was restored stays where it is.
                 'backupDir': str(Path(backup_root) / ('%s-to-%s-%d' % (now['systemVersion'], manifest['systemVersion'],
                                                                        state.get('upgradeAttempts', 0) + 1))),
                 'steps': STEPS,
                 'limits': ['升級期間停止服務', '只新增，不改名、不刪除、不改型別', '成功後不提供一鍵退回；舊安裝目錄與備份保留，由工程師確認後移除']})


class Upgrader:
    def __init__(self, runner, journal, plan, state, key_pem=None, license_path=None, sys_root='/sys'):
        self.runner, self.journal, self.plan, self.state = runner, journal, plan, state
        self.old, self.new = Path(plan['from']['installDir']), Path(plan['to']['installDir'])
        self.backup = Path(plan['backupDir'])
        self.project = plan['package']['systemId'] + '-' + plan['installId']
        self.key_pem, self.license_path, self.sys_root = key_pem, license_path, sys_root
        self.backend_image = next(image['id'] for image in plan['images'] if 'backend' in image['services'])

    def save(self):
        self.journal.save(self.state)

    def docker(self, args, **kwargs):
        return self.runner.run(['docker', *args], privileged=True, **kwargs)

    def compose(self, directory, args, **kwargs):
        return self.docker(['compose', '-p', self.project, '--project-directory', str(directory / 'deployment'),
                            '--env-file', str(directory / '.env'), '-f', str(directory / 'deployment/docker-compose.yml'),
                            '-f', str(directory / 'compose.override.yml'), *args], **kwargs)

    def database(self, directory, script, **kwargs):
        return self.compose(directory, ['exec', '-T', 'postgres', 'sh', '-c', script], **kwargs)

    def permissions(self, script, **kwargs):
        """Runs a shell line in the new backend image with the permissions volume at /target and no network."""
        return self.docker(['run', '--rm', '--network', 'none', '--volume', self.project + '_permissions:/target',
                            '--entrypoint', 'sh', self.backend_image, '-c', script], **kwargs)

    def free_bytes(self, path):
        info = os.statvfs(path)
        return info.f_bavail * info.f_frsize

    def note(self, step, key, value):
        self.state['upgrade']['steps'][step][key] = value
        self.save()  # intent is written before the side effect it describes

    def start(self, directory):
        for service in SERVICES_UP:
            # Compose keeps a running database container whose image did not change, and that container reads its
            # password file from the directory it was created from. It must belong to the directory that is in use,
            # or removing the other directory later breaks the database the next time its container is created.
            self.compose(directory, UP + (['--force-recreate'] if service == 'postgres' else []) + [service])

    def healthy(self, directory):
        self.compose(directory, ['exec', '-T', 'backend', 'python', '-c', HEALTH])

    def selfcheck_reason(self):
        try:
            result = self.compose(self.new, ['exec', '-T', 'backend', 'python', '-c',
                                             "import sys; sys.stdout.write(open('/system/data/selfcheck.json', encoding='utf-8').read())"], check=False)
            report = json.loads(result.stdout.decode('utf-8'))
            return '；'.join('%s：%s' % (item.get('kit') or '系統', item['reason'])
                            for item in report['findings'] if isinstance(item, dict) and isinstance(item.get('reason'), str))[:800] \
                if report.get('status') == 'failed' else ''
        except (Failure, ValueError, KeyError, TypeError, AttributeError, OSError):
            return ''

    def keep_backend_output(self):
        """The last lines the new backend printed, kept beside the database backup; the path, or None when there are none.

        The restore removes the new containers and their output with them, so this runs first. Container output can
        contain credentials: it goes to a file only root can read, never into the journal, and is not looked at here.
        Whatever goes wrong here must not stop the restore.
        """
        try:
            result = self.compose(self.new, ['logs', '--no-color', '--no-log-prefix', '--tail', OUTPUT_LINES, 'backend'], check=False)
            text = (result.stdout + result.stderr).decode('utf-8', 'replace')
            if result.returncode or not text.strip():
                return None
            path = self.backup / 'backend-output.log'
            self.runner.fs('write', path, text=text, mode=0o600)
            return path
        except Exception:
            return None

    def step(self, step, root):
        if step == 'u-images-load':
            listed = self.docker(['image', 'ls', '--all', '--no-trunc', '--quiet']).stdout.decode().splitlines()
            for image in self.plan['images']:
                if image['id'] in listed:
                    continue
                self.note(step, 'loaded', self.state['upgrade']['steps'][step].get('loaded', []) + [image['id']])
                self.docker(['load', '--input', str(Path(root) / image['archive'])])
                actual = self.docker(['image', 'inspect', '--format', '{{.Id}}', image['id']]).stdout.decode().strip()
                if actual != image['id']:
                    raise Failure(11, '載入後映像 ID 與 manifest 不符')
        elif step == 'u-stage':
            if self.new.exists():
                raise Failure(10, '新版安裝目錄已存在')
            try:
                document = json.loads((self.old / 'compose.override.yml').read_text(encoding='utf-8'))
                for image in self.plan['images']:
                    for name in image['services']:
                        document['services'][name]['image'] = image['id']
            except (OSError, ValueError, KeyError, TypeError):
                raise Failure(12, '已安裝目錄的覆寫檔無法讀取或格式不符') from None
            self.note(step, 'created', str(self.new))
            self.runner.fs('copy', self.new, source=str(root))
            self.runner.fs('write', self.new / 'compose.override.yml', text=canonical(document).decode() + '\n')
            # Secret files keep their owner and mode; the environment file keeps every setting but the two paths that
            # name this directory. Neither is read here.
            self.runner.fs('clone', self.new / 'secrets', source=str(self.old / 'secrets'))
            self.runner.fs('env', self.new / '.env', source=str(self.old / '.env'),
                           set={'LICENSE_DIR': str(self.new / 'license'), 'MANIFEST_FILE': str(self.new / 'system-manifest.json')})
        elif step == 'u-precheck':
            result = self.compose(self.new, INIT + ['versions'])
            try:
                found = json.loads(result.stdout.decode('utf-8').strip().splitlines()[-1])
                current, heads = found['current'], found['heads']
            except (ValueError, KeyError, IndexError, TypeError):
                raise Failure(13, '無法讀取資料庫目前的結構版本') from None
            if current != self.plan['from']['schemaVersions']:
                raise Failure(12, '資料庫的結構版本與升級起點不符（資料庫：%s）' % (json.dumps(current, sort_keys=True) if current else '未標記'))
            if heads != self.plan['to']['schemaVersions']:
                raise Failure(12, '新版映像內的結構版本與清單不符')
            try:
                size = int(self.database(self.old, 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select pg_database_size(current_database())"').stdout.decode().strip())
            except ValueError:
                raise Failure(13, '無法讀取資料庫大小') from None
            if self.free_bytes(self.backup.parent if self.backup.parent.exists() else self.journal.directory) < 2 * size + (64 << 20):
                raise Failure(10, '磁碟空間不足以備份資料庫')
            # Going back restores the backup beside the database that is there, so the data volume needs room for both.
            try:
                room = 1024 * int(self.database(self.old, 'df -Pk "$PGDATA" | tail -n 1').stdout.decode().split()[3])
            except (ValueError, IndexError):
                raise Failure(13, '無法讀取資料庫資料卷的可用空間') from None
            if room < size + (64 << 20):
                raise Failure(10, '資料庫資料卷的可用空間不足以在失敗時還原')
        elif step == 'u-stop':
            self.compose(self.old, ['rm', '--stop', '--force', 'proxy', 'backend'])
        elif step == 'u-backup':
            self.runner.fs('mkdir', self.backup, mode=0o700)
            self.database(self.old, 'umask 077; pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f ' + DUMP)
            container = self.compose(self.old, ['ps', '-q', 'postgres']).stdout.decode().strip()
            if not container or '\n' in container:
                raise Failure(13, '找不到資料庫容器')
            self.docker(['cp', container + ':' + DUMP, str(self.backup / 'database.dump')])
            self.database(self.old, 'rm -f ' + DUMP)
        elif step == 'u-permissions':
            self.permissions('cp -p /target/entry_points.json /target/%s && cp /system/permissions/entry_points.json /target/entry_points.json' % KEPT_ENTRY_POINTS)
            same = self.permissions('cmp -s /system/permissions/endpoint_permissions.json /target/endpoint_permissions.json', check=False)
            if same.returncode:
                self.journal.event(step, 'warn', '現場的 endpoint_permissions.json 與新版預設內容不同；已保留現場的版本，請工程師比對')
        elif step == 'u-migrate':
            run_init(lambda args, **kwargs: self.compose(self.new, args, **kwargs), INIT + ['upgrade'])
        elif step == 'u-license':
            try:
                raw, info = checked_license(self.runner, self.license_path,
                                            {'keyPem': self.key_pem, 'manifestSha256': self.plan['to']['manifestSha256']},
                                            current_sources(self.runner, self.sys_root))
                if info != self.plan['license']:
                    raise Failure(12, '授權與計畫不符')
            except (Failure, TypeError):
                raise Failure(12, '授權或硬體與已確認計畫不符') from None
            self.runner.fs('mkdir', self.new / 'license', mode=0o755, owner=[BACKEND_UID, BACKEND_UID])
            self.runner.fs('write', self.new / 'license/license.lic', text=raw.decode('utf-8'), mode=0o644, owner=[BACKEND_UID, BACKEND_UID])
        elif step == 'u-start':
            try:
                self.start(self.new)
            except Failure as failure:
                reason = self.selfcheck_reason()
                if reason:
                    raise Failure(13, '現場自檢未通過，新版不啟動：' + reason) from None
                raise failure
        elif step == 'u-health':
            self.healthy(self.new)
        else:
            raise Failure(10, '尚未提供此步驟')

    def restore(self, failed):
        """Back to the installed version. What was done is undone newest first; the old directory was never changed."""
        reached = STEPS.index(failed)
        at = lambda name: reached >= STEPS.index(name)
        if at('u-start'):
            self.compose(self.new, ['rm', '--stop', '--force', 'proxy', 'backend', 'guard'], check=False)
        if at('u-migrate'):
            self.compose(self.old, UP + ['--force-recreate', 'postgres'])
            container = self.compose(self.old, ['ps', '-q', 'postgres']).stdout.decode().strip()
            self.docker(['cp', str(self.backup / 'database.dump'), container + ':' + DUMP])
            # The backup is restored into a database of its own, and the database that is there is dropped only once
            # that worked to the end. A backup that cannot be read (seen on a real machine: a file cut short still
            # lists and creates every table) then costs nothing: the site keeps what it had and stops with code 14.
            self.database(self.old, 'set -e; test "$POSTGRES_DB" != ' + SCRATCH + '; ' + PSQL +
                          '-c "DROP DATABASE IF EXISTS ' + SCRATCH + ' WITH (FORCE)" -c "CREATE DATABASE ' + SCRATCH + ' OWNER \\"$POSTGRES_USER\\""; '
                          'pg_restore -U "$POSTGRES_USER" -d ' + SCRATCH + ' --exit-on-error ' + DUMP)
            self.database(self.old, 'set -e; ' + PSQL + '-c "DROP DATABASE \\"$POSTGRES_DB\\" WITH (FORCE)" '
                          '-c "ALTER DATABASE ' + SCRATCH + ' RENAME TO \\"$POSTGRES_DB\\""; rm -f ' + DUMP)
        if at('u-permissions'):
            self.permissions('test ! -e /target/%s || cp -p /target/%s /target/entry_points.json' % (KEPT_ENTRY_POINTS, KEPT_ENTRY_POINTS))
        if at('u-stop'):
            self.start(self.old)
            self.healthy(self.old)
        if at('u-stage') and self.state['upgrade']['steps'].get('u-stage', {}).get('created'):
            self.runner.fs('remove', self.new)
        for image in self.state['upgrade']['steps'].get('u-images-load', {}).get('loaded', []):
            self.docker(['image', 'rm', image], check=False)  # refused by Docker while a container uses it

    def resolve(self):
        """After exit code 14 and a repair by hand: lets upgrades be planned again once the site is on the installed version.

        Checked: every service runs from the installed image, the system passes the health check of an installation,
        the database is at the schema versions of the installed image, the entry declaration is the one from before
        the attempt. Not checked, because it cannot be: that the data is complete. That is the engineer's to confirm.
        """
        record = self.state.get('upgrade', {})
        if record.get('status') != 'restore-failed':
            raise Failure(10, '沒有等待人工處理的升級')
        try:
            for image in self.plan['images']:
                for service in set(image['services']) & set(SERVICES_UP):
                    container = self.compose(self.old, ['ps', '-q', service]).stdout.decode().strip()
                    if not container or '\n' in container or self.docker(
                            ['inspect', '--format', '{{.Image}}', container]).stdout.decode().strip() != image['id']:
                        raise Failure(10, '服務 %s 沒有以已安裝版本的映像執行' % service)
            self.healthy(self.old)
            found = json.loads(self.compose(self.old, INIT + ['versions']).stdout.decode('utf-8').strip().splitlines()[-1])
            if not found['current'] or found['current'] != found['heads']:
                raise Failure(10, '資料庫的結構版本不是已安裝版本的（資料庫：%s）' % json.dumps(found['current'], sort_keys=True))
            if 'u-permissions' in record['steps'] and self.permissions(
                    'test ! -e /target/%s || cmp -s /target/%s /target/entry_points.json' % (KEPT_ENTRY_POINTS, KEPT_ENTRY_POINTS), check=False).returncode:
                raise Failure(10, '入口宣告不是升級前的內容；請把權限資料卷內的 %s 複製回 entry_points.json' % KEPT_ENTRY_POINTS)
        except Failure as failure:
            if failure.code == 10:
                raise
            raise Failure(10, '系統沒有以已安裝的版本正常執行；請先依手冊處理完成') from None
        except (ValueError, KeyError, IndexError, TypeError):
            raise Failure(10, '無法讀取資料庫目前的結構版本') from None
        # What a restore removes last: the directory this attempt made and the images it loaded.
        created = record['steps'].get('u-stage', {}).get('created')
        if created and Path(created) != self.old and Path(created).exists():
            self.runner.fs('remove', created)
        for image in record['steps'].get('u-images-load', {}).get('loaded', []):
            self.docker(['image', 'rm', image], check=False)
        record.update(status='restored-by-hand', resolvedAt=time.time())
        self.save()
        self.journal.event('u-resolve', 'ok', '已確認系統以 ' + record['from'] + ' 正常執行；可以再次產生升級計畫。資料是否完整由工程師確認，備份保留在 ' + record['backupDir'])
        return 0

    def run(self, root):
        record = {'status': 'running', 'from': self.plan['from']['systemVersion'], 'to': self.plan['to']['systemVersion'],
                  'planSha256': self.plan['planSha256'], 'backupDir': str(self.backup), 'steps': {}}
        self.state['upgrade'] = record
        self.state['upgradeAttempts'] = self.state.get('upgradeAttempts', 0) + 1
        self.save()
        for step in STEPS:
            record['steps'][step] = {'status': 'started', 'startedAt': time.time()}
            self.save()
            self.journal.event(step, 'started', step, True)
            try:
                self.step(step, root)
            except Exception as error:
                record['steps'][step].update(status='failed', endedAt=time.time())
                self.save()
                message = str(error) if isinstance(error, Failure) else '執行或狀態寫入失敗'
                kept = self.keep_backend_output() if step in ('u-start', 'u-health') else None
                if kept:
                    message += '；新版後端最後的輸出已存到 ' + str(kept) + '（只有 root 可讀，可能含秘密值，不要外傳）'
                self.journal.event(step, 'failed', message + '；正在還原到升級前的版本', True)
                try:
                    self.restore(step)
                except Exception:
                    record['status'] = 'restore-failed'
                    self.save()
                    self.journal.event(step, 'failed', '還原失敗，需人工處理；資料庫備份在 ' + str(self.backup) + '，舊安裝目錄未變更')
                    return 14
                record['status'] = 'restored'
                self.save()
                self.journal.event(step, 'rolled-back', '已還原到 ' + self.plan['from']['systemVersion'] + '；資料庫備份保留在 ' + str(self.backup))
                return 12 if isinstance(error, Failure) and error.code == 12 else 13
            record['steps'][step].update(status='ok', endedAt=time.time())
            self.save()
            self.journal.event(step, 'ok', '步驟完成', True)
        record['status'] = 'ok'
        self.state['current'] = {'systemVersion': self.plan['to']['systemVersion'], 'manifestSha256': self.plan['to']['manifestSha256'],
                                 'installDir': str(self.new), 'images': self.plan['images']}
        self.state.setdefault('upgrades', []).append({'from': self.plan['from']['systemVersion'], 'to': self.plan['to']['systemVersion'],
                                                      'at': time.time(), 'previousInstallDir': str(self.old), 'backupDir': str(self.backup)})
        self.save()
        self.journal.event('u-health', 'ok', '已升級到 ' + self.plan['to']['systemVersion'] + '；舊安裝目錄與備份保留，確認後由工程師移除')
        return 0
