// Repository-side Kit checks in one place, so a Kit author, Codex or CI can run them without an agent (D217).
//   node services/package/kit-check.mjs [<kit-id>...]   check the named Kits, or every selectable Kit; exit 1 on any problem
// Checks: kit.contract.json and manifest.json against their schemas, both naming their own folder, install scripts present,
// and that the Kit can be assembled: the Kit, its declared dependencies and what Composer always adds pass the assembler's
// own import and foreign-key check (services/preview/check_tree.py). Python is needed for that check (standard library only;
// PREVIEW_PYTHON selects the interpreter). The order Kits are installed in does not matter: a package is installed whole.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { inventory, pythonCheck, directory as preview, repository } from '../preview/assemble.mjs';
import { backendTree, missingKits, systemExcluded } from './assemble-system.mjs';

const kitsDir = path.join(repository, 'kits');
/** @param {string} file */
const readJson = file => JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));

/** Every Kit a recipe can select: a kits/ folder named *-kit that the assembler does not exclude. */
export function selectableKits(dir = kitsDir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter(e => e.isDirectory() && /^[a-z][a-z0-9-]*-kit$/.test(e.name) && !systemExcluded.has(e.name)).map(e => e.name).sort();
}

/** @typedef {{id: string, required?: boolean, dependencies: string[]}} KitDefinition */
/** @typedef {{id: string, required?: boolean, kits: string[], requiresFlows?: string[]}} FlowDefinition */
/** @typedef {{suite: {kits: KitDefinition[]}, overlay: {replacements: Record<string, string>, extraDependencies?: Record<string, string[]>, add: KitDefinition[]}, flows: FlowDefinition[]}} CatalogData */

/** @returns {CatalogData} */
export function catalogData() {
  return { suite: readJson(path.join(kitsDir, 'form-analysis.kit-manifest.json')), overlay: readJson(path.join(repository, 'config/kits/overlay.json')),
    flows: readJson(path.join(repository, 'config/flows.json')) };
}

/** Declared dependencies, read the way Composer's catalog.ts and the assembler read them.
 * @param {CatalogData} data @returns {Map<string, string[]>} */
export function declaredDependencies({ suite, overlay }) {
  const replacements = overlay.replacements;
  return new Map([...suite.kits.filter(k => !Object.hasOwn(replacements, k.id)), ...overlay.add].map(k => [k.id,
    [...new Set([...k.dependencies.map(id => replacements[id] ?? id), ...(overlay.extraDependencies?.[k.id] ?? [])])]]));
}

/** @param {Map<string, string[]>} dependencies @param {Iterable<string>} roots */
function closure(dependencies, roots) {
  const done = new Set(), stack = [...roots];
  while (stack.length) {
    const id = /** @type {string} */ (stack.pop());
    if (done.has(id)) continue;
    done.add(id);
    stack.push(...(dependencies.get(id) ?? []));
  }
  return done;
}

/** What Composer adds to every recipe before anything is chosen: required Kits, the Kits of required flows, and their dependencies.
 * kit-check.vitest.test.mjs keeps this equal to catalog.ts selectKits(kits, []).
 * @param {CatalogData} data */
export function composerMinimum(data) {
  const flowById = new Map(data.flows.map(f => [f.id, f]));
  const flowDeps = new Map(data.flows.map(f => [f.id, f.requiresFlows ?? []]));
  const flows = closure(flowDeps, data.flows.filter(f => f.required).map(f => f.id));
  const dependencies = declaredDependencies(data);
  const required = [...data.suite.kits, ...data.overlay.add].filter(k => k.required && !Object.hasOwn(data.overlay.replacements, k.id)).map(k => k.id);
  return [...closure(dependencies, [...required, ...[...flows].flatMap(id => flowById.get(id)?.kits ?? [])])].sort();
}

