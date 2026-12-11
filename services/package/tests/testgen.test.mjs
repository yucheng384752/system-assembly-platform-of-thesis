// Tests of the integration test generator (services/package/testgen). Each mutation test changes one declared fact and
// expects the matching case to fail, so a test that cannot fail when the business rule changes does not pass review.
import assert from 'node:assert/strict';
import test from 'node:test';
import os from 'node:os';
import path from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { loadInputs, readJson, sha256 } from '../testgen/inputs.mjs';
import { MAX_VERSION, MIN_VERSION, normalizeFlow } from '../testgen/flow.mjs';
import { UNCOVERED_REASONS, derive, uncovered } from '../testgen/rules.mjs';
import { assemblyOrder, closure, mergeCatalog, pageOrder } from '../testgen/kits.mjs';
import { implementers, listItems } from '../testgen/items.mjs';
import { behaviorsOf, csvCases, expectedDefinition, expectedLink, fieldKey, uploadOutcomes } from '../testgen/forms.mjs';
import { flowRefusals, linkRefusals } from '../testgen/refusals.mjs';
import { settingDeclarations } from '../testgen/settings.mjs';
import { deliveredForms, deliveredLinks } from '../delivered-forms.mjs';
import { GENERATOR, buildPlan, itemListProblems, planProblems, planText, recompute } from '../testgen/plan.mjs';
import { runStatic } from '../testgen/run-static.mjs';
import { main } from '../testgen/index.mjs';
import { mergeHttpResult, treeSha256 } from '../testgen/http-result.mjs';

const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '../../..');
const work = mkdtempSync(path.join(os.tmpdir(), 'testgen-'));
test.after(() => rmSync(work, { recursive: true, force: true }));

const node = (id, actionId, extra = {}) => ({ id, kind: 'node', name: id, when: '', owner: '', actionId, params: {}, formIds: [], childGraphId: null, ...extra });
const flowDoc = (actions = [], over = {}) => ({ format: 'composer-aov-list', version: 8, factories: [], graphs: [{ id: 'g', name: 'g', nodes: actions.map((id, i) => node(`n${i}`, id)), edges: [] }], layout: {}, forms: [], relations: [], ...over });
const configs = readJson(path.join(repo, 'services/package/e2e/pages/configs.json')).configs;

let counter = 0;
/** Loads the real declared data of the repository for a synthetic flow and Recipe. */
function inputsFor(flow, recipe) {
  const dir = path.join(work, `case-${counter++}`);
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'flow.json'), `﻿${JSON.stringify(flow)}`);
  writeFileSync(path.join(dir, 'recipe.json'), JSON.stringify(recipe));
  return { dir, inputs: loadInputs({ flowFile: path.join(dir, 'flow.json'), recipeFile: path.join(dir, 'recipe.json'), root: repo }) };
}
const recipeOf = (name, extra = {}) => ({ name: 'demo', enabledKits: configs[name].enabledKits, ...extra });

/** Writes the system tree a correct assembler would produce for the plan's own expectations. */
function systemFor(plan, mutate = () => {}) {
  const dir = path.join(work, `system-${counter++}`);
  mkdirSync(path.join(dir, 'permissions'), { recursive: true });
  mkdirSync(path.join(dir, 'frontend/src'), { recursive: true });
  const expectOf = kind => plan.cases.filter(testCase => testCase.expect.kind === kind).map(testCase => testCase.expect);
  const state = {
    kits: expectOf('kit-set-exact')[0].kits,
    entries: expectOf('entry-directory').map(({ key, kitId, access, defaultRoles, routes }) => ({ key, kitId, access, defaultRoles, routes })),
    publicPaths: expectOf('public-path').map(({ path: route }) => route),
    tabs: [...expectOf('page-order')[0].ids],
    contracts: {},
    forms: structuredClone(Object.fromEntries(expectOf('form-definition').map(({ code, definition }) => [code, definition]))),
    links: structuredClone(expectOf('relation-link').map(({ kind, ...link }) => link)),
  };
  for (const { kit, capability, method, path: route } of expectOf('capability-provided')) (state.contracts[kit] ??= { provides: { api: [] } }).provides.api.push({ capability, method, path: route });
  mutate(state);
  writeFileSync(path.join(dir, 'system-manifest.json'), JSON.stringify({ kits: state.kits.map(kit => ({ kit })) }));
  writeFileSync(path.join(dir, 'permissions/entry_points.json'), JSON.stringify({ entryPoints: state.entries, publicPaths: state.publicPaths }));
  if (Object.keys(state.forms).length) mkdirSync(path.join(dir, 'backend/app/form_definitions_delivered'), { recursive: true });
  for (const [code, definition] of Object.entries(state.forms)) writeFileSync(path.join(dir, `backend/app/form_definitions_delivered/${code}.json`), JSON.stringify(definition));
  if (state.links) {
    mkdirSync(path.join(dir, 'backend/app/form_links_delivered'), { recursive: true });
    writeFileSync(path.join(dir, 'backend/app/form_links_delivered/form-links.json'), JSON.stringify({ links: state.links }));
  }
  for (const [kit, contract] of Object.entries(state.contracts)) {
    mkdirSync(path.join(dir, 'kits', kit), { recursive: true });
    writeFileSync(path.join(dir, 'kits', kit, 'kit.contract.json'), JSON.stringify(contract));
  }
  writeFileSync(path.join(dir, 'frontend/src/App.tsx'), state.tabs.map(id => `    { id: "${id}", label: t("tabs.${id}") },`).join('\n'));
  return dir;
}
const failing = (plan, dir) => runStatic(plan, dir).filter(result => result.status === 'fail').map(result => result.id);

test('flow: versions 5 to 9 are read, others are refused', () => {
  const v8 = normalizeFlow(flowDoc(['define-form', 'define-form', 'link-forms'], {
    forms: [{ id: 'f1', name: 'F', fields: [{ id: 'a', name: 'A', type: 'text', required: true, isKey: true, layer: 'item', sourceName: 'src' }, { id: 'b', name: 'B', type: 'text' }] }],
    relations: [{ id: 'r', from: { form: 'f1' }, to: { form: 'f2' } }],
  }));
  assert.equal(v8.version, 8);
  assert.deepEqual(v8.actionIds, ['define-form', 'link-forms'], 'actions are unique and sorted');
  assert.deepEqual(v8.forms[0].fields.map(f => [f.layer, f.required, f.isKey, f.sourceName]), [['item', true, true, 'src'], ['record', false, false, null]]);
  assert.equal(v8.relations.length, 1);
  assert.equal(normalizeFlow({ ...flowDoc(), version: MIN_VERSION }).version, MIN_VERSION);
  for (const version of [MIN_VERSION - 1, MAX_VERSION + 1, 'x', undefined]) assert.throws(() => normalizeFlow({ ...flowDoc(), version }), /不支援的流程文件版本/);
  assert.throws(() => normalizeFlow(null), /不是流程文件/);
  assert.throws(() => normalizeFlow([]), /不是流程文件/);
  assert.throws(() => normalizeFlow({ ...flowDoc(), format: 'x' }), /不是流程文件/);
  assert.throws(() => normalizeFlow({ ...flowDoc(), graphs: null }), /缺少 graphs/);
  assert.throws(() => normalizeFlow({ ...flowDoc(), forms: undefined }), /缺少 graphs/);
});

test('flow: the version 10 concession switch of a branching node is listed as unsupported', () => {
  const doc = flowDoc(['define-form'], { version: 10 });
  doc.graphs[0].nodes.push(node('n10', null, { allowConcession: true }), node('n11', null), node('n12', null));
  doc.graphs[0].edges.push({ id: 'p', from: 'n10', to: 'n11', condition: 'pass' }, { id: 'f', from: 'n10', to: 'n12', condition: 'fail' });
  const unsupported = normalizeFlow(doc).unsupported.map(entry => entry.declaration).sort();
  assert.deepEqual(unsupported, ['graph[g].edge[f].condition', 'graph[g].edge[p].condition', 'graph[g].node[n10].allowConcession']);
});

test('flow: parameters and version 9 production declarations are listed as unsupported, never dropped', () => {
  const doc = flowDoc(['define-form'], { version: 9, lines: [{ code: 'L1', name: 'line' }] });
  doc.graphs[0].nodes[0].params = { x: 1 };
  doc.graphs[0].nodes.push(node('n9', null, { params: { ignored: 1 }, childGraphByLine: { L1: 'g2' } }));
  doc.graphs[0].edges.push({ id: 'e1', from: 'n0', to: 'n9', condition: 'pass' }, { id: 'e2', from: 'n9', to: 'n0' });
  const unsupported = normalizeFlow(doc).unsupported.map(entry => `${entry.declaration}|${entry.reasonCode}`).sort();
  assert.deepEqual(unsupported, ['flow.lines|flow-v9-pending', 'graph[g].edge[e1].condition|flow-v9-pending', 'graph[g].node[n0].params|action-params', 'graph[g].node[n9].childGraphByLine|flow-v9-pending']);
  const bare = flowDoc();
  delete bare.graphs[0].nodes;
  delete bare.graphs[0].edges;
  assert.deepEqual(normalizeFlow({ ...bare, lines: [], version: 9 }).unsupported, []);
  const noFields = normalizeFlow({ ...flowDoc(), forms: [{ id: 'f', name: 'F' }] });
  assert.deepEqual(noFields.forms[0].fields, []);
});

test('inputs: BOM is stripped, hashes are of the bytes read, and the contracts of every registered Kit load', () => {
  const { dir, inputs } = inputsFor(flowDoc(), recipeOf('base'));
  assert.equal(inputs.flowSha256, sha256(readFileSync(path.join(dir, 'flow.json'))));
  assert.equal(inputs.recipeSha256, sha256(readFileSync(path.join(dir, 'recipe.json'))));
  assert.equal(inputs.flowDoc.format, 'composer-aov-list');
  assert.ok(inputs.contracts.has('platform-core-kit') && inputs.registry.length >= 12);
  assert.match(inputs.contracts.get('platform-core-kit').sha256, /^[0-9a-f]{64}$/);
});

test('rules: the Kit set derives from actions, required Kits and dependencies, and a derived Kit missing from the Recipe still gets a case', () => {
  const { inputs } = inputsFor(flowDoc(['view-logs']), recipeOf('base'));
  const spec = derive(inputs, normalizeFlow(inputs.flowDoc));
  const present = spec.cases.filter(testCase => testCase.id.startsWith('kit-set:present:')).map(testCase => testCase.id.slice('kit-set:present:'.length));
  assert.ok(present.includes('logs-ops-kit'), 'action view-logs needs logs-ops-kit although the Recipe lacks it');
  assert.ok(spec.cases.find(testCase => testCase.id === 'kit-set:present:logs-ops-kit').origin.includes('not in recipe.enabledKits'));
  assert.ok(spec.cases.find(testCase => testCase.id === 'kit-set:present:platform-core-kit').origin.includes('recipe.enabledKits'));
  assert.deepEqual(spec.cases.find(testCase => testCase.id === 'kit-set:exact').expect.kits, [...configs.base.enabledKits].sort());
});

test('rules: bad Recipe, unknown action, unknown contract and Kits without entry points are handled', () => {
  const run = (flow, recipe, patch = inputs => inputs) => { const { inputs } = inputsFor(flow, recipe); return derive(patch(inputs), normalizeFlow(inputs.flowDoc)); };
  for (const enabledKits of [undefined, [], [1], 'platform-core-kit']) assert.throws(() => run(flowDoc(), { enabledKits }), /enabledKits 必須是非空的字串陣列/);
  assert.throws(() => run(flowDoc(['no-such-action']), recipeOf('base')), /動作目錄沒有的動作/);
  assert.throws(() => run(flowDoc(), { enabledKits: ['unknown-kit'] }), /沒有這個 Kit 的契約/);
  const spec = run(flowDoc(), recipeOf('base'), inputs => ({ ...inputs, pages: {}, contracts: new Map([...inputs.contracts].map(([kit, entry]) => [kit, { ...entry, contract: { ...entry.contract, entryPoints: undefined } }])) }));
  assert.equal(spec.cases.filter(testCase => testCase.expect.kind === 'entry-directory').length, 0);
  assert.equal(spec.cases.filter(testCase => testCase.id.startsWith('entry-auth:token-required:')).length, 0, 'no entry point route of its own: no contrast case');
  assert.ok(spec.items.some(item => item.id === 'token-required:entry-permission-kit'), 'but the item is still listed');
  assert.equal(spec.cases.filter(testCase => testCase.category === 'pages').length, 2, 'the set and the order remain without pages');
});

