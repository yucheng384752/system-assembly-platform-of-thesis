// D245 measurement (M1 to M5), development machine: everything the test machine needs except what must be signed there.
// Nothing here is signed: the root private key stays on the test machine (services/dll-poc/vm/dll.sh signs). All data is
// synthetic: the flow documents are the repository fixture fixtures/aov-merge/b/v5.valid.json and an edit of it.
//
//   PREVIEW_PYTHON=<python with services/preview/requirements.txt> node services/dll-poc/vm/prepare.mjs <new directory>
//
// <dir>/dll-sys   the base system: the seven vertical-slice Kits without logs-ops-kit, assembled with the module loader and
//                 the MEASUREMENT ONLY self-check stand-in (assemble-modular.mjs --measure-selfcheck), with a synthetic
//                 delivery package merged in (services/package/merge-delivery.mjs) so the system has delivered forms (D229)
// <dir>/modules   logs-ops-kit as modules: 1.0.0, 1.1.0 (one route more) and the M3 variants (README section "M3")
// <dir>/locks     unsigned module lists, one per step, named <step>.lock.json
// <dir>/patches   unsigned Recipe patches: aov-update (v1 -> v2), stale (v1 -> v3 after v2 is applied), second-tier, other-system,
//                 site-changed (example-form-3, which the site changes on the forms screen before applying it)
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleModular } from '../module/assemble-modular.mjs';
import { buildModule, makeLock, writeModule } from '../module/module.mjs';
import { makePatch, patchBytes } from '../patch/recipe-patch.mjs';
import { mergeDelivery } from '../../package/merge-delivery.mjs';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
/** The Recipe name: systemId of the manifest, which the lists and patches name, and which the installation engine requires
 * to equal its --system-id (vm.sh installs as "upg"). */
export const SYSTEM_ID = 'upg';
export const BASE_KITS = ['platform-core-kit', 'entry-permission-kit', 'station-data-link-kit', 'upload-validation-kit',
  'import-pipeline-kit', 'generic-forms-kit', 'audit-edit-kit'];
const hash = (/** @type {Buffer | string} */ data) => createHash('sha256').update(data).digest('hex');

/** logs-ops-kit with one change, as test_cold_swap.py makes them: a newer release, or one the loader must refuse. */
const VARIANTS = /** @type {Record<string, {version: string, change?: (dir: string, contract: any) => Promise<void>, platformApi?: {major: number, minor: number}}>} */ ({
  base: { version: '1.0.0' },
  upgraded: { version: '1.1.0', change: async (dir, contract) => {
    const source = path.join(dir, 'src/backend/app/api/routes_log_files.py');
    await writeFile(source, (await readFile(source, 'utf8')) + '\n\n@router.get("/files/count")\nasync def count_log_files():\n'
      + '    """Added in 1.1.0 (D245 measurement release)."""\n    return {"release": "1.1.0"}\n');
    const route = { capability: 'logs.files.count', method: 'GET', path: '/api/logs/files/count' };
    contract.provides.api.push(route);
    contract.entryPoints[0].routes.push(route);
  } },
  tamper: { version: '1.0.9' },
  platform: { version: '2.0.0', platformApi: { major: 2, minor: 0 } },
  dependency: { version: '1.2.0', change: async (_, contract) => { contract.consumes.db = ['db.machine-plans.read']; } },
  shadow: { version: '1.3.0', change: async dir => {
    await writeFile(path.join(dir, 'src/backend/app/core/logging.py'), 'def get_logger(name):\n    return None\n');
  } },
  route: { version: '1.4.0', change: async (_, contract) => {
    contract.entryPoints = contract.entryPoints.filter((/** @type {{key: string}} */ e) => e.key !== 'logs.cleanup');
  } },
  schema: { version: '1.5.0', change: async dir => {
    const migration = path.join(dir, 'src/backend/app/schema_migrations/logs_ops_kit/0001_initial.py');
    await mkdir(path.dirname(migration), { recursive: true });
    await writeFile(migration, 'revision = "logs_ops_kit_0001"\n');
  } },
});

/** Unsigned lists: [file, systemId, sequence, modules]. "missing" names a version dll.sh deletes after signing (M3). */
const LOCKS = /** @type {[string, string, number, string[]][]} */ ([
  ['m1-1.0.0', SYSTEM_ID, 1, ['logs-ops-kit@1.0.0']],
  ['m1-1.1.0', SYSTEM_ID, 2, ['logs-ops-kit@1.1.0']],
  ['m3-system', 'another-customer', 10, ['logs-ops-kit@1.0.0']],
  ['m3-tamper', SYSTEM_ID, 11, ['logs-ops-kit@1.0.9']],
  ['m3-platform', SYSTEM_ID, 12, ['logs-ops-kit@2.0.0']],
  ['m3-dependency', SYSTEM_ID, 13, ['logs-ops-kit@1.2.0']],
  ['m3-shadow', SYSTEM_ID, 14, ['logs-ops-kit@1.3.0']],
  ['m3-route', SYSTEM_ID, 15, ['logs-ops-kit@1.4.0']],
  ['m3-schema', SYSTEM_ID, 16, ['logs-ops-kit@1.5.0']],
]);