let compiled;
function validators() {
  if (!compiled) {
    const ajv = new Ajv2020({ allErrors: true });
    compiled = { contract: ajv.compile(readJson(path.join(repository, 'schemas/kit-contract.schema.json'))),
      manifest: ajv.compile(readJson(path.join(repository, 'schemas/kit-install-manifest.schema.json'))), ajv };
  }
  return compiled;
}

/** @param {string} kit @param {string} [dir] @returns {string[]} problems, each naming the Kit and the file */
export function checkMetadata(kit, dir = kitsDir) {
  const { contract, manifest, ajv } = validators();
  const problems = [];
  for (const [file, validate] of /** @type {const} */ ([['kit.contract.json', contract], ['manifest.json', manifest]])) {
    const full = path.join(dir, kit, file);
    let value;
    try { value = readJson(full); } catch (error) { problems.push(`${kit}/${file}：讀不到或不是 JSON（${error instanceof Error ? error.message : error}）`); continue; }
    if (!validate(value)) problems.push(`${kit}/${file}：格式不符，${ajv.errorsText(validate.errors, { separator: '；' })}`);
    if (value?.kit !== kit) problems.push(`${kit}/${file}：kit 欄位是「${value?.kit}」，必須與資料夾同名`);
    if (file === 'manifest.json') for (const script of Object.values(value?.scripts ?? {})) {
      if (typeof script === 'string' && !existsSync(path.join(dir, kit, script))) problems.push(`${kit}/manifest.json：安裝腳本 ${script} 不存在`);
    }
  }
  return problems;
}

/** Builds what the assembler would build for this Kit plus its declared dependencies plus the Composer minimum, and runs
 * the assembler's import and foreign-key check on it.
 * @param {string} kit @param {{dir?: string, minimum?: string[], data?: CatalogData}} [options] @returns {Promise<string[]>} */
export async function checkAssembly(kit, { dir = kitsDir, data = catalogData(), minimum = composerMinimum(data) } = {}) {
  const all = await inventory(dir, null, systemExcluded);
  const selected = [...closure(declaredDependencies(data), [kit, ...minimum])].filter(id => all.included.includes(id));
  const plan = await inventory(dir, selected, systemExcluded);
  const work = mkdtempSync(path.join(tmpdir(), 'kit-check-'));
  try {
    for (const [name, item] of backendTree(plan.sources)) {
      mkdirSync(path.dirname(path.join(work, name)), { recursive: true });
      writeFileSync(path.join(work, name), item.data);
    }
    try { pythonCheck([path.join(preview, 'check_tree.py'), path.join(work, 'backend')]); return []; }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const found = missingKits(message, all.sources);
      if (!found.length) return [`${kit}：組裝檢查無法執行或失敗（需要 Python，可用 PREVIEW_PYTHON 指定）：${message}`];
      return [...new Set(found.map(m => m.provider
        ? `選入 ${kit} 時組不出系統包：${m.from} 用到 ${m.provider} 的${m.what}（${m.at}），但 ${m.provider} 不在宣告的相依，也不是 Composer 一定會帶入的功能。請把 ${m.provider} 加進 ${m.from} 的相依（config/kits/overlay.json 的 extraDependencies），或把匯入改成有防護的寫法（缺少時回報功能未安裝）`
        : `選入 ${kit} 時組不出系統包：${m.from} 用到的${m.what}沒有任何 Kit 提供（${m.at}）`))];
    }
  } finally { rmSync(work, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const requested = process.argv.slice(2);
  const known = selectableKits();
  const unknown = requested.filter(kit => !known.includes(kit));
  if (unknown.length) { console.error(`不是可選入的 Kit：${unknown.join('、')}`); process.exit(1); }
  const problems = [];
  for (const kit of requested.length ? requested : known) problems.push(...checkMetadata(kit), ...await checkAssembly(kit));
  if (problems.length) { console.error(problems.map(p => `- ${p}`).join('\n')); process.exit(1); }
  console.log(`Kit 檢查通過：${(requested.length ? requested : known).join('、')}`);
}