test('rules: an unresolvable capability leaves its item without a case, and a provided but unexposed one gets the provided case', () => {
  const { inputs } = inputsFor(flowDoc(['view-logs', 'sign-in', 'trace-records']), recipeOf('all'));
  const flow = normalizeFlow(inputs.flowDoc);
  const plain = derive(inputs, flow);
  const caseOf = (spec, id) => spec.cases.find(testCase => testCase.id === id);
  const login = caseOf(plain, 'action-chain:sign-in:auth.login');
  assert.equal(login.expect.kind, 'capability-provided', 'login is provided by entry-permission-kit but is no entry point');
  assert.equal(login.expect.kit, 'entry-permission-kit');
  assert.equal(caseOf(plain, 'action-chain:view-logs:logs.list').expect.kind, 'action-chain');
  const strip = patch => ({ ...inputs, registry: inputs.registry.map(entry => ({ ...entry, capabilities: entry.capabilities.map(patch) })) });
  const unverified = derive(strip(cap => (cap.id === 'logs.list' ? { ...cap, verified: false } : cap)), flow);
  assert.equal(caseOf(unverified, 'action-chain:view-logs:logs.list'), undefined, 'no verified implementer: no case');
  assert.ok(unverified.items.some(item => item.id === 'chain:view-logs:logs.list'), 'but the item is still listed');
  const twice = { ...inputs, registry: [...inputs.registry, { kitId: 'x-kit', capabilities: [{ id: 'logs.list', verified: true, implementedBy: { kitId: 'x-kit' } }, { id: 'noimpl', verified: true }] }] };
  assert.deepEqual(implementers(twice.registry, 'logs.list'), ['logs-ops-kit', 'x-kit']);
  assert.equal(caseOf(derive(twice, flow), 'action-chain:view-logs:logs.list'), undefined, 'two implementers: no case');
  const bare = { ...inputs, contracts: new Map([...inputs.contracts].map(([kit, entry]) => [kit, { ...entry, contract: { ...entry.contract, entryPoints: [], provides: undefined } }])) };
  assert.equal(derive(bare, flow).cases.filter(testCase => testCase.category === 'action-chain').length, 0, 'neither entry point nor provides: no case');
  assert.deepEqual(uncovered('release-pipeline', 'x'), { declaration: 'x', reasonCode: 'release-pipeline', uncoveredReason: UNCOVERED_REASONS['release-pipeline'] });
  assert.equal(Object.keys(UNCOVERED_REASONS).length, 7);
  assert.ok(plain.uncovered.every(entry => !plain.items.some(item => item.id === entry.declaration)), 'uncovered holds no item');
});

test('items: forms, relations and every action and capability pair are items whether or not a case exists', () => {
  const doc = flowDoc(['sign-in'], { forms: [formOf('f1', [flowField('k', { isKey: true })]), formOf('f2', [flowField('k')])], relations: [pair('r1', 'f1', 'f2')] });
  const { inputs } = inputsFor(doc, recipeOf('base'));
  const flow = normalizeFlow(inputs.flowDoc);
  const ids = listItems(inputs, flow).items.map(item => item.id);
  for (const id of ['form:f1', 'form:f2', 'relation:r1', 'chain:sign-in:auth.login', 'kit-set:exact', 'pages:set', 'pages:order']) assert.ok(ids.includes(id), id);
  assert.equal(new Set(ids).size, ids.length);
  assert.throws(() => listItems({ ...inputs, recipe: { enabledKits: [] } }, flow), /enabledKits/);
  assert.throws(() => listItems({ ...inputs, actions: [] }, flow), /動作目錄沒有的動作/);
});

test('the coverage gate is not circular: a testable item with no case lowers the ratio and fails the gate', () => {
  // A form with detail rows whose only record field is the key: nothing to make differ, so its mismatch behaviour has no case.
  const manyForms = count => Array.from({ length: count }, (_, i) => formOf(`f${i}`, [flowField('a', { isKey: true }), flowField('b', { layer: 'item' })]));
  const { inputs } = inputsFor(flowDoc([], { forms: manyForms(30) }), recipeOf('base'));
  const plan = buildPlan(inputs);
  const verdict = recompute(plan);
  assert.equal(verdict.withoutCase.length, 30, 'the behaviour stays an item without a case');
  assert.ok(verdict.withoutCase.every(item => item.category === 'form' && item.id.endsWith(':item-layer-mismatch')));
  assert.equal(verdict.passed, false, '30 items without cases are far below 95 percent');
  const few = buildPlan(inputsFor(flowDoc([], { forms: manyForms(1) }), recipeOf('base')).inputs);
  assert.equal(recompute(few).withoutCase.length, 1);
  assert.equal(recompute(few).passed, true, 'one item in a hundred and some is within the 5 percent');
  const overlapping = { ...plan, uncovered: [{ ...plan.uncovered[0], declaration: 'form:f0:item-layer-mismatch' }] };
  assert.match(planProblems(overlapping).join('|'), /uncovered 的 declaration 與可測項目重疊/);
});

test('kits: the catalog merge, the needed-Kit closure and the page order are written independently and give the documented results', () => {
  const suite = { kits: [{ id: 'a-kit', required: true, dependencies: [] }, { id: 'old-kit', required: true, dependencies: ['a-kit'] }, { id: 'b-kit', dependencies: ['old-kit', 'a-kit'] }, { id: 'c-kit' }] };
  const overlay = { replacements: { 'old-kit': 'new-kit' }, extraDependencies: { 'c-kit': ['b-kit', 'b-kit'] }, add: [{ id: 'new-kit', required: true, dependencies: ['a-kit'] }] };
  const catalog = mergeCatalog(suite, overlay);
  assert.deepEqual([...catalog.keys()], ['a-kit', 'b-kit', 'c-kit', 'new-kit'], 'a replaced Kit leaves, added Kits join');
  assert.deepEqual(catalog.get('b-kit').dependencies, ['new-kit', 'a-kit'], 'a dependency on a replaced Kit points to its replacement');
  assert.deepEqual(catalog.get('c-kit').dependencies, ['b-kit'], 'duplicates are dropped');
  assert.equal(catalog.get('c-kit').required, false);
  assert.equal(mergeCatalog({ kits: [{ id: 'z-kit' }] }, {}).get('z-kit').required, false, 'an overlay without fields changes nothing');
  assert.deepEqual([...closure(catalog, new Map([['c-kit', 'seed']])).entries()], [['c-kit', 'seed'], ['a-kit', 'catalog marks it required'], ['new-kit', 'catalog marks it required'], ['b-kit', 'dependency of c-kit']]);
  assert.deepEqual(assemblyOrder(['u', 'a', 'm']), ['a', 'm', 'u']);
  const pages = { 'b-kit': [{ id: 'b1' }, { id: 'b2' }], 'a-kit': [{ id: 'a1' }] };
  assert.deepEqual(pageOrder(pages, ['b-kit', 'a-kit', 'none-kit'], []), ['a1', 'b1', 'b2'], 'Kits by name, pages in file order');
  assert.deepEqual(pageOrder(pages, ['b-kit', 'a-kit'], ['b2']), ['b2', 'a1', 'b1'], 'navigation first, the rest in default order');
});

test('rules: the chain action, capability, Kit and entry point is one case per required capability', () => {
  const { inputs } = inputsFor(flowDoc(['view-logs']), recipeOf('logs'));
  const spec = derive(inputs, normalizeFlow(inputs.flowDoc));
  const chain = spec.cases.filter(testCase => testCase.category === 'action-chain');
  assert.ok(chain.length >= 1);
  assert.equal(chain[0].expect.kind, 'action-chain');
  assert.equal(chain[0].expect.kit, 'logs-ops-kit');
});

test('plan: equal inputs give equal bytes, the plan passes its own checks, and the coverage is recomputed, not stored', () => {
  const { inputs } = inputsFor(flowDoc(['view-logs', 'define-form']), recipeOf('logs', { frontendNavigation: [{ tab: 'logs', kit: 'logs-ops-kit', labelKey: 'tabs.logs' }] }));
  const plan = buildPlan(inputs);
  assert.equal(planText(plan), planText(buildPlan(inputs)));
  assert.equal(plan.source.generator, GENERATOR);
  assert.deepEqual(planProblems(plan), []);
  assert.deepEqual(Object.keys(plan.coverage), ['threshold', 'items']);
  assert.ok(plan.cases.some(testCase => testCase.id === 'pages:order'));
  const verdict = recompute(plan);
  assert.equal(verdict.denominator, plan.coverage.items.length);
  assert.equal(verdict.numerator, verdict.denominator);
  assert.equal(verdict.uncoveredCount, plan.uncovered.length);
  assert.equal(verdict.ratio, 1);
  assert.equal(verdict.passed, true);
  assert.deepEqual(verdict.withoutCase, []);
  assert.deepEqual(plan.roles, [...plan.roles].sort());
});

/** A plan with the given number of items, the first `covered` of which have a case. */
function countedPlan(total, covered) {
  const base = buildPlan(inputsFor(flowDoc(), recipeOf('base')).inputs);
  const items = Array.from({ length: total }, (_, i) => ({ id: `kit:k${i}`, category: 'kit-set', declaration: `decl-${i}`, layer: 'static' }));
  const template = base.cases.find(testCase => testCase.category === 'kit-set');
  const cases = items.slice(0, covered).map((item, i) => ({ ...template, id: `c${i}`, item: item.id }));
  return { ...base, coverage: { threshold: 0.95, items }, cases };
}

test('recompute: the 0.95 boundary is exact, and below it the plan does not pass', () => {
  assert.equal(recompute(countedPlan(100, 95)).passed, true, '95 of 100 is exactly 95 percent');
  assert.equal(recompute(countedPlan(100, 94)).passed, false);
  assert.equal(recompute(countedPlan(20, 19)).passed, true);
  assert.equal(recompute(countedPlan(21, 19)).passed, false);
  const verdict = recompute(countedPlan(10, 7));
  assert.deepEqual([verdict.numerator, verdict.denominator, verdict.withoutCase.map(item => item.id)], [7, 10, ['kit:k7', 'kit:k8', 'kit:k9']]);
});

test('recompute: an empty item list never passes, and an inconsistent plan is refused', () => {
  const plan = countedPlan(3, 3);
  assert.throws(() => recompute({ ...plan, coverage: { threshold: 0.95, items: [] }, cases: [] }), /計畫檔不合格/);
  assert.throws(() => recompute({ ...plan, coverage: { threshold: 0.9, items: plan.coverage.items } }), /計畫檔不合格/);
  const outside = { ...plan, cases: [...plan.cases, { ...plan.cases[0], id: 'extra', item: 'kit:not-listed' }] };
  assert.match(planProblems(outside)[0], /不在可測項目清單/);
  assert.throws(() => recompute(outside), /不在可測項目清單/);
  const mismatch = { ...plan, cases: [{ ...plan.cases[0], category: 'pages' }, ...plan.cases.slice(1)] };
  assert.match(planProblems(mismatch)[0], /類別 pages 與項目 kit:k0 的類別 kit-set 不同/);
  assert.match(planProblems({ ...plan, cases: [...plan.cases, plan.cases[0]] }).join('|'), /案例編號重複/);
  assert.match(planProblems({ ...plan, coverage: { threshold: 0.95, items: [...plan.coverage.items, plan.coverage.items[0]] } }).join('|'), /可測項目編號重複/);
  const twin = [plan.uncovered[0], plan.uncovered[0]];
  assert.match(planProblems({ ...plan, uncovered: twin }).join('|'), /uncovered 的 declaration 重複/);
  assert.ok(planProblems({ ...plan, cases: [{ ...plan.cases[0], item: 'bad item' }] }).length);
  assert.ok(planProblems({ ...plan, uncovered: [{ ...plan.uncovered[0], uncoveredReason: ' ' }] }).length);
  assert.ok(planProblems({ ...plan, uncovered: [{ ...plan.uncovered[0], reasonCode: 'other' }] }).length);
  assert.ok(planProblems({ ...plan, source: { ...plan.source, contracts: [{ kit: 'Bad', sha256: plan.source.flow.sha256 }] } }).length);
});

