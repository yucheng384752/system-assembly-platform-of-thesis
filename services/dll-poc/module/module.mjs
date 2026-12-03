// PoC-2 (D245): a Kit as a separately replaceable backend module, loaded at start from a signed module list.
// Isolated from the formal assembly: nothing under services/package imports this file. See docs/dll-adaptation.md section 3.
import { constants, createHash, sign as signBytes, createPrivateKey } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { files, prefixes, tenantFree, repository } from '../../preview/assemble.mjs';
import { systemSource } from '../../package/assemble-system.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
/** @param {Buffer | string} data */
const sha256 = data => createHash('sha256').update(data).digest('hex');
/** @param {unknown} value */
const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
/** @param {string} file */
const readJson = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^﻿/, ''));

/** The platform API a module is built against: the platform-core-kit of main at the time of the PoC (section 3.2). */
export const PLATFORM_API = Object.freeze({ major: 1, minor: 0 });

/** Files of a Kit that hook into the platform instead of adding to it. They stay in the base assembly and change only with a
 * full upgrade (D213), because a module may never replace a platform module (rule `shadow`, section 3.5). */
export const PLATFORM_HOOKS = new Map([
  // logs-ops-kit's monitoring replaces platform-core-kit's no-op (services/preview/assemble.mjs); log_client is used only by it.
  ['logs-ops-kit', ['app/core/monitoring.py', 'app/core/log_client.py']],
]);

let validators;
async function schemas() {
  if (!validators) {
    const ajv = new Ajv2020({ allErrors: true });
    validators = {
      module: ajv.compile(await readJson(path.join(here, '../schemas/kit-module.schema.json'))),
      lock: ajv.compile(await readJson(path.join(here, '../schemas/kit-module-lock.schema.json'))),
    };
  }
  return validators;
}

/**
 * One version of a Kit as a module: module.json plus src/app/... (the Python sources, converted exactly as the formal assembly
 * converts them). Throws naming every file that cannot be part of a module.
 * @param {string} kitDir a Kit directory (kits/<kit>)
 * @param {{kit: string, version: string, platformApi?: {major: number, minor: number}}} options
 * @returns {Promise<Map<string, Buffer>>} module-relative path -> bytes
 */
export async function buildModule(kitDir, { kit, version, platformApi = PLATFORM_API }) {
  const contract = await readJson(path.join(kitDir, 'kit.contract.json'));
  if (contract.kit !== kit) throw new Error(`Kit 契約的名稱（${contract.kit}）與要建立的模組（${kit}）不同`);
  const hooks = PLATFORM_HOOKS.get(kit) ?? [];
  const backend = path.join(kitDir, 'src/backend');
  /** @type {Map<string, Buffer>} */
  const out = new Map();
  const problems = [];
  const routers = [];
  const revisions = [];
  let branch = null;
  for (const name of await files(backend)) {
    if (!name.startsWith('app/') || hooks.includes(name) || name.endsWith('/__init__.py')) continue;
    if (!name.endsWith('.py')) { problems.push(`${name}：PoC 的模組只收 Python 來源`); continue; }
    if (name === 'app/main.py') { problems.push(`${name}：模組不可帶自己的程式進入點`); continue; }
    out.set(`src/${name}`, systemSource(name, await readFile(path.join(backend, name))));
    const route = /^app\/api\/(routes_[a-z0-9_]+)\.py$/.exec(name);
    if (route) {
      if (!prefixes.has(route[1])) problems.push(`${name}：路由缺少明確註冊規則（services/preview/assemble.mjs 的 prefixes）`);
      else routers.push({ module: `app.api.${route[1]}`, prefix: prefixes.get(route[1]) ?? '', tenantScoped: !tenantFree.has(route[1]) });
    }
    const migration = /^app\/schema_migrations\/([a-z0-9_]+)\/([0-9]{4})_[^/]+\.py$/.exec(name);
    if (migration) {
      if (branch && branch !== migration[1]) problems.push(`${name}：一個模組只能有一條結構版本分支`);
      branch = migration[1];
      revisions.push(`${migration[1]}_${migration[2]}`);
    }
  }
  if (!routers.length) problems.push(`${kit} 沒有任何路由，無法當作模組載入`);
  if (problems.length) throw new Error(`無法建立模組 ${kit}@${version}：${problems.join('；')}`);
  // Contracts carry no capability versions yet: every capability is major 1 until they do (section 3.3).
  // Contracts write a capability either as {capability} or as a bare name.
  const capability = (/** @type {'api' | 'db'} */ kind) => (/** @type {{capability: string} | string} */ c) =>
    ({ capability: typeof c === 'string' ? c : c.capability, kind, major: 1 });
  const document = {
    format: 'composer-kit-module', formatVersion: 1, kit, version, platformApi,
    routers: routers.sort((a, b) => a.module < b.module ? -1 : 1),
    entryPoints: contract.entryPoints ?? [],
    provides: [...(contract.provides?.api ?? []).map(capability('api')), ...(contract.provides?.db ?? []).map(capability('db'))],
    consumes: [...(contract.consumes?.api ?? []).map(capability('api')), ...(contract.consumes?.db ?? []).map(capability('db'))],
    schema: branch ? { branch, revisions: revisions.sort() } : null,
  };
  const { module: validate } = await schemas();
  if (!validate(document)) throw new Error(`module.json 不符合格式：${JSON.stringify(validate.errors)}`);
  out.set('module.json', json(document));
  return out;
}

