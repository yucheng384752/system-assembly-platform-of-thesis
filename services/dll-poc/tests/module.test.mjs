// PoC-2 (D245): what the module builder and the signed list must guarantee before a backend ever reads them.
import assert from 'node:assert/strict';
import { constants, generateKeyPairSync, verify } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PLATFORM_HOOKS, buildModule, installLock, makeLock, restorePreviousLock, signLock, writeModule } from '../module/module.mjs';
import { ANCHOR, withLoader } from '../module/assemble-modular.mjs';

/** The root key's padding (scripts/security/lib.mjs). */
const PSS = { padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 };
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const kit = path.join(repository, 'kits/logs-ops-kit');

test('a module carries the routers of the Kit but never the files that replace platform code', async () => {
  const module = await buildModule(kit, { kit: 'logs-ops-kit', version: '1.0.0' });
  // monitoring.py replaces platform-core-kit's no-op: a module that carried it would swap platform code (rule shadow).
  for (const hook of /** @type {string[]} */ (PLATFORM_HOOKS.get('logs-ops-kit'))) assert.equal(module.has(`src/${hook}`), false, hook);
  assert.deepEqual([...module.keys()].sort(), ['module.json', 'src/app/api/routes_log_files.py', 'src/app/api/routes_logs.py']);
  const contract = JSON.parse(String(module.get('module.json')));
  assert.deepEqual(contract.routers.map((/** @type {{module: string}} */ r) => r.module), ['app.api.routes_log_files', 'app.api.routes_logs']);
  assert.ok(contract.routers.every((/** @type {{prefix: string, tenantScoped: boolean}} */ r) => r.prefix === '/api/logs' && r.tenantScoped));
  assert.equal(contract.schema, null);
  assert.deepEqual(contract.platformApi, { major: 1, minor: 0 });
});

test('module sources get the same conversion as the formal assembly, so a module never ships the unfixed baseline', async () => {
  const module = await buildModule(kit, { kit: 'logs-ops-kit', version: '1.0.0' });
  // T10 (D107): the formal assembly turns the timestamp parameters into datetimes; a module built from raw sources would not.
  assert.match(String(module.get('src/app/api/routes_logs.py')), /params\["since"\] = datetime\.fromisoformat/);
});

test('a version once written cannot be overwritten: the signed list must keep meaning the same bytes', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'dll-module-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const module = await buildModule(kit, { kit: 'logs-ops-kit', version: '1.0.0' });
  await writeModule(root, module);
  await assert.rejects(writeModule(root, module), /已存在/);
});

test('the list is signed as exact bytes and a swap keeps the previous list for rollback', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'dll-lock-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  // Test key made here, never stored in the repository (thread rule).
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = /** @type {string} */ (privateKey.export({ type: 'pkcs8', format: 'pem' }));
  await writeModule(root, await buildModule(kit, { kit: 'logs-ops-kit', version: '1.0.0' }));
  await writeModule(root, await buildModule(kit, { kit: 'logs-ops-kit', version: '1.1.0' }));
  const first = await makeLock(root, { systemId: 'demo', sequence: 1, modules: ['logs-ops-kit@1.0.0'] });
  const signature = signLock(first, pem);
  assert.ok(verify('sha256', first, { key: publicKey, ...PSS }, Buffer.from(signature.trim(), 'base64')));
  assert.equal(verify('sha256', Buffer.concat([first, Buffer.from(' ')]), { key: publicKey, ...PSS }, Buffer.from(signature.trim(), 'base64')), false);
  await installLock(root, first, signature);
  const second = await makeLock(root, { systemId: 'demo', sequence: 2, modules: ['logs-ops-kit@1.1.0'] });
  await installLock(root, second, signLock(second, pem));
  assert.deepEqual(await readFile(path.join(root, 'modules.lock.prev.json')), first);
  await restorePreviousLock(root);
  assert.deepEqual(await readFile(path.join(root, 'modules.lock.json')), first);
  assert.equal(await readFile(path.join(root, 'modules.lock.sig'), 'utf8'), signature);
});