test('golden: for each of the 12 combinations of configs.json the generated page set and Kit set equal the hand-written expectation', () => {
  assert.equal(Object.keys(configs).length, 12);
  for (const [name, config] of Object.entries(configs)) {
    const { inputs } = inputsFor(flowDoc(), recipeOf(name, config.navigation ? { frontendNavigation: config.navigation } : {}));
    const plan = buildPlan(inputs);
    const expectOf = id => plan.cases.find(testCase => testCase.id === id).expect;
    assert.deepEqual(expectOf('pages:set').ids, [...config.pages].sort(), `${name}: pages`);
    assert.deepEqual(expectOf('pages:order').ids, config.pages, `${name}: tab order as written in configs.json, not sorted`);
    assert.deepEqual(expectOf('kit-set:exact').kits, [...config.enabledKits].sort(), `${name}: kits`);
    assert.equal(recompute(plan).passed, true);
  }
});

test('static executor: a system that matches the plan passes every case', () => {
  const { inputs } = inputsFor(flowDoc(['view-logs']), recipeOf('logs', { frontendNavigation: configs.logs.navigation }));
  const plan = buildPlan(inputs);
  const results = runStatic(plan, systemFor(plan));
  assert.equal(results.length, plan.cases.filter(testCase => testCase.layer === 'static').length);
  assert.deepEqual(results.filter(result => result.status === 'fail'), []);
});

test('static executor mutations: each changed fact turns its own case red', () => {
  const { inputs } = inputsFor(flowDoc(['view-logs']), recipeOf('logs', { frontendNavigation: configs.logs.navigation }));
  const plan = buildPlan(inputs);
  const failsWith = (mutate, id) => assert.ok(failing(plan, systemFor(plan, mutate)).includes(id), `expected ${id} to fail`);
  failsWith(state => { state.kits = state.kits.filter(kit => kit !== 'logs-ops-kit'); }, 'kit-set:present:logs-ops-kit');
  failsWith(state => { state.kits = [...state.kits, 'mod-subscription-kit']; }, 'kit-set:exact');
  failsWith(state => { state.tabs = state.tabs.filter(id => id !== 'logs'); }, 'pages:present:logs');
  failsWith(state => { state.tabs = [...state.tabs, 'extra']; }, 'pages:set');
  failsWith(state => { state.tabs = [...state.tabs].reverse(); }, 'pages:order');
  const key = plan.cases.find(testCase => testCase.expect.kind === 'entry-directory' && testCase.expect.access === 'read' && testCase.expect.defaultRoles.length > 1).expect.key;
  const entryCase = `entry-auth:directory:${key}`;
  failsWith(state => { state.entries = state.entries.filter(entry => entry.key !== key); }, entryCase);
  failsWith(state => { state.entries.find(entry => entry.key === key).kitId = 'other-kit'; }, entryCase);
  failsWith(state => { state.entries.find(entry => entry.key === key).access = 'write'; }, entryCase);
  failsWith(state => { state.entries.find(entry => entry.key === key).defaultRoles = ['admin']; }, entryCase);
  failsWith(state => { state.entries.find(entry => entry.key === key).routes = []; }, entryCase);
  const chain = plan.cases.find(testCase => testCase.category === 'action-chain');
  failsWith(state => { state.kits = state.kits.filter(kit => kit !== chain.expect.kit); }, chain.id);
  failsWith(state => { state.entries = state.entries.filter(entry => entry.key !== chain.expect.entryKey); }, chain.id);
});

test('static executor: a capability the contract must provide is checked in the system copy of the contract', () => {
  const { inputs } = inputsFor(flowDoc(['sign-in']), recipeOf('base'));
  const plan = buildPlan(inputs);
  const id = 'action-chain:sign-in:auth.login';
  assert.equal(plan.cases.find(testCase => testCase.id === id).expect.kind, 'capability-provided');
  assert.deepEqual(failing(plan, systemFor(plan)), []);
  const fails = mutate => assert.ok(failing(plan, systemFor(plan, mutate)).includes(id));
  fails(state => { state.contracts = {}; });
  fails(state => { state.contracts['entry-permission-kit'].provides.api = []; });
  fails(state => { state.contracts['entry-permission-kit'].provides.api[0].path = '/other'; });
  fails(state => { state.kits = state.kits.filter(kit => kit !== 'entry-permission-kit'); });
});

test('static executor: unreadable files and unknown expectations fail loudly', () => {
  const { inputs } = inputsFor(flowDoc(['view-logs']), recipeOf('logs', { frontendNavigation: configs.logs.navigation }));
  const plan = buildPlan(inputs);
  const empty = path.join(work, 'empty');
  mkdirSync(empty);
  const results = runStatic(plan, empty);
  assert.ok(results.filter(result => result.id !== 'forms:set').every(result => result.status === 'fail' && /讀不到/.test(result.message)));
  assert.equal(results.find(result => result.id === 'forms:set').status, 'pass', 'no delivered forms is the empty set a flow without forms expects');
  const unknown = { ...plan, cases: [{ ...plan.cases[0], expect: { kind: 'nope' } }] };
  assert.match(runStatic(unknown, systemFor(plan))[0].message, /不認得的預期種類/);
  assert.equal(runStatic({ cases: [{ layer: 'http', id: 'x', item: 'y', expect: {} }] }, empty).length, 0, 'http cases are not run here');
});

test('command line: generate writes a plan, run-static gates on cases and coverage, usage errors exit 2', () => {
  const dir = path.join(work, 'cli');
  mkdirSync(dir);
  const flow = path.join(dir, 'flow.json'), recipe = path.join(dir, 'recipe.json'), out = path.join(dir, 'plan.json');
  writeFileSync(flow, JSON.stringify(flowDoc(['view-logs'])));
  writeFileSync(recipe, JSON.stringify(recipeOf('logs', { frontendNavigation: configs.logs.navigation })));
  const run = args => { const lines = [], errors = []; const code = main(args, { out: line => lines.push(line), err: line => errors.push(line) }); return { code, lines, errors }; };
  const generated = run(['generate', '--flow', flow, '--recipe', recipe, '--out', out]);
  assert.equal(generated.code, 0);
  assert.match(generated.lines[0], /^cases \d+, items covered (\d+)\/\1, uncovered \d+$/);
  const plan = JSON.parse(readFileSync(out, 'utf8'));
  const good = run(['run-static', '--plan', out, '--system', systemFor(plan)]);
  assert.equal(good.code, 3, 'the public route items (D261) are HTTP items, so no real plan passes before stage 3');
  assert.ok(good.lines.at(-1).startsWith('RESULT incomplete'));
  const bad = run(['run-static', '--plan', out, '--system', systemFor(plan, state => { state.kits = []; })]);
  assert.equal(bad.code, 1);
  assert.ok(bad.lines.some(line => line.startsWith('FAIL kit-set:')) && bad.lines.some(line => line.includes('cases failed')));
  const thin = { ...plan, coverage: { ...plan.coverage, items: [...plan.coverage.items, ...Array.from({ length: 40 }, (_, i) => ({ id: `kit:ghost${i}`, category: 'kit-set', declaration: `ghost-decl-${i}`, layer: 'static' }))] } };
  writeFileSync(path.join(dir, 'thin.json'), JSON.stringify(thin));
  const lowCoverage = run(['run-static', '--plan', path.join(dir, 'thin.json'), '--system', systemFor(plan)]);
  assert.equal(lowCoverage.code, 1);
  assert.ok(lowCoverage.lines.some(line => line.startsWith('NO CASE kit:ghost')) && lowCoverage.lines.some(line => line.includes('coverage below 95%')));
  for (const argv of [[], ['nope'], ['generate'], ['generate', '--flow', flow], ['generate', '--flow', flow, '--flow', flow, '--recipe', recipe, '--out', out], ['generate', '--bad', 'x', '--recipe', recipe, '--out', out], ['run-static', '--plan', out]]) {
    const result = run(argv);
    assert.equal(result.code, 2, argv.join(' '));
    assert.match(result.errors[0], /usage/);
  }
  assert.equal(run(['generate', '--flow', path.join(dir, 'missing.json'), '--recipe', recipe, '--out', out]).code, 2);
  const broken = path.join(dir, 'broken.json');
  writeFileSync(broken, JSON.stringify({ ...flowDoc(), version: 3 }));
  assert.match(run(['generate', '--flow', broken, '--recipe', recipe, '--out', out]).errors[0], /不支援的流程文件版本/);
  const nonError = main(['run-static', '--plan', out, '--system', dir], { out() {}, err() {} });
  assert.equal(nonError, 1, 'a directory without a system fails its cases');
  const throwsString = main(['run-static', '--plan', out, '--system', dir], { out() { throw 'plain string'; }, err() {} });
  assert.equal(throwsString, 2);
});

const field = (id, over = {}) => ({ id, name: `N ${id}`, type: 'text', required: false, isKey: false, layer: 'record', sourceName: null, validation: {}, ...over });
const flowField = (id, over = {}) => ({ id, name: `N ${id}`, type: 'text', required: false, isKey: false, ...over });
const formOf = (id, fields) => ({ id, name: `Form ${id}`, fields });
/** A normalized form written back as the flow document carries it. */
const rawForm = form => ({ id: form.id, name: form.name, fields: form.fields.map(f => ({ id: f.id, name: f.name, type: f.type, required: f.required, isKey: f.isKey, layer: f.layer, ...(f.sourceName ? { sourceName: f.sourceName } : {}), ...(Object.keys(f.validation).length ? { validation: f.validation } : {}) })) });

test('forms: the expected definition follows the flow: keys, layers, limits, options and the source column title', () => {
  const form = normalizeFlow(flowDoc([], { forms: [formOf('f-1', [
    flowField('lot-no', { required: true, isKey: true, sourceName: ' LOT ' }),
    flowField('thickness', { type: 'decimal', validation: { minimum: 1.5, maximum: 9 } }),
    flowField('grade', { validation: { allowedValues: ['A', 'B'] } }),
    flowField('qty', { type: 'integer', layer: 'item', validation: { maxLength: 5 } }),
    flowField('note', { type: 'boolean', validation: { minimum: 1, allowedValues: ['x'] } }),
  ])] })).forms[0];
  const definition = expectedDefinition(form);
  assert.equal(definition.code, 'f-1');
  assert.deepEqual(definition.uniqueKeyFields, ['lot_no']);
  assert.deepEqual(definition.recordFields[0], { fieldKey: 'lot_no', sourceName: ' LOT ', label: 'N lot-no', type: 'string', required: true });
  assert.deepEqual([definition.recordFields[1].min, definition.recordFields[1].max, definition.recordFields[1].type], ['1.5', '9', 'decimal']);
  assert.deepEqual(definition.recordFields[2].options, ['A', 'B']);
  assert.deepEqual(definition.itemFields.map(f => f.fieldKey), ['qty']);
  assert.equal(definition.recordFields[3].min, undefined, 'a limit on a non-number field is not carried');
  assert.equal(definition.recordFields[3].options, undefined, 'options only on text fields');
  assert.equal(expectedDefinition(formOf('g', [field('a')])).itemFields, null);
  assert.equal(fieldKey('a-b-c'), 'a_b_c');
});