/** Writes a built module to <modulesRoot>/<kit>/<version>/. An existing version is never overwritten: versions are immutable.
 * @param {string} modulesRoot @param {Map<string, Buffer>} module */
export async function writeModule(modulesRoot, module) {
  const { kit, version } = JSON.parse(String(module.get('module.json')));
  const target = path.join(modulesRoot, kit, version);
  try { await stat(target); throw new Error(`模組 ${kit}@${version} 已存在；同一版本不可覆寫，請用新的版本號`); }
  catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error; }
  for (const [name, data] of module) {
    await mkdir(path.dirname(path.join(target, name)), { recursive: true });
    await writeFile(path.join(target, name), data);
  }
  return target;
}

/**
 * The module list for the given versions, with the hash of every file as it is on disk now.
 * @param {string} modulesRoot @param {{systemId: string, sequence: number, modules: string[]}} options modules: "kit@version"
 */
export async function makeLock(modulesRoot, { systemId, sequence, modules }) {
  const entries = [];
  for (const item of modules) {
    const match = /^([a-z0-9-]+-kit)@(\d+\.\d+\.\d+)$/.exec(item);
    if (!match) throw new Error(`模組要寫成 <kit>@<版本>：${item}`);
    const root = path.join(modulesRoot, match[1], match[2]);
    const names = (await files(root)).filter(name => name === 'module.json' || name.startsWith('src/'));
    const listed = [];
    for (const name of names) listed.push({ path: name, sha256: sha256(await readFile(path.join(root, name))) });
    entries.push({ kit: match[1], version: match[2], files: listed });
  }
  const lock = { format: 'composer-kit-module-lock', formatVersion: 1, systemId, sequence, modules: entries };
  const { lock: validate } = await schemas();
  if (!validate(lock)) throw new Error(`模組清單不符合格式：${JSON.stringify(validate.errors)}`);
  return json(lock);
}

/** The project's root signature, RSA-PSS-SHA256 with a 32-byte salt (scripts/security/lib.mjs, license.py), over the exact
 * bytes, base64. The private key never enters the repository (thread rule).
 * @param {Buffer} bytes @param {string} privateKeyPem */
export function signLock(bytes, privateKeyPem) {
  return signBytes('sha256', bytes, { key: createPrivateKey(privateKeyPem), padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 })
    .toString('base64') + '\n';
}

/** Puts a signed list in place. The new one is written to temporary files first; only then is the current one copied to
 * modules.lock.prev.json (for rollback) and replaced by rename, so a backend never reads half a list and a write that fails
 * leaves the current list where it was (a missing list would start the system without its modules and without a refusal).
 * Installing the list that is already current keeps the previous one as it is: otherwise a second run of the same
 * installation would leave nothing older to go back to.
 * @param {string} modulesRoot @param {Buffer} bytes @param {string} signature */
