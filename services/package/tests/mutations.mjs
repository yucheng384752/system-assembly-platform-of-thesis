// Mutation check of the assembler: each entry removes one safeguard from a copy of services/package and expects the named
// test of package.test.mjs to fail. `--list` prints which tests each mutation fails instead of judging them, for finding the
// new name after a test is renamed.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, writeFile, rm, cp } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const list = process.argv.includes('--list');
/** @param {string} testFile */
function run(testFile) {
  const result = spawnSync(process.execPath, ['--test', testFile], { encoding: 'utf8', shell: false });
  assert.ifError(result.error);
  return result;
}
const baseline = run(path.join(here, 'package.test.mjs'));
assert.equal(baseline.status, 0, `baseline must pass before mutation: ${baseline.stdout}\n${baseline.stderr}`);
console.log('baseline: passed');
// The test of the whole tree, named without its count of Kits (it was '11 Kits' when this list was written and no longer
// existed under that name once Kits were added, which is one of the two reasons this check stopped running).
const TREE = 'Kits: tree, manifest, T12, exclusions and identical output bytes';
/** @type {Array<[string, string, string, string, string]>} */
const mutations = [
  ['remove-required-compose', 'templates/docker-compose.yml', '${DEFAULT_TENANT_ID:?DEFAULT_TENANT_ID is required}', '${DEFAULT_TENANT_ID}', TREE],
  ['remove-required-webhook', 'deployment.mjs', "...(webhook ? ['MOD_WEBHOOK_SECRET'] : [])", '', TREE],
  ['remove-preview-exclusion', 'assemble-system.mjs', ".replace('\\nfrom app.preview_gate import require_access\\n', '')", '', TREE],
  ['remove-entry-directory', 'assemble-system.mjs', "put('permissions/entry_points.json', json(await entryDirectory(kits, plan.included)), 'permission-directory');", '', TREE],
  ['remove-notProvided-update', 'assemble-system.mjs', "notProvided: ['frontend bundle (built at release by bundle-frontend.mjs)', 'TLS', 'machine API key authentication',", "notProvided: ['formal entry file (WP3)', 'deployment and startup (WP3)',", TREE],
  ['remove-entry-required', 'assemble-system.mjs', "if (!recipe.enabledKits.includes('entry-permission-kit')) throw new Error('必須選入 entry-permission-kit；機器 API key 替代認證尚未提供');", '', 'missing entry-permission Kit'],
  ['remove-startup-secret-check', 'templates/main.py', 'if not os.environ.get(name, "").strip():', 'if False:', TREE],
  ['remove-T12', 'assemble-system.mjs', 'adapt(name, original)', "(name === 'app/core/db_capabilities.py' ? original : adapt(name, original))", TREE],
  ['remove-frontend-tree', 'assemble-system.mjs', "for (const [name, data] of await frontendTree(kits, plan.included, recipe.frontendNavigation ?? [])) put(name, data, 'frontend-source');", '', TREE],
  ['remove-navigation', 'assemble-system.mjs', 'frontendTree(kits, plan.included, recipe.frontendNavigation ?? [])', 'frontendTree(kits, plan.included)', 'navigation list'],
  ['remove-notIncluded', 'assemble-system.mjs', 'notIncluded: excluded,', '', TREE],
];
let wrong = 0;
for (const [name, file, anchor, replacement, testName] of mutations) {
  // The copy sits beside services/package, at the same depth, so every relative import of the copied modules
  // ('../preview', '../evaluator', '../..') and of the copied test still points where it did. Nothing is rewritten, and a
  // module the assembler starts importing later is picked up without a change here.
  const temp = await mkdtemp(path.join(root, '..', '.mutation-'));
  try {
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (entry.isFile()) await cp(path.join(root, entry.name), path.join(temp, entry.name));
    }
    await cp(path.join(root, 'templates'), path.join(temp, 'templates'), { recursive: true });
    await mkdir(path.join(temp, 'tests'));
    await cp(path.join(here, 'package.test.mjs'), path.join(temp, 'tests/package.test.mjs'));
    const target = path.join(temp, file);
    const source = await readFile(target, 'utf8');
    assert.equal(source.split(anchor).length - 1, 1, `mutation anchor: ${name}`);
    await writeFile(target, source.replace(anchor, replacement));
    const result = run(path.join(temp, 'tests/package.test.mjs'));
    const failed = result.stdout.split(/\r?\n/).filter(line => /^\s*(✖|not ok)/.test(line)).map(line => line.trim());
    if (list) {
      const hit = failed.some(line => line.includes(testName));
      if (!hit) wrong += 1;
      console.log(`${name}: exit ${result.status}; ${hit ? 'fails' : 'DOES NOT FAIL'} its intended test (${testName})\n${[...new Set(failed)].map(line => `  ${line}`).join('\n')}`);
      continue;
    }
    assert.equal(result.status, 1, `${name} must fail tests: ${result.stdout}\n${result.stderr}`);
    assert.doesNotMatch(result.stderr, /SyntaxError|ERR_MODULE_NOT_FOUND/);
    assert.ok(failed.some(line => line.includes(testName)), `${name} must fail its intended test (${testName}); it failed:\n${failed.join('\n')}`);
    console.log(`${name}: killed (exit ${result.status}; ${testName})`);
  } finally { await rm(temp, { recursive: true, force: true }); }
}
if (wrong) process.exitCode = 1;
