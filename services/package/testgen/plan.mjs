// Builds the composer-test-plan document and recomputes everything the plan does not store.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { normalizeFlow } from './flow.mjs';
import { derive } from './rules.mjs';

export const GENERATOR = 'testgen-1';
export const THRESHOLD = 0.95;
const schemaFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../schemas/composer-test-plan.schema.json');

/** @param {any} inputs the result of loadInputs @returns {any} the plan, with cases and uncovered sorted so equal inputs give equal bytes */
export function buildPlan(inputs) {
  const flow = normalizeFlow(inputs.flowDoc);
  const spec = derive(inputs, flow);
  /** @param {{id?: string, declaration?: string}} a @param {{id?: string, declaration?: string}} b */
  const byKey = (a, b) => (a.id ?? a.declaration ?? '') < (b.id ?? b.declaration ?? '') ? -1 : 1;
  return {
    format: 'composer-test-plan', version: 1,
    source: {
      generator: GENERATOR,
      flow: { sha256: inputs.flowSha256, version: flow.version },
      recipe: { sha256: inputs.recipeSha256 },
      contracts: spec.contractKits.map(kit => ({ kit, sha256: inputs.contracts.get(kit).sha256 })),
    },
    roles: spec.roles,
    coverage: { threshold: THRESHOLD, items: spec.items.map(item => ({ id: item.id, category: item.category, declaration: item.declaration, layer: item.layer })).sort(byKey) },
    cases: [...spec.cases].sort(byKey),
    uncovered: [...spec.uncovered].sort(byKey),
  };
}

/** The plan as the file stores it. @param {unknown} plan */
export const planText = plan => `${JSON.stringify(plan, null, 2)}\n`;

/** Checks a plan against the schema and the rules the schema cannot express (unique ids, items within the denominator).
 * @param {any} plan @returns {string[]} problems, empty when the plan is sound */
export function planProblems(plan) {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const validate = ajv.compile(JSON.parse(readFileSync(schemaFile, 'utf8')));
  if (!validate(plan)) return (validate.errors ?? []).map(error => `${error.instancePath || '/'} ${error.message}`);
  /** @type {string[]} */
  const problems = [];
  const seen = new Set();
  for (const testCase of plan.cases) {
    if (seen.has(testCase.id)) problems.push(`案例編號重複：${testCase.id}`);
    seen.add(testCase.id);
  }
  seen.clear();
  for (const entry of plan.uncovered) {
    if (seen.has(entry.declaration)) problems.push(`uncovered 的 declaration 重複：${entry.declaration}`);
    seen.add(entry.declaration);
  }
  /** @type {Map<string, string>} */
  const categoryOf = new Map();
  /** @type {Map<string, string>} */
  const layerOf = new Map();
  for (const item of plan.coverage.items) {
    if (categoryOf.has(item.id)) problems.push(`可測項目編號重複：${item.id}`);
    categoryOf.set(item.id, item.category);
    layerOf.set(item.id, item.layer);
  }
  const declared = new Set(plan.coverage.items.map(/** @param {{declaration: string}} item */ item => item.declaration.trim()));
  for (const entry of plan.uncovered) {
    const text = entry.declaration.trim();
    if (categoryOf.has(text) || declared.has(text)) problems.push(`uncovered 的 declaration 與可測項目重疊：${entry.declaration}`);
  }
  for (const testCase of plan.cases) {
    if (!categoryOf.has(testCase.item)) problems.push(`案例 ${testCase.id} 的項目不在可測項目清單：${testCase.item}`);
    else if (layerOf.get(testCase.item) !== testCase.layer) problems.push(`案例 ${testCase.id} 的層 ${testCase.layer} 與項目 ${testCase.item} 只能由 ${layerOf.get(testCase.item)} 案例覆蓋不同`);
    else if (categoryOf.get(testCase.item) !== testCase.category) problems.push(`案例 ${testCase.id} 的類別 ${testCase.category} 與項目 ${testCase.item} 的類別 ${categoryOf.get(testCase.item)} 不同`);
  }
  return problems;
}

/** The denominator is the number of testable items; the numerator is the items that have a case. Both, the ratio, the uncovered
 * count, the verdict and the testable items without a case come from the plan's items and cases only. The comparison is
 * integer arithmetic so the 0.95 boundary is exact. A plan that fails planProblems throws, so it never passes.
 * @param {any} plan @returns {{numerator: number, denominator: number, uncoveredCount: number, ratio: number, passed: boolean, withoutCase: {id: string, category: string}[], pendingHttp: {id: string, category: string}[]}} */
export function recompute(plan) {
  const problems = planProblems(plan);
  if (problems.length) throw new Error(`計畫檔不合格：${problems[0]}`);
  const covered = new Set(plan.cases.map(/** @param {{item: string}} testCase */ testCase => testCase.item));
  const withoutCase = plan.coverage.items.filter(/** @param {{id: string}} item */ item => !covered.has(item.id));
  const denominator = plan.coverage.items.length;
  const numerator = denominator - withoutCase.length;
  // Items only an HTTP case can cover and that have one: counted in the numerator, but not verified until an HTTP run has executed them.
  const pendingHttp = plan.coverage.items.filter(/** @param {{id: string, layer: string}} item */ item => item.layer === 'http' && covered.has(item.id));
  return { numerator, denominator, uncoveredCount: plan.uncovered.length, ratio: numerator / denominator, passed: numerator * 100 >= denominator * Math.round(THRESHOLD * 100), withoutCase, pendingHttp };
}
