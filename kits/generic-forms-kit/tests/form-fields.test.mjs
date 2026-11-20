// What heads each field in the edit window of the forms screen (generic-forms-kit). Run: node --test <this file>.
// The rules live in src/frontend/src/pages/formFields.ts, which Node reads by stripping its types (Node >= 22.18).
import assert from 'node:assert/strict';
import test from 'node:test';
import { editWindowFields } from '../src/frontend/src/pages/formFields.ts';

const titles = fields => fields.map(f => f.label);

// A form designed on the screen: the author renamed a field after records were written. The label kept from the
// first save is the old name; a person correcting a record must see the field under the name the table shows now.
const designed = {
  fields: [
    { fieldKey: 'k1', name: '批號', label: '批號', type: 'string', required: true, is_key: true, sourceName: '' },
    { fieldKey: 'k2', name: '膜厚', label: 'thickness', type: 'decimal', required: false, is_key: false, sourceName: '' },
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

test('a field renamed on the screen is headed by its current name, not the label of an earlier save', () => {
  const shown = editWindowFields(designed, { k1: 'L1', k2: 1.2, k3: '' });
  assert.deepEqual(titles(shown), ['批號', '膜厚', '備註']);
});

test('a field of a form that ships with a Kit is headed by its display name, never by its key', () => {
  const shown = editWindowFields(bundled, { lot_no: 'L1', winder_number: 3 });
  assert.deepEqual(titles(shown), ['批號', '捲取機號']);
  assert.ok(shown[0].is_key, 'the key of a bundled form is marked by the form, not by the field');
});

test('a record written before a field was added shows only the fields it was written with (D209)', () => {
  // The record has no value for k3: it was written by an earlier version. The window must not offer to fill a field
  // the record never had, which would write a value under a version that did not define it.
  const shown = editWindowFields(designed, { k1: 'L1', k2: 1.2 });
  assert.deepEqual(titles(shown), ['批號', '膜厚']);
});

test('a record of a form not yet published (values not by field key) shows every field', () => {
  assert.deepEqual(titles(editWindowFields(designed, undefined)), ['批號', '膜厚', '備註']);
});
