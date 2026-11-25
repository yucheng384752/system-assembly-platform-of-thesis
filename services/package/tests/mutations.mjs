// Mutation check of the assembler: each entry removes one safeguard from a copy of services/package and expects the named
// tests of package.test.mjs to fail. `--list` also prints every test each mutation fails, for finding the new name after
// a test is renamed; it judges the mutations the same way.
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
/**
 * A copy of services/package with the test beside it. It sits next to services/package, at the same depth, so every
 * relative import of the copied modules ('../preview', '../evaluator', '../..') and of the copied test still points where
 * it did. Nothing is rewritten, and a module the assembler starts importing later is picked up without a change here.
 * @param {(temp: string) => Promise<void>} use
 */
async function withCopy(use) {
  const temp = await mkdtemp(path.join(root, '..', '.mutation-'));
  try {
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (entry.isFile()) await cp(path.join(root, entry.name), path.join(temp, entry.name));
    }
    await cp(path.join(root, 'templates'), path.join(temp, 'templates'), { recursive: true });
    await mkdir(path.join(temp, 'tests'));
    await cp(path.join(here, 'package.test.mjs'), path.join(temp, 'tests/package.test.mjs'));
    await use(temp);
  } finally { await rm(temp, { recursive: true, force: true }); }
}
// The baseline is the copy itself, unchanged: if the copy lacked something the assembler reads, every mutation would
// "fail the tests" for that reason and be counted as caught.
await withCopy(async temp => {
  const baseline = run(path.join(temp, 'tests/package.test.mjs'));
  assert.equal(baseline.status, 0, `the unchanged copy must pass before any mutation: ${baseline.stdout}\n${baseline.stderr}`);
});
console.log('baseline (unchanged copy): passed');
// The two tests of the whole tree, by the part of their names that does not change when Kits are added.
const ALL = 'all Kits (';
const MINIMAL = 'minimal Kits (';
/** Each mutation and the tests that must all fail for it. @type {Array<[string, string, string, string, string[]]>} */
const mutations = [
  ['remove-required-compose', 'templates/docker-compose.yml', '${DEFAULT_TENANT_ID:?DEFAULT_TENANT_ID is required}', '${DEFAULT_TENANT_ID}', [ALL, MINIMAL]],
  // The webhook secret belongs to the subscription Kit, which the minimal selection does not have.
  ['remove-required-webhook', 'deployment.mjs', "...(webhook ? ['MOD_WEBHOOK_SECRET'] : [])", '', [ALL]],
  ['remove-preview-exclusion', 'assemble-system.mjs', ".replace('\\nfrom app.preview_gate import require_access\\n', '')", '', [ALL, MINIMAL]],
  ['remove-entry-directory', 'assemble-system.mjs', "put('permissions/entry_points.json', json(await entryDirectory(kits, plan.included)), 'permission-directory');", '', [ALL, MINIMAL]],
  ['remove-notProvided-update', 'assemble-system.mjs', "notProvided: ['frontend bundle (built at release by bundle-frontend.mjs)', 'TLS', 'machine API key authentication',", "notProvided: ['formal entry file (WP3)', 'deployment and startup (WP3)',", [ALL, MINIMAL]],
  ['remove-entry-required', 'assemble-system.mjs', "if (!recipe.enabledKits.includes('entry-permission-kit')) throw new Error('必須選入 entry-permission-kit；機器 API key 替代認證尚未提供');", '', ['missing entry-permission Kit']],
  ['remove-startup-secret-check', 'templates/main.py', 'if not os.environ.get(name, "").strip():', 'if False:', [ALL, MINIMAL]],
  ['remove-T12', 'assemble-system.mjs', 'adapt(name, original)', "(name === 'app/core/db_capabilities.py' ? original : adapt(name, original))", [ALL, MINIMAL]],
  ['remove-frontend-tree', 'assemble-system.mjs', "for (const [name, data] of await frontendTree(kits, plan.included, recipe.frontendNavigation ?? [])) put(name, data, 'frontend-source');", '', [ALL, MINIMAL]],
  ['remove-navigation', 'assemble-system.mjs', 'frontendTree(kits, plan.included, recipe.frontendNavigation ?? [])', 'frontendTree(kits, plan.included)', ['navigation list']],
  ['remove-notIncluded', 'assemble-system.mjs', 'notIncluded: excluded,', '', [ALL, MINIMAL]],
];
/** @type {string[]} */
const problems = [];
for (const [name, file, anchor, replacement, expected] of mutations) {
  await withCopy(async temp => {
    const target = path.join(temp, file);
    const source = await readFile(target, 'utf8');
    assert.equal(source.split(anchor).length - 1, 1, `mutation anchor: ${name}`);
    await writeFile(target, source.replace(anchor, replacement));
    const result = run(path.join(temp, 'tests/package.test.mjs'));
    const failed = [...new Set(result.stdout.split(/\r?\n/).filter(line => /^\s*(✖|not ok)/.test(line)).map(line => line.trim()))];
    const missed = expected.filter(part => !failed.some(line => line.includes(part)));
    // A test that fails because the mutated copy no longer loads has caught nothing. The reporter writes such errors to
    // stdout, so both streams are searched.
    const broken = /SyntaxError|ERR_MODULE_NOT_FOUND/.test(result.stdout + result.stderr);
    const reasons = [
      ...(result.status === 1 ? [] : [`exit ${result.status}, expected 1`]),
      ...(broken ? ['the copy failed to load (SyntaxError or ERR_MODULE_NOT_FOUND)'] : []),
      ...missed.map(part => `did not fail the test named "${part}…"`),
    ];
    if (list || reasons.length) console.log(`${name} failed:\n${failed.map(line => `  ${line}`).join('\n')}`);
    if (reasons.length) { problems.push(`${name}: ${reasons.join('; ')}`); console.log(`${name}: NOT killed (${reasons.join('; ')})`); }
    else console.log(`${name}: killed (${expected.join(' and ')})`);
  });
}
assert.deepEqual(problems, [], 'every mutation must be caught by its intended tests');
