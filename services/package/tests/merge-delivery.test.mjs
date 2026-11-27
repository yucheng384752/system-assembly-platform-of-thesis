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
const FLOW_WITH_FORMS = JSON.stringify({
  forms: [
    { id: 'form-3', name: 'P2 分條檢驗', fields: [
      field('field-1', 'Semi-finished productsLOT NO', 'text', { required: true, isKey: true }),
      field('field-2', 'Winder number', 'decimal', { isKey: true, validation: { minimum: 1, maximum: 20.5 } }),
      field('field-3', 'Qaulity inspecrion', 'text', { sourceName: ' Qaulity inspecrion', validation: { allowedValues: ['OK', 'NG'] } }),
      field('field-4', 'Production Date', 'date'),
    ] },
    { id: 'form-7', name: 'P3 檢驗', fields: [field('field-1', 'lot no', 'text'), field('field-2', 'Burr', 'integer', { required: true })] },
  ],
});
const DIR = 'backend/app/form_definitions_delivered';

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

test('a flow document without forms gives the same system package as before', () => Promise.all(['{}', '{"forms":[]}'].map(workflow => fixture(async (system, delivery) => {
  // Why: delivering forms must change nothing for the systems delivered without any (D229, condition 1).
  const manifest = await mergeDelivery(system, delivery);
  assert.equal(manifest.files.some(f => f.path.startsWith(DIR)), false);
  assert.equal('forms' in manifest.delivery, false);
  assert.deepEqual(Object.keys(manifest.delivery), ['source', 'manifestSha256', 'clientName']);
  assert.equal(await stat(path.join(system, 'backend')).catch(() => null), null);
}, { workflow }))));

test('a rule the system cannot hold refuses the package, names every form, field and rule, and writes nothing', () => fixture(async (system, delivery) => {
  // Why: a rule set in the Composer and not enforced by the system is worse than a clear refusal; the person can
  // remove it in the Composer. Every problem is listed at once, so one fix does not reveal the next.
  const error = await mergeDelivery(system, delivery).catch(e => e);
  assert.match(String(error), /表單「P1」（form-1）的欄位「Spec」設有最大長度（maxLength）/);
  assert.match(String(error), /欄位「Made」設有最早日期（minimumDate）/);
  assert.match(String(error), /欄位「Made」設有最晚日期（maximumDate）/);
  assert.equal(await stat(path.join(system, 'docs')).catch(() => null), null);
  assert.equal(await stat(path.join(system, 'backend')).catch(() => null), null);
  assert.equal(JSON.parse(await readFile(path.join(system, 'system-manifest.json'), 'utf8')).delivery, undefined);
}, { workflow: JSON.stringify({ forms: [{ id: 'form-1', name: 'P1', fields: [
  field('field-1', 'Spec', 'text', { validation: { maxLength: 30 } }),
  field('field-2', 'Made', 'date', { validation: { minimumDate: '2026-01-01', maximumDate: '2026-12-31' } }),
] }] }) }));

test('an identifier the system cannot use as a code or key is refused, not rewritten into another one', () => fixture(async (system, delivery) => {
  // Why: a form's code and its fields' keys are how records are found again after an upgrade; quietly inventing
  // others would break that without anyone knowing. The system's codes are at most 20 characters.
  const error = String(await mergeDelivery(system, delivery).catch(e => e));
  assert.match(error, /識別碼須為 1 到 20 個字元/);
  assert.match(error, /識別碼（9-field）轉成欄位鍵 9_field 不合規則/);
  assert.match(error, /的欄位鍵 a_b 與另一個欄位相同/);
  assert.equal(await stat(path.join(system, 'backend')).catch(() => null), null);
}, { workflow: JSON.stringify({ forms: [{ id: 'a-form-with-a-long-identifier', name: 'Long', fields: [
  field('9-field', 'Starts with a digit', 'text'), field('a-b', 'One', 'text'), field('a_b', 'Two', 'text'),
] }] }) }));

test('limits and allowed values only go where the system can hold them', () => fixture(async (system, delivery) => {
  // Why: the system takes limits on numbers and allowed values on text only (contract 13.2); anything else would be
  // refused at installation, so it is refused while building the package instead.
  const error = String(await mergeDelivery(system, delivery).catch(e => e));
  assert.match(error, /欄位「Note」不是數字欄位，不能設定下限/);
  assert.match(error, /欄位「Count」不是文字欄位，不能設定可選的值/);
  assert.match(error, /欄位「Whole」是整數欄位，上限須為整數/);
  assert.match(error, /欄位「Range」的下限大於上限/);
}, { workflow: JSON.stringify({ forms: [{ id: 'form-2', name: 'Rules', fields: [
  field('field-1', 'Note', 'text', { validation: { minimum: 1 } }),
  field('field-2', 'Count', 'integer', { validation: { allowedValues: ['1'] } }),
  field('field-3', 'Whole', 'integer', { validation: { maximum: 2.5 } }),
  field('field-4', 'Range', 'decimal', { validation: { minimum: 5, maximum: 1 } }),
] }] }) }));