test('forms: a relation becomes a link on record fields, and none when an end is missing or on the detail layer', () => {
  const doc = flowDoc([], { forms: [formOf('f1', [flowField('k', { isKey: true }), flowField('d', { layer: 'item' })]), formOf('f2', [flowField('k-2')])],
    relations: [{ id: 'r1', from: { formId: 'f1', fieldId: 'k' }, to: { formId: 'f2', fieldId: 'k-2' } }, { id: 'r2', from: { formId: 'f1', fieldId: 'd' }, to: { formId: 'f2', fieldId: 'k-2' } },
      { id: 'r3', from: { formId: 'nope', fieldId: 'k' }, to: { formId: 'f2', fieldId: 'k-2' } }, { id: 'r4', from: { formId: 'f1', fieldId: 'zzz' }, to: { formId: 'f2', fieldId: 'k-2' } }, { id: 'r5', from: null, to: {} }] });
  const flow = normalizeFlow(doc);
  assert.deepEqual(expectedLink(flow, flow.relations[0]), { relationId: 'r1', fromCode: 'f1', toCode: 'f2', rules: [{ from: 'k', to: 'k_2' }], sortOrder: 0 });
  for (const relation of flow.relations.slice(1)) assert.equal(expectedLink(flow, relation), null, relation.id);
});

test('forms: behaviours are items only an HTTP case can cover: one per declared rule, the detail layer and the duplicate key', () => {
  const form = normalizeFlow(flowDoc([], { forms: [formOf('f1', [
    flowField('lot', { required: true, isKey: true }), flowField('thick', { type: 'decimal', validation: { minimum: 2, maximum: 5 } }),
    flowField('grade', { validation: { allowedValues: ['A', 'B'] } }), flowField('when', { type: 'date' }), flowField('flag', { type: 'boolean' }), flowField('roll', { layer: 'item' }),
  ])] })).forms[0];
  assert.deepEqual(behaviorsOf(form).map(entry => entry.key), ['valid-file', 'lot:required', 'thick:type', 'thick:minimum', 'thick:maximum', 'grade:allowed', 'when:type', 'flag:type', 'item-layer-accept', 'item-layer-mismatch']);
  const flat = normalizeFlow(flowDoc([], { forms: [formOf('f2', [flowField('k', { isKey: true }), flowField('v')])] })).forms[0];
  assert.deepEqual(behaviorsOf(flat).map(entry => entry.key), ['valid-file', 'duplicate-key']);
  assert.deepEqual(behaviorsOf(formOf('f3', [field('only')])).map(entry => entry.key), ['valid-file'], 'no key, no duplicate-key behaviour');
  const { inputs } = inputsFor(flowDoc([], { forms: [rawForm(form)] }), recipeOf('base'));
  const plan = buildPlan(inputs);
  const items = plan.coverage.items.filter(item => item.id.startsWith('form:f1:'));
  assert.equal(items.length, 10);
  assert.ok(items.every(item => item.layer === 'http' && item.category === 'form'));
  assert.equal(plan.coverage.items.find(item => item.id === 'form:f1').layer, 'static');
  assert.equal(plan.coverage.items.find(item => item.id === 'forms:set').layer, 'static');
  const verdict = recompute(plan);
  assert.equal(verdict.pendingHttp.filter(item => item.category === 'form').length, 9, 'with a case but only an HTTP case: counted, not verified');
  assert.deepEqual(verdict.withoutCase.map(item => item.id), ['form:f1:item-layer-mismatch'], 'no loose record field to make differ: the behaviour has no case');
  const staticOnHttp = { ...plan, cases: [...plan.cases, { ...plan.cases.find(testCase => testCase.layer === 'static' && testCase.category === 'form'), id: 'sneaky', item: 'form:f1:valid-file' }] };
  assert.match(planProblems(staticOnHttp).join('|'), /只能由 http 案例覆蓋/);
});

test('forms: the synthetic CSV files cover valid, required, type, limits at and beyond the boundary, options and detail rows, and name where a reject must point', () => {
  const form = normalizeFlow(flowDoc([], { forms: [formOf('f1', [
    flowField('lot', { required: true, isKey: true }), flowField('free'),
    flowField('thick', { type: 'decimal', required: true, validation: { minimum: 2, maximum: 5 } }),
    flowField('count', { type: 'integer', validation: { minimum: 3 } }),
    flowField('when', { type: 'date' }), flowField('grade', { validation: { allowedValues: ['A', 'B'] } }),
    flowField('flag', { type: 'boolean' }),
    flowField('roll', { layer: 'item', required: true }),
    flowField('qty', { layer: 'item', type: 'integer', validation: { maximum: 1 } }),
  ])] })).forms[0];
  const cases = csvCases(form, OUTCOMES);
  const byId = Object.fromEntries(cases.map(c => [c.id.slice('form-csv:f1:'.length), c]));
  assert.equal(byId.valid.expect.outcome, 'accept');
  assert.equal(byId.valid.item, 'form:f1:valid-file');
  assert.equal(byId.valid.expect.csv, 'N lot,N free,N thick,N count,N when,N grade,N flag,N roll,N qty\nvalue-1,value-1,2,3,2026-01-15,A,true,value-1,1\n');
  assert.deepEqual(['lot:required', 'thick:required', 'roll:required'].map(k => byId[k].expect.outcome), ['reject', 'reject', 'reject']);
  assert.deepEqual(byId['lot:required'].expect, { kind: 'csv-import', formCode: 'f1', outcome: 'reject', rule: 'required', csv: byId['lot:required'].expect.csv, status: 422, reports: ['row', 'field'], field: 'lot', row: 1 });
  assert.equal(byId['free:required'], undefined, 'an optional field has no required case');
  assert.deepEqual(['at-minimum', 'below-minimum', 'at-maximum', 'above-maximum'].map(k => byId[`thick:${k}`].expect.outcome), ['accept', 'reject', 'accept', 'reject']);
  assert.deepEqual([byId['thick:below-minimum'].item, byId['thick:at-minimum'].item, byId['thick:above-maximum'].item, byId['thick:at-maximum'].item], ['form:f1:thick:minimum', 'form:f1:thick:minimum', 'form:f1:thick:maximum', 'form:f1:thick:maximum']);
  assert.match(byId['thick:below-minimum'].expect.csv, /,1,/);
  assert.match(byId['thick:above-maximum'].expect.csv, /,6,/);
  assert.deepEqual([byId['thick:below-minimum'].expect.status, byId['thick:below-minimum'].expect.field, byId['thick:below-minimum'].expect.row], [422, 'thick', 1]);
  assert.equal(byId['count:above-maximum'], undefined, 'no maximum, no case');
  assert.deepEqual(['count:type', 'thick:type', 'when:type', 'flag:type'].map(k => byId[k].expect.outcome), ['reject', 'reject', 'reject', 'reject'], 'every typed field has a type case, boolean included');
  assert.match(byId['when:type'].expect.csv, /not-a-date/);
  assert.match(byId['flag:type'].expect.csv, /not-a-boolean/);
  assert.equal(byId['grade:not-allowed'].expect.outcome, 'reject');
  assert.equal(byId['item-rows'].expect.outcome, 'accept');
  const [, first, second] = byId['item-rows'].expect.csv.trim().split('\n');
  assert.notEqual(first, second, 'two detail rows differ in their detail values');
  assert.deepEqual([first.split(',').slice(0, 7).join(','), second.split(',').slice(0, 7).join(',')].filter((v, i, all) => v === all[0]).length, 2, 'the record fields agree');
  assert.equal(byId['item-rows'].item, 'form:f1:item-layer-accept');
  assert.deepEqual([byId['item-record-mismatch'].expect.outcome, byId['item-record-mismatch'].expect.status, byId['item-record-mismatch'].expect.field, byId['item-record-mismatch'].expect.row], ['reject', 422, 'free', 2]);
  assert.match(byId['item-record-mismatch'].expect.csv, /other-record-value/);
  assert.equal(byId['duplicate-key'], undefined, 'a form with detail rows accepts the same key on several rows');
  assert.ok(cases.every(c => c.expect.kind === 'csv-import' && c.expect.formCode === 'f1' && c.item.startsWith('form:f1:')));
  assert.ok(cases.every(c => (c.expect.outcome === 'reject') === (c.expect.status === 422) && (c.expect.outcome === 'reject') === (typeof c.expect.row === 'number')), 'every reject names status, field and row; accepts do not');
});

test('forms: the duplicate key on a form without detail rows is rejected, quoting, a missing loose field, and the valid value of a maximum-only field', () => {
  const flat = normalizeFlow(flowDoc([], { forms: [formOf('f1', [flowField('a', { sourceName: 'A, "B"', isKey: true }), flowField('b', { type: 'integer', validation: { maximum: 7 } })])] })).forms[0];
  const cases = csvCases(flat, OUTCOMES);
  const quoted = ['"', 'A, ', '""', 'B', '""', '"', ',N b\n'].join('');
  assert.ok(cases[0].expect.csv.startsWith(quoted), 'a title with a comma and quotes is quoted');
  const dup = cases.find(c => c.id.endsWith(':duplicate-key'));
  assert.deepEqual([dup.expect.outcome, dup.expect.status, dup.expect.reports, dup.expect.field, dup.expect.row, dup.item], ['reject', 409, ['row'], undefined, 2, 'form:f1:duplicate-key'], 'a repeated key is key-taken: 409, and only the row is reported');
  assert.equal(dup.expect.csv.trim().split('\n')[1], dup.expect.csv.trim().split('\n')[2], 'the same key twice');
  assert.equal(cases[0].expect.csv.split('\n')[1], 'value-1,7', 'with only a maximum the valid value is the maximum');
  const tricky = normalizeFlow(flowDoc([], { forms: [formOf('f2', [flowField('a', { isKey: true }), flowField('b', { layer: 'item', type: 'integer' })])] })).forms[0];
  assert.equal(csvCases(tricky, OUTCOMES).some(c => c.id.endsWith('item-record-mismatch')), false, 'the only record field is the key: nothing to make differ');
  assert.ok(behaviorsOf(tricky).some(entry => entry.key === 'item-layer-mismatch'), 'but the behaviour stays an item, so the report lists it without a case');
  const { inputs } = inputsFor(flowDoc([], { forms: [rawForm(tricky)] }), recipeOf('base'));
  assert.deepEqual(recompute(buildPlan(inputs)).withoutCase.map(item => item.id), ['form:f2:item-layer-mismatch']);
  const plain = csvCases(normalizeFlow(flowDoc([], { forms: [formOf('h', [flowField('x', { type: 'decimal' }), flowField('y', { validation: { allowedValues: ['only'] } })])] })).forms[0], OUTCOMES);
  assert.equal(plain[0].expect.csv.split('\n')[1], '1,only');
});

/** What the registry declares for the failures of the upload route (D262), written out here by hand so the tests do not read the file they check. */
const OUTCOMES = { 'row-invalid': { status: 422, reports: ['row', 'field'] }, 'key-taken': { status: 409, reports: ['row'] } };

// D262. Why: the status a refused file must get is a decided design (D216, contract decision 7), not something the code can be asked:
// a person declares it in the registry and the generator reads it, so a wrong declaration shows as a plan the system disagrees with.
test('forms: a reject case takes its status and what it reports from the declaration, never from a built-in value', () => {
  const flat = normalizeFlow(flowDoc([], { forms: [formOf('f1', [flowField('a', { isKey: true, required: true }), flowField('b', { type: 'integer' })])] })).forms[0];
  const odd = { 'row-invalid': { status: 418, reports: ['row'] }, 'key-taken': { status: 412, reports: ['row', 'field'] } };
  const byId = Object.fromEntries(csvCases(flat, odd).map(c => [c.id.slice('form-csv:f1:'.length), c.expect]));
  assert.deepEqual([byId['a:required'].status, byId['a:required'].reports, 'field' in byId['a:required']], [418, ['row'], false], 'row-invalid as declared: no field is claimed');
  assert.deepEqual([byId['duplicate-key'].status, byId['duplicate-key'].reports, byId['duplicate-key'].field, byId['duplicate-key'].row], [412, ['row', 'field'], 'a', 2], 'key-taken as declared, with the field it now reports');
  const noRow = csvCases(flat, { ...odd, 'row-invalid': { status: 422, reports: ['field'] } }).find(c => c.id.endsWith('b:type')).expect;
  assert.deepEqual([noRow.status, noRow.reports, noRow.field, 'row' in noRow], [422, ['field'], 'b', false]);
  const copied = csvCases(flat, OUTCOMES).find(c => c.id.endsWith('a:required')).expect;
  assert.notEqual(copied.reports, OUTCOMES['row-invalid'].reports, 'the plan gets its own copy of the declaration');
});

