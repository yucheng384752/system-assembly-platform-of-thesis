// D217: the package is installed whole, so install order cannot break it; a missing Kit can. These tests make sure every
// selection Composer can produce assembles, and that the check notices when that stops being true.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { catalogData, checkAssembly, checkKit, checkMetadata, checkRegistration, composerMinimum, selectableKits } from '../kit-check.mjs';
import { explainTreeFailure, missingKits } from '../assemble-system.mjs';
import { repository } from '../../preview/assemble.mjs';

const kits = selectableKits();

test('there are Kits to check, so the checks below cannot pass by finding nothing', () => {
  assert.ok(kits.length >= 12, `found ${kits.length}`);
  assert.ok(kits.includes('platform-core-kit') && !kits.includes('tenant-auth-kit'));
});

for (const kit of kits) {
  test(`${kit}: contract and manifest are well formed, name their folder, and the install scripts exist`, () => {
    assert.deepEqual(checkMetadata(kit), []);
  });
  test(`${kit}: it is in the catalog and every page it has is in the page list`, () => {
    assert.deepEqual(checkRegistration(kit), []);
  });
  test(`${kit}: selected with its dependencies and what Composer always adds, it assembles`, async () => {
    assert.deepEqual(await checkAssembly(kit), []);
  });
}

test('the Composer minimum holds the Kits whose code every other Kit relies on', () => {
  // platform-core's records point at generic-forms' station tables, and the import Kits import each other,
  // so these seven are needed by every package; if one drops out of the minimum, the per-Kit checks above must catch it.
  const minimum = composerMinimum(catalogData());
  for (const kit of ['platform-core-kit', 'entry-permission-kit', 'generic-forms-kit', 'audit-edit-kit', 'station-data-link-kit', 'upload-validation-kit', 'import-pipeline-kit']) {
    assert.ok(minimum.includes(kit), kit);
  }
});

test('if the data import flow stopped being required, the check names the Kit that would then be missing', async () => {
  const data = catalogData();
  const optional = { ...data, flows: data.flows.map(f => (f.id === 'data-import' ? { ...f, required: false } : f)) };
  const problems = await checkAssembly('upload-validation-kit', { data: optional });
  assert.ok(problems.some(p => p.includes('upload-validation-kit 用到 import-pipeline-kit')), problems.join('\n'));
  assert.ok(problems.every(p => p.includes('extraDependencies')), 'the author is told where to declare the dependency');
});

