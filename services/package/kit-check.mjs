// Repository-side Kit checks in one place, so a Kit author, Codex or CI can run them without an agent (D217).
//   node services/package/kit-check.mjs [<kit-id>...]   check the named Kits, or every selectable Kit; exit 1 on any problem
// Checks: kit.contract.json and manifest.json against their schemas, both naming their own folder, install scripts present,
// and that the Kit can be assembled: the Kit, its declared dependencies and what Composer always adds pass the assembler's
// own import and foreign-key check (services/preview/check_tree.py). Python is needed for that check (standard library only;
// PREVIEW_PYTHON selects the interpreter). The order Kits are installed in does not matter: a package is installed whole.
// Also (D223) the two places a new Kit must be entered by hand, where forgetting gives no error, only a Kit nobody can
// select or a page nobody sees: the catalog (config/kits/overlay.json) and the page list (config/kits/pages.json).
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { inventory, pythonCheck, directory as preview, repository } from '../preview/assemble.mjs';
import { backendTree, missingKits, systemExcluded } from './assemble-system.mjs';
import { KIT_PAGES } from './frontend.mjs';
import { checkFormSubset } from '../../libs/line-profile/subset.mjs';
import { collectFields, isOrderKey, lastName, registerFormKeywords, secretKeyName, SECRET_ADVICE } from '../../libs/line-profile/rules.mjs';
import { catalogKits, readCatalogSources, requiredKitIds } from '../../libs/kit-catalog/node.mjs';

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
  return { ...readCatalogSources(kitsDir), flows: readJson(path.join(repository, 'config/flows.json')) };
}

/** Declared dependencies, from the loader Composer's catalog.ts and the assembler also use (libs/kit-catalog).
 * @param {CatalogData} data @returns {Map<string, string[]>} */
export function declaredDependencies({ suite, overlay }) {
  return new Map(catalogKits(suite, overlay).map(k => [k.id, k.dependencies]));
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
  const required = requiredKitIds(data.suite, data.overlay);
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
    if (file === 'kit.contract.json') problems.push(...checkSettingTemplates(kit, value, dir));
    if (file === 'manifest.json') for (const script of Object.values(value?.scripts ?? {})) {
      if (typeof script === 'string' && !existsSync(path.join(dir, kit, script))) problems.push(`${kit}/manifest.json：安裝腳本 ${script} 不存在`);
    }
  }
  return problems;
}

/** The setting templates a Kit declares (D259): each type once, and each value form a JSON Schema file inside the Kit's own folder.
 * A Kit that declares none has nothing to check. The schema (kit-contract.schema.json) has already judged the shape.
 * @param {string} kit @param {any} contract @param {string} [dir] @returns {string[]} */
