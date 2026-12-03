// 消融測試（D243）：程式碼與 Kit 都不動，只改流程文件與使用者設定，看產出的系統包哪裡跟著變。
// 用法：PREVIEW_PYTHON=<有 jsonschema 的 Python> node docs/verification/aov-ablation/run.mjs <工作目錄> [--only <變體識別碼,...>] [--on <變體識別碼>]
//   <工作目錄> 放在 repo 之外，必須不存在或是空的；每個變體在裡面有 delivery/（解開的設定交付包）與 system/（組裝並併入後的系統包）。
//   結果寫到本資料夾的 results/：results.json（結構化）、summary.md（表格）、run-info.json（這一次執行的環境與耗時）。
//   加 --only 時只印結果，不改寫 results/。
//   加 --on 時把兩個變體疊在一起（第二階段用）：先對基準套用 --on 的變體當「底」（輸出在 <工作目錄>/baseline），其餘變體都疊在這個底上，
//   並與這個底比對；每個變體的預期照舊逐項檢查（分頁改與底相同），等於自我檢查「疊上去之後，這個變體相對於底的差異與單獨做時相同」。
//   同樣只印結果，不改寫 results/。
// 做到「組裝出系統樹並併入交付包」為止；不打包前端、不建映像、不簽章、不部署（README 第 6 節）。
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { loadComposer } from './composer.mjs';
import { variants, BASE_TABS } from './variants.mjs';
import { groupOf, summary } from './summary.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../..');
/** 基準：Composer 畫面做出、原樣安裝過並收下去識別化 UT 檔的那一份交付包（../composer-package-end-to-end）。 */
const BASELINE_ZIP = 'docs/verification/composer-package-end-to-end/output/my-system-delivery-f01feae3fb26.zip';

const [workArg, ...flags] = process.argv.slice(2);
/** @type {Record<string, string>} */
const options = {};
for (let i = 0; i < flags.length; i += 2) {
  if (!['--only', '--on'].includes(flags[i]) || !flags[i + 1] || flags[i] in options) { options.bad = '1'; break; }
  options[flags[i]] = flags[i + 1];
}
const onlyArg = options['--only'], onArg = options['--on'];
if (!workArg || workArg.startsWith('--') || options.bad) {
  console.error('用法：node docs/verification/aov-ablation/run.mjs <工作目錄> [--only <變體識別碼,...>] [--on <變體識別碼>]'); process.exit(2);
}
if (!process.env.PREVIEW_PYTHON) { console.error('請以 PREVIEW_PYTHON 指定有 jsonschema 的 Python（組裝程式的 Recipe 檢查需要）'); process.exit(2); }
const work = path.resolve(workArg);
if (!path.relative(repo, work).startsWith('..')) { console.error('工作目錄要放在 repo 之外'); process.exit(2); }
if (existsSync(work) && readdirSync(work).length) { console.error(`工作目錄不是空的：${work}`); process.exit(2); }
mkdirSync(work, { recursive: true });
const only = onlyArg ? onlyArg.split(',') : null;
const unknown = [...(only ?? []), ...(onArg ? [onArg] : [])].filter(id => !variants.some(v => v.id === id));
if (unknown.length) { console.error(`沒有這個變體：${unknown.join('、')}`); process.exit(2); }
const on = variants.find(v => v.id === onArg);
if (on && /** @type {any} */ (on.expect).outcome !== 'ok') { console.error(`不能當底：${on.id} 預期做不出系統包`); process.exit(2); }
if (on && only?.includes(on.id)) { console.error(`${on.id} 已經是底，不能再疊自己`); process.exit(2); }
/** 套用「底」的修改；沒有 --on 時什麼都不做。@param {any} doc @param {any} settings */
const applyOn = (doc, settings) => { if (on) /** @type {(doc: any, settings: any) => void} */ (on.apply)(doc, settings); };
/** 設定的副本：patch 是函式，structuredClone 不能複製，原樣帶過去。@param {{manual?: string[], patch?: any}} settings */
const copySettings = ({ patch, ...plain }) => ({ ...structuredClone(plain), ...(patch ? { patch } : {}) });