// Codex review 2026-12-11. Why: a field id comes from the person's flow, so it can be any word; one that is also the name of something every
// object inherits (`constructor`, `toString`) must still get its own valid value, not the inherited function printed into the CSV.
test('forms: a field id that is an inherited object property still gets its valid value in the cases', () => {
  const form = normalizeFlow(flowDoc([], { forms: [formOf('f1', [flowField('k', { isKey: true, required: true }), flowField('constructor', { required: true }), flowField('toString', { type: 'integer' }), flowField('__proto__'), flowField('hasOwnProperty')])] })).forms[0];
  const cases = csvCases(form, OUTCOMES);
  assert.ok(cases.length > 0);
  for (const testCase of cases) assert.doesNotMatch(testCase.expect.csv, /native code|\[object|function/, `${testCase.id} carries only data values`);
  const accept = cases.find(testCase => testCase.expect.outcome === 'accept');
  assert.ok(accept.expect.csv.split('\n')[1].split(',').every(value => value.length > 0 && !value.includes('(')), 'every column of the valid row has a plain value');
  // The case that changes one field changes only that field: the same row with the value of `constructor` replaced.
  const missing = cases.find(testCase => testCase.id.endsWith('constructor:required'));
  assert.equal(missing.expect.csv.split('\n')[1].split(',')[form.fields.findIndex(field => field.id === 'constructor')], '', 'the required field is the empty one');
});

// Codex review 2026-12-11. Why: the refusal case for allowed values must really be outside the list; a list that holds the old fixed
// stand-in made the accept and the refuse case the same file with opposite expectations.
test('forms: the value that must be refused is never one of the allowed values, even when the list holds the usual stand-in', () => {
  const byList = list => {
    const form = normalizeFlow(flowDoc([], { forms: [formOf('f1', [flowField('k', { isKey: true, required: true }), flowField('g', { validation: { allowedValues: list } })])] })).forms[0];
    return csvCases(form, OUTCOMES);
  };
  const valueOf = testCase => testCase.expect.csv.split('\n')[1].split(',')[1];
  for (const list of [['A', 'B'], ['not-an-allowed-value'], ['not-an-allowed-value', 'not-an-allowed-value-x', 'not-an-allowed-value-x-x']]) {
    const cases = byList(list);
    const refused = valueOf(cases.find(testCase => testCase.id.endsWith('g:not-allowed')));
    assert.ok(!list.includes(refused), `${refused} is outside ${JSON.stringify(list)}`);
    const accepted = valueOf(cases.find(testCase => testCase.expect.outcome === 'accept'));
    assert.ok(list.includes(accepted), 'the accept case uses a value of the list');
    assert.notEqual(accepted, refused, 'the accept and the refuse case are not the same file');
  }
  assert.equal(valueOf(byList(['A', 'B']).find(testCase => testCase.id.endsWith('g:not-allowed'))), 'not-an-allowed-value', 'a list without the stand-in keeps the usual value, so existing plans do not change');
});

test('forms: the generator reads the failures of the upload route from the real registry and fails loudly when they are not declared', () => {
  const real = readJson(path.join(repo, 'config/registry/generic-forms-kit.json'));
  const upload = real.capabilities.find(capability => capability.id === 'forms.upload');
  assert.deepEqual(uploadOutcomes([real]), { 'row-invalid': { case: 'row-invalid', status: 422, reports: ['row', 'field'] }, 'key-taken': { case: 'key-taken', status: 409, reports: ['row'] } });
  assert.deepEqual(upload.outcomes.map(outcome => outcome.case), ['row-invalid', 'key-taken']);
  assert.throws(() => uploadOutcomes([]), /沒有登錄 forms\.upload/);
  assert.throws(() => uploadOutcomes([{ capabilities: [{ id: 'forms.upload' }] }]), /沒有宣告 outcomes 的 row-invalid/);
  assert.throws(() => uploadOutcomes([{ capabilities: [{ id: 'forms.upload', outcomes: [{ case: 'row-invalid', status: 422, reports: ['row'] }] }] }]), /沒有宣告 outcomes 的 key-taken/);
  // The failure text of the capability's mService names the declared statuses, so the prose and the declaration cannot drift apart unseen.
  const service = real.mServices.find(entry => entry.provides.includes('forms.upload'));
  assert.ok(service && real.functions.some(entry => entry.id === service.functions[0] && entry.source.symbol === 'upload_csv'));
  for (const outcome of upload.outcomes) assert.ok(service.failure.includes(String(outcome.status)), `the failure text names ${outcome.status}`);
  assert.match(service.failure, /同時出現時以 422 為準/);
  // The plan built for a flow with a form carries the declared statuses; a registry without them stops the generator, with no fallback to 422.
  const flow = flowDoc([], { forms: [rawForm(normalizeFlow(flowDoc([], { forms: [formOf('f1', [flowField('k', { isKey: true }), flowField('v', { type: 'integer', required: true })])] })).forms[0])] });
  const { inputs } = inputsFor(flow, recipeOf('base'));
  const plan = buildPlan(inputs);
  const statusOf = suffix => plan.cases.find(testCase => testCase.id === `form-csv:f1:${suffix}`).expect.status;
  assert.deepEqual([statusOf('duplicate-key'), statusOf('v:required')], [409, 422]);
  const without = { ...inputs, registry: inputs.registry.map(entry => ({ ...entry, capabilities: entry.capabilities.map(capability => capability.id === 'forms.upload' ? { ...capability, outcomes: undefined } : capability) })) };
  assert.throws(() => buildPlan(without), /沒有宣告 outcomes/);
  assert.throws(() => buildPlan({ ...inputs, registry: inputs.registry.map(entry => ({ ...entry, capabilities: entry.capabilities.filter(capability => capability.id !== 'forms.upload') })) }), /沒有登錄 forms\.upload/);
  const noForms = inputsFor(flowDoc(['sign-in']), recipeOf('base')).inputs;
  assert.doesNotThrow(() => buildPlan({ ...noForms, registry: [] }), 'a flow with no form needs no upload declaration');
});

const kitFormsOf = (...codes) => new Map(codes.map(code => [code, `Kit form ${code}`]));
/** What the delivery says about a flow document: throws for the forms (always) and for the relations (when the link Kit is selected). */
function deliveryRefuses(doc, kitForms, linkKit) {
  const bytes = JSON.stringify(doc);
  try { deliveredForms(bytes, kitForms); if (linkKit) deliveredLinks(bytes); return false; } catch { return true; }
}
const keyed = (id, extra = []) => formOf(id, [flowField('k', { isKey: true }), ...extra]);
const rel = (id, from, to) => ({ id, kind: 'shared-key', origin: 'user', confirmed: true, from, to });
const pair = (id, from, to) => rel(id, { formId: from, fieldId: 'k' }, { formId: to, fieldId: 'k' });
/** Flow documents that make the delivery refuse, one condition each, and the same documents made right. */
const REFUSED_FLOWS = {
  'reserved code': { forms: [keyed('con')] },
  'duplicate form code': { forms: [keyed('dup'), keyed('dup')] },
  'duplicate field id': { forms: [formOf('f1', [flowField('k', { isKey: true }), flowField('k')])] },
  'blank option': { forms: [keyed('f1', [flowField('g', { validation: { allowedValues: ['A', '  '] } })])] },
  'no option': { forms: [keyed('f1', [flowField('g', { validation: { allowedValues: [] } })])] },
  'duplicate option': { forms: [keyed('f1', [flowField('g', { validation: { allowedValues: ['A', 'A'] } })])] },
  'options on a number': { forms: [keyed('f1', [flowField('g', { type: 'integer', validation: { allowedValues: ['1'] } })])] },
  'code of a Kit form': { forms: [keyed('p2')], kitForms: kitFormsOf('p2') },
  'no fields': { forms: [formOf('f1', [])] },
  'unknown type': { forms: [keyed('f1', [flowField('g', { type: 'money' })])] },
  'unknown layer': { forms: [keyed('f1', [flowField('g', { layer: 'both' })])] },
  'field id starting with a digit': { forms: [keyed('f1', [flowField('9lives')])] },
  'field id of more than 48 characters': { forms: [keyed('f1', [flowField(`a${'b'.repeat(48)}`)])] },
  'code too long': { forms: [keyed('a-form-code-of-more-than-twenty')] },
  'upper-case code': { forms: [keyed('Upper')] },
  'maximum length': { forms: [keyed('f1', [flowField('g', { validation: { maxLength: 5 } })])] },
  'earliest date': { forms: [keyed('f1', [flowField('g', { type: 'date', validation: { minimumDate: '2020-01-01' } })])] },
  'latest date': { forms: [keyed('f1', [flowField('g', { type: 'date', validation: { maximumDate: '2030-01-01' } })])] },
  'minimum above maximum': { forms: [keyed('f1', [flowField('g', { type: 'decimal', validation: { minimum: 5, maximum: 1 } })])] },
  'limit on text': { forms: [keyed('f1', [flowField('g', { validation: { minimum: 1 } })])] },
  'limit not an integer': { forms: [keyed('f1', [flowField('g', { type: 'integer', validation: { maximum: 1.5 } })])] },
  'key on the detail layer': { forms: [keyed('f1', [flowField('g', { layer: 'item', isKey: true })])] },
  'only detail fields': { forms: [formOf('f1', [flowField('g', { layer: 'item' })])] },
  'detail without a key': { forms: [formOf('f1', [flowField('a'), flowField('g', { layer: 'item' })])] },
  'link to itself': { forms: [keyed('f1')], relations: [pair('r1', 'f1', 'f1')], links: true },
  'link of different types': { forms: [keyed('f1'), formOf('f2', [flowField('k', { type: 'integer' })])], relations: [pair('r1', 'f1', 'f2')], links: true },
  'two links of a pair': { forms: [keyed('f1'), keyed('f2')], relations: [pair('r1', 'f1', 'f2'), pair('r2', 'f2', 'f1')], links: true },
  'loop': { forms: [keyed('f1'), keyed('f2'), keyed('f3')], relations: [pair('r1', 'f1', 'f2'), pair('r2', 'f2', 'f3'), pair('r3', 'f3', 'f1')], links: true },
  'relation to a form that is not there': { forms: [keyed('f1')], relations: [pair('r1', 'f1', 'nope')], links: true },
  'relation to a field that is not there': { forms: [keyed('f1'), keyed('f2')], relations: [rel('r1', { formId: 'f1', fieldId: 'k' }, { formId: 'f2', fieldId: 'zzz' })], links: true },
  'relation on a detail field': { forms: [keyed('f1', [flowField('d', { layer: 'item' })]), keyed('f2')], relations: [rel('r1', { formId: 'f1', fieldId: 'd' }, { formId: 'f2', fieldId: 'k' })], links: true },
};
const FINE_FLOWS = {
  'one form': { forms: [keyed('f1')] },
  'detail rows': { forms: [keyed('f1', [flowField('d', { layer: 'item' })])] },
  'a chain of links': { forms: [keyed('f1'), keyed('f2'), keyed('f3')], relations: [pair('r1', 'f1', 'f2'), pair('r2', 'f2', 'f3')], links: true },
  'options and limits': { forms: [keyed('f1', [flowField('g', { validation: { allowedValues: ['A', 'B'] } }), flowField('n', { type: 'decimal', validation: { minimum: 1, maximum: 2 } })])] },
  'no forms': { forms: [] },
};
const docOf = spec => flowDoc([], { forms: spec.forms, relations: spec.relations ?? [] });

test('refusals: the generator refuses exactly what the delivery refuses, flow by flow', () => {
  for (const [name, spec] of Object.entries(REFUSED_FLOWS)) {
    const doc = docOf(spec);
    const kitForms = spec.kitForms ?? new Map();
    assert.equal(deliveryRefuses(doc, kitForms, true), true, `the delivery refuses: ${name}`);
    assert.notDeepEqual(flowRefusals(doc, { kitForms, linkKit: true }), [], `the generator refuses: ${name}`);
  }
  for (const [name, spec] of Object.entries(FINE_FLOWS)) {
    const doc = docOf(spec);
    assert.equal(deliveryRefuses(doc, new Map(), true), false, `the delivery accepts: ${name}`);
    assert.deepEqual(flowRefusals(doc, { kitForms: new Map(), linkKit: true }), [], `the generator accepts: ${name}`);
  }
  // Without the link Kit the relations are not delivered: only the forms count (D256).
  for (const [name, spec] of Object.entries(REFUSED_FLOWS)) {
    const doc = docOf(spec);
    const kitForms = spec.kitForms ?? new Map();
    assert.equal(flowRefusals(doc, { kitForms, linkKit: false }).length > 0, !spec.links || deliveryRefuses(doc, kitForms, false), `no link Kit: ${name}`);
    assert.equal(deliveryRefuses(doc, kitForms, false), !spec.links, `the delivery without links: ${name}`);
  }
  // A flow without forms and relations is not checked against the schema, as the delivery does not check it.
  assert.deepEqual(flowRefusals({ junk: true }, { kitForms: new Map(), linkKit: true }), []);
  assert.deepEqual(flowRefusals({ forms: [], relations: [pair('r1', 'a', 'b')] }, { kitForms: new Map(), linkKit: false }), []);
  assert.deepEqual(flowRefusals(undefined, { kitForms: new Map(), linkKit: true }), []);
  assert.deepEqual(linkRefusals(undefined), []);
  assert.deepEqual(linkRefusals({ forms: null, relations: [{ id: 'r1', from: null, to: null }] }).map(entry => entry.declaration), ['relations[r1] (missing form)', 'relations[r1] (missing form)'], 'both ends are named; flowRefusals lists a declaration once');
  assert.equal(flowRefusals(docOf(REFUSED_FLOWS['link to itself']), { kitForms: new Map(), linkKit: true })[0].declaration, 'relations[r1] (same form)');
});

test('refusals: a flow that fails the schema is refused as a whole, and what is listed is unique and names the declaration', () => {
  const broken = { ...docOf({ forms: [keyed('f1')] }), forms: [{ id: 'f1', name: 'F', fields: [{ id: 'k', name: 'K', type: 'money', required: false }] }] };
  const [only, ...rest] = flowRefusals(broken, { kitForms: new Map(), linkKit: true });
  assert.equal(only.declaration, 'flow document (schema)');
  assert.deepEqual(rest, []);
  const many = flowRefusals(docOf({ forms: [formOf('f1', [flowField('g', { layer: 'item', isKey: true }), flowField('h', { type: 'integer', validation: { minimum: 1.5 } })])] }), { kitForms: new Map(), linkKit: true });
  assert.equal(new Set(many.map(entry => entry.declaration)).size, many.length);
  assert.ok(many.every(entry => entry.declaration.startsWith('forms[f1]') && entry.message.length > 3));
});

test('refusals: one refused declaration makes the whole plan undeliverable: no form or relation item or case, and the run says so', () => {
  const doc = docOf({ forms: [keyed('good'), keyed('bad', [flowField('g', { validation: { maxLength: 5 } })])], relations: [pair('r1', 'good', 'bad')] });
  const { dir, inputs } = inputsFor(doc, recipeOf('base'));
  const plan = buildPlan(inputs);
  assert.equal(plan.deliverable, false);
  assert.deepEqual(planProblems(plan), []);
  assert.ok(plan.coverage.items.every(item => item.category !== 'form' && item.category !== 'relation'), 'no item of a system that cannot be built');
  assert.ok(plan.cases.every(testCase => testCase.category !== 'form' && testCase.category !== 'relation'), 'the good form gets no case either: the package is not built');
  const refused = plan.uncovered.filter(entry => entry.reasonCode === 'refused-at-delivery');
  assert.equal(refused.length, 1);
  assert.ok(refused[0].uncoveredReason.includes('D229') && refused[0].declaration === 'forms[bad].fields[g].validation.maxLength');
  assert.match(planProblems({ ...plan, cases: [...plan.cases, { id: 'x', item: 'kit-set:exact', origin: 'o', layer: 'static', category: 'form', expect: {} }] }).join('|'), /不應有表單或關聯案例/);
  assert.match(planProblems({ ...plan, coverage: { ...plan.coverage, items: [...plan.coverage.items, { id: 'form:z', category: 'form', declaration: 'z', layer: 'static' }] } }).join('|'), /不應列表單或關聯項目/);
  assert.match(planProblems({ ...plan, uncovered: plan.uncovered.filter(entry => entry.reasonCode !== 'refused-at-delivery') }).join('|'), /沒有 refused-at-delivery/);
  assert.match(planProblems({ ...plan, deliverable: true }).join('|'), /卻列有 refused-at-delivery/);
  const lines = [];
  const out = path.join(dir, 'plan.json');
  assert.equal(main(['generate', '--flow', path.join(dir, 'flow.json'), '--recipe', path.join(dir, 'recipe.json'), '--out', out], { out: line => lines.push(line), err() {} }), 0);
  assert.ok(lines.some(line => line.startsWith('WARNING: 這份流程做不出交付包：1 項') && line.includes('deliverable false')));
  assert.ok(lines.some(line => /^cases \d+, undeliverable, coverage not applicable, uncovered \d+$/.test(line)), 'no items covered x/x for a flow that cannot be delivered');
  assert.ok(!lines.some(line => line.includes('items covered')));
  const ran = [];
  const system = path.join(work, `no-system-${counter++}`);
  assert.equal(main(['run-static', '--plan', out, '--system', system], { out: line => ran.push(line), err: line => { throw new Error(line); } }), 4, 'a system directory that is not there is never opened');
  assert.deepEqual(ran, ['RESULT undeliverable: 這份流程做不出交付包（1 項宣告被交付器拒絕），沒有執行任何案例']);
});

test('refusals: the Kit forms and the link Kit come from the selected Kits, and the check uses them', () => {
  const doc = docOf({ forms: [keyed('p2')] });
  const { inputs } = inputsFor(doc, recipeOf('base'));
  assert.equal(buildPlan(inputs).deliverable, true, 'the real form of the link Kit is P2, in capitals: a schema-valid id cannot meet it');
  const same = { ...inputs, kitForms: new Map([['station-data-link-kit', kitFormsOf('p2')]]) };
  assert.equal(buildPlan(same).deliverable, false, 'a Kit form with the same code overwrites or is overwritten at installation');
  assert.equal(buildPlan({ ...same, kitForms: new Map([['logs-ops-kit', kitFormsOf('p2')]]) }).deliverable, true, 'a form of a Kit that is not selected is no collision');
  assert.deepEqual([...inputs.kitForms.get('station-data-link-kit').keys()], ['P2']);
});

test('relations without the link Kit are left out of the system (D256): no link file, whatever the flow says', () => {
  const doc = docOf({ forms: [keyed('f1'), keyed('f2')], relations: [pair('r1', 'f1', 'f2')] });
  const { inputs: real } = inputsFor(doc, { name: 'demo', enabledKits: configs.base.enabledKits.filter(kit => kit !== 'station-data-link-kit') });
  assert.ok(buildPlan(real).cases.some(testCase => testCase.id === 'relation:link:r1'), 'the catalog requires the link Kit, so a real system always has it');
  // A catalog without the link Kit (nothing requires it), and a Recipe that does not select it.
  const dropLinkKit = value => {
    if (Array.isArray(value)) return value.filter(entry => entry !== 'station-data-link-kit' && entry?.id !== 'station-data-link-kit').map(dropLinkKit);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'station-data-link-kit').map(([key, entry]) => [key, dropLinkKit(entry)]));
    return value;
  };
  const without = inputs => ({ ...inputs, suite: dropLinkKit(inputs.suite), overlay: dropLinkKit(inputs.overlay) });
  const inputs = without(real);
  const plan = buildPlan(inputs);
  assert.equal(plan.deliverable, true);
  assert.deepEqual(plan.cases.filter(testCase => testCase.category === 'relation').map(testCase => [testCase.id, testCase.expect]),
    [['relation:absent:r1', { kind: 'relation-absent', relationId: 'r1' }], ['relations:set', { kind: 'relation-set', absent: true }]]);
  const system = (mutate = () => {}) => systemFor(plan, state => { state.links = null; mutate(state); });
  assert.deepEqual(failing(plan, system()), []);
  assert.deepEqual(failing(plan, system(state => { state.links = [{ relationId: 'r1', fromCode: 'f1', toCode: 'f2', rules: [], sortOrder: 0 }]; })).sort(), ['relation:absent:r1', 'relations:set']);
  assert.deepEqual(failing(plan, system(state => { state.links = []; })), ['relations:set'], 'an empty file is still a file');
  const bad = docOf({ forms: [keyed('f1')], relations: [pair('r1', 'f1', 'nope')] });
  assert.equal(buildPlan(without(inputsFor(bad, { name: 'demo', enabledKits: configs.base.enabledKits.filter(kit => kit !== 'station-data-link-kit') }).inputs)).deliverable, true, 'relations that are not delivered are not checked');
  assert.equal(buildPlan(inputsFor(bad, recipeOf('base')).inputs).deliverable, false, 'with the link Kit the same relation is refused');
});

