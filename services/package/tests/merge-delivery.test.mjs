import assert from 'node:assert/strict';
import test from 'node:test';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { mergeDelivery } from '../merge-delivery.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const RECIPE = JSON.stringify({ name: 'demo', recipeVersion: '0.2.0', enabledKits: ['platform-core-kit'] });

async function write(root, name, data) {
  await mkdir(path.dirname(path.join(root, name)), { recursive: true });
  await writeFile(path.join(root, name), data);
}

async function fixture(run, { recipe = RECIPE, name = 'demo', extra = [], workflow = '{}' } = {}) {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'merge-delivery-'));
  try {
    const system = path.join(temp, 'system'), delivery = path.join(temp, 'delivery');
    await write(system, 'config/system.recipe.json', RECIPE);
    await write(system, 'system-manifest.json', JSON.stringify({ format: 'composer-system-assembly', systemId: 'demo', installable: false,
      files: [{ path: 'config/system.recipe.json', sha256: hash(RECIPE), bytes: RECIPE.length, role: 'recipe' }] }));
    const files = [['README.md', 'readme', 'hello'], ['config/system.recipe.json', 'recipe', recipe], ['aov/workflow.aov.json', 'workflow', workflow],
      ['validation/report.json', 'validation-report', '{"ok":true}'], ['docs/manual-user.md', 'manual', '# manual'], ...extra];
    for (const [file, , text] of files) await write(delivery, file, text);
    await write(delivery, 'package-manifest.json', JSON.stringify({ format: 'composer-delivery-package', version: 1, installable: false, clientName: 'Acme',
      recipe: { name, recipeVersion: '0.2.0' }, artifacts: files.map(([file, role, text]) => ({ path: file, role, sha256: hash(text), bytes: Buffer.byteLength(text) })) }));
    return await run(system, delivery);
  } finally { await rm(temp, { recursive: true, force: true }); }
}

test('delivery artifacts are placed beside the system files and recorded with hashes', () => fixture(async (system, delivery) => {
  const manifest = await mergeDelivery(system, delivery);
  const paths = manifest.files.map(f => f.path);
  assert.deepEqual(paths, [...paths].sort());
  for (const name of ['docs/delivery-README.md', 'aov/workflow.aov.json', 'validation/delivery-report.json', 'docs/manual-user.md']) {
    const entry = manifest.files.find(f => f.path === name);
    assert.ok(entry, name);
    assert.equal(entry.sha256, hash(await readFile(path.join(system, name))));
  }
  assert.equal(manifest.files.filter(f => f.path === 'config/system.recipe.json').length, 1);
  assert.equal(manifest.delivery.clientName, 'Acme');
  assert.deepEqual(JSON.parse(await readFile(path.join(system, 'system-manifest.json'), 'utf8')), manifest);
}));

test('the delivery report never replaces the system validation report', () => fixture(async (system, delivery) => {
  await write(system, 'validation/report.json', 'system report');
  await mergeDelivery(system, delivery);
  assert.equal(await readFile(path.join(system, 'validation/report.json'), 'utf8'), 'system report');
}));

test('a different recipe is refused and nothing is written', () => fixture(async (system, delivery) => {
  await assert.rejects(mergeDelivery(system, delivery), /Recipe 與系統包的 Recipe 不同/);
  assert.equal(await stat(path.join(system, 'docs')).catch(() => null), null);
}, { recipe: JSON.stringify({ name: 'demo', recipeVersion: '0.2.0', enabledKits: ['logs-ops-kit'] }) }));

test('a delivery for another system is refused', () => fixture(async (system, delivery) => {
  await assert.rejects(mergeDelivery(system, delivery), /系統名稱/);
}, { name: 'other' }));

test('a tampered delivery file is refused', () => fixture(async (system, delivery) => {
  await writeFile(path.join(delivery, 'README.md'), 'changed');
  await assert.rejects(mergeDelivery(system, delivery), /與 manifest 不符：README\.md/);
}));

test('an unknown delivery file is refused instead of being copied blindly', () => fixture(async (system, delivery) => {
  await assert.rejects(mergeDelivery(system, delivery), /未知檔案：scripts\/run\.sh/);
}, { extra: [['scripts/run.sh', 'readme', 'echo hi']] }));