export function checkSettingTemplates(kit, contract, dir = kitsDir) {
  const templates = Array.isArray(contract?.settingTemplates) ? contract.settingTemplates : [];
  const problems = [];
  const seen = new Set();
  const lexical = path.resolve(dir, kit);
  let root = lexical;
  try { root = realpathSync(lexical); } catch { /* the Kit folder is missing: the file checks below say so */ }
  for (const template of templates) {
    if (typeof template?.type !== 'string' || typeof template?.schemaRef !== 'string') continue; // not the shape's business here
    const where = `${kit}/kit.contract.json：設定樣板「${template.type}」的 schemaRef（${template.schemaRef}）`;
    if (seen.has(template.type)) problems.push(`${kit}/kit.contract.json：設定樣板「${template.type}」宣告了兩次，無法決定用哪一個`);
    seen.add(template.type);
    const file = path.resolve(lexical, template.schemaRef);
    if (file !== lexical && !file.startsWith(lexical + path.sep)) { // resolve() has already folded any ../ in, so this one comparison covers ../ and absolute paths alike
      problems.push(`${where}必須在這個 Kit 的資料夾內`);
      continue;
    }
    // The value forms live under the Kit's settings/ folder (the screen bundles only that), and no segment is . or .. so a path means one place (the loader refuses the same).
    const segments = template.schemaRef.split(/[\\/]/);
    if (segments.some(part => part === '.' || part === '..')) { problems.push(`${where}寫法不被接受（不可含 . 或 .. 片段）`); continue; }
    if (segments[0].toLowerCase() !== 'settings' || segments.length < 2) { problems.push(`${where}必須放在這個 Kit 的 settings/ 資料夾底下`); continue; }
    // Each name is compared exactly: a difference in case is found on Linux and not on Windows, so it is called missing everywhere.
    const names = path.relative(lexical, file).split(path.sep);
    let at = lexical;
    let exact = true;
    for (const name of names) {
      if (!existsSync(at) || !readdirSync(at).includes(name)) { exact = false; break; }
      at = path.join(at, name);
    }
    if (!exact) { problems.push(`${where}不存在（資料夾與檔名的大小寫須完全相同）`); continue; }
    // A link inside the Kit can point out of it: the file that is read is the real one.
    let real;
    try { real = realpathSync(file); } catch { problems.push(`${where}讀不到`); continue; }
    if (real !== root && !real.startsWith(root + path.sep)) { problems.push(`${where}實際指向這個 Kit 的資料夾之外`); continue; }
    let valueForm;
    try { valueForm = readJson(real); }
    catch (error) { problems.push(`${kit}/${template.schemaRef}：設定樣板「${template.type}」的值格式不是可解析的 JSON${error instanceof SyntaxError ? '' : '（讀不到）'}`); continue; }
    try {
      // A fresh Ajv each time: two templates may share a form that carries an $id, and one Ajv refuses the same $id twice.
      registerFormKeywords(new Ajv2020({ allErrors: true })).compile(valueForm); // a value form that cannot be compiled can judge nothing
    } catch (error) { problems.push(`${kit}/${template.schemaRef}：設定樣板「${template.type}」的值格式不是有效的 JSON Schema（${error instanceof Error ? error.message : error}）`); continue; }
    const fields = collectFields(valueForm);
    const formName = `${kit}/${template.schemaRef}：設定樣板「${template.type}」`;
    for (const problem of checkFormSubset(valueForm)) problems.push(`${formName}的值格式超出表單能畫的範圍，${problem}`);
    for (const { path: field, node } of fields.nodeList) {
      const name = lastName(field);
      if (node.type !== 'array' || node.items?.type !== 'string' || node.uniqueItems !== true) problems.push(`${formName}的適用節點清單欄位（${field || '（根）'}）必須是不重複的字串陣列（type: array、items: { type: string }、uniqueItems: true）`);
      if (isOrderKey(name)) problems.push(`${formName}的適用節點清單欄位名稱「${name}」是站別順序用名；清單沒有順序，請改用別的名稱，順序只讀流程`);
    }
    for (const field of fields.inconsistent) problems.push(`${formName}的欄位（${field || '（根）'}）在 oneOf／anyOf 的各支裡有的標了 "x-nodeList" 有的沒標；檢查是依欄位路徑，各支必須一致，請每一支都標或都不標`);
    for (const pointer of fields.stray) problems.push(`${formName}的 "x-nodeList" 標記（${pointer}）放在讀不到的位置，沒有作用。標記只認 properties 底下的欄位（可經 allOf、anyOf、oneOf、本地 $ref 與 items 到達），不認 if／then、patternProperties、additionalProperties、prefixItems、未被引用的 $defs`);
    const secret = secretNamesIn(valueForm);
    if (secret.length) problems.push(`${kit}/${template.schemaRef}：設定樣板「${template.type}」的值格式宣告了像秘密值的欄位（${secret.join('、')}）。設定組不放秘密值。${SECRET_ADVICE}`);
    const named = orderNamesIn(valueForm);
    if (named.length) problems.push(`${kit}/${template.schemaRef}：設定樣板「${template.type}」的值格式宣告了站別順序的欄位（${named.join('、')}）。順序只讀流程，設定值不可帶順序。若這個欄位不是順序，請改用別的欄位名稱`);
  }
  return problems;
}