/** @param {Uint8Array | string} data */
const sha256 = data => createHash('sha256').update(data).digest('hex');
/** @param {string} file */
const readJson = file => JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
/** 訊息裡的絕對路徑換成代稱，結果檔才不帶這台機器的路徑。@param {unknown} error */
const messageOf = error => (error instanceof Error ? error.message : String(error))
  .replaceAll(work, '<工作目錄>').replaceAll(work.split(path.sep).join('/'), '<工作目錄>').replaceAll(repo, '<repo>').replaceAll(repo.split(path.sep).join('/'), '<repo>')
  .replace(/\s+/g, ' ').trim().slice(0, 600);
/** @param {string[]} a @param {string[]} b */
const sameSet = (a, b) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');

/** 系統包的結構化事實。@param {string} dir */
function collect(dir) {
  const manifest = readJson(path.join(dir, 'system-manifest.json'));
  /** @param {string} name */
  const text = name => readFileSync(path.join(dir, name), 'utf8');
  const entry = readJson(path.join(dir, 'permissions/entry_points.json'));
  const formsDir = path.join(dir, 'backend/app/form_definitions_delivered');
  return {
    files: Object.fromEntries(manifest.files.map(/** @param {any} f */ f => [f.path, f.sha256])),
    kits: manifest.kits.map(/** @param {any} k */ k => k.kit),
    kitVersions: Object.fromEntries(manifest.kits.map(/** @param {any} k */ k => [k.kit, k.version])),
    schemaVersions: manifest.schemaVersions,
    tabs: [...text('frontend/src/App.tsx').matchAll(/\{ id: "([^"]+)", label: t\("tabs\.[^"]+"\) \}/g)].map(m => m[1]),
    routers: [...text('backend/app/main.py').matchAll(/^app\.include_router\(import_module\("app\.api\.([a-z0-9_]+)"\)\.router, prefix=("[^"]*")/gm)].map(m => `${m[1]} ${JSON.parse(m[2])}`),
    entryKeys: entry.entryPoints.map(/** @param {any} e */ e => e.key),
    entryRoutes: entry.entryPoints.reduce(/** @param {number} n @param {any} e */ (n, e) => n + e.routes.length, 0),
    publicPaths: entry.publicPaths,
    requirements: text('deployment/backend/requirements.txt').split('\n').filter(Boolean),
    forms: Object.fromEntries((existsSync(formsDir) ? readdirSync(formsDir).sort() : []).map(name => { const form = readJson(path.join(formsDir, name)); return [form.code, form]; })),
    deliveredForms: (manifest.delivery?.forms ?? []).map(/** @param {any} f */ f => f.code),
  };
}

/** @param {string[]} before @param {string[]} after */
const listDiff = (before, after) => ({ added: after.filter(x => !before.includes(x)), removed: before.filter(x => !after.includes(x)) });
/** @param {Record<string, unknown>} before @param {Record<string, unknown>} after */
function mapDiff(before, after) {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return { added: keys.filter(k => !(k in before)), removed: keys.filter(k => !(k in after)),
    changed: keys.filter(k => k in before && k in after && !isDeepStrictEqual(before[k], after[k])),
    same: keys.filter(k => k in before && k in after && isDeepStrictEqual(before[k], after[k])).length };
}

const composer = await loadComposer(repo);
const { assembleSystem } = await import(pathToFileURL(path.join(repo, 'services/package/assemble-system.mjs')).href);
const { mergeDelivery } = await import(pathToFileURL(path.join(repo, 'services/package/merge-delivery.mjs')).href);
const timings = /** @type {Record<string, number>} */ ({});

/**
 * 一個變體從流程文件到系統包。
 * @param {string} id @param {any} doc @param {{manual?: string[], patch?: any}} settings
 */
async function produce(id, doc, settings) {
  const started = Date.now();
  const built = await composer.build(doc, settings);
  if (built.stage !== 'ok') return { outcome: built.stage, message: messageOf(built.message) };
  // 同樣的輸入再產生一次，三樣東西都要逐位元相同。
  const again = await composer.build(structuredClone(doc), settings);
  const deterministic = again.stage === 'ok' && again.workflowText === built.workflowText && again.recipeText === built.recipeText && sha256(again.bytes) === sha256(built.bytes);
  const delivery = path.join(work, id, 'delivery');
  for (const entry of composer.readZip(built.bytes)) {
    mkdirSync(path.dirname(path.join(delivery, entry.path)), { recursive: true });
    writeFileSync(path.join(delivery, entry.path), entry.data);
  }
  writeFileSync(path.join(work, id, built.fileName), built.bytes);
  const composerFacts = { deterministic, derivedKits: built.derivedKits, gaps: built.gaps, ambiguities: built.ambiguities, recipe: built.recipe,
    workflowSha256: sha256(built.workflowText), recipeSha256: sha256(built.recipeText), packageSha256: sha256(built.bytes), fileName: built.fileName,
    artifacts: Object.fromEntries(built.manifest.artifacts.map(/** @param {any} a */ a => [a.path, a.sha256])),
    packageKits: built.manifest.kits.map(/** @param {any} k */ k => k.id), notProvided: built.manifest.notProvided.map(/** @param {any} n */ n => n.path) };
  const system = path.join(work, id, 'system');
  try { await assembleSystem(system, { recipe: path.join(delivery, 'config/system.recipe.json') }); }
  catch (error) { return { outcome: 'assemble-failed', message: messageOf(error), composer: composerFacts }; }
  try { await mergeDelivery(system, delivery); }
  catch (error) { return { outcome: 'merge-failed', message: messageOf(error), composer: composerFacts }; }
  timings[id] = Date.now() - started;
  return { outcome: 'ok', composer: composerFacts, system: collect(system) };
}

try {
  // ---- 基準 ----
  const zip = composer.readZip(readFileSync(path.join(repo, BASELINE_ZIP)));
  /** @param {string} name */
  const zipText = name => new TextDecoder().decode(zip.find(/** @param {any} e */ e => e.path === name).data);
  const baseText = zipText('aov/workflow.aov.json');
  const baseDoc = composer.importFlow(baseText);
  /** @type {{manual?: string[], patch?: any}} */
  const baseSettings = {};
  // --on：底是「基準加上 --on 的變體」；之後每個變體都從這份文件與這份設定的副本開始。
  applyOn(baseDoc, baseSettings);
  const base = await produce('baseline', structuredClone(baseDoc), copySettings(baseSettings));
  if (base.outcome !== 'ok' || !base.composer || !base.system) throw new Error(`基準做不出系統包（${base.outcome}）：${base.message}`);
  const baseRecipe = base.composer.recipe, baseSystem = base.system, baseComposer = base.composer;
  // 基準的系統包再組一次，逐檔比對。
  const repeat = await produce('baseline-again', structuredClone(baseDoc), copySettings(baseSettings));
  if (repeat.outcome !== 'ok' || !repeat.system) throw new Error(`基準第二次組裝失敗：${repeat.message}`);
  const repeatDiff = mapDiff(baseSystem.files, repeat.system.files);
  const baseline = {
    source: BASELINE_ZIP, sourceZipSha256: sha256(readFileSync(path.join(repo, BASELINE_ZIP))),
    // 由交付包裡的流程規格重新走一次目前的 Composer：流程規格逐位元相同；系統設定檔與當時相比哪些欄位不同。
    ...(on ? { stackedOn: on.id } : {}),
    workflowSameAsSource: sha256(baseText) === baseComposer.workflowSha256,
    recipeDiffersFromSourceAt: mapDiff(JSON.parse(zipText('config/system.recipe.json')), baseRecipe),
    workflowSha256: baseComposer.workflowSha256, recipeSha256: baseComposer.recipeSha256, packageSha256: baseComposer.packageSha256, deliveryFile: baseComposer.fileName,
    document: { factories: baseDoc.factories.length, graphs: baseDoc.graphs.length, nodes: baseDoc.graphs.reduce(/** @param {number} n @param {any} g */ (n, g) => n + g.nodes.filter(/** @param {any} x */ x => x.kind === 'node').length, 0),
      edges: baseDoc.graphs.reduce(/** @param {number} n @param {any} g */ (n, g) => n + g.edges.length, 0), forms: baseDoc.forms.length, relations: baseDoc.relations.length },
    derivedKits: baseComposer.derivedKits, gaps: baseComposer.gaps, ambiguities: baseComposer.ambiguities,
    enabledKits: baseRecipe.enabledKits, deliveryArtifacts: Object.keys(baseComposer.artifacts),
    system: { files: Object.keys(baseSystem.files).length, kits: baseSystem.kits, kitVersions: baseSystem.kitVersions, tabs: baseSystem.tabs, routers: baseSystem.routers,
      entryPoints: baseSystem.entryKeys.length, entryRoutes: baseSystem.entryRoutes, publicPaths: baseSystem.publicPaths, schemaVersions: baseSystem.schemaVersions,
      requirements: baseSystem.requirements.length, deliveredForms: baseSystem.deliveredForms,
      filesByGroup: Object.entries(baseSystem.files).reduce(/** @param {Record<string, number>} sum */ (sum, [name]) => { sum[groupOf(name)] = (sum[groupOf(name)] ?? 0) + 1; return sum; }, /** @type {Record<string, number>} */ ({})) },
    determinism: { composerTwice: baseComposer.deterministic, assembledTwice: !repeatDiff.added.length && !repeatDiff.removed.length && !repeatDiff.changed.length },
    tabsAsWritten: isDeepStrictEqual(baseSystem.tabs, BASE_TABS),
  };
  // 沒有寫分頁預期的變體，分頁應與它疊上去的底相同；沒有 --on 時底就是基準，必須是事前寫下的順序。
  const baseTabs = on ? baseSystem.tabs : BASE_TABS;
  if (on) {
    // 底本身也要符合 --on 那個變體單獨做時的預期（Kit 增減），否則疊出來的東西不是想要的底。
    const kits = /** @type {any} */ (on.expect).kits;
    const plain = /** @type {string[]} */ (base.composer.recipe.enabledKits);
    console.log(`底：基準加上 ${on.id}（${plain.length} 個 Kit${kits ? `；該變體預期增 ${kits.added.length}、減 ${kits.removed.length}` : ''}）`);
    if (kits && (kits.added.some(/** @param {string} k */ k => !plain.includes(k)) || kits.removed.some(/** @param {string} k */ k => plain.includes(k)))) throw new Error(`底的 Kit 與 ${on.id} 的預期不符：${plain.join('、')}`);
  }
  console.log(`基準：${baseline.enabledKits.length} 個 Kit、系統包 ${baseline.system.files} 個檔、兩次組裝${baseline.determinism.assembledTwice ? '相同' : '不同'}`);

  // ---- 變體 ----
  const rows = [];
  for (const variant of variants) {
    if (only && !only.includes(variant.id)) continue;
    if (variant === on) continue;
    const doc = structuredClone(baseDoc);
    /** @type {{manual?: string[], patch?: any}} */
    const settings = copySettings(baseSettings);
    /** @type {(doc: any, settings: any) => void} */ (variant.apply)(doc, settings);
    // 底與變體都有 patch 時先套底的、再套變體的；否則變體的會蓋掉底的，疊出來的就不是「底加變體」。
    if (baseSettings.patch && settings.patch !== baseSettings.patch) {
      const under = baseSettings.patch, over = settings.patch;
      settings.patch = /** @param {any} recipe @param {any} context */ (recipe, context) => over(under(recipe, context), context);
    }
    const made = await produce(variant.id, doc, settings);
    const expect = /** @type {any} */ (variant.expect);
    /** @type {Record<string, {ok: boolean, expected: unknown, actual: unknown}>} */
    const verdict = { outcome: { ok: made.outcome === expect.outcome, expected: expect.outcome, actual: made.outcome } };
    /** @type {any} */
    let actual = { outcome: made.outcome, ...(made.message ? { message: made.message } : {}) };
    if (made.outcome !== 'ok' || !made.composer || !made.system) {
      if (expect.message !== undefined) verdict.message = { ok: !!made.message?.includes(expect.message), expected: `訊息含「${expect.message}」`, actual: made.message ?? '' };
    } else {
      const recipe = mapDiff(baseRecipe, made.composer.recipe);
      const recipeKeys = [...recipe.added, ...recipe.removed, ...recipe.changed].sort();
      const delivery = mapDiff(baseComposer.artifacts, made.composer.artifacts);
      const deliveryPaths = [...delivery.added, ...delivery.removed, ...delivery.changed].sort();
      const files = mapDiff(baseSystem.files, made.system.files);
      /** @type {Record<string, {added: number, removed: number, changed: number}>} */
      const groups = {};
      for (const kind of /** @type {const} */ (['added', 'removed', 'changed'])) for (const name of files[kind]) {
        (groups[groupOf(name)] ??= { added: 0, removed: 0, changed: 0 })[kind]++;
      }
      const kits = listDiff(baseSystem.kits, made.system.kits);
      const forms = mapDiff(baseSystem.forms, made.system.forms);
      actual = { ...actual, deterministic: made.composer.deterministic,
        workflowSha256: made.composer.workflowSha256, recipeSha256: made.composer.recipeSha256, packageSha256: made.composer.packageSha256, deliveryFile: made.composer.fileName,
        recipe: { keys: recipeKeys, enabledKits: listDiff(baseRecipe.enabledKits, made.composer.recipe.enabledKits) },
        delivery: { added: delivery.added, removed: delivery.removed, changed: delivery.changed, same: delivery.same, notProvided: listDiff(baseComposer.notProvided, made.composer.notProvided) },
        system: { groups, files: { added: files.added.length, removed: files.removed.length, changed: files.changed.length, same: files.same },
          // 只列得出名字的少量檔案；Kit 增減時整批的程式檔只記數量。
          changedFiles: files.changed.length <= 12 ? files.changed : undefined,
          kits, tabs: made.system.tabs, routers: listDiff(baseSystem.routers, made.system.routers),
          entryPoints: { ...listDiff(baseSystem.entryKeys, made.system.entryKeys), routes: made.system.entryRoutes - baseSystem.entryRoutes, publicPaths: listDiff(baseSystem.publicPaths, made.system.publicPaths) },
          schemaVersions: mapDiff(baseSystem.schemaVersions, made.system.schemaVersions), requirements: listDiff(baseSystem.requirements, made.system.requirements),
          forms: { added: forms.added, removed: forms.removed, changed: forms.changed } } };
      const strangers = Object.keys(groups).filter(name => name.startsWith('other:'));
      // 預期失敗的變體沒有寫下這些欄位；它意外做出系統包時，只比有寫下的預期，結果與「outcome 不符」照常記錄。
      if (expect.recipe) verdict.recipe = { ok: sameSet(recipeKeys, expect.recipe), expected: [...expect.recipe].sort(), actual: recipeKeys };
      if (expect.delivery) verdict.delivery = { ok: sameSet(deliveryPaths, expect.delivery), expected: [...expect.delivery].sort(), actual: deliveryPaths };
      if (expect.system) verdict.system = { ok: sameSet(Object.keys(groups), expect.system) && !strangers.length, expected: [...expect.system].sort(), actual: Object.keys(groups).sort() };
      if (expect.kits) verdict.kits = { ok: sameSet(kits.added, expect.kits.added) && sameSet(kits.removed, expect.kits.removed), expected: expect.kits, actual: kits };
      // 變體寫下的分頁預期是對基準寫的；疊在底上時，底已經拿掉的分頁不該再出現（變體自己新增的分頁照留）。
      const wantTabs = !expect.tabs ? baseTabs : on ? expect.tabs.filter(/** @param {string} tab */ tab => baseTabs.includes(tab) || !BASE_TABS.includes(tab)) : expect.tabs;
      verdict.tabs = { ok: isDeepStrictEqual(made.system.tabs, wantTabs), expected: wantTabs, actual: made.system.tabs };
      if (expect.forms) verdict.forms = { ok: (/** @type {const} */ (['added', 'removed', 'changed'])).every(kind => sameSet(forms[kind], expect.forms[kind])), expected: expect.forms, actual: { added: forms.added, removed: forms.removed, changed: forms.changed } };
      if (expect.details) {
        const claims = expect.details(made.system, baseSystem);
        verdict.details = { ok: claims.every(/** @param {any} c */ c => c.ok), expected: claims.map(/** @param {any} c */ c => c.claim), actual: claims.filter(/** @param {any} c */ c => !c.ok).map(/** @param {any} c */ c => `不成立：${c.claim}`) };
      }
      verdict.deterministic = { ok: made.composer.deterministic, expected: true, actual: made.composer.deterministic };
    }
    const match = Object.values(verdict).every(v => v.ok);
    rows.push({ id: variant.id, group: variant.group, level: variant.level, title: variant.title, change: variant.change, basis: variant.basis, actual, verdict, match });
    console.log(`${match ? '相符' : '不符'}  ${variant.id}  ${made.outcome}${match ? '' : `  （${Object.entries(verdict).filter(([, v]) => !v.ok).map(([k]) => k).join('、')}）`}`);
  }

  const results = { format: 'aov-ablation-results', version: 1, decision: 'D243', baseline, variants: rows };
  if (only || on) { console.log(JSON.stringify(rows.map(r => ({ id: r.id, actual: r.actual, mismatched: Object.fromEntries(Object.entries(r.verdict).filter(([, v]) => !v.ok)) })), null, 2)); }
  else {
    mkdirSync(path.join(here, 'results'), { recursive: true });
    writeFileSync(path.join(here, 'results/results.json'), JSON.stringify(results, null, 2) + '\n');
    writeFileSync(path.join(here, 'results/summary.md'), summary(results));
    /** @param {string[]} args */
    const git = args => { try { return execFileSync('git', ['-c', 'safe.directory=*', '-C', repo, ...args], { encoding: 'utf8' }).trim(); } catch { return '（無法取得）'; } };
    writeFileSync(path.join(here, 'results/run-info.json'), JSON.stringify({
      note: '這個檔記的是某一次執行的環境與耗時，每次執行都不同；可重現的內容在 results.json。',
      date: new Date().toISOString().slice(0, 10), commit: git(['rev-parse', 'HEAD']), workingTreeClean: git(['status', '--porcelain', '--', 'apps', 'libs', 'services', 'kits', 'config', 'schemas', 'manuals']) === '',
      node: process.version, platform: process.platform,
      python: execFileSync(process.env.PREVIEW_PYTHON, ['--version'], { encoding: 'utf8' }).trim(),
      secondsPerVariant: Object.fromEntries(Object.entries(timings).map(([id, ms]) => [id, Math.round(ms / 100) / 10])),
    }, null, 2) + '\n');
    console.log(`共 ${rows.length} 個變體，與預期完全相符 ${rows.filter(r => r.match).length} 個；結果在 docs/verification/aov-ablation/results/`);
  }
} finally { await composer.close(); }
