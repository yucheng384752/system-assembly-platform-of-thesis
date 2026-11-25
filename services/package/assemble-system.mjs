import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { adapt, inventory, policyData, pythonCheck, directory as preview, repository } from '../preview/assemble.mjs';
import { deploymentArtifacts, entryDirectory } from './deployment.mjs';
import { frontendTree } from './frontend.mjs';
import { bundleEvaluator } from '../evaluator/build.mjs';
import { formEntries } from './forms.mjs';

/** @typedef {(command: string, args: string[], options: import('node:child_process').SpawnSyncOptionsWithStringEncoding) =>
 * {status?: number | null, stdout?: string | Buffer | null, stderr?: string | Buffer | null, error?: Error}} Run */

/** @param {unknown} value */
const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
/** @param {string} name */
const readJson = async name => JSON.parse((await readFile(name, 'utf8')).replace(/^\uFEFF/, ''));
/** @param {Buffer | string} data */
const sha256 = data => createHash('sha256').update(data).digest('hex');
/** @param {string} a @param {string} b */
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const excluded = [
  { kit: 'station-admin-kit', reason: 'T2：缺少 routes_stations.py，無可啟動來源' },
  { kit: 'tenant-auth-kit', reason: 'D03：已廢除' },
];
export const systemExcluded = new Map(excluded.map(({ kit, reason }) => [kit, reason]));

// These are only the additions made by adapt(); baseline authorization stays intact.
/** @param {string} name @param {Buffer} source */
export function systemSource(name, source) {
  let original = source.toString('utf8').replaceAll('\r\n', '\n');
  if (name === 'app/core/config.py') {
    // The deployed copy requires these fields; never ship baseline example credentials.
    for (const field of ['database_url', 'secret_key']) {
      const pattern = new RegExp(`(${field}: str = Field\\(\\n)        default="[^"\\n]+",\\n`, 'g');
      if ([...original.matchAll(pattern)].length !== 1) throw new Error(`設定來源已變更：${field}`);
      original = original.replace(pattern, '$1');
    }
  }
  if (/preview_gate|require_access/.test(original)) throw new Error(`來源含預覽閘門，停止：${name}`);
  return Buffer.from(adapt(name, original)
    .replace(/^\s*require_access\([^\n]*\)\n/gm, '')
    .replace('\nfrom app.preview_gate import require_access\n', ''));
}

