// What heads each field in the edit window of the forms screen (generic-forms-kit). Run: node --test <this file>.
// The rules live in src/frontend/src/pages/formFields.ts, which Node reads by stripping its types (Node >= 22.18).
import assert from 'node:assert/strict';
import test from 'node:test';
import { editWindowFields } from '../src/frontend/src/pages/formFields.ts';

const titles = fields => fields.map(f => f.label);

// A form designed on the screen.
const designed = {
  fields: [
    { fieldKey: 'k1', name: '批號', label: '批號', type: 'string', required: true, is_key: true, sourceName: '' },
    { fieldKey: 'k2', name: '膜厚', label: '膜厚', type: 'decimal', required: false, is_key: false, sourceName: '' },
    { fieldKey: 'k3', name: '備註', label: '備註', type: 'string', required: false, is_key: false, sourceName: '' },
  ],
};

// A form that ships with a Kit: its fields have a key and a display name but no name of their own. Its keys are
// technical words a person does not know the fields by, so the window must show the display names.
const bundled = {
  fields: [
    { fieldKey: 'lot_no', label: '批號', type: 'String' },
    { fieldKey: 'winder_number', label: '捲取機號', type: 'Integer' },
  ],
  unique_key_fields: ['lot_no'],
};

test('a field is headed by its display name, which the editing screen shows and changes (D214)', () => {
  // This test said the opposite until D214: k2 was renamed on the screen to 膜厚 while its label stayed thickness from
  // the first save, and the label could not be seen or changed there, so the window used the name. Since D214 the
  // editing screen has a display name column, the label is in plain sight beside the name and can be corrected, and
  // every place a person reads (the table of records, this window, the messages of an upload) uses the same display
  // name. So the label heads the field.
  const stale = { fields: designed.fields.map(f => (f.fieldKey === 'k2' ? { ...f, label: 'thickness' } : f)) };
  assert.deepEqual(titles(editWindowFields(stale, { k1: 'L1', k2: 1.2, k3: '' })), ['批號', 'thickness', '備註']);
});

test('renaming a field on the screen carries a display name that was the same as the name, and keeps one set apart', async () => {
  const { renamed } = await import('../src/frontend/src/pages/formFields.ts');
  const [lot, film] = designed.fields;
  const thickness = { ...film, label: 'thickness' };
  assert.deepEqual([renamed(lot, '批次').name, renamed(lot, '批次').label], ['批次', '批次']);
  assert.deepEqual([renamed(thickness, '厚度').name, renamed(thickness, '厚度').label], ['厚度', 'thickness']);
  assert.equal(renamed({ ...lot, label: '' }, 'x').label, '');
});

test('a new field keeps an empty display name while its name is typed, so what is typed next is all it holds', async () => {
  // Seen on the deployed system: the name went into the display name box as it was typed, the box still looked empty,
  // and typing 等級 into it published the display name grade等級. Saving fills an empty display name with the name.
  const { renamed } = await import('../src/frontend/src/pages/formFields.ts');
  let field = { name: '', type: 'string', label: '', required: false, is_key: false, sourceName: '' };
  for (const name of ['g', 'gr', 'grade']) field = renamed(field, name);
  assert.deepEqual([field.name, field.label], ['grade', '']);
  assert.equal({ ...field, label: '等級' }.label, '等級');
  // A field not yet saved whose display name was typed keeps it when the name changes.
  assert.equal(renamed({ ...field, label: 'grade' }, 'grades').label, 'grade');
});

test('a field of a form that ships with a Kit is headed by its display name, never by its key', () => {
  const shown = editWindowFields(bundled, { lot_no: 'L1', winder_number: 3 });
  assert.deepEqual(titles(shown), ['批號', '捲取機號']);
  assert.ok(shown[0].is_key, 'the key of a bundled form is marked by the form, not by the field');
});

// The same form with the versions its records were written under: k3 was added in the second version.
const versioned = { ...designed, version_fields: { v1: ['k1', 'k2'], v2: ['k1', 'k2', 'k3'] } };

test('a record written before a field was added is not shown that field (D214)', () => {
  // The records route returns every key of the current definition for every record, with null for a field the record
  // never had (seen on a deployed system: a version-1 record of a form at version 3 came back with both later fields as
  // null, and its edit window listed them). An older record keeps the definition it was written with, so the window
  // shows the fields of the record's own version and does not offer to fill k3.
  const values = { k1: 'L1', k2: 1.2, k3: null };
  assert.deepEqual(titles(editWindowFields(versioned, values, 'v1')), ['批號', '膜厚']);
  assert.deepEqual(titles(editWindowFields(versioned, values, 'v2')), ['批號', '膜厚', '備註']);
});

test('without a known version the window falls back to the keys of the values', () => {
  // A form list from before D214 has no versions, and a version it does not know names nothing to go by.
  assert.deepEqual(titles(editWindowFields(designed, { k1: 'L1', k2: 1.2, k3: null }, 'v1')), ['批號', '膜厚', '備註']);
  assert.deepEqual(titles(editWindowFields(versioned, { k1: 'L1', k2: 1.2, k3: null }, 'v9')), ['批號', '膜厚', '備註']);
});

test('a field switched off is not offered in the edit window, whatever the version', () => {
  // It cannot be changed (contract 13.3): the data entry would refuse the change anyway.
  const off = { ...versioned, fields: versioned.fields.map(f => (f.fieldKey === 'k2' ? { ...f, disabled: true } : f)) };
  assert.deepEqual(titles(editWindowFields(off, { k1: 'L1', k2: 1.2, k3: null }, 'v2')), ['批號', '備註']);
});

test('a key the record does not carry at all is not shown', () => {
  // Without a version, a field whose key is absent from the record's values is left out. The records route does not
  // return that shape today; this keeps the fallback from being dropped unnoticed.
  const shown = editWindowFields(designed, { k1: 'L1', k2: 1.2 });
  assert.deepEqual(titles(shown), ['批號', '膜厚']);
});

test('a record of a form not yet published (values not by field key) shows every field', () => {
  assert.deepEqual(titles(editWindowFields(designed, undefined)), ['批號', '膜厚', '備註']);
});
