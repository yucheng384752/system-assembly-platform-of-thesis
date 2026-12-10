// Runs the local static part of the ablation validation (modes A and B) and judges it against expect.json, which was committed
// before any case was run. Usage:
//   node docs/verification/generated-tests/run-ablation.mjs <work directory of aov-ablation/run.mjs --only ...> [--write]
// The work directory holds <variant>/delivery and <variant>/system for every variant, made by
//   PREVIEW_PYTHON=<python with jsonschema> node docs/verification/aov-ablation/run.mjs <work directory> --only <all ids>
// (with --only that script prints and does not rewrite its own results). Without --write nothing is written. No test machine is used.
// An expectation entry that ends with ':' is a prefix of case ids; any other entry is one case id.
// D261 added a variant afterwards (expect-d261.json, committed before it was run): it is made here from the baseline system, written
// into the work directory as <variant>/system, and reported apart from the fc507fd metrics under addedAfterD261.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadInputs } from '../../../services/package/testgen/inputs.mjs';
import { buildPlan, itemListProblems, recompute } from '../../../services/package/testgen/plan.mjs';
import { runStatic } from '../../../services/package/testgen/run-static.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const [workArg, flag] = process.argv.slice(2);
if (!workArg || (flag && flag !== '--write')) { console.error('usage: run-ablation.mjs <work directory> [--write]'); process.exit(2); }
const work = path.resolve(workArg);
const expectation = JSON.parse(readFileSync(path.join(here, 'expect.json'), 'utf8'));

/** @param {string} entry @param {string} id */
const matches = (entry, id) => (entry.endsWith(':') ? id.startsWith(entry) : id === entry);
/** @param {string} name */
const deliveryOf = name => ({ flowFile: path.join(work, name, 'delivery/aov/workflow.aov.json'), recipeFile: path.join(work, name, 'delivery/config/system.recipe.json') });

const basePlan = buildPlan(loadInputs(deliveryOf('baseline')));
const baseSettings = new Set(basePlan.uncovered.filter(entry => entry.reasonCode === 'setting-not-carried').map(entry => entry.declaration));

/** @param {any} plan @param {string} system */
function runOn(plan, system) {
  const results = runStatic(plan, system);
  return results.filter(result => result.status === 'fail').map(result => result.id).sort();
}

const variants = Object.keys(expectation.modeA.variants);
/** @type {any[]} */
const rows = [];
for (const id of variants) {
  const a = expectation.modeA.variants[id];
  const row = /** @type {any} */ ({ id });
  const system = path.join(work, id, 'system');
  if (a.notApplicable || !existsSync(path.join(work, id, 'delivery'))) {
    row.modeA = { verdict: 'not applicable', reason: a.notApplicable ?? 'no delivery' };
  } else {
    const failed = runOn(basePlan, system);
    const missing = a.mustFail.filter(/** @param {string} entry */ entry => !failed.some(/** @param {string} found */ found => matches(entry, found)));
    const outside = failed.filter(found => !a.allowFail.some(/** @param {string} entry */ entry => matches(entry, found)));
    row.modeA = { failed: failed.length, failedFirst: failed.slice(0, 8), mustFailMissing: missing, failedOutsideAllow: outside, expectDetected: a.mustFail.length > 0,
      verdict: missing.length || outside.length ? 'violates expectation' : 'as expected' };
  }
  const b = expectation.modeB;
  if (id === 'v21-form-delete-only') row.modeB = { verdict: 'not applicable', reason: b.notApplicable[id] };
  else if (!existsSync(path.join(work, id, 'delivery'))) row.modeB = { verdict: 'not applicable', reason: 'no delivery' };
  else {
    const inputs = loadInputs(deliveryOf(id));
    const plan = buildPlan(inputs);
    const verdict = recompute(plan);
    const itemProblems = itemListProblems(JSON.parse(JSON.stringify(plan)), inputs);
    const settings = plan.uncovered.filter(/** @param {any} entry */ entry => entry.reasonCode === 'setting-not-carried').map(/** @param {any} entry */ entry => entry.declaration);
    const params = plan.uncovered.filter(/** @param {any} entry */ entry => entry.reasonCode === 'action-params').map(/** @param {any} entry */ entry => entry.declaration);
    row.modeB = { deliverable: plan.deliverable, itemsWithCase: verdict.numerator, items: verdict.denominator, pendingHttp: verdict.pendingHttp.length, uncovered: plan.uncovered.length,
      itemListProblems: itemProblems, settingNotCarried: settings.length, settingAdded: settings.filter(entry => !baseSettings.has(entry)), settingRemoved: [...baseSettings].filter(entry => !settings.includes(entry)), actionParams: params.length, actionParamDeclarations: params };
    if (!plan.deliverable) {
      row.modeB.refusals = plan.uncovered.filter(/** @param {any} entry */ entry => entry.reasonCode === 'refused-at-delivery').map(/** @param {any} entry */ entry => entry.declaration);
      row.modeB.verdict = id === 'v19-field-maxlength' && row.modeB.refusals.some(/** @param {string} entry */ entry => entry.endsWith('.validation.maxLength')) ? 'as expected (undeliverable)' : 'violates expectation (undeliverable)';
    } else {
      const failed = runOn(plan, system);
      row.modeB.failed = failed;
      row.modeB.verdict = failed.length ? 'violates expectation' : 'as expected';
    }
  }
  rows.push(row);
}

