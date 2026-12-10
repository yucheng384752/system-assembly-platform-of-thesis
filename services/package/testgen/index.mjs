// Command line of the test generator.
//   node services/package/testgen/index.mjs generate --flow <workflow.aov.json> --recipe <system.recipe.json> --out <plan.json>
//   node services/package/testgen/index.mjs run-static --plan <plan.json> --system <system directory>
// The gate: every static case passes and testable-item coverage reaches 95 percent (recomputed from the plan, never stored).
// Exit codes: 0 pass (static cases pass and no HTTP item is left unexecuted), 1 fail, 2 usage or error, 3 incomplete (static
// cases pass, HTTP items not executed yet), 4 undeliverable (the delivery refuses the flow document, no case is run).
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadInputs } from './inputs.mjs';
import { buildPlan, planProblems, planText, recompute } from './plan.mjs';
import { DECLARATION_LEVEL, runStatic } from './run-static.mjs';

const USAGE = 'usage: index.mjs generate --flow <file> --recipe <file> --out <file> | run-static --plan <file> --system <dir>';

/** @param {string[]} args @param {string[]} allowed @returns {Record<string, string>} */
function flags(args, allowed) {
  /** @type {Record<string, string>} */
  const found = {};
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i];
    if (!allowed.includes(name) || !args[i + 1] || name in found) throw new Error(USAGE);
    found[name] = args[i + 1];
  }
  if (allowed.some(name => !(name in found))) throw new Error(USAGE);
  return found;
}

/** @param {string[]} argv @param {{out: (line: string) => void, err: (line: string) => void}} io @returns {number} the exit code */
export function main(argv, io) {
  try {
    const [command, ...rest] = argv;
    if (command === 'generate') {
      const given = flags(rest, ['--flow', '--recipe', '--out']);
      const inputs = loadInputs({ flowFile: given['--flow'], recipeFile: given['--recipe'] });
      const plan = buildPlan(inputs);
      const refused = plan.uncovered.filter(/** @param {{reasonCode: string}} entry */ entry => entry.reasonCode === 'refused-at-delivery');
      if (refused.length) io.out(`WARNING: 這份流程做不出交付包：${refused.length} 項宣告會讓交付器拒絕（D229），整份計畫標為 deliverable false，不產生表單與關聯的案例；第一項：${refused[0].declaration}：${refused[0].uncoveredReason}`);
      const problems = planProblems(plan);
      if (problems.length) throw new Error(`產生的計畫不合格：${problems[0]}`);
      writeFileSync(given['--out'], planText(plan));
      const verdict = recompute(plan);
      if (!plan.deliverable) {
        io.out(`cases ${plan.cases.length}, undeliverable, coverage not applicable, uncovered ${verdict.uncoveredCount}`);
        return 0;
      }
      io.out(`cases ${plan.cases.length}, items covered ${verdict.numerator}/${verdict.denominator}, uncovered ${verdict.uncoveredCount}`);
      return 0;
    }
    if (command === 'run-static') {
      const given = flags(rest, ['--plan', '--system']);
      const plan = JSON.parse(readFileSync(given['--plan'], 'utf8'));
      const verdict = recompute(plan);
      if (plan.deliverable === false) {
        io.out(`RESULT undeliverable: 這份流程做不出交付包（${plan.uncovered.filter(/** @param {{reasonCode: string}} entry */ entry => entry.reasonCode === 'refused-at-delivery').length} 項宣告被交付器拒絕），沒有執行任何案例`);
        return 4;
      }
      const results = runStatic(plan, given['--system']);
      const failed = results.filter(result => result.status === 'fail');
      for (const result of failed) io.out(`FAIL ${result.id}: ${result.message}`);
      for (const item of verdict.withoutCase) io.out(`NO CASE ${item.id} (${item.category})`);
      io.out(`items with a case ${verdict.numerator}, of which pending an HTTP run (not verified by this run) ${verdict.pendingHttp.length}`);
      io.out(`static cases ${results.length}, failed ${failed.length}; items covered ${verdict.numerator}/${verdict.denominator} (${(verdict.ratio * 100).toFixed(1)}%), uncovered ${verdict.uncoveredCount}`);
      const shallow = results.filter(result => result.level === 'declaration');
      if (shallow.length) io.out(`declaration-level cases ${shallow.length} (${[...DECLARATION_LEVEL].join(', ')}): a copy of the contract in the system tree, not proof that the backend has the route`);
      if (failed.length || !verdict.passed) {
        io.out(`RESULT fail (${failed.length ? 'cases failed' : 'coverage below 95%'})`);
        return 1;
      }
      // Nothing failed, but items that only an HTTP case covers have not been executed: that is not a pass.
      if (verdict.pendingHttp.length) {
        io.out(`RESULT incomplete: static cases passed, ${verdict.pendingHttp.length} HTTP items not executed`);
        return 3;
      }
      io.out('RESULT pass');
      return 0;
    }
    throw new Error(USAGE);
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    return 2;
  }
}

/* node:coverage ignore next 3 */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2), { out: line => console.log(line), err: line => console.error(line) });
}