test('the list records every file of a module, so a file added after signing is detectable', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'dll-files-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeModule(root, await buildModule(kit, { kit: 'logs-ops-kit', version: '1.0.0' }));
  const lock = JSON.parse(String(await makeLock(root, { systemId: 'demo', sequence: 1, modules: ['logs-ops-kit@1.0.0'] })));
  assert.deepEqual(lock.modules[0].files.map((/** @type {{path: string}} */ f) => f.path), ['module.json', 'src/app/api/routes_log_files.py', 'src/app/api/routes_logs.py']);
  await assert.rejects(makeLock(root, { systemId: 'demo', sequence: 1, modules: ['logs-ops-kit'] }), /<kit>@<版本>/);
});

test('the PoC assembly only inserts the loader at the one anchor of the formal main.py, and stops if the template moved', async () => {
  const template = await readFile(path.join(repository, 'services/package/templates/main.py'), 'utf8');
  assert.equal(template.split(ANCHOR).length, 2);
  const patched = withLoader(template);
  assert.ok(patched.indexOf('module_loader.load_from_environment') < patched.indexOf('selfcheck.gate(SELFCHECK)'));
  assert.throws(() => withLoader(template.replace(ANCHOR, '# moved')), /插入點/);
});

test('the formal assembly does not know about modules: nothing under services/package imports the PoC', async () => {
  for (const name of ['assemble-system.mjs', 'deployment.mjs', 'templates/main.py']) {
    assert.doesNotMatch(await readFile(path.join(repository, 'services/package', name), 'utf8'), /dll-poc|module_loader/, name);
  }
});

test('a new list that cannot be written leaves the current list in place', async t => {
  // Without a list the backend starts with the base system only and reports no refusal, so a failed swap must not remove it.
  const root = await mkdtemp(path.join(tmpdir(), 'dll-lock-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const first = Buffer.from('{"sequence":1}');
  await installLock(root, first, 'first-signature');
  await mkdir(path.join(root, '.modules.lock.json.tmp'));   // the write of the new list fails here
  await assert.rejects(installLock(root, Buffer.from('{"sequence":2}'), 'second-signature'));
  assert.deepEqual(await readFile(path.join(root, 'modules.lock.json')), first);
  assert.equal(await readFile(path.join(root, 'modules.lock.sig'), 'utf8'), 'first-signature');
});

test('installing the list that is already current keeps the previous list, so a repeated installation can still be rolled back', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'dll-lock-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const first = Buffer.from('{"sequence":1}'), second = Buffer.from('{"sequence":2}');
  await installLock(root, first, 'first-signature');
  await installLock(root, second, 'second-signature');
  await installLock(root, second, 'second-signature-again');   // the same installation run a second time
  assert.deepEqual(await readFile(path.join(root, 'modules.lock.prev.json')), first);
  assert.equal(await readFile(path.join(root, 'modules.lock.prev.sig'), 'utf8'), 'first-signature');
  await restorePreviousLock(root);
  assert.deepEqual(await readFile(path.join(root, 'modules.lock.json')), first);
});

test('a rollback that cannot be written leaves the current list and the previous list in place', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'dll-lock-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const first = Buffer.from('{"sequence":1}'), second = Buffer.from('{"sequence":2}');
  await installLock(root, first, 'first-signature');
  await installLock(root, second, 'second-signature');
  await mkdir(path.join(root, '.modules.lock.json.tmp'));   // the write of the list being restored fails here
  await assert.rejects(restorePreviousLock(root));
  assert.deepEqual(await readFile(path.join(root, 'modules.lock.json')), second);
  await rm(path.join(root, '.modules.lock.json.tmp'), { recursive: true });
  await restorePreviousLock(root);                          // the way back is still there
  assert.deepEqual(await readFile(path.join(root, 'modules.lock.json')), first);
  assert.equal(await readFile(path.join(root, 'modules.lock.sig'), 'utf8'), 'first-signature');
});