test('a Kit whose contract names another folder is reported with the Kit and the file', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'kit-check-meta-'));
  try {
    cpSync(path.join(repository, 'kits/logs-ops-kit'), path.join(dir, 'logs-ops-kit'), { recursive: true });
    const file = path.join(dir, 'logs-ops-kit/kit.contract.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace('"logs-ops-kit"', '"logs-kit"'));
    rmSync(path.join(dir, 'logs-ops-kit/install.sh'));
    const problems = checkMetadata('logs-ops-kit', dir).join('\n');
    assert.match(problems, /logs-ops-kit\/kit\.contract\.json：kit 欄位是「logs-kit」/);
    assert.match(problems, /安裝腳本 install\.sh 不存在/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const sources = new Map([
  ['app/api/routes_query.py', { kit: 'query-kit', data: Buffer.from('from app.models.station import Station\n') }],
  ['app/models/station.py', { kit: 'forms-kit', data: Buffer.from('class Station:\n    __tablename__ = "stations"\n') }],
  ['app/models/record.py', { kit: 'core-kit', data: Buffer.from('x = ForeignKey("stations.id")\n') }],
]);
const failure = 'Python 預覽驗證失敗：Traceback\nValueError: app.api.routes_query:1: missing app.models.station\n'
  + 'app.models.record:1: foreign key to missing table stations\napp.models.record:2: missing app.models.nothing';

test('a checker failure is read as Kits: who uses it, who provides it, and where', () => {
  assert.deepEqual(missingKits(failure, sources), [
    { from: 'query-kit', provider: 'forms-kit', what: '程式 app.models.station', at: 'app.api.routes_query 第 1 行' },
    { from: 'core-kit', provider: 'forms-kit', what: '資料表 stations', at: 'app.models.record 第 1 行' },
    { from: 'core-kit', what: '程式 app.models.nothing', at: 'app.models.record 第 2 行' },
  ]);
});

test('the assembler message tells the package builder which Kit to add, and keeps the original checker output', () => {
  const text = explainTreeFailure(failure, sources);
  assert.ok(text.startsWith(failure));
  assert.match(text, /query-kit 用到 forms-kit 的程式 app\.models\.station（app\.api\.routes_query 第 1 行），請在 Recipe 一併選入 forms-kit/);
  assert.match(text, /core-kit 用到的程式 app\.models\.nothing沒有任何 Kit 提供/);
  assert.equal(explainTreeFailure('其他錯誤', sources), '其他錯誤');
});

// D223. Why: a new Kit is entered by hand in the catalog and, when it has a page, in the page list. Leaving either out
// breaks nothing that runs: the Kit is just never offered, or its page is shipped and never shown. Only this check says so.
test('a Kit that is not in the catalog is reported with where to enter it', () => {
  const data = catalogData();
  const without = { ...data, overlay: { ...data.overlay, add: data.overlay.add.filter(k => k.id !== 'analytical-four-kit') },
    suite: { ...data.suite, kits: data.suite.kits.filter(k => k.id !== 'analytical-four-kit') } };
  const problems = checkRegistration('analytical-four-kit', { data: without });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /analytical-four-kit：沒有登記在功能目錄.*config\/kits\/overlay\.json/);
});

test('a page file missing from the page list, and a listed page without its file, are each reported by name', () => {
  const unlisted = checkRegistration('generic-forms-kit', { pages: { 'generic-forms-kit': [{ file: 'FormsPage' }] } });
  assert.equal(unlisted.length, 1);
  // The author has to be told which file to change, not only that something is missing.
  assert.match(unlisted[0], /^generic-forms-kit：頁面檔 DataflowPage\.tsx 沒有登記在頁面清單.*config\/kits\/pages\.json/);
  const ghost = checkRegistration('logs-ops-kit', { pages: { 'logs-ops-kit': [{ file: 'DeveloperLogsPage' }, { file: 'GhostPage' }] } });
  assert.equal(ghost.length, 1);
  assert.match(ghost[0], /登記了 GhostPage，但 kits\/logs-ops-kit\/src\/frontend\/src\/pages\/GhostPage\.tsx 不存在/);
  // A Kit without pages and without an entry in the list has nothing to report.
  assert.deepEqual(checkRegistration('import-pipeline-kit'), []);
});

test('a listed page is looked up where the assembler imports it from, with its exact name', () => {
  const at = file => checkRegistration('logs-ops-kit', { pages: { 'logs-ops-kit': [{ file: 'DeveloperLogsPage' }, { file }] } });
  // A file that exists but is not named *Page is there: calling it missing would send the author looking for a file they have.
  assert.deepEqual(checkRegistration('generic-forms-kit', { pages: { 'generic-forms-kit': [{ file: 'FormsPage' }, { file: 'DataflowPage' }, { file: 'PublishCheckPanel' }] } }), []);
  // Linux tells developerlogspage from DeveloperLogsPage, so the check must as well, even when run on Windows.
  assert.match(at('developerlogspage').join(), /登記了 developerlogspage，但 .*不存在/);
  assert.match(at('nowhere/ReportPage').join(), /登記了 nowhere\/ReportPage，但 .*不存在/);
});

test('the command line runs the registration check with the others', async () => {
  // Without this the three checks above could pass while `node kit-check.mjs <kit>` never calls the new one.
  const problems = await checkKit('logs-ops-kit', { pages: { 'logs-ops-kit': [] } });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /DeveloperLogsPage\.tsx 沒有登記在頁面清單/);
  assert.deepEqual(await checkKit('logs-ops-kit'), []);
});

// D259: a Kit may declare the kinds of setting it accepts. None does yet, so these build a Kit in a temporary folder.
import { checkSettingTemplates as checkAllRules } from '../kit-check.mjs';
// The tests below were written for the rules about files, names and node lists. Their forms are small on purpose, so the rule about the part of
// JSON Schema a screen can draw (D264, tested at the end of this file with checkAllRules) is left out of them.
const checkSettingTemplates = (...args) => checkAllRules(...args).filter(problem => !problem.includes('超出表單能畫的範圍'));
import { mkdirSync, symlinkSync } from 'node:fs';

function withTemplates(templates, files = { 'settings/gate-rule.schema.json': { type: 'object', additionalProperties: false, properties: { max: { type: 'number' } } } }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'kit-templates-'));
  const kitDir = path.join(dir, 'demo-flow-kit');
  mkdirSync(path.join(kitDir, 'settings'), { recursive: true });
  for (const [name, schema] of Object.entries(files)) writeFileSync(path.join(kitDir, name), typeof schema === 'string' ? schema : JSON.stringify(schema));
  const contract = { kit: 'demo-flow-kit', provides: { api: [] }, consumes: { api: [], db: [] }, settingTemplates: templates };
  writeFileSync(path.join(kitDir, 'kit.contract.json'), JSON.stringify(contract));
  writeFileSync(path.join(kitDir, 'manifest.json'), JSON.stringify({}));
  return { dir, contract };
}

