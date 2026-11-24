// Which version of a form the upload page, the record list and the edit window show (D218, contract 14): the version
// records are written to, never a draft. Seen on a deployed system: a draft turned 數量 into text, the upload page said
// text, and the server checked the published integer. Run: node --experimental-strip-types --test <this file>.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { columnTitle, editWindowFields, fieldsOf, inUse, readColumns, recordsSort } from '../src/frontend/src/pages/formFields.ts';

const inUseFields = [
  { fieldKey: 'field_1', name: 'lot', label: '批號', type: 'string', required: true, is_key: true, sourceName: '批號' },
  { fieldKey: 'field_2', name: 'qty', label: '數量', type: 'integer', required: false, is_key: false, sourceName: '數量' },
];
// The latest version is a draft: qty turned into text and renamed, a field added, the key changed (it could not be
// published, but it can be saved).
const form = {
  fields: [
    { ...inUseFields[0], is_key: false },
    { ...inUseFields[1], type: 'string', label: '數量（草稿）' },
    { fieldKey: 'field_3', name: 'note', label: '備註', type: 'string', required: true, is_key: true, sourceName: '備註' },
  ],
  unique_key_fields: ['field_3'],
  version_fields: { v1: ['field_1', 'field_2'] },
  in_use: { fields: inUseFields, item_fields: null, unique_key_fields: ['field_1'] },
};

test('the upload page and the record list show the version in use, not the draft', () => {
  const shown = fieldsOf(inUse(form));
  assert.deepEqual(shown.map(f => [f.fieldKey, f.type, columnTitle(f)]), [['field_1', 'string', '批號'], ['field_2', 'integer', '數量']]);
  assert.deepEqual(shown.filter(f => f.is_key).map(f => f.fieldKey), ['field_1']);
  // The field editor still edits the draft.
  assert.equal(fieldsOf(form).length, 3);
});

test('the edit window and the order of the records follow the version in use', () => {
  const window = editWindowFields(inUse(form), { field_1: 'A1', field_2: 3, field_3: null }, 'v1');
  assert.deepEqual(window.map(f => [f.fieldKey, f.type, f.label]), [['field_1', 'string', '批號'], ['field_2', 'integer', '數量']]);
  // A key the draft made up is not a field of the version the server sorts by.
  assert.equal(recordsSort(inUse(form)), '-created_at,field_1');
});

test('a form with drafts only has nothing to upload into', () => {
  const draftOnly = { ...form, in_use: null, version_fields: {} };
  assert.deepEqual(readColumns(fieldsOf(inUse(draftOnly))), []);
  assert.equal(recordsSort(inUse(draftOnly)), '-created_at');
});

test('the forms screen reads the draft only in the field editor', () => {
  // The rules above only hold if the page goes through inUse. Every other read of a form's definition is listed here
  // with what it is for; a new one that skips inUse fails this test until it is looked at.
  const page = readFileSync(new URL('../src/frontend/src/pages/FormsPage.tsx', import.meta.url), 'utf8');
  const reads = [...page.matchAll(/\b(fieldsOf|editWindowFields|recordsSort)\((?!inUse\()([^),]*)/g)].map(m => `${m[1]}(${m[2]})`);
  assert.deepEqual(reads, [
    'fieldsOf(f)',          // selectForm: the field editor
    'fieldsOf(updated)',    // after a save: the field editor
    'fieldsOf(selected)',   // the read-only definition of a form that ships with a Kit, on the field definition tab
  ]);
  const itemReads = [...page.matchAll(/(selected\??\.(?:in_use\??\.)?item_fields)/g)].map(m => m[1]);
  assert.deepEqual(itemReads, ['selected?.in_use?.item_fields', 'selected.item_fields']);
  assert.doesNotMatch(page, /selected\.fields\b/);
});