test('command line: pass is exit 0 only when no http item is left unexecuted; incomplete is exit 3', () => {
  const dir = path.join(work, `exit-${counter++}`);
  mkdirSync(dir);
  const run = (args, lines = []) => ({ code: main(args, { out: line => lines.push(line), err() {} }), lines });
  const write = (name, doc) => { const file = path.join(dir, name); writeFileSync(file, JSON.stringify(doc)); return file; };
  const recipe = write('recipe.json', recipeOf('base'));
  const withForms = path.join(dir, 'with-forms.json');
  run(['generate', '--flow', write('forms.json', docOf({ forms: [keyed('f1')] })), '--recipe', recipe, '--out', withForms]);
  const plan = JSON.parse(readFileSync(withForms, 'utf8'));
  const incomplete = run(['run-static', '--plan', withForms, '--system', systemFor(plan)]);
  assert.equal(incomplete.code, 3);
  assert.match(incomplete.lines.at(-1), /^RESULT incomplete: static cases passed, \d+ HTTP items not executed$/);
  assert.ok(!incomplete.lines.includes('RESULT pass'));
  const failed = run(['run-static', '--plan', withForms, '--system', systemFor(plan, state => { state.kits = []; })]);
  assert.equal(failed.code, 1, 'a failing case outranks incomplete');
  // Every real plan carries the HTTP items of the public routes (D261), so the plan without HTTP items is made by removing them.
  const generated = path.join(dir, 'plain-plan.json');
  run(['generate', '--flow', write('plain.json', flowDoc()), '--recipe', recipe, '--out', generated]);
  const plain = JSON.parse(readFileSync(generated, 'utf8'));
  const noHttp = write('no-http.json', { ...plain, coverage: { ...plain.coverage, items: plain.coverage.items.filter(item => item.layer === 'static') }, cases: plain.cases.filter(testCase => testCase.layer === 'static') });
  assert.equal(run(['run-static', '--plan', generated, '--system', systemFor(plain)]).code, 3, 'with them it is incomplete');
  const done = run(['run-static', '--plan', noHttp, '--system', systemFor(JSON.parse(readFileSync(noHttp, 'utf8')))]);
  assert.deepEqual([done.code, done.lines.at(-1)], [0, 'RESULT pass']);
});

