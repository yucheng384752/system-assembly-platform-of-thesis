// D255 stage 1: the delivered form definitions keep a form with no item field exactly as it was, and split the fields of
// a form with item fields by layer. The layer rules are tested on formDefinitions because aov.schema.json does not allow
// `layer` until stage 2; the schema-checked entry point is tested for the unchanged case.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { deliveredForms, deliveredLinks, formDefinitions } from '../delivered-forms.mjs';

const field = (id, extra = {}) => ({ id, name: id, type: 'text', required: false, isKey: false, ...extra });
const form = fields => [{ id: 'p2', name: '分條', fields }];
const definition = forms => JSON.parse(String(formDefinitions(forms).entries.get('backend/app/form_definitions_delivered/p2.json')));
const problems = forms => { try { formDefinitions(forms); } catch (error) { return String(error.message); } return ''; };

test('a flow document with no layer is delivered bit for bit as before D255 (hashes taken from the code before the change)', () => {
  const delivered = deliveredForms(readFileSync(new URL('../../../fixtures/aov-merge/b/v5.valid.json', import.meta.url)));
  assert.deepEqual(delivered.forms.map(f => `${f.code} ${f.sha256}`), [
    'example-form aa425166011f9fff68abfc2c6b3cc6317f1e34b5d2592ccb9c73d5e74847417f',
    'example-form-2 3da398eae959a9771e3a41d9d2de0a8218a4336fbc045f856ed75868b85e2368',
    'example-form-3 df2fe64a920df5fd53df64b1a74f4a6dfcece095ef2889f30087d4a4c841b999',
    'example-form-4 fcb0219bd08776c1574e950a0bf649b348a7874a860143cc0bd8ae062a7f9d01',
    'example-form-5 10bef3ec90d03764087a5da344ce8b7c3f7ec76c18e709ac0953088edaa8bf9f']);
});

test('a form whose fields are all on the record has itemFields null, and "record" written out changes nothing', () => {
  const plain = form([field('lot', { isKey: true }), field('width')]);
  const written = form([field('lot', { isKey: true, layer: 'record' }), field('width', { layer: 'record' })]);
  assert.equal(definition(plain).itemFields, null);
  assert.deepEqual(formDefinitions(written).forms, formDefinitions(plain).forms);
});

test('item fields go to itemFields in the same shape, the rest to recordFields, and the key is made of record fields', () => {
  const d = definition(form([field('lot', { isKey: true }), field('roll-no', { type: 'integer', layer: 'item', required: true }),
    field('thick', { type: 'decimal', layer: 'item', validation: { minimum: 1, maximum: 5 } }), field('material')]));
  assert.deepEqual(d.recordFields.map(f => f.fieldKey), ['lot', 'material']);
  assert.deepEqual(d.itemFields.map(f => f.fieldKey), ['roll_no', 'thick']);
  assert.deepEqual(d.uniqueKeyFields, ['lot']);
  assert.deepEqual(d.itemFields[1], { fieldKey: 'thick', sourceName: 'thick', label: 'thick', type: 'decimal', required: false, min: '1', max: '5' });
  assert.equal(d.itemFields[0].required, true);
});

test('the fingerprint of a definition with items is stable and covers the item fields', () => {
  const a = form([field('lot', { isKey: true }), field('roll', { layer: 'item' })]);
  const same = formDefinitions(structuredClone(a)).forms[0].sha256;
  assert.equal(formDefinitions(a).forms[0].sha256, same);
  const moved = form([field('lot', { isKey: true }), field('roll')]);
  assert.notEqual(formDefinitions(moved).forms[0].sha256, same);
  const renamed = form([field('lot', { isKey: true }), field('roll', { layer: 'item', type: 'integer' })]);
  assert.notEqual(formDefinitions(renamed).forms[0].sha256, same);
});