test('merging twice is refused', () => fixture(async (system, delivery) => {
  await mergeDelivery(system, delivery);
  await assert.rejects(mergeDelivery(system, delivery), /已併入/);
}));

// ── D229: the forms of the flow document become forms of the installed system ─────────────────────────────────────

const field = (id, name, type, extra = {}) => ({ id, name, type, required: false, isKey: false, ...extra });
/** A flow document of the Composer's current format holding these forms (the merge checks it against aov.schema). */
const flow = forms => JSON.stringify({ format: 'composer-aov-list', version: 6, factories: [], graphs: [], layout: {}, forms, relations: [] });
const FLOW_WITH_FORMS = flow([
  { id: 'form-3', name: 'P2 分條檢驗', fields: [
    field('field-1', 'Semi-finished productsLOT NO', 'text', { required: true, isKey: true }),
    field('field-2', 'Winder number', 'decimal', { isKey: true, validation: { minimum: 1, maximum: 20.5 } }),
    field('field-3', 'Qaulity inspecrion', 'text', { sourceName: ' Qaulity inspecrion', validation: { allowedValues: ['OK', 'NG'] } }),
    field('field-4', 'Production Date', 'date'),
  ] },
  { id: 'form-7', name: 'P3 檢驗', fields: [field('field-1', 'lot no', 'text'), field('field-2', 'Burr', 'integer', { required: true })] },
]);
const DIR = 'backend/app/form_definitions_delivered';
/** The error a merge ends with, as text; the merge must not succeed. */
const refusal = async (system, delivery) => String(await mergeDelivery(system, delivery).then(() => assert.fail('the merge went through'), e => e));
/** Nothing of the delivery was written: no folder made, no manifest entry. */
async function untouched(system) {
  for (const folder of ['docs', 'backend', 'aov']) assert.equal(await stat(path.join(system, folder)).catch(() => null), null, folder);
  assert.equal(JSON.parse(await readFile(path.join(system, 'system-manifest.json'), 'utf8')).delivery, undefined);
}

test('every form of the flow document arrives in the system package as a form definition the installation publishes', () => fixture(async (system, delivery) => {
  // Why: the people who designed the forms in the Composer must find them in the installed system, ready for files,
  // without anyone creating them again by hand or by script (D229).
  const manifest = await mergeDelivery(system, delivery);
  const p2 = JSON.parse(await readFile(path.join(system, DIR, 'form-3.json'), 'utf8'));
  assert.deepEqual(p2, { code: 'form-3', name: 'P2 分條檢驗', itemFields: null, uniqueKeyFields: ['field_1', 'field_2'], recordFields: [
    // The field id, not its place, is the key: a field inserted in a later version leaves the others' keys as they are.
    { fieldKey: 'field_1', sourceName: 'Semi-finished productsLOT NO', label: 'Semi-finished productsLOT NO', type: 'string', required: true },
    // Limits travel as decimal text, as the system's definition requires (contract 13.2).
    { fieldKey: 'field_2', sourceName: 'Winder number', label: 'Winder number', type: 'decimal', required: false, min: '1', max: '20.5' },
    // The column title as the files write it (D228), spaces kept; the name people read stays the label.
    { fieldKey: 'field_3', sourceName: ' Qaulity inspecrion', label: 'Qaulity inspecrion', type: 'string', required: false, options: ['OK', 'NG'] },
    { fieldKey: 'field_4', sourceName: 'Production Date', label: 'Production Date', type: 'date', required: false },
  ] });
  const p3 = JSON.parse(await readFile(path.join(system, DIR, 'form-7.json'), 'utf8'));
  assert.deepEqual(p3.uniqueKeyFields, []);   // a form without key fields is delivered as one (P3 has none)
  assert.equal(p3.recordFields[1].required, true);
  // Recorded like every other file of the package, so the signed manifest covers them.
  for (const code of ['form-3', 'form-7']) {
    const entry = manifest.files.find(f => f.path === `${DIR}/${code}.json`);
    assert.equal(entry?.role, 'delivered-form');
    assert.equal(entry.sha256, hash(await readFile(path.join(system, entry.path))));
  }
  assert.deepEqual(manifest.delivery.forms.map(f => f.code), ['form-3', 'form-7']);
}, { workflow: FLOW_WITH_FORMS }));