test('static executor: form definitions and relation links are compared with the delivered files', () => {
  const forms = [formOf('f1', [flowField('k', { isKey: true }), flowField('v', { type: 'integer', validation: { minimum: 1 } })]), formOf('f2', [flowField('k')])];
  const { inputs } = inputsFor(flowDoc([], { forms, relations: [pair('r1', 'f1', 'f2')] }), recipeOf('base'));
  const plan = buildPlan(inputs);
  assert.deepEqual(failing(plan, systemFor(plan)), []);
  assert.ok(plan.cases.some(testCase => testCase.layer === 'http' && testCase.category === 'form'), 'the CSV cases are HTTP cases');
  assert.equal(runStatic(plan, systemFor(plan)).length, plan.cases.filter(testCase => testCase.layer === 'static').length);
  const fails = (mutate, id) => assert.ok(failing(plan, systemFor(plan, mutate)).includes(id), id);
  fails(state => { delete state.forms.f1; }, 'form:definition:f1');
  fails(state => { state.forms.f1.recordFields[1].min = '2'; }, 'form:definition:f1');
  fails(state => { state.forms.f2.name = 'changed'; }, 'form:definition:f2');
  fails(state => { state.links = null; }, 'relation:link:r1');
  fails(state => { state.links = []; }, 'relation:link:r1');
  fails(state => { state.links[0].rules[0].to = 'other'; }, 'relation:link:r1');
  fails(state => { state.links[0].fromCode = 'f2'; }, 'relation:link:r1');
  fails(state => { state.forms.extra = { code: 'extra' }; }, 'forms:set');
  fails(state => { delete state.forms.f2; }, 'forms:set');
  fails(state => { state.links.push({ relationId: 'surplus', fromCode: 'f1', toCode: 'f2', rules: [], sortOrder: 0 }); }, 'relations:set');
  fails(state => { state.links = null; }, 'relations:set');
});

test('the anti-padding check rejects an uncovered declaration that equals an item id or an item declaration', () => {
  const { inputs } = inputsFor(flowDoc([], { forms: [formOf('f0', [flowField('a')])] }), recipeOf('base'));
  const plan = buildPlan(inputs);
  assert.equal(plan.coverage.items.find(item => item.id === 'form:f0').declaration, 'forms[f0]');
  for (const declaration of ['form:f0', 'forms[f0]']) {
    assert.match(planProblems({ ...plan, uncovered: [{ ...plan.uncovered[0], declaration }] }).join('|'), /uncovered 的 declaration 與可測項目重疊/, declaration);
  }
  assert.deepEqual(planProblems(plan), []);
  assert.ok(plan.uncovered.every(entry => !plan.coverage.items.some(item => item.declaration === entry.declaration)));
  for (const declaration of [' forms[f0]', 'form:f0 ', '\tforms[f0] \n']) assert.match(planProblems({ ...plan, uncovered: [{ ...plan.uncovered[0], declaration }] }).join('|'), /重疊/, 'whitespace does not hide an item');
});

test('command line: declaration-level cases are labelled in the report', () => {
  const dir = path.join(work, 'cli-declaration');
  mkdirSync(dir);
  const flow = path.join(dir, 'flow.json'), recipe = path.join(dir, 'recipe.json'), out = path.join(dir, 'plan.json');
  writeFileSync(flow, JSON.stringify(flowDoc(['sign-in'])));
  writeFileSync(recipe, JSON.stringify(recipeOf('base')));
  const lines = [];
  assert.equal(main(['generate', '--flow', flow, '--recipe', recipe, '--out', out], { out() {}, err() {} }), 0);
  const plan = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(main(['run-static', '--plan', out, '--system', systemFor(plan)], { out: line => lines.push(line), err() {} }), 3, 'incomplete: the public route HTTP items (D261) are not run here');
  assert.ok(lines.some(line => line.startsWith('declaration-level cases 1 (capability-provided)')));
  const results = runStatic(plan, systemFor(plan));
  assert.deepEqual([...new Set(results.map(result => result.level))].sort(), ['declaration', 'system']);
});

test('settings: every declared subfeature, option, override and production setting is listed as not carried, none gets a case', () => {
  const recipe = {
    ...recipeOf('base'),
    selectedSubfeatures: { 'logs-ops-kit': ['log-list', 'cleanup-and-download'], 'entry-permission-kit': [], 'query-traceability-kit': ['lot-query', 'lot-query'] },
    selectedSubfeatureOptions: { 'query-traceability-kit::lot-query': { 'lot-label': 'x' } },
    uiOverrides: { 'query-traceability-kit::lot-query': { kitVersion: '1', schema_version: '1.0.0' } },
    productionSettings: { version: 1, formats: [{ id: 'fmt-1', name: 'n', pattern: 'p' }], defaultFormatId: 'fmt-1', products: [{ id: 'PR04' }, { id: 'PR04' }] },
  };
  assert.deepEqual(settingDeclarations(recipe), [
    'recipe.selectedSubfeatures[logs-ops-kit::log-list]', 'recipe.selectedSubfeatures[logs-ops-kit::cleanup-and-download]', 'recipe.selectedSubfeatures[query-traceability-kit::lot-query]',
    'recipe.selectedSubfeatureOptions[query-traceability-kit::lot-query]', 'recipe.uiOverrides[query-traceability-kit::lot-query]',
    'recipe.productionSettings.formats[fmt-1]', 'recipe.productionSettings.products[PR04]', 'recipe.productionSettings.defaultFormatId',
  ], 'one per declared entry, a repeated one once');
  assert.deepEqual(settingDeclarations({}), []);
  assert.deepEqual(settingDeclarations({ selectedSubfeatures: { k: 'not-a-list' }, selectedSubfeatureOptions: [], uiOverrides: null, productionSettings: { formats: 'x', products: null } }), []);
  const { inputs } = inputsFor(flowDoc(), recipe);
  const plan = buildPlan(inputs);
  const carried = plan.uncovered.filter(entry => entry.reasonCode === 'setting-not-carried');
  assert.equal(carried.length, 8);
  assert.ok(carried.every(entry => entry.uncoveredReason === UNCOVERED_REASONS['setting-not-carried'] && entry.uncoveredReason.includes('不讀')));
  assert.deepEqual(planProblems(plan), []);
  assert.ok(plan.cases.every(testCase => !JSON.stringify(testCase).includes('selectedSubfeature')), 'a setting is listed, not tested');
  const plain = buildPlan(inputsFor(flowDoc(), { ...recipe, selectedSubfeatureOptions: {}, uiOverrides: {}, productionSettings: undefined, selectedSubfeatures: {} }).inputs);
  assert.equal(plain.uncovered.filter(entry => entry.reasonCode === 'setting-not-carried').length, 0);
});

test('the item list is re-listed from the declarations: a deleted item moved to uncovered, an added or changed item, and other inputs are named', () => {
  const { inputs } = inputsFor(flowDoc([], { forms: [keyed('f1')] }), recipeOf('base'));
  const plan = buildPlan(inputs);
  assert.deepEqual(itemListProblems(JSON.parse(JSON.stringify(plan)), inputs), []);
  const dropped = structuredClone(plan);
  const victim = dropped.coverage.items.find(item => item.id === 'form:f1:valid-file');
  dropped.coverage.items = dropped.coverage.items.filter(item => item !== victim);
  dropped.cases = dropped.cases.filter(testCase => testCase.item !== victim.id);
  dropped.uncovered.push({ declaration: 'moved away', reasonCode: 'release-pipeline', uncoveredReason: 'moved from the items' });
  assert.deepEqual(planProblems(dropped), [], 'the plan alone cannot tell');
  assert.deepEqual(itemListProblems(dropped, inputs), ['宣告列得出項目 form:f1:valid-file，計畫的項目清單沒有它']);
  const extra = structuredClone(plan);
  extra.coverage.items.push({ id: 'kit:ghost', category: 'kit-set', declaration: 'ghost', layer: 'static' });
  assert.deepEqual(itemListProblems(extra, inputs), ['計畫的項目清單有宣告列不出的項目 kit:ghost']);
  const changed = structuredClone(plan);
  changed.coverage.items.find(item => item.id === 'forms:set').declaration = 'something else';
  assert.deepEqual(itemListProblems(changed, inputs), ['項目 forms:set 的內容與宣告列出的不同']);
  const other = inputsFor(flowDoc([], { forms: [keyed('f2')] }), recipeOf('base')).inputs;
  assert.deepEqual(itemListProblems(plan, other), ['計畫記的流程文件雜湊與給的流程文件不同']);
  assert.deepEqual(itemListProblems(plan, { ...inputs, recipeSha256: 'x' }), ['計畫記的 Recipe 雜湊與給的 Recipe 不同']);
});

test('public routes (D261): the expectation comes from the contract publicRoutes of the selected Kits, not from a list in the generator', () => {
  // 為什麼重要：login 與 healthz 不帶 token 也能呼叫，是 D128 開的例外；預期若寫死在產生器，就和組裝程式同出一源，
  // 寫錯時兩邊一起錯。這裡改契約的宣告，預期就要跟著變；改系統的公開路徑，靜態案例就要變紅。
  const base = inputsFor(flowDoc(), recipeOf('base')).inputs;
  const plan = buildPlan(base);
  const ids = plan.cases.filter(testCase => testCase.id.startsWith('entry-auth:public') || testCase.id.startsWith('entry-auth:token-required')).map(testCase => testCase.id).sort();
  assert.deepEqual(ids, ['entry-auth:public-no-token:auth.login', 'entry-auth:public-no-token:platform.health', 'entry-auth:public:auth.login', 'entry-auth:public:platform.health',
    'entry-auth:token-required:entry-permission-kit', 'entry-auth:token-required:platform-core-kit'], 'mod-subscription-kit is not selected: no webhook');
  const caseOf = id => plan.cases.find(testCase => testCase.id === id);
  assert.deepEqual(caseOf('entry-auth:public:auth.login').expect, { kind: 'public-path', kit: 'entry-permission-kit', capability: 'auth.login', method: 'POST', path: '/api/auth/login' });
  assert.equal(caseOf('entry-auth:public:auth.login').layer, 'static');
  // A bare request (no body, no credential): the status follows the method. GET answers 200; POST answers 422, the missing body,
  // which only a request the token check let through can reach.
  const bare = { body: 'none', credentials: 'none' };
  assert.deepEqual(caseOf('entry-auth:public-no-token:platform.health').expect, { kind: 'no-token', kit: 'platform-core-kit', method: 'GET', path: '/healthz', request: bare, status: 200 });
  assert.deepEqual(caseOf('entry-auth:public-no-token:auth.login').expect, { kind: 'no-token', kit: 'entry-permission-kit', method: 'POST', path: '/api/auth/login', request: bare, status: 422 });
  assert.equal(caseOf('entry-auth:public-no-token:platform.health').layer, 'http');
  assert.deepEqual(caseOf('entry-auth:token-required:entry-permission-kit').expect, { kind: 'no-token', kit: 'entry-permission-kit', method: 'GET', path: '/api/users', request: { body: 'none', credentials: 'none' }, status: 401 }, 'a GET of its own entry points, never a public one');
  assert.deepEqual(planProblems(plan), []);

  const withMod = buildPlan(inputsFor(flowDoc(), { name: 'demo', enabledKits: [...configs.base.enabledKits, 'mod-subscription-kit'] }).inputs);
  const mod = withMod.cases.find(testCase => testCase.id === 'entry-auth:token-required:mod-subscription-kit').expect;
  assert.deepEqual([mod.method, mod.path], ['GET', '/api/mod/subscriptions/{external_subscription_id}'], 'a GET with a parameter ranks before a POST without one');
  assert.ok(withMod.cases.some(testCase => testCase.id === 'entry-auth:public:subscriptions.webhook'));
  assert.equal(withMod.cases.find(testCase => testCase.id === 'entry-auth:public-no-token:subscriptions.webhook').expect.status, 422, 'POST, decided by the method: no secret header is sent');

  // The declaration drives the expectation: drop login from the contract and its items go; declare a second public route in a Kit
  // and the Kit still gets one contrast case.
  const patch = (kit, change) => ({ ...base, contracts: new Map([...base.contracts].map(([id, entry]) => [id, id === kit ? { ...entry, contract: change(structuredClone(entry.contract)) } : entry])) });
  const noLogin = derive(patch('entry-permission-kit', contract => ({ ...contract, publicRoutes: undefined })), normalizeFlow(base.flowDoc));
  assert.ok(!noLogin.items.some(item => item.id.startsWith('public:auth.login') || item.id === 'token-required:entry-permission-kit'));
  const twice = derive(patch('platform-core-kit', contract => ({ ...contract, publicRoutes: [...contract.publicRoutes, { capability: 'kit.contracts.list', method: 'GET', path: '/api/kit/contracts' }] })), normalizeFlow(base.flowDoc));
  assert.equal(twice.cases.filter(testCase => testCase.id === 'entry-auth:token-required:platform-core-kit').length, 1);
  assert.notEqual(twice.cases.find(testCase => testCase.id === 'entry-auth:token-required:platform-core-kit').expect.path, '/api/kit/contracts', 'a route declared public is never the contrast');
  // A method with no known answer to a bare request: the item stays, without a case, so the report shows it.
  const put = derive(patch('platform-core-kit', contract => ({ ...contract, publicRoutes: [{ capability: 'platform.health', method: 'PUT', path: '/healthz' }] })), normalizeFlow(base.flowDoc));
  assert.ok(put.items.some(item => item.id === 'public:platform.health:no-token'));
  assert.ok(!put.cases.some(testCase => testCase.item === 'public:platform.health:no-token'));
  // Two Kits declaring one capability would give two items with one id: refused with the two Kits named.
  assert.throws(() => derive(patch('entry-permission-kit', contract => ({ ...contract, publicRoutes: [...contract.publicRoutes, { capability: 'platform.health', method: 'GET', path: '/healthz' }] })), normalizeFlow(base.flowDoc)),
    /公開路由的 capability 重複：platform.health（entry-permission-kit 與 platform-core-kit 都宣告）/);

  assert.deepEqual(failing(plan, systemFor(plan)), []);
  const fails = (mutate, id, message) => {
    const result = runStatic(plan, systemFor(plan, mutate)).find(found => found.id === id);
    assert.equal(result.status, 'fail', id);
    assert.match(result.message, message);
  };
  fails(state => { state.publicPaths = state.publicPaths.filter(route => route !== '/api/auth/login'); }, 'entry-auth:public:auth.login', /公開路徑沒有 \/api\/auth\/login/);
  fails(state => { state.publicPaths = state.publicPaths.map(route => (route === '/healthz' ? '/health' : route)); }, 'entry-auth:public:platform.health', /公開路徑沒有 \/healthz/);
  fails(state => { state.publicPaths = undefined; }, 'entry-auth:public:auth.login', /publicPaths 讀不到/);
});