// The specific mode B expectations on what is listed as not carried.
const by = Object.fromEntries(rows.map(row => [row.id, row]));
/** @type {{what: string, ok: boolean, detail: string}[]} */
const checks = [];
/** @param {string} what @param {boolean} ok @param {string} detail */
const check = (what, ok, detail) => checks.push({ what, ok, detail });
check('baseline lists 41 selectedSubfeatures entries', [...baseSettings].filter(entry => entry.startsWith('recipe.selectedSubfeatures[')).length === 41, `${baseSettings.size} setting-not-carried entries`);
check('v26 loses only recipe.selectedSubfeatures[logs-ops-kit::cleanup-and-download]', JSON.stringify(by['v26-subfeature-deselect'].modeB.settingRemoved) === '["recipe.selectedSubfeatures[logs-ops-kit::cleanup-and-download]"]' && by['v26-subfeature-deselect'].modeB.settingAdded.length === 0, JSON.stringify(by['v26-subfeature-deselect'].modeB.settingRemoved));
check('v27 adds the option key and the override key', JSON.stringify(by['v27-subfeature-option'].modeB.settingAdded) === '["recipe.selectedSubfeatureOptions[query-traceability-kit::lot-query]","recipe.uiOverrides[query-traceability-kit::lot-query]"]', JSON.stringify(by['v27-subfeature-option'].modeB.settingAdded));
check('v28 adds format, product and default format', JSON.stringify([...by['v28-production-settings'].modeB.settingAdded].sort()) === JSON.stringify(['recipe.productionSettings.defaultFormatId', 'recipe.productionSettings.formats[fmt-1]', 'recipe.productionSettings.products[PR04]']), JSON.stringify(by['v28-production-settings'].modeB.settingAdded));
const baseParams = basePlan.uncovered.filter(/** @param {any} entry */ entry => entry.reasonCode === 'action-params').map(/** @param {any} entry */ entry => entry.declaration);
const v24 = by['v24-param-number'].modeB, v25 = by['v25-param-boolean'].modeB;
check('v25 has one more action-params entry than the baseline, for node u3', v25.actionParams === baseParams.length + 1 && v25.actionParamDeclarations.filter(/** @param {string} entry */ entry => !baseParams.includes(entry)).length === 1 && v25.actionParamDeclarations.some(/** @param {string} entry */ entry => !baseParams.includes(entry) && entry.endsWith('.node[u3].params')), `baseline ${baseParams.length}, v25 ${v25.actionParams}, new ${JSON.stringify(v25.actionParamDeclarations.filter(/** @param {string} entry */ entry => !baseParams.includes(entry)))}`);
check('v24 has as many action-params entries as the baseline and lists node q5', v24.actionParams === baseParams.length && v24.actionParamDeclarations.some(/** @param {string} entry */ entry => entry.endsWith('.node[q5].params')), `baseline ${baseParams.length}, v24 ${v24.actionParams}, q5 listed ${v24.actionParamDeclarations.some(/** @param {string} entry */ entry => entry.endsWith('.node[q5].params'))}`);
check('every plan lists the same items again from its declarations', rows.every(row => !row.modeB.itemListProblems || row.modeB.itemListProblems.length === 0), JSON.stringify(rows.filter(row => row.modeB.itemListProblems?.length).map(row => row.id)));
check('v19 is undeliverable in mode B', by['v19-field-maxlength'].modeB.verdict === 'as expected (undeliverable)', JSON.stringify(by['v19-field-maxlength'].modeB.refusals));
// The sentence of expect.json that the setting entries are the same for every variant but v26 is checked as written, and reported if it is wrong.
const kitVariants = ['v07-action-change-removes-kit', 'v08-action-change-adds-kit', 'v09-actions-drop-analytical-four', 'v10-node-add-new-kit', 'v11-manual-optional-kit'];
const stated = variants.filter(id => by[id].modeB.settingAdded && !['v26-subfeature-deselect', 'v27-subfeature-option', 'v28-production-settings'].includes(id));
const differing = stated.filter(id => by[id].modeB.settingAdded.length || by[id].modeB.settingRemoved.length);
check('setting entries equal the baseline for every variant except v26, v27, v28 (sentence of expect.json)', differing.length === 0, differing.length ? `differ: ${differing.join(', ')} (Kit variants: ${kitVariants.filter(id => differing.includes(id)).length})` : 'all equal');