// Keywords whose content is data, not a schema: a property called "properties" inside an enum or a default is a value, not a declaration.
const DATA_KEYWORDS = new Set(['enum', 'const', 'default', 'examples', 'example']);
/** Property names declared in a value form (any depth) that satisfy `test`. Only the places a schema declares properties are read.
 * @param {unknown} node @param {(name: string) => boolean} test @returns {string[]} */
function declaredNames(node, test) {
  const found = [];
  const walk = value => {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (!value || typeof value !== 'object') return;
    for (const [key, inner] of Object.entries(value)) {
      if (DATA_KEYWORDS.has(key)) continue;
      if (key === 'properties' && inner && typeof inner === 'object' && !Array.isArray(inner)) {
        for (const name of Object.keys(inner)) if (test(name)) found.push(name);
      }
      walk(inner);
    }
  };
  walk(node);
  return [...new Set(found)];
}
/** Property names in a value form that carry the order of stations (only the usual spellings, libs/line-profile/rules.mjs).
 * @param {unknown} node @returns {string[]} */
export const orderNamesIn = node => declaredNames(node, isOrderKey);
/** Property names in a value form that say their value is a secret; `secret_ref` is the allowed reference.
 * @param {unknown} node @returns {string[]} */
export const secretNamesIn = node => declaredNames(node, name => name !== 'secret_ref' && secretKeyName(name));

/** The two hand-kept lists a Kit must be entered in (D223). Neither omission fails anything by itself: a Kit outside the
 * catalog is simply not offered in Composer, and a page outside the page list is shipped as a file and never shown.
 * @param {string} kit @param {{dir?: string, data?: CatalogData, pages?: Record<string, {file: string}[]>}} [options] @returns {string[]} */
export function checkRegistration(kit, { dir = kitsDir, data = catalogData(), pages = KIT_PAGES } = {}) {
  const problems = [];
  if (!declaredDependencies(data).has(kit)) {
    problems.push(`${kit}：沒有登記在功能目錄，Composer 的選單不會出現這個功能，也算不出它的相依。請在 config/kits/overlay.json 的 add 加上它（id、相依、是否必要）`);
  }
  const folder = path.join(dir, kit, 'src/frontend/src/pages');
  const found = existsSync(folder) ? readdirSync(folder).filter(name => /Page\.tsx$/.test(name)).map(name => name.slice(0, -4)).sort() : [];
  const listed = (pages[kit] ?? []).map(page => page.file);
  for (const name of found.filter(name => !listed.includes(name))) {
    problems.push(`${kit}：頁面檔 ${name}.tsx 沒有登記在頁面清單，產出的系統不會有這一頁的分頁。請在 config/kits/pages.json 加上它`);
  }
  // A listed page is looked up where the assembler imports it from (`./pages/<file>`), so a page in a folder below or with
  // another name is not called missing. The name is compared exactly: a difference in case builds on Windows and fails on Linux.
  for (const name of listed) {
    const target = path.join(folder, `${name}.tsx`);
    const present = existsSync(path.dirname(target)) && readdirSync(path.dirname(target)).includes(path.basename(target));
    if (!present) problems.push(`${kit}：頁面清單（config/kits/pages.json）登記了 ${name}，但 kits/${kit}/src/frontend/src/pages/${name}.tsx 不存在（大小寫須完全相同）`);
  }
  return problems;
}

/** Everything the command line checks for one Kit.
 * @param {string} kit @param {{dir?: string, data?: CatalogData, pages?: Record<string, {file: string}[]>}} [options] @returns {Promise<string[]>} */
export async function checkKit(kit, options = {}) {
  const { pages, ...rest } = options;
  return [...checkMetadata(kit, rest.dir), ...checkRegistration(kit, options), ...await checkAssembly(kit, rest)];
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
  for (const kit of requested.length ? requested : known) problems.push(...await checkKit(kit));
  if (problems.length) { console.error(problems.map(p => `- ${p}`).join('\n')); process.exit(1); }
  console.log(`Kit 檢查通過：${(requested.length ? requested : known).join('、')}`);
}