// D260 stage 3. Why: a pass may only appear when the HTTP cases have actually run, so the report has to take the executor's result
// file apart carefully: a failed case fails the run, a skipped case is listed with its reason and keeps the run incomplete, a case the
// file does not mention was not run, and a result of another plan is refused instead of trusted.
test('command line: the HTTP result file decides pass, fail or incomplete, and is only trusted for the plan it names', () => {
  const dir = path.join(work, `http-${counter++}`);
  mkdirSync(dir);
  const run = args => { const lines = [], errors = []; const code = main(args, { out: line => lines.push(line), err: line => errors.push(line) }); return { code, lines, errors }; };
  const write = (name, doc) => { const file = path.join(dir, name); writeFileSync(file, typeof doc === 'string' ? doc : JSON.stringify(doc)); return file; };
  const recipe = write('recipe.json', recipeOf('base'));
  const planFile = path.join(dir, 'plan.json');
  run(['generate', '--flow', write('flow.json', docOf({ forms: [keyed('f1', [flowField('v', { type: 'integer', validation: { minimum: 1 } })])] })), '--recipe', recipe, '--out', planFile]);
  const planBytes = readFileSync(planFile, 'utf8');
  const plan = JSON.parse(planBytes);
  const system = systemFor(plan);
  const systemHash = treeSha256(system);
  const httpCases = plan.cases.filter(testCase => testCase.layer === 'http');
  assert.ok(httpCases.length > 0);
  const entries = statusOf => httpCases.map(testCase => ({ id: testCase.id, item: testCase.item, status: statusOf(testCase), detail: statusOf(testCase) === 'pass' ? '' : 'because' }));
  const resultOf = (statusOf, over = {}) => ({ format: 'composer-http-result', version: 1, planSha256: sha256(planBytes), systemSha256: systemHash, base: 'http://test-machine:18090', startedAt: '2026-12-11T01:00:00Z', finishedAt: '2026-12-11T01:05:00Z', results: entries(statusOf), ...over });
  const go = result => run(['run-static', '--plan', planFile, '--system', system, '--http-result', write(`result-${counter++}.json`, result)]);

  const allPass = go(resultOf(() => 'pass'));
  assert.deepEqual([allPass.code, allPass.lines.at(-1)], [0, 'RESULT pass'], 'every http case ran and passed');
  assert.ok(allPass.lines.includes(`HTTP result: base http://test-machine:18090, started 2026-12-11T01:00:00Z, finished 2026-12-11T01:05:00Z, system sha256 ${systemHash}, plan sha256 ${sha256(planBytes)}`), 'the report says which system, when and which plan');
  assert.ok(allPass.lines.some(line => line.startsWith(`HTTP cases ${httpCases.length}: passed ${httpCases.length}, failed 0, skipped 0, not in the result file 0`)));

  const oneFails = go(resultOf(testCase => testCase.id === httpCases[0].id ? 'fail' : 'pass'));
  assert.equal(oneFails.code, 1);
  assert.ok(oneFails.lines.includes(`FAIL ${httpCases[0].id}: because`));
  assert.equal(oneFails.lines.at(-1), 'RESULT fail (cases failed)');

  const oneSkipped = go(resultOf(testCase => testCase.id === httpCases[0].id ? 'skipped' : 'pass'));
  assert.equal(oneSkipped.code, 3, 'a skipped case is not a pass');
  assert.ok(oneSkipped.lines.includes('SKIPPED 1 cases: because'), 'the reason is listed');
  assert.match(oneSkipped.lines.at(-1), /^RESULT incomplete: static cases passed, \d+ HTTP items not verified$/);

  const missing = go(resultOf(() => 'pass', { results: entries(() => 'pass').slice(1) }));
  assert.equal(missing.code, 3, 'a case the file does not mention was not run');
  assert.ok(missing.lines.some(line => line.startsWith('NOT RUN 1 cases: ')));
  const nothing = go(resultOf(() => 'pass', { results: [] }));
  assert.ok(nothing.lines.some(line => /^NOT RUN \d+ cases: .*, \.\.\.$/.test(line)), 'a long list is cut short');

  // An item is verified only when every one of its http cases ran and passed.
  const groups = Map.groupBy(httpCases, testCase => testCase.item);
  const several = [...groups.entries()].find(([, group]) => group.length > 1);
  assert.ok(several, 'the generated plan has an item with more than one http case');
  const [item, group] = several;
  const partly = mergeHttpResult(plan, planBytes, resultOf(testCase => testCase.id === group[1].id ? 'skipped' : 'pass'), systemHash);
  assert.ok(!partly.verifiedItems.has(item), 'one skipped case leaves the item unverified');
  assert.ok([...groups.keys()].filter(other => other !== item).every(other => partly.verifiedItems.has(other)));
  assert.equal(mergeHttpResult(plan, planBytes, resultOf(() => 'pass'), systemHash).verifiedItems.size, groups.size);

  // Not a result of this plan: refused with exit 2, never trusted.
  const refused = go(resultOf(() => 'pass', { planSha256: '0'.repeat(64) }));
  assert.equal(refused.code, 2);
  assert.match(refused.errors[0], /不是這份計畫的結果/);
  // The result of another system, or one that does not say where and when it ran, is refused too.
  const otherSystem = go(resultOf(() => 'pass', { systemSha256: '1'.repeat(64) }));
  assert.equal(otherSystem.code, 2);
  assert.match(otherSystem.errors[0], /不是這個系統的結果/);
  const changedTree = systemFor(plan, state => { state.kits = state.kits.slice(1); });
  assert.equal(run(['run-static', '--plan', planFile, '--system', changedTree, '--http-result', write('same.json', resultOf(() => 'pass'))]).code, 2, 'the same result is not valid for a system tree that differs');
  for (const key of ['base', 'startedAt', 'finishedAt']) assert.match(go(resultOf(() => 'pass', { [key]: '' })).errors[0], new RegExp(`缺少 ${key}`));
  assert.match(go(resultOf(() => 'pass', { base: undefined })).errors[0], /缺少 base/);
  assert.match(go({ ...resultOf(() => 'pass'), format: 'other' }).errors[0], /格式不對/);
  assert.match(go({ ...resultOf(() => 'pass'), results: 'x' }).errors[0], /格式不對/);
  assert.match(go(null).errors[0], /格式不對/);
  assert.match(go(resultOf(() => 'pass', { results: [{ id: 'not-a-case', status: 'pass' }] })).errors[0], /計畫裡沒有的 HTTP 案例/);
  assert.match(go(resultOf(() => 'pass', { results: [null] })).errors[0], /計畫裡沒有的 HTTP 案例：undefined/);
  assert.match(go(resultOf(() => 'pass', { results: [entries(() => 'pass')[0], entries(() => 'pass')[0]] })).errors[0], /重複列出/);
  assert.match(go(resultOf(() => 'pass', { results: [{ id: httpCases[0].id, status: 'maybe' }] })).errors[0], /狀態不認得：maybe/);
  const bare = go(resultOf(() => 'pass', { results: [{ id: httpCases[0].id, status: 'skipped' }, ...entries(() => 'pass').slice(1)] }));
  assert.ok(bare.lines.includes('SKIPPED 1 cases: '), 'a skip with no detail is still listed');
  // The tree hash is the same for the same files wherever they lie, and changes with any file or path.
  const hashDir = path.join(dir, 'hash');
  mkdirSync(path.join(hashDir, 'a'), { recursive: true });
  writeFileSync(path.join(hashDir, 'a', 'f.txt'), 'one');
  writeFileSync(path.join(hashDir, 'g.txt'), 'two');
  const copy = path.join(dir, 'hash-copy');
  mkdirSync(path.join(copy, 'a'), { recursive: true });
  writeFileSync(path.join(copy, 'a', 'f.txt'), 'one');
  writeFileSync(path.join(copy, 'g.txt'), 'two');
  assert.equal(treeSha256(hashDir), treeSha256(copy));
  writeFileSync(path.join(copy, 'g.txt'), 'three');
  assert.notEqual(treeSha256(hashDir), treeSha256(copy), 'a changed file changes the hash');
  writeFileSync(path.join(copy, 'g.txt'), 'two');
  writeFileSync(path.join(copy, 'h.txt'), '');
  assert.notEqual(treeSha256(hashDir), treeSha256(copy), 'an added file changes the hash');
  const printed = run(['tree-hash', '--system', hashDir]);
  assert.deepEqual([printed.code, printed.lines], [0, [treeSha256(hashDir)]]);
  assert.equal(run(['tree-hash']).code, 2);
  // A static case failing outranks everything in the result file.
  const brokenSystem = systemFor(plan, state => { state.kits = []; });
  assert.equal(run(['run-static', '--plan', planFile, '--system', brokenSystem, '--http-result', write('ok.json', resultOf(() => 'pass', { systemSha256: treeSha256(brokenSystem) }))]).code, 1);
  // A coverage shortfall alone fails with its own wording even when every http case passed.
  const extra = id => ({ id, category: 'kit-set', declaration: id, layer: 'static' });
  const thin = write('thin.json', { ...plan, coverage: { ...plan.coverage, items: [...plan.coverage.items, ...Array.from({ length: Math.ceil(plan.coverage.items.length / 10) }, (_, i) => extra(`extra:${i}`))] } });
  const lowCoverage = run(['run-static', '--plan', thin, '--system', system, '--http-result', write('thin-result.json', { ...resultOf(() => 'pass'), planSha256: sha256(readFileSync(thin, 'utf8')) })]);
  assert.deepEqual([lowCoverage.code, lowCoverage.lines.at(-1)], [1, 'RESULT fail (coverage below 95%)']);
});