test('a Kit that declares no setting templates has nothing to check, so the Kits as they are stay clean', () => {
  assert.deepEqual(checkSettingTemplates('demo-flow-kit', { kit: 'demo-flow-kit' }), []);
  for (const kit of kits) assert.deepEqual(checkSettingTemplates(kit, JSON.parse(readFileSync(path.join(repository, 'kits', kit, 'kit.contract.json'), 'utf8').replace(/^﻿/, ''))), [], kit);
});

test('declared templates: a value form that exists and compiles passes', () => {
  const { dir, contract } = withTemplates([{ type: 'gate-rule', scope: 'node', schemaRef: 'settings/gate-rule.schema.json' }]);
  try { assert.deepEqual(checkSettingTemplates('demo-flow-kit', contract, dir), []); } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('declared templates: a type twice, a missing file, a file that is not a schema and a path out of the Kit folder are each named', () => {
  const entry = (type, schemaRef) => ({ type, scope: 'node', schemaRef });
  const { dir } = withTemplates([], { 'settings/gate-rule.schema.json': { type: 'object' }, 'settings/broken.schema.json': { type: 'not-a-type' }, 'outside.json': {} });
  try {
    const problems = checkSettingTemplates('demo-flow-kit', { settingTemplates: [
      entry('gate-rule', 'settings/gate-rule.schema.json'), entry('gate-rule', 'settings/gate-rule.schema.json'),
      entry('ghost', 'settings/ghost.schema.json'), entry('broken', 'settings/broken.schema.json'), entry('escape', '../outside.json'),
    ] }, dir);
    assert.equal(problems.length, 4, problems.join('\n'));
    assert.match(problems[0], /宣告了兩次/);
    assert.match(problems.join('\n'), /ghost.*不存在/);
    assert.match(problems.join('\n'), /broken.*不是有效的 JSON Schema/);
    assert.match(problems.join('\n'), /escape.*必須在這個 Kit 的資料夾內/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('declared templates: a path with a . or .. segment, or one outside settings/, is refused even when it stays inside the Kit', () => {
  const { dir } = withTemplates([], { 'settings/ok.json': { type: 'object' }, 'other.json': { type: 'object' } });
  try {
    const at = file => checkSettingTemplates('demo-flow-kit', { settingTemplates: [{ type: 't', scope: 'node', schemaRef: file }] }, dir).join('\n');
    assert.equal(at('settings/ok.json'), '');
    assert.match(at('./settings/ok.json'), /不可含 \. 或 \.\. 片段/);
    assert.match(at('settings/../settings/ok.json'), /不可含 \. 或 \.\. 片段/);
    assert.match(at('other.json'), /必須放在這個 Kit 的 settings\/ 資料夾底下/);
    assert.match(at('settings'), /必須放在這個 Kit 的 settings\/ 資料夾底下/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('checkMetadata runs the template check on the contract (a missing value form is reported through it), and the schema refuses a bad scope', () => {
  const missing = withTemplates([{ type: 'gate-rule', scope: 'node', schemaRef: 'settings/ghost.schema.json' }]);
  try {
    const problems = checkMetadata('demo-flow-kit', missing.dir);
    assert.ok(problems.some(p => /ghost.*不存在/.test(p)), `the call from checkMetadata is gone: ${problems.join('\n')}`);
  } finally { rmSync(missing.dir, { recursive: true, force: true }); }
  const { dir } = withTemplates([{ type: 'gate-rule', scope: 'everywhere', schemaRef: 'settings/gate-rule.schema.json' }]);
  try {
    const problems = checkMetadata('demo-flow-kit', dir);
    assert.ok(problems.some(p => p.includes('kit.contract.json：格式不符')), problems.join('\n'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a value form that carries an $id is judged the same every time, in one process and when two templates share it', () => {
  const form = { $id: 'https://example.test/gate.schema.json', type: 'object', properties: { max: { type: 'number' } } };
  const { dir } = withTemplates([{ type: 'a', scope: 'node', schemaRef: 'settings/g.json' }, { type: 'b', scope: 'line', schemaRef: 'settings/g.json' }], { 'settings/g.json': form });
  try {
    for (let i = 0; i < 2; i++) assert.deepEqual(checkSettingTemplates('demo-flow-kit', { settingTemplates: [
      { type: 'a', scope: 'node', schemaRef: 'settings/g.json' }, { type: 'b', scope: 'line', schemaRef: 'settings/g.json' }] }, dir), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a value form may not declare a station-order property, however it is spelled or nested', () => {
  const { dir } = withTemplates([], { 'settings/ok.json': { type: 'object', properties: { max: { type: 'number' }, orderNo: { type: 'string' } } },
    'settings/bad.json': { type: 'object', properties: { rules: { type: 'array', items: { type: 'object', properties: { Station_Order: { type: 'array' } } } } } } });
  try {
    const at = file => checkSettingTemplates('demo-flow-kit', { settingTemplates: [{ type: 't', scope: 'node', schemaRef: file }] }, dir);
    assert.deepEqual(at('settings/ok.json'), []);
    assert.match(at('settings/bad.json').join(), /宣告了站別順序的欄位（Station_Order）/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the value form path: absolute and ../ both stay out; a name in the wrong case is missing everywhere; a link out of the Kit is refused', () => {
  const { dir } = withTemplates([], { 'settings/Gate.json': { type: 'object' } });
  const outside = mkdtempSync(path.join(tmpdir(), 'kit-outside-'));
  writeFileSync(path.join(outside, 'secret.json'), '{"type":"object","note":"do-not-print-this"}');
  try {
    const at = file => checkSettingTemplates('demo-flow-kit', { settingTemplates: [{ type: 't', scope: 'node', schemaRef: file }] }, dir);
    assert.match(at('../x.json').join(), /必須在這個 Kit 的資料夾內/);
    assert.match(at(path.join(outside, 'secret.json').replace(/\\/g, '/')).join(), /必須在這個 Kit 的資料夾內/, 'no .. in it, so only the prefix half of the check can stop it');
    assert.deepEqual(at('settings/Gate.json'), []);
    assert.match(at('Settings/Gate.json').join(), /大小寫須完全相同/, 'folder in the wrong case');
    assert.match(at('settings/gate.json').join(), /大小寫須完全相同/, 'file in the wrong case');
    symlinkSync(outside, path.join(dir, 'demo-flow-kit', 'settings', 'link'), 'junction');
    const linked = at('settings/link/secret.json').join();
    assert.match(linked, /實際指向這個 Kit 的資料夾之外/);
    assert.doesNotMatch(linked, /do-not-print-this/);
    // Node's own parse error quotes the start of a text that is not JSON, so this text is the one that would show up if the message were passed on
    writeFileSync(path.join(dir, 'demo-flow-kit', 'settings', 'broken.json'), 'do-not-print-this-text');
    const broken = at('settings/broken.json').join();
    assert.match(broken, /不是可解析的 JSON/);
    assert.doesNotMatch(broken, /do-not/, 'a parse error must not echo the file');
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); }
});

test('a value form may not declare a secret-looking property; ordinary names pass; the message says the way out; data that looks like a schema is not read', () => {
  const { dir } = withTemplates([], {
    'settings/ok.json': { type: 'object', properties: { tokenCount: { type: 'number' }, connectionType: { type: 'string' }, pipeType: { type: 'string' }, secretary: { type: 'string' }, credentialLevel: { type: 'number' }, secret_ref: { type: 'string' } } },
    'settings/bad.json': { type: 'object', properties: { db: { type: 'object', properties: { password: { type: 'string' }, apiKey: { type: 'string' } } } } },
    'settings/data.json': { type: 'object', properties: { mode: { enum: [{ properties: { stations: 1, password: 2 } }], default: { properties: { next: 1 } } } } },
    'settings/format.json': { type: 'object', properties: { at: { type: 'string', format: 'no-such-format' } } },
  });
  try {
    const at = file => checkSettingTemplates('demo-flow-kit', { settingTemplates: [{ type: 't', scope: 'node', schemaRef: file }] }, dir);
    assert.deepEqual(at('settings/ok.json'), []);
    const bad = at('settings/bad.json').join();
    assert.match(bad, /像秘密值的欄位（password、apiKey）/);
    assert.match(bad, /請 Kit 把欄位改成別的名稱/);
    assert.deepEqual(at('settings/data.json'), [], 'an enum or a default is data');
    assert.equal(at('settings/format.json').length, 1, 'the same strictness as when the form is used');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a node-list field: a unique array of strings passes (the keyword compiles); anything else, or an order name, is refused', () => {
  const marked = type => ({ type: 'object', properties: { applies: { ...type, 'x-nodeList': true } } });
  const list = { type: 'array', items: { type: 'string' }, uniqueItems: true, 'x-nodeList': true };
  const { dir } = withTemplates([], {
    'settings/ok.json': marked({ type: 'array', items: { type: 'string' }, uniqueItems: true }),
    'settings/nested.json': { type: 'object', properties: { rules: { type: 'array', items: marked({ type: 'array', items: { type: 'string' }, uniqueItems: true }) } } },
    'settings/scalar.json': marked({ type: 'string' }),
    'settings/dupes.json': marked({ type: 'array', items: { type: 'string' } }),
    'settings/numbers.json': marked({ type: 'array', items: { type: 'number' }, uniqueItems: true }),
    'settings/order.json': { type: 'object', properties: { sequence: { type: 'array', items: { type: 'string' }, uniqueItems: true, 'x-nodeList': true } } },
    'settings/oneof-split.json': { type: 'object', oneOf: [{ properties: { applies: list } }, { properties: { applies: { type: 'array', items: { type: 'string' } } } }] },
    'settings/oneof-both.json': { type: 'object', oneOf: [{ properties: { applies: list } }, { properties: { applies: list } }] },
    'settings/ref.json': { type: 'object', properties: { applies: { $ref: '#/$defs/list' } }, $defs: { list } },
    'settings/stray-if.json': { type: 'object', if: { properties: { applies: list } }, then: {} },
    'settings/stray-pattern.json': { type: 'object', patternProperties: { '^x': list } },
    'settings/stray-additional.json': { type: 'object', additionalProperties: list },
    'settings/stray-prefix.json': { type: 'array', prefixItems: [list] },
    'settings/stray-defs.json': { type: 'object', $defs: { unused: list } },
    'settings/stray-root.json': { ...list },
    'settings/recursive.json': { type: 'object', properties: { tree: { $ref: '#/$defs/t' } }, $defs: { t: { type: 'object', properties: { applies: list, kids: { type: 'array', items: { $ref: '#/$defs/t' } } } } } },
    'settings/mutual.json': { type: 'object', properties: { a: { $ref: '#/$defs/a' } }, $defs: { a: { type: 'object', properties: { applies: list, b: { $ref: '#/$defs/b' } } }, b: { type: 'object', properties: { a: { $ref: '#/$defs/a' } } } } },
    'settings/named.json': { type: 'object', properties: { 'x-nodeList': true } },
    'settings/in-data.json': { type: 'object', properties: { m: { type: 'string', default: { 'x-nodeList': true }, examples: [{ 'x-nodeList': true }] } } },
  });
  try {
    const at = file => checkSettingTemplates('demo-flow-kit', { settingTemplates: [{ type: 't', scope: 'line', schemaRef: file }] }, dir);
    assert.deepEqual(at('settings/ok.json'), []);
    assert.deepEqual(at('settings/nested.json'), []);
    for (const bad of ['scalar', 'dupes', 'numbers']) assert.match(at(`settings/${bad}.json`).join(), /必須是不重複的字串陣列/, bad);
    const order = at('settings/order.json').join();
    assert.match(order, /站別順序用名/);
    assert.deepEqual(at('settings/ref.json'), [], 'a local $ref is followed');
    assert.deepEqual(at('settings/oneof-both.json'), []);
    for (const name of ['recursive', 'mutual', 'named', 'in-data']) assert.deepEqual(at(`settings/${name}.json`), [], `${name}: a result, not a crash or a false report`);
    assert.match(at('settings/oneof-split.json').join(), /各支必須一致/, 'the exemption is by path, so the branches must agree');
    for (const stray of ['if', 'pattern', 'additional', 'prefix', 'defs', 'root']) assert.match(at(`settings/stray-${stray}.json`).join(), /放在讀不到的位置/, stray);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// D264: a value form must stay inside the part of JSON Schema the screen can draw, and carry the words the screen shows. kit-check refuses it when the
// Kit is checked, so a form nobody can fill in never reaches a line.
const words = title => ({ title, description: `${title}的說明` });
const drawable = () => ({
  ...words('超規擋站'), type: 'object', additionalProperties: false, required: ['limit'],
  properties: {
    limit: { ...words('上限'), type: 'number', minimum: 0 },
    unit: { ...words('單位'), type: 'string', enum: ['kg', 'g'], 'x-enumLabels': { kg: '公斤', g: '公克' } },
    applies: { ...words('適用節點'), type: 'array', items: { type: 'string' }, uniqueItems: true, 'x-nodeList': true },
  },
});

test('subset: a form the screen can draw passes with no problem; one outside it is named with the Kit, the file and the template', () => {
  const { dir } = withTemplates([], { 'settings/ok.json': drawable(), 'settings/any.json': { ...drawable(), anyOf: [{ required: ['limit'] }] } });
  try {
    const at = file => checkAllRules('demo-flow-kit', { settingTemplates: [{ type: 'gate-rule', scope: 'line', schemaRef: file }] }, dir);
    assert.deepEqual(at('settings/ok.json'), []);
    const problems = at('settings/any.json');
    assert.equal(problems.length, 1);
    assert.match(problems[0], /demo-flow-kit\/settings\/any\.json：設定樣板「gate-rule」的值格式超出表單能畫的範圍，（根）：不支援的關鍵字「anyOf」/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('subset: a missing title or description, and an enum value without a display name, are each refused', () => {
  const noTitle = drawable(); delete noTitle.properties.limit.title;
  const noDescription = drawable(); delete noDescription.description;
  const noLabel = drawable(); delete noLabel.properties.unit['x-enumLabels'].g;
  const { dir } = withTemplates([], { 'settings/t.json': noTitle, 'settings/d.json': noDescription, 'settings/l.json': noLabel });
  try {
    const at = file => checkAllRules('demo-flow-kit', { settingTemplates: [{ type: 't', scope: 'line', schemaRef: file }] }, dir).join('\n');
    assert.match(at('settings/t.json'), /limit：缺少 title/);
    assert.match(at('settings/d.json'), /（根）：缺少 description/);
    assert.match(at('settings/l.json'), /x-enumLabels 缺少這些選項的名稱：g/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('subset: a recursive value form is refused rather than left to loop when the screen draws it', () => {
  const node = { ...words('節點'), type: 'object', properties: { kids: { ...words('子項'), type: 'array', items: { $ref: '#/$defs/node' } } } };
  const { dir } = withTemplates([], { 'settings/r.json': { ...words('樹'), type: 'object', properties: { kids: { ...words('子項'), type: 'array', items: { $ref: '#/$defs/node' } } }, $defs: { node } } });
  try {
    assert.match(checkAllRules('demo-flow-kit', { settingTemplates: [{ type: 't', scope: 'line', schemaRef: 'settings/r.json' }] }, dir).join('\n'), /遞迴/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('subset: a $ref with a keyword of its own beside it, and a definition nobody refers to, are each refused', () => {
  const sibling = { ...words('根'), type: 'object', properties: { n: { ...words('n'), $ref: '#/$defs/d', minimum: 0 } }, $defs: { d: { type: 'number', minimum: 10 } } };
  const spare = { ...drawable(), $defs: { spare: { type: 'string' } } };
  const { dir } = withTemplates([], { 'settings/s.json': sibling, 'settings/u.json': spare });
  try {
    const at = file => checkAllRules('demo-flow-kit', { settingTemplates: [{ type: 't', scope: 'line', schemaRef: file }] }, dir).join('\n');
    assert.match(at('settings/s.json'), /\$ref 旁邊只能有 title 與 description，不能有「minimum」/);
    assert.match(at('settings/u.json'), /\$defs\.spare：沒有被引用的定義/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