/** @param {Map<string, Buffer>} tree */
export function scanExclusions(tree) {
  for (const [name, data] of tree) {
    if (/COMPOSER_PREVIEW|preview-local-only|preview_seed|preview_gate|preview_registry|preview_support|preview_policy|\/_preview\/|preview_fake/i.test(name + '\n' + data.toString('utf8'))) {
      throw new Error(`系統包含預覽項目：${name}`);
    }
    const text = data.toString('utf8');
    // Unquoted Python names are variables, not credential literals; env/YAML values are strings.
    // type="password" is an HTML input kind, not a credential literal.
    if (/(?:default\s*=|(?<!\btype)[=:])\s*["'](?:change-me|password|secret)["']|:\/\/[^\s:]+:(?:password|secret|app_secure_password)@/i.test(text) ||
        (!name.endsWith('.py') && /[=:][ \t]*(?:change-me|password|secret)[ \t]*(?:\r?\n|$)/i.test(text))) {
      throw new Error(`系統包含預設秘密：${name}`);
    }
  }
}

/** The backend part of a package: Kit sources merged into one app package, models registered, packages completed.
 * Shared with services/package/kit-check.mjs so the repository check builds exactly what the assembler builds (D217).
 * @param {Map<string, {kit: string, data: Buffer}>} sources
 * @returns {Map<string, {data: Buffer, role: string, kit?: string}>} keyed by package path (backend/...) */
export function backendTree(sources) {
  /** @type {Map<string, {data: Buffer, role: string, kit?: string}>} */
  const tree = new Map();
  for (const [name, source] of sources) {
    if (name === 'app/models/__init__.py') continue;
    if (name === 'app/main.py') throw new Error('Kit 自帶入口需要另行審核，停止');
    // Which Kit supplied a backend file, so the on-site self-check can name the Kit when something is wrong (D182).
    tree.set(`backend/${name}`, { data: name.endsWith('.py') ? systemSource(name, source.data) : source.data, role: 'backend-source', kit: source.kit });
  }
  const models = [...tree.keys()].filter(n => n.startsWith('backend/app/models/') && n.endsWith('.py') && !n.endsWith('__init__.py')).sort(compare);
  tree.set('backend/app/models/__init__.py', { data: Buffer.from(models.map(n => `import ${n.slice('backend/'.length, -3).replaceAll('/', '.')}`).join('\n') + '\n'), role: 'model-registration' });
  for (const name of [...tree.keys()]) {
    let parent = path.posix.dirname(name);
    while (parent !== 'backend' && parent !== '.') {
      if (!tree.has(`${parent}/__init__.py`)) tree.set(`${parent}/__init__.py`, { data: Buffer.from(''), role: 'python-package' });
      parent = path.posix.dirname(parent);
    }
  }
  return tree;
}

/** @param {string} name a source path such as app/api/routes_x.py */
const moduleOf = name => name.replace(/\.py$/, '').replace(/\/__init__$/, '').replaceAll('/', '.');

/** @typedef {{from: string, provider?: string, what: string, at: string}} MissingKit */

/** Reads a check_tree failure as Kits: which Kit uses the missing module or table and which Kit provides it (D217).
 * @param {string} message @param {Map<string, {kit: string, data: Buffer}>} sources every Kit's sources, not only the selected ones
 * @returns {MissingKit[]} */
export function missingKits(message, sources) {
  /** @type {Map<string, string>} */
  const modules = new Map();
  /** @type {Map<string, string>} */
  const tables = new Map();
  for (const [name, source] of sources) {
    if (!name.endsWith('.py')) continue;
    modules.set(moduleOf(name), source.kit);
    for (const match of source.data.toString('utf8').matchAll(/(?:__tablename__\s*=\s*|\bTable\(\s*)["']([^"']+)["']/g)) tables.set(match[1], source.kit);
  }
  /** @param {string} module */
  const ownerOf = module => { let m = module; while (m && !modules.has(m)) m = m.includes('.') ? m.slice(0, m.lastIndexOf('.')) : ''; return m ? modules.get(m) : undefined; };
  /** @type {MissingKit[]} */
  const found = [];
  for (const line of message.split(/\r?\n/)) {
    const match = /(app[\w.]*):(\d+): (?:missing (app[\w.]*)|foreign key to missing table (\S+))\s*$/.exec(line);
    if (!match) continue;
    const [, user, lineNo, module, table] = match;
    const provider = module ? ownerOf(module) : tables.get(table);
    found.push({ from: ownerOf(user) ?? '未知的 Kit', ...(provider ? { provider } : {}), what: module ? `程式 ${module}` : `資料表 ${table}`, at: `${user} 第 ${lineNo} 行` });
  }
  return found;
}

/** The assembler's message: the person building a package needs to know which Kit to add to the Recipe.
 * @param {string} message @param {Map<string, {kit: string, data: Buffer}>} sources */
export function explainTreeFailure(message, sources) {
  const notes = [...new Set(missingKits(message, sources).map(m => m.provider
    ? `${m.from} 用到 ${m.provider} 的${m.what}（${m.at}），請在 Recipe 一併選入 ${m.provider}`
    : `${m.from} 用到的${m.what}沒有任何 Kit 提供（${m.at}）`))];
  return notes.length ? `${message}\n缺少的 Kit：\n${notes.map(n => `- ${n}`).join('\n')}` : message;
}

/** Assemble deployment artifacts without executing installation or network calls.
 * run is the same synchronous process boundary used by preview tests.
 * @param {string} output
 * @param {{recipe?: string, kits?: string, run?: Run, forms?: string}} [options] forms: a Composer form bundle, carried into the package as forms/<hash>.json
 */
export async function assembleSystem(output, { recipe: recipeFile, kits = path.join(repository, 'kits'), run = spawnSync, forms: formsFile } = {}) {
  if (!recipeFile) throw new Error('必須提供 Recipe 檔案');
  const recipe = await readJson(recipeFile);
  const all = await inventory(kits, null, systemExcluded);
  const catalog = /** @type {{kits: Record<string, {dependencies: string[]}>}} */ (await policyData(all, kits));
  const schema = await readJson(path.join(repository, 'schemas/recipe.schema.json'));
  // Reuse offline validation, never copy its runtime gate into the package.
  pythonCheck([path.join(preview, 'app/preview_gate.py')], JSON.stringify({ recipe, catalog, schema }), /** @type {typeof spawnSync} */ (run));
  if (!Array.isArray(recipe.enabledKits) || !recipe.enabledKits.length ||
      new Set(recipe.enabledKits).size !== recipe.enabledKits.length) throw new Error('enabledKits 必須是非空且不重複的陣列');
  if (!recipe.enabledKits.includes('entry-permission-kit')) throw new Error('必須選入 entry-permission-kit；機器 API key 替代認證尚未提供');
  for (const kit of recipe.enabledKits) {
    if (!all.included.includes(kit)) throw new Error(`Kit 無正式來源或已排除：${kit}`);
    for (const dep of catalog.kits[kit].dependencies) {
      if (all.included.includes(dep) && !recipe.enabledKits.includes(dep)) throw new Error(`${kit} 缺少依賴 ${dep}`);
    }
  }
  const plan = await inventory(kits, recipe.enabledKits, systemExcluded);
  const suite = await readJson(path.join(kits, 'form-analysis.kit-manifest.json'));
  const overlay = await readJson(path.join(repository, 'config/kits/overlay.json'));
  /** @type {Map<string, Buffer>} */
  const tree = new Map();
  /** @type {Map<string, string>} */
  const roles = new Map();
  /** @param {string} name @param {Buffer} data @param {string} role */
  const put = (name, data, role) => { tree.set(name, data); roles.set(name, role); };
  /** @type {Map<string, string>} */
  const owners = new Map();
  for (const [name, item] of backendTree(plan.sources)) {
    put(name, item.data, item.role);
    if (item.kit) owners.set(name, item.kit);
  }
  const versions = [];
  const missingWorkflows = [];
  for (const kit of plan.included) {
    const definition = suite.kits.find(/** @param {{id: string, version?: string}} k */ k => k.id === kit);
    const version = definition?.version ?? overlay.version;
    if (!version) throw new Error(`Kit 缺少版本：${kit}`);
    const sourceFiles = [...plan.sources].filter(([, item]) => item.kit === kit)
      .sort(([a], [b]) => compare(a, b)).map(([name, item]) => ({ path: name, sha256: sha256(item.data) }));
    versions.push({ kit, version, versionSource: definition?.version ? 'kit-manifest' : 'config/kits/overlay.json', sourceSha256: sha256(json(sourceFiles)) });
    for (const name of ['kit.contract.json', 'manifest.json']) put(`kits/${kit}/${name}`, await readFile(path.join(kits, kit, name)), 'kit-metadata');
    try { put(`aov/${kit}/workflow.aov.json`, await readFile(path.join(kits, kit, 'workflow.aov.json')), 'kit-workflow'); }
    catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error;
      missingWorkflows.push(`Kit workflow: ${kit}/workflow.aov.json (source not provided)`);
    }
  }
  if (plan.included.includes('factory-core-kit')) put('evaluator/evaluator.cjs', await bundleEvaluator(), 'evaluator-bundle');
  if (formsFile) {
    // Only a factory loads forms; shipping them without one would be files nothing reads.
    if (!plan.included.includes('factory-core-kit')) throw new Error('表單隨系統包帶出需要選用 factory-core-kit');
    for (const [name, data] of await formEntries(formsFile)) put(name, data, 'form-definition');
  }
  put('config/system.recipe.json', json(recipe), 'recipe');
  put('permissions/endpoint_permissions.json', await readFile(path.join(kits, 'platform-core-kit/src/backend/app/config/endpoint_permissions.json')), 'permission-declarations');
  put('permissions/entry_points.json', json(await entryDirectory(kits, plan.included)), 'permission-directory');
  for (const [name, data] of await deploymentArtifacts(kits, plan.included, [...plan.sources.keys()], { forms: Boolean(formsFile) })) {
    put(name, Buffer.from(data), name.startsWith('deployment/') ? 'deployment' : 'backend-entry');
  }
  // The manual ships inside the package so the engineer has it offline; CRLF checkouts must not change its bytes.
  put('docs/installation-operations-manual.md', Buffer.from((await readFile(path.join(repository, 'docs/installation-operations-manual.md'), 'utf8')).replaceAll('\r\n', '\n')
    .replace(/<!-- MOD_RUNTIME -->\n([\s\S]*?)<!-- END_MOD_RUNTIME -->\n/g, plan.included.includes('mod-subscription-kit') ? '$1' : '')), 'operations-manual');
  for (const [name, data] of await frontendTree(kits, plan.included, recipe.frontendNavigation ?? [])) put(name, data, 'frontend-source');
  // Schema versions (D213): the newest revision each selected Kit carries. An installation is stamped at these; an
  // upgrade runs up to them. Only additions are allowed in this stage, which the backend checks before running any.
  /** @type {Record<string, string>} */
  const schemaVersions = {};
  for (const name of [...tree.keys()].sort(compare)) {
    const match = /^backend\/app\/schema_migrations\/([a-z0-9_]+)\/([0-9]{4})_[^/]+\.py$/.exec(name);
    if (!match) continue;
    const kit = owners.get(name);
    if (!kit || kit.replaceAll('-', '_') !== match[1]) throw new Error(`結構版本檔不屬於它所在目錄的 Kit：${name}`);
    schemaVersions[kit] = `${match[1]}_${match[2]}`;
  }
  put('database/migrations/plan.json', json({ status: 'provided', mechanism: 'alembic', scope: 'additions-only', schemaVersions }), 'migration-plan');
  const manifest = {
    format: 'composer-system-assembly', schemaVersion: '1.0.0', installable: false,
    recipeVersion: recipe.recipeVersion, kitManifestVersion: suite.manifestVersion,
    systemId: recipe.name, kits: versions, schemaVersions,
    notIncluded: excluded,
    notSelected: all.included.filter(kit => !plan.included.includes(kit)),
    notProvided: ['frontend bundle (built at release by bundle-frontend.mjs)', 'TLS', 'machine API key authentication',
      'hash-locked dependency file（建議 --require-hashes）', 'upgrade migrations that rename, drop or retype',
      'authentication and authorization verification (WP3/WP5)',
      'manuals and merged delivery (WP4)', 'installation and field verification (WP5)', ...missingWorkflows],
    overrides: plan.overrides,
    files: /** @type {{path: string, sha256: string, bytes: number, role: string | undefined, kit?: string}[]} */ ([]),
  };
  scanExclusions(tree);
  // Reserve only a new directory; a failed checker leaves no apparently valid package.
  await mkdir(output, { recursive: false });
  try {
    for (const [name, data] of tree) {
      await mkdir(path.dirname(path.join(output, name)), { recursive: true });
      await writeFile(path.join(output, name), data);
    }
    let result;
    try { result = pythonCheck([path.join(preview, 'check_tree.py'), path.join(output, 'backend')], undefined, /** @type {typeof spawnSync} */ (run)); }
    catch (error) { throw new Error(explainTreeFailure(error instanceof Error ? error.message : String(error), all.sources)); }
    const optional = result.split(/\r?\n/).find(line => line.startsWith('OPTIONAL_IMPORTS: '));
    const optionalImports = optional ? JSON.parse(optional.slice('OPTIONAL_IMPORTS: '.length)) : [];
    // Store module-relative diagnostics only; checker stdout contains no build paths or timestamps.
    put('validation/report.json', json({ recipeValidation: 'accepted-by-run-interface',
      backendClosure: 'accepted-by-run-interface', optionalImports,
      warnings: Object.keys(JSON.parse(/** @type {Buffer} */ (tree.get('permissions/endpoint_permissions.json')).toString('utf8'))).length
        ? ['舊端點權限層會與入口層取交集'] : [],
      exclusionScan: 'passed', runtime: 'not-run', fieldVerification: 'not-run' }), 'validation-report');
    await mkdir(path.join(output, 'validation'));
    await writeFile(path.join(output, 'validation/report.json'), /** @type {Buffer} */ (tree.get('validation/report.json')));
    manifest.files = [...tree].sort(([a], [b]) => compare(a, b)).map(([name, data]) => ({
      path: name, sha256: sha256(data), bytes: data.length, role: roles.get(name), ...(owners.has(name) ? { kit: owners.get(name) } : {}),
    }));
    // Manifest cannot hash itself; its bytes are covered by the later signed delivery envelope.
    scanExclusions(new Map([...tree, ['system-manifest.json', json(manifest)]]));
    await writeFile(path.join(output, 'system-manifest.json'), json(manifest));
    return manifest;
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const usage = '用法：node services/package/assemble-system.mjs <新目錄> --recipe <檔案> [--forms <表單檔包>]';
    const [, , output, flag, recipe, formsFlag, forms, ...extra] = process.argv;
    if (!output || flag !== '--recipe' || !recipe || extra.length || (formsFlag !== undefined && (formsFlag !== '--forms' || !forms))) throw new Error(usage);
    await assembleSystem(path.resolve(output), { recipe, forms });
  } catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
}