test('a delivery without forms gives the system package the same files, hashes and record as before D229', () => Promise.all(['{}', flow([])].map(workflow => fixture(async (system, delivery) => {
  // Why: delivering forms must change nothing for the systems delivered without any (D229, condition 1). The expected
  // manifest is computed the way the merge worked before D229: the system's files plus each placed delivery file with
  // the hash and size of its bytes, and a delivery record of three keys.
  const before = JSON.parse(await readFile(path.join(system, 'system-manifest.json'), 'utf8'));
  const source = JSON.parse(await readFile(path.join(delivery, 'package-manifest.json'), 'utf8'));
  const placed = { 'README.md': 'docs/delivery-README.md', 'aov/workflow.aov.json': 'aov/workflow.aov.json',
    'validation/report.json': 'validation/delivery-report.json', 'docs/manual-user.md': 'docs/manual-user.md' };
  const roles = { 'README.md': 'delivery-readme', 'aov/workflow.aov.json': 'delivery-workflow', 'validation/report.json': 'delivery-validation-report', 'docs/manual-user.md': 'manual' };
  const expected = [...before.files, ...source.artifacts.filter(a => placed[a.path]).map(a => ({ path: placed[a.path], sha256: a.sha256, bytes: a.bytes, role: roles[a.path] }))]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const manifest = await mergeDelivery(system, delivery);
  assert.deepEqual(manifest.files, expected);
  for (const entry of manifest.files.filter(f => f.path !== 'config/system.recipe.json')) {
    assert.equal(hash(await readFile(path.join(system, entry.path))), entry.sha256, entry.path);
  }
  assert.deepEqual(manifest.delivery, { source: 'composer-delivery-package', manifestSha256: hash(await readFile(path.join(delivery, 'package-manifest.json'))), clientName: 'Acme' });
  assert.equal(await stat(path.join(system, 'backend')).catch(() => null), null);
}, { workflow }))));

test('a rule the system cannot hold refuses the package, names every form, field and rule, and writes nothing', () => fixture(async (system, delivery) => {
  // Why: a rule set in the Composer and not enforced by the system is worse than a clear refusal; the person can
  // remove it in the Composer. Every problem is listed at once, so one fix does not reveal the next.
  const error = await refusal(system, delivery);
  assert.match(error, /表單「P1」（form-1）的欄位「Spec」設有最大長度（maxLength）/);
  assert.match(error, /欄位「Made」設有最早日期（minimumDate）/);
  assert.match(error, /欄位「Made」設有最晚日期（maximumDate）/);
  await untouched(system);
}, { workflow: flow([{ id: 'form-1', name: 'P1', fields: [
  field('field-1', 'Spec', 'text', { validation: { maxLength: 30 } }),
  field('field-2', 'Made', 'date', { validation: { minimumDate: '2026-01-01', maximumDate: '2026-12-31' } }),
] }]) }));

test('an identifier the system cannot use as a code or key is refused, not rewritten into another one', () => fixture(async (system, delivery) => {
  // Why: a form's code and its fields' keys are how records are found again after an upgrade; quietly inventing
  // others would break that without anyone knowing. The system's codes are at most 20 characters.
  const error = await refusal(system, delivery);
  assert.match(error, /識別碼須為 1 到 20 個字元/);
  assert.match(error, /識別碼（9-field）轉成欄位鍵 9_field 不合規則/);
  assert.match(error, /的欄位鍵 a_b 與另一個欄位相同/);
  await untouched(system);
}, { workflow: flow([{ id: 'a-form-with-a-long-identifier', name: 'Long', fields: [
  field('9-field', 'Starts with a digit', 'text'), field('a-b', 'One', 'text'), field('a-b', 'Two', 'text'),
] }]) }));