/** v2: first-tier edits (D214) of two forms and a new form; v3: one more first-tier edit after v2; tier2: a second-tier edit. */
function flows(v1) {
  const v2 = structuredClone(v1);
  v2.forms[0].fields[1].name = '工單編號';
  v2.forms[1].fields.push({ id: 'measure-note', name: '備註', type: 'text', required: false, isKey: false });
  v2.forms.push({ id: 'measure-form', name: '量測用新表單', fields: [{ id: 'lot', name: '批號', type: 'text', required: true, isKey: true }] });
  const v3 = structuredClone(v2);
  v3.forms[0].name = `${v3.forms[0].name}（新）`;
  // site: a first-tier edit of a form the site is told to change on the forms screen first (M3 "changed on site").
  const site = structuredClone(v1);
  site.forms[2].name = `${site.forms[2].name}（AoV 更新）`;
  const tier2 = structuredClone(v1);
  tier2.forms[1].fields[1].required = true;   // an optional field made required: second tier, as in test_apply_patch_db.py
  return { v2, v3, tier2, site };
}

/** A configuration delivery package carrying only what merge-delivery needs, in the format of its tests. */
async function delivery(dir, recipeBytes, workflowBytes) {
  const files = [['README.md', 'readme', Buffer.from('D245 measurement: synthetic delivery package\n')],
    ['config/system.recipe.json', 'recipe', recipeBytes], ['aov/workflow.aov.json', 'workflow', workflowBytes]];
  for (const [name, , data] of files) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), data);
  }
  await writeFile(path.join(dir, 'package-manifest.json'), JSON.stringify({ format: 'composer-delivery-package', version: 1, installable: false,
    clientName: 'D245 measurement (synthetic)', recipe: { name: SYSTEM_ID, recipeVersion: '0.2.0' },
    artifacts: files.map(([name, role, data]) => ({ path: name, role, sha256: hash(data), bytes: data.length })) }));
}

/** @param {string} out a new directory */
export async function prepare(out) {
  await mkdir(out);
  const work = await mkdtemp(path.join(os.tmpdir(), 'dll-prepare-'));
  try {
    const recipeBytes = Buffer.from(JSON.stringify({ recipeVersion: '0.2.0', name: SYSTEM_ID, sourceManifest: 'form-analysis.kit-manifest.json',
      database: { engine: 'postgresql' }, enabledKits: BASE_KITS }, null, 2) + '\n');
    const recipe = path.join(work, 'recipe.json');
    await writeFile(recipe, recipeBytes);
    const system = path.join(out, 'dll-sys');
    await assembleModular(system, { recipe, measure: true });
    // merge-delivery compares the Recipe as the system carries it (config/system.recipe.json).
    const carried = await readFile(path.join(system, 'config/system.recipe.json'));
    const v1Bytes = await readFile(path.join(repository, 'fixtures/aov-merge/b/v5.valid.json'));
    await delivery(path.join(work, 'delivery'), carried, v1Bytes);
    await mergeDelivery(system, path.join(work, 'delivery'));

    const modules = path.join(out, 'modules');
    for (const [name, variant] of Object.entries(VARIANTS)) {
      const kitDir = path.join(work, 'kits', name, 'logs-ops-kit');
      await cp(path.join(repository, 'kits/logs-ops-kit'), kitDir, { recursive: true });
      const contractFile = path.join(kitDir, 'kit.contract.json');
      const contract = JSON.parse((await readFile(contractFile, 'utf8')).replace(/^﻿/, ''));
      await variant.change?.(kitDir, contract);
      await writeFile(contractFile, JSON.stringify(contract, null, 2));
      await writeModule(modules, await buildModule(kitDir, { kit: 'logs-ops-kit', version: variant.version, platformApi: variant.platformApi }));
    }
    await mkdir(path.join(out, 'locks'));
    for (const [name, systemId, sequence, list] of LOCKS) {
      await writeFile(path.join(out, 'locks', `${name}.lock.json`), await makeLock(modules, { systemId, sequence, modules: list }));
    }

    const v1 = JSON.parse(String(v1Bytes));
    const { v2, v3, tier2, site } = flows(v1);
    const bytes = (/** @type {unknown} */ doc) => Buffer.from(JSON.stringify(doc, null, 2));
    await mkdir(path.join(out, 'patches'));
    for (const [name, base, target, systemId] of /** @type {[string, Buffer, Buffer, string][]} */ ([
      ['m2-aov-update', v1Bytes, bytes(v2), SYSTEM_ID], ['m3-stale', v1Bytes, bytes(v3), SYSTEM_ID],
      ['m3-second-tier', v1Bytes, bytes(tier2), SYSTEM_ID], ['m3-other-system', v1Bytes, bytes(v2), 'another-customer'],
      ['m3-site-changed', v1Bytes, bytes(site), SYSTEM_ID]])) {
      await writeFile(path.join(out, 'patches', `${name}.json`), patchBytes(await makePatch(base, target, { systemId })));
    }
    await writeFile(path.join(out, 'patches/v2.aov.json'), bytes(v2));
  } finally { await rm(work, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [, , out, ...extra] = process.argv;
    if (!out || extra.length) throw new Error('用法：node services/dll-poc/vm/prepare.mjs <新目錄>');
    await prepare(path.resolve(out));
    console.log(`已準備：${path.resolve(out)}（dll-sys、modules、locks、patches；全部未簽章）`);
  } catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
}