export async function installLock(modulesRoot, bytes, signature) {
  const at = (/** @type {string} */ name) => path.join(modulesRoot, name);
  await writeFile(at('.modules.lock.sig.tmp'), signature);
  await writeFile(at('.modules.lock.json.tmp'), bytes);
  const installed = await readFile(at('modules.lock.json')).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
  if (!installed?.equals(bytes)) {
    for (const [current, previous] of [['modules.lock.json', 'modules.lock.prev.json'], ['modules.lock.sig', 'modules.lock.prev.sig']]) {
      try { await copyFile(at(current), at(previous)); }
      catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error; }
    }
  }
  await rename(at('.modules.lock.sig.tmp'), at('modules.lock.sig'));
  await rename(at('.modules.lock.json.tmp'), at('modules.lock.json'));
}

/** Rollback: the previous list becomes current again. The previous list is removed only after it is in place as the
 * current one, so a write that fails leaves both the current list and the way back. @param {string} modulesRoot */
export async function restorePreviousLock(modulesRoot) {
  const at = (/** @type {string} */ name) => path.join(modulesRoot, name);
  const bytes = await readFile(at('modules.lock.prev.json'));
  const signature = await readFile(at('modules.lock.prev.sig'), 'utf8');
  await writeFile(at('.modules.lock.sig.tmp'), signature);
  await writeFile(at('.modules.lock.json.tmp'), bytes);
  await rename(at('.modules.lock.sig.tmp'), at('modules.lock.sig'));
  await rename(at('.modules.lock.json.tmp'), at('modules.lock.json'));
  await rm(at('modules.lock.prev.json'));
  await rm(at('modules.lock.prev.sig'));
}

const USAGE = `用法：
  node services/dll-poc/module/module.mjs build --kit <kit> --version <x.y.z> --modules <目錄> [--kits <Kit 目錄>] [--platform-api <主.次>]
  node services/dll-poc/module/module.mjs lock --modules <目錄> --system <systemId> --sequence <n> --key <私鑰 PEM 檔> <kit@x.y.z> ...
  node services/dll-poc/module/module.mjs lock --modules <目錄> --system <systemId> --sequence <n> --out <檔案> <kit@x.y.z> ...
    （--out：只寫出未簽章的清單，不放進模組目錄；到持有私鑰的機器上簽並放入，例如 services/dll-poc/vm/dll.sh install-lock）
  node services/dll-poc/module/module.mjs restore --modules <目錄>`;

/** @param {string[]} argv */
function options(argv) {
  /** @type {Record<string, string>} */
  const named = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) { if (argv[i + 1] === undefined) throw new Error(USAGE); named[argv[i].slice(2)] = argv[++i]; }
    else rest.push(argv[i]);
  }
  return { named, rest };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, ...argv] = process.argv.slice(2);
    const { named, rest } = options(argv);
    if (command === 'build' && named.kit && named.version && named.modules) {
      const kits = named.kits ?? path.join(repository, 'kits');
      const api = named['platform-api'] ? /^(\d+)\.(\d+)$/.exec(named['platform-api']) : null;
      if (named['platform-api'] && !api) throw new Error('--platform-api 要寫成 <主版本>.<次版本>');
      const platformApi = api ? { major: Number(api[1]), minor: Number(api[2]) } : PLATFORM_API;
      console.log(await writeModule(named.modules, await buildModule(path.join(kits, named.kit), { kit: named.kit, version: named.version, platformApi })));
    } else if (command === 'lock' && named.modules && named.system && named.sequence && (named.key ? !named.out : named.out) && rest.length) {
      const bytes = await makeLock(named.modules, { systemId: named.system, sequence: Number(named.sequence), modules: rest });
      if (named.out) {
        await writeFile(named.out, bytes);
        console.log(`已寫出未簽章的模組清單（序號 ${named.sequence}）：${named.out}`);
      } else {
        await installLock(named.modules, bytes, signLock(bytes, await readFile(named.key, 'utf8')));
        console.log(`已寫入模組清單（序號 ${named.sequence}）：${rest.join('、')}`);
      }
    } else if (command === 'restore' && named.modules) {
      await restorePreviousLock(named.modules);
      console.log('已放回上一份模組清單');
    } else throw new Error(USAGE);
  } catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
}