for (const [what, id, said] of [
  ['climbs out of the package', '../../../../outside', /流程規格不符合格式/],
  ['names a sub-folder the installation would never read', 'nested/form', /流程規格不符合格式/],
  ['is a name Windows reserves', 'con', /不能當作檔案名稱/],
]) {
  test(`a form whose identifier ${what} is refused and nothing is written`, () => fixture(async (system, delivery) => {
    // Why: the identifier becomes the name of a file in the package. Outside the package it could overwrite anything;
    // in a sub-folder the installation would skip the form without a word; a reserved name cannot be unpacked on Windows.
    const error = await refusal(system, delivery);
    assert.match(error, said);
    await untouched(system);
    assert.equal(await stat(path.join(system, '..', 'outside.json')).catch(() => null), null);
  }, { workflow: flow([{ id, name: 'Odd', fields: [field('field-1', 'a', 'text')] }]) }));
}

test('an identifier the flow document allows, a hyphen at either end included, becomes the form code unchanged', () => fixture(async (system, delivery) => {
  // Why: the Composer accepts these ids (aov.schema $defs/id); a package refusing a form the Composer let the person
  // make would leave no way to deliver it short of renaming the form, and with it every reference to it.
  const manifest = await mergeDelivery(system, delivery);
  for (const code of ['-form', 'form-']) {
    assert.equal(JSON.parse(await readFile(path.join(system, DIR, `${code}.json`), 'utf8')).code, code);
  }
  assert.deepEqual(manifest.delivery.forms.map(f => f.code), ['-form', 'form-']);
}, { workflow: flow([{ id: '-form', name: 'Leading', fields: [field('field-1', 'a', 'text')] },
  { id: 'form-', name: 'Trailing', fields: [field('field-1', 'a', 'text')] }]) }));

test('Kit forms that cannot be read stop the merge naming the folder, instead of counting as none', () => fixture(async (system, delivery) => {
  // Why: "the selected Kits ship no forms" is only true when their folder is absent. Taking an unreadable one for
  // none would skip the overlap check and let the installation publish one definition over another.
  await write(system, 'backend/app/form_definitions', 'a file where the folder should be');
  const error = await refusal(system, delivery);
  assert.match(error, /無法讀取所選功能內附的表單定義（.*form_definitions）：ENOTDIR/);
  assert.equal(await stat(path.join(system, DIR)).catch(() => null), null);
  assert.equal(JSON.parse(await readFile(path.join(system, 'system-manifest.json'), 'utf8')).delivery, undefined);
}, { workflow: FLOW_WITH_FORMS }));

test('a delivered form may not take the code of a form a selected Kit ships with', () => fixture(async (system, delivery) => {
  // Why: the installation would publish one definition over the other, the Kit form or the delivered one, without
  // anyone being told; so the package is not built.
  await write(system, 'backend/app/form_definitions/p2.json', JSON.stringify({ code: 'form-3', name: 'P2 分條檢驗（內附）', recordFields: [], itemFields: null, uniqueKeyFields: [] }));
  const error = await refusal(system, delivery);
  assert.match(error, /表單「P2 分條檢驗」（form-3）的識別碼與所選功能內附的表單「P2 分條檢驗（內附）」相同/);
  assert.equal(await stat(path.join(system, DIR)).catch(() => null), null);
}, { workflow: FLOW_WITH_FORMS }));

test('limits and allowed values only go where the system can hold them', () => fixture(async (system, delivery) => {
  // Why: the system takes limits on numbers and allowed values on text only (contract 13.2); anything else would be
  // refused at installation, so it is refused while building the package instead.
  const error = await refusal(system, delivery);
  assert.match(error, /欄位「Note」不是數字欄位，不能設定下限/);
  assert.match(error, /欄位「Count」不是文字欄位，不能設定可選的值/);
  assert.match(error, /欄位「Whole」是整數欄位，上限須為整數/);
  assert.match(error, /欄位「Range」的下限大於上限/);
}, { workflow: flow([{ id: 'form-2', name: 'Rules', fields: [
  field('field-1', 'Note', 'text', { validation: { minimum: 1 } }),
  field('field-2', 'Count', 'integer', { validation: { allowedValues: ['1'] } }),
  field('field-3', 'Whole', 'integer', { validation: { maximum: 2.5 } }),
  field('field-4', 'Range', 'decimal', { validation: { minimum: 5, maximum: 1 } }),
] }]) }));