// D261, added afterwards: the baseline system with one public path of the entry directory written wrong. Judged with the same rule,
// kept out of the modeA metrics above, which belong to the expectation committed in fc507fd.
const addendum = JSON.parse(readFileSync(path.join(here, 'expect-d261.json'), 'utf8'));
/** @type {any[]} */
const addedRows = [];
for (const [id, a] of Object.entries(addendum.modeA.variants)) {
  const system = path.join(work, id, 'system');
  rmSync(path.join(work, id), { recursive: true, force: true });
  cpSync(path.join(work, 'baseline', 'system'), system, { recursive: true });
  const file = path.join(system, 'permissions/entry_points.json');
  const directory = JSON.parse(readFileSync(file, 'utf8'));
  if (!directory.publicPaths.includes(a.replace.from)) throw new Error(`${id}: 基準系統的公開路徑沒有 ${a.replace.from}，變形不成立`);
  directory.publicPaths = directory.publicPaths.map(/** @param {string} entry */ entry => (entry === a.replace.from ? a.replace.to : entry));
  writeFileSync(file, `${JSON.stringify(directory, null, 2)}
`);
  const failed = runOn(basePlan, system);
  const missing = a.mustFail.filter(/** @param {string} entry */ entry => !failed.some(found => matches(entry, found)));
  const outside = failed.filter(found => !a.allowFail.some(/** @param {string} entry */ entry => matches(entry, found)));
  addedRows.push({ id, publicPaths: directory.publicPaths, failed, mustFailMissing: missing, failedOutsideAllow: outside, verdict: missing.length || outside.length ? 'violates expectation' : 'as expected' });
}

const a = rows.filter(row => row.modeA.expectDetected !== undefined);
const summary = {
  format: 'composer-testgen-ablation-results', version: 1, expectation: 'expect.json (commit fc507fd)', staticOnly: true,
  modeA: {
    variantsRun: a.length,
    truePositive: a.filter(row => row.modeA.expectDetected && row.modeA.verdict === 'as expected').map(row => row.id),
    falsePositive: a.filter(row => !row.modeA.expectDetected && row.modeA.failed > 0).map(row => row.id),
    missed: a.filter(row => row.modeA.expectDetected && row.modeA.mustFailMissing.length).map(row => ({ id: row.id, missing: row.modeA.mustFailMissing })),
    outsideAllow: a.filter(row => row.modeA.failedOutsideAllow.length).map(row => ({ id: row.id, cases: row.modeA.failedOutsideAllow.slice(0, 8) })),
    identicalAndPassing: a.filter(row => !row.modeA.expectDetected && row.modeA.failed === 0).map(row => row.id),
  },
  modeB: { passing: rows.filter(row => row.modeB.verdict === 'as expected').map(row => row.id), other: rows.filter(row => row.modeB.verdict !== 'as expected').map(row => ({ id: row.id, verdict: row.modeB.verdict })) },
  checks, rows,
  addedAfterD261: { expectation: 'expect-d261.json (committed before this variant was run)', note: 'D261 新增、事後加入；不屬於 fc507fd 的預期，不計入上面的 modeA 指標', rows: addedRows },
};
console.log(JSON.stringify({ ...summary, rows: undefined }, null, 2));
if (flag === '--write') {
  writeFileSync(path.join(here, 'results.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log('written results.json');
}
