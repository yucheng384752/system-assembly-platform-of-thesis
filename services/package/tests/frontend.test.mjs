import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KIT_PAGES, appSource, frontendTree, selectedPages } from '../frontend.mjs';
import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { scanExclusions } from '../assemble-system.mjs';

const recipeSchema = JSON.parse(readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../schemas/recipe.schema.json'), 'utf8'));
const kits = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../kits');
const MINIMAL = ['platform-core-kit', 'generic-forms-kit', 'audit-edit-kit', 'station-data-link-kit', 'upload-validation-kit', 'import-pipeline-kit', 'entry-permission-kit'];

test('tabs and imports come only from the selected Kits', () => {
  const source = appSource(selectedPages(MINIMAL));
  assert.match(source, /import \{ UploadPage \}/);
  assert.match(source, /import \{ FormsPage \}/);
  assert.doesNotMatch(source, /QueryPage|AnalyticsPage|DeveloperLogsPage/);
  assert.doesNotMatch(source, /RegisterPage|ManagerPage|AdminPage/);
});

test('every page renders only behind the login gate', () => {
  const source = appSource(selectedPages(MINIMAL));
  for (const page of ['UploadPage', 'FormsPage', 'DataflowPage', 'EditReasonsPage']) {
    assert.match(source, new RegExp(`signedIn && tab === "[A-Za-z]+" \\? <${page} />`));
  }
});

test('forms page without the audit edit modal is rejected at assembly, not at build', () => {
  assert.throws(() => selectedPages(['generic-forms-kit', 'platform-core-kit']), /audit-edit-kit/);
});

test('the tree has no excluded-Kit pages, tenant selection or admin key code', async () => {
  const tree = await frontendTree(kits, MINIMAL);
  const names = [...tree.keys()];
  for (const name of ['frontend/src/pages/RegisterPage.tsx', 'frontend/src/pages/ManagerPage.tsx', 'frontend/src/pages/AdminPage.tsx', 'frontend/src/services/adminAuth.ts', 'frontend/src/services/tenantMap.ts']) {
    assert.ok(!names.includes(name), name);
  }
  for (const name of ['frontend/package.json', 'frontend/package-lock.json', 'frontend/index.html', 'frontend/src/App.tsx', 'frontend/src/pages/LoginPage.tsx', 'frontend/src/pages/UploadPage.tsx']) {
    assert.ok(names.includes(name), name);
  }
  const text = [...tree.entries()].filter(([name]) => /\.(tsx?|json)$/.test(name) && !name.includes('package-lock') && !name.includes('locales') && !name.endsWith('vite.config.ts')).map(([, data]) => data.toString('utf8')).join('\n');
  assert.doesNotMatch(text, /X-Admin-API-Key|localhost:8000|VITE_API_KEY/);
  scanExclusions(tree);
});

test('the upload page is a page of its Kit: the base has no page but the login', async () => {
  // Why (D220): a page kept in the base ships to every system and can only be left out by a list of exceptions here;
  // a Kit's page comes and goes with its Kit, as every other page does.
  const { readdir } = await import('node:fs/promises');
  assert.deepEqual(await readdir(path.resolve(kits, '../services/frontend/base/src/pages')), ['LoginPage.tsx']);
  assert.deepEqual((await readdir(path.join(kits, 'upload-validation-kit/src/frontend/src/pages'))).sort(), ['UploadPage.tsx', 'UploadPageForms.ts']);
});

test('without the upload Kit the upload page and its helpers are left out', async () => {
  const tree = await frontendTree(kits, ['platform-core-kit', 'entry-permission-kit', 'query-traceability-kit']);
  assert.ok(![...tree.keys()].some(name => name.includes('UploadPage') || name.includes('upload-import')));
  assert.ok(tree.has('frontend/src/pages/QueryPage.tsx'));
});

test('the upload page imports into generic forms, so it is refused without them', async () => {
  await assert.rejects(frontendTree(kits, ['platform-core-kit', 'entry-permission-kit', 'upload-validation-kit']), /generic-forms-kit/);
  const tree = await frontendTree(kits, MINIMAL);
  const page = tree.get('frontend/src/pages/UploadPage.tsx')?.toString('utf8') ?? '';
  assert.match(page, /\/import\/\$\{step\}/);
  // A published form goes through the upload route of the common data entry, checked first by the same route (D220).
  assert.match(page, /\/api\/forms\/\$\{encodeURIComponent\(code\)\}\/upload`/);
  assert.match(page, /if \(step === 'preview'\) body\.append\('dry_run', 'true'\)/);
  assert.doesNotMatch(page, /v2\/import/);
});

test('a selection with no page cannot produce a frontend', async () => {
  await assert.rejects(frontendTree(kits, ['platform-core-kit', 'entry-permission-kit']), /沒有任何前端頁面/);
});

test('the session token is the only credential the bundle handles', async () => {
  const tree = await frontendTree(kits, MINIMAL);
  const auth = tree.get('frontend/src/services/auth.ts')?.toString('utf8') ?? '';
  assert.match(auth, /sessionStorage/);
  assert.doesNotMatch(auth, /localStorage/);
  assert.equal([...tree.values()].some(data => /import\.meta\.env\??\.VITE_API_KEY/.test(data.toString('utf8'))), false);
});

// bundleFrontend with a fake npm: the contract is what lands in the manifest, not what Vite emits.
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { bundleFrontend } from '../bundle-frontend.mjs';

async function assembled(temp) {
  await mkdir(path.join(temp, 'frontend'), { recursive: true });
  await writeFile(path.join(temp, 'system-manifest.json'), JSON.stringify({ format: 'composer-system-assembly', notProvided: ['TLS', 'frontend bundle (built at release by bundle-frontend.mjs)'], files: [{ path: 'backend/app/main.py', sha256: 'x', bytes: 1, role: 'backend-entry' }] }));
}

// dist and node_modules are laid down by each test before the call; the fake only records and answers.
function fakeNpm({ build = true } = {}) {
  const calls = [];
  const run = (command, args, options) => {
    calls.push({ command, args, cwd: options.cwd });
    return args[0] === 'run' && !build ? { status: 1, stderr: 'build broke' } : { status: 0 };
  };
  return { run, calls };
}

test('the build writes dist hashes into the manifest and removes the toolchain', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'bundle-frontend-'));
  try {
    await assembled(temp);
    const { run, calls } = fakeNpm();
    await mkdir(path.join(temp, 'frontend/dist/assets'), { recursive: true });
    await writeFile(path.join(temp, 'frontend/dist/index.html'), '<html></html>');
    await writeFile(path.join(temp, 'frontend/dist/assets/app.js'), 'x');
    await mkdir(path.join(temp, 'frontend/node_modules'), { recursive: true });
    const manifest = await bundleFrontend(temp, { run });
    assert.deepEqual(calls.map(c => c.args.slice(0, 2).join(' ')), ['ci --ignore-scripts', 'run build']);
    assert.ok(calls.every(c => c.cwd === path.join(temp, 'frontend')));
    assert.deepEqual(manifest.files.filter(f => f.role === 'frontend-bundle').map(f => f.path), ['frontend/dist/assets/app.js', 'frontend/dist/index.html']);
    const index = manifest.files.find(f => f.path === 'frontend/dist/index.html');
    assert.equal(index.sha256, createHash('sha256').update('<html></html>').digest('hex'));
    assert.equal(manifest.notProvided.some(item => /frontend bundle/.test(item)), false);
    assert.deepEqual(JSON.parse(await readFile(path.join(temp, 'system-manifest.json'), 'utf8')), manifest);
    assert.equal(await stat(path.join(temp, 'frontend/node_modules')).catch(() => null), null);
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test('a failed build leaves no node_modules and reports the npm error', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'bundle-frontend-'));
  try {
    await assembled(temp);
    await mkdir(path.join(temp, 'frontend/node_modules'), { recursive: true });
    const { run } = fakeNpm({ build: false });
    await assert.rejects(bundleFrontend(temp, { run }), /npm run 失敗：build broke/);
    assert.equal(await stat(path.join(temp, 'frontend/node_modules')).catch(() => null), null);
    assert.equal(JSON.parse(await readFile(path.join(temp, 'system-manifest.json'), 'utf8')).files.length, 1);
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test('a build without index.html is refused and a second bundling is refused', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'bundle-frontend-'));
  try {
    await assembled(temp);
    await mkdir(path.join(temp, 'frontend/dist'), { recursive: true });
    await writeFile(path.join(temp, 'frontend/dist/other.js'), 'x');
    await assert.rejects(bundleFrontend(temp, { run: () => ({ status: 0 }) }), /沒有 index\.html/);
    await writeFile(path.join(temp, 'frontend/dist/index.html'), 'x');
    await bundleFrontend(temp, { run: () => ({ status: 0 }) });
    await assert.rejects(bundleFrontend(temp, { run: () => ({ status: 0 }) }), /已含前端建置結果/);
  } finally { await rm(temp, { recursive: true, force: true }); }
});

test('text files carry LF only, whatever the checkout line endings were', async () => {
  const tree = await frontendTree(kits, MINIMAL);
  const crlf = [...tree].filter(([name, data]) => /\.(tsx?|css|json|html)$/.test(name) && data.includes('\r\n')).map(([name]) => name);
  assert.deepEqual(crlf, []);
});

const nav = (/** @type {string[]} */ ...tabs) => tabs.map(tab => {
  const kit = Object.keys(KIT_PAGES).find(id => KIT_PAGES[id].some(page => page.id === tab)) ?? 'no-such-kit';
  return { tab, kit, labelKey: `tabs.${KIT_PAGES[kit]?.find(page => page.id === tab)?.label ?? tab}` };
});
const ids = (/** @type {{id: string}[]} */ pages) => pages.map(page => page.id);

test('the Recipe navigation list sets the tab order, and the first tab it names is the one opened', () => {
  const usual = ids(selectedPages(MINIMAL));
  assert.deepEqual(usual, ['forms', 'dataflows', 'editReasons', 'upload']);
  const pages = selectedPages(MINIMAL, nav('upload', 'forms', 'editReasons', 'dataflows'));
  assert.deepEqual(ids(pages), ['upload', 'forms', 'editReasons', 'dataflows']);
  // The order has to reach the generated screen: the tab bar is written in this order and the first is the start page.
  const source = appSource(pages);
  const bar = [...source.matchAll(/\{ id: "(\w+)", label:/g)].map(match => match[1]);
  assert.deepEqual(bar, ['upload', 'forms', 'editReasons', 'dataflows']);
  assert.match(source, /useState<MainTab>\("upload"\)/);
});

test('pages the navigation list leaves out keep their place after the listed ones, so none disappears', () => {
  assert.deepEqual(ids(selectedPages(MINIMAL, nav('upload'))), ['upload', 'forms', 'dataflows', 'editReasons']);
  assert.deepEqual(ids(selectedPages(MINIMAL, [])), ids(selectedPages(MINIMAL)));
});

test('a navigation entry that cannot be applied as written is refused instead of being skipped', () => {
  // A page of a Kit that was not selected, and a name that is no page at all.
  assert.throws(() => selectedPages(MINIMAL, nav('query')), /第 1 項的分頁「query」不是所選 Kit 的頁面；可用的分頁：forms、dataflows、editReasons、upload/);
  assert.throws(() => selectedPages(MINIMAL, nav('upload', 'uplaod')), /第 2 項的分頁「uplaod」不是所選 Kit 的頁面/);
  assert.throws(() => selectedPages(MINIMAL, nav('upload', 'forms', 'upload')), /第 3 項的分頁「upload」重複/);
  assert.throws(() => selectedPages(MINIMAL, [{ tab: 'upload', kit: 'generic-forms-kit', labelKey: 'tabs.upload' }]), /屬於 upload-validation-kit，不是 generic-forms-kit/);
  // The name of a tab belongs to its Kit; a Recipe that asks for another name would otherwise look as if it had renamed it.
  assert.throws(() => selectedPages(MINIMAL, [{ tab: 'upload', kit: 'upload-validation-kit', labelKey: 'tabs.import' }]), /labelKey 必須是 tabs\.upload/);
});

test('the Recipe schema accepts a navigation list of every page, and refuses an entry without its three parts', () => {
  const validate = new Ajv2020({ strict: false }).compile(recipeSchema);
  const recipe = (/** @type {unknown[]} */ frontendNavigation) => ({ recipeVersion: '0.3.0', name: 'order', sourceManifest: 'm.json',
    database: { engine: 'postgresql' }, enabledKits: ['platform-core-kit'], frontendNavigation });
  const every = Object.entries(KIT_PAGES).flatMap(([kit, pages]) => pages.map(page => ({ tab: page.id, kit, labelKey: `tabs.${page.label}` })));
  // editReasons and analyticalFour have capitals, which the baseline pattern did not admit.
  assert.ok(every.some(item => /[A-Z]/.test(item.tab)));
  assert.equal(validate(recipe(every)), true, JSON.stringify(validate.errors));
  assert.equal(validate(recipe([{ tab: '', kit: 'upload-validation-kit', labelKey: 'tabs.upload' }])), false);
  assert.equal(validate(recipe([{ tab: 'upload', kit: 'upload-validation-kit' }])), false);
  assert.equal(validate(recipe([null])), false);
  assert.equal(validate(recipe(/** @type {any} */ ('upload'))), false);
});