test('every layer problem is listed together: item key, no key, all item, bad layer, repeated key across layers', () => {
  assert.match(problems(form([field('lot', { isKey: true }), field('k', { isKey: true, layer: 'item' })])), /唯一鍵必須在紀錄層/);
  assert.match(problems(form([field('lot'), field('r', { layer: 'item' })])), /至少有一個唯一鍵的紀錄欄位/);
  assert.match(problems(form([field('r', { layer: 'item' })])), /全部是明細欄位/);
  assert.match(problems(form([field('lot', { isKey: true }), field('x', { layer: 'detail' })])), /不是紀錄（record）或明細（item）/);
  assert.match(problems(form([field('lot', { isKey: true }), field('a-b', { layer: 'item' }), field('a_b')])), /欄位鍵 a_b 與另一個欄位相同/);
  const all = problems(form([field('r', { layer: 'item', isKey: true }), field('x', { layer: 'detail' })]));
  assert.match(all, /唯一鍵必須在紀錄層/);
  assert.match(all, /不是紀錄（record）或明細（item）/);
  assert.match(all, /全部是明細欄位|至少有一個唯一鍵/);
});

test('a form with no item field and no key is still delivered (the old behaviour: one row, one record)', () => {
  assert.equal(problems(form([field('a'), field('b')])), '');
});

test('the existing problems still apply to item fields', () => {
  assert.match(problems(form([field('lot', { isKey: true }), field('t', { layer: 'item', validation: { maxLength: 3 } })])), /最大長度/);
  assert.match(problems(form([field('lot', { isKey: true }), field('Bad Key', { layer: 'item' })])), /不合規則/);
});

// D255 stage 2: the schema now allows `layer` (document version 8), so the whole path from the document is tested.
test('a version 8 flow document with layers is delivered with item fields; the same layer in a version 7 document is refused by the schema', () => {
  const doc = JSON.parse(readFileSync(new URL('../../../docs/thesis-case/form-analysis-compare/form-analysis-after.aov.json', import.meta.url), 'utf8'));
  const form = doc.forms.find(f => f.id === 'form-3');
  assert.ok(form.fields.length > 3);
  for (const f of form.fields) f.isKey = false;
  form.fields[0].isKey = true;
  for (const f of form.fields.slice(-2)) f.layer = 'item';
  const delivered = deliveredForms(JSON.stringify(doc));
  const d = JSON.parse(String(delivered.entries.get('backend/app/form_definitions_delivered/form-3.json')));
  assert.equal(d.itemFields.length, 2);
  assert.equal(d.recordFields.length, form.fields.length - 2);
  assert.equal(d.uniqueKeyFields.length, 1);
  const others = [...delivered.entries.keys()].filter(k => !k.endsWith('/form-3.json'));
  assert.ok(others.every(k => JSON.parse(String(delivered.entries.get(k))).itemFields === null), 'forms with no layer stay without items');
  doc.version = 7;
  assert.throws(() => deliveredForms(JSON.stringify(doc)), /不符合格式/);
});

// Why: a relation compares the record layer only (D255). Refused here, before the package is built, because the installation
// publishes the forms first and only then applies the links: an item field met there would leave forms published whose items
// can no longer be added or removed.
const linkedFlow = (second = {}) => JSON.stringify({ format: 'composer-aov-list', version: 9, factories: [], graphs: [], layout: {},
  forms: [{ id: 'form-1', name: '押出', fields: [field('lot', { name: '批號', isKey: true })] },
    { id: 'form-2', name: '分條', fields: [field('lot', { name: '批號', isKey: true }), field('roll', { name: '卷號', layer: 'item', ...second })] }],
  relations: [{ id: 'rel-1', kind: 'shared-key', from: { formId: 'form-1', fieldId: 'lot' }, to: { formId: 'form-2', fieldId: 'lot' }, origin: 'user', confirmed: true }] });
const linksProblem = (workflow) => { try { deliveredLinks(workflow); } catch (error) { return String(error.message); } return ''; };
const relate = (workflow, end, fieldId) => { const doc = JSON.parse(workflow); doc.relations[0][end].fieldId = fieldId; return JSON.stringify(doc); };

test('a relation on record fields is delivered even when the form also has item fields', () => {
  assert.equal(deliveredLinks(linkedFlow()).count, 1);
});

test('a relation whose end is an item field is refused, whichever end it is, and says which field', () => {
  assert.match(linksProblem(relate(linkedFlow(), 'to', 'roll')), /明細欄位「卷號」，關聯只能用紀錄欄位/);
  const upstreamItem = JSON.parse(linkedFlow()); upstreamItem.forms[0].fields.push(field('seq', { name: '序號', layer: 'item' }));
  upstreamItem.relations[0].from.fieldId = 'seq';
  assert.match(linksProblem(JSON.stringify(upstreamItem)), /明細欄位「序號」/);
});
