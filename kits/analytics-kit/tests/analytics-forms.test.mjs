// The rules of the analytics page (D222). Run: node --experimental-strip-types --test <this file>.
// Why they matter: the page summarises what a manager reads as the state of a form. A form whose records cannot be
// read must not look like an empty form, and a value that is not a number must not move an average.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { isPublished, numberValue, numericHeadings, publishedRows, summarise } from '../src/frontend/src/pages/analyticsForms.ts';

const page = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/frontend/src/pages/AnalyticsPage.tsx'), 'utf8');
const form = {
  published_version: 2,
  in_use: { fields: [
    { fieldKey: 'field_1', name: 'lot', type: 'string' },
    { fieldKey: 'field_2', name: 'qty', label: '數量', type: 'integer' },
    { fieldKey: 'field_3', name: 'width', type: 'decimal' },
    { fieldKey: 'field_4', name: 'old', type: 'integer', disabled: true },
  ] },
};
const records = [
  { id: 'a', created_at: '2026-11-10T01:00:00+00:00', values: { field_1: '2507', field_2: 10, field_3: '1.5', field_4: 9 } },
  { id: 'b', created_at: '2026-11-11T01:00:00+00:00', values: { field_1: '2508', field_2: 30, field_3: null } },
];

test('a form is read as published only when the list says it has a published version', () => {
  assert.equal(isPublished(form), true);
  assert.equal(isPublished({ published_version: null }), false);
  assert.equal(isPublished({}), false);
});

test('records of a published form are shown under the names the record list uses, without fields switched off', () => {
  assert.deepEqual(publishedRows(form, records), [
    { id: 'a', created_at: '2026-11-10T01:00:00+00:00', data: { lot: '2507', 數量: 10, width: '1.5' } },
    { id: 'b', created_at: '2026-11-11T01:00:00+00:00', data: { lot: '2508', 數量: 30, width: null } },
  ]);
  assert.deepEqual(publishedRows({ in_use: null }, records).map(row => row.data), [{}, {}]);
});

test('only the fields defined as numbers are summarised: a lot number made of digits is not a quantity', () => {
  assert.deepEqual(numericHeadings(form), ['數量', 'width']);
  const summary = summarise(publishedRows(form, records), numericHeadings(form));
  assert.deepEqual(summary, [
    { field: '數量', count: 2, sum: 40, avg: 20, min: 10, max: 30 },
    // The empty width of the second record is not a zero: one value, and the average is that value.
    { field: 'width', count: 1, sum: 1.5, avg: 1.5, min: 1.5, max: 1.5 },
  ]);
});

test('an empty value is not a number, and neither is a boolean or a word', () => {
  for (const value of ['', '   ', null, undefined, true, false, 'abc', '1-2']) assert.equal(numberValue(value), null, String(value));
  assert.deepEqual([numberValue('12'), numberValue(' 1,234.5 '), numberValue(0), numberValue('-4')], [12, 1234.5, 0, -4]);
});

test('records of the older kind are summarised by what reads as a number, and empty values no longer count as zero', () => {
  const older = [{ id: '1', data: { qty: '4', note: '' } }, { id: '2', data: { qty: '6', note: 'ok' } }];
  assert.deepEqual(summarise(older), [{ field: 'qty', count: 2, sum: 10, avg: 5, min: 4, max: 6 }]);
});

test('the page reads a published form from the record list route and says so when a form cannot be read', () => {
  assert.match(page, /\/api\/form-records\/\$\{encodeURIComponent\(form\.id\)\}\?limit=\$\{LOADED\}&offset=0&sort=-created_at/);
  // No form is turned into an empty one without a word: every failed read carries its reason, and the page lists them.
  assert.doesNotMatch(page, /if \(!res\.ok\) return \{ form, records: \[\] \};/);
  assert.equal((page.match(/failed: failureText\(res\.status, "讀取紀錄失敗"\)/g) ?? []).length, 2);
  assert.match(page, /unread\.length \? \(\s*<div style=\{errorStyle\} role="alert">/);
});

test('fields sharing a display name are kept apart, so a text field is never summed as the number field it is named like', () => {
  // Why (Codex review, 2026-11-24): the definition allows two fields to share a display name. Read under that name
  // alone, the later value replaced the earlier, and a text "999" was summed as the quantity.
  const twins = { in_use: { fields: [
    { fieldKey: 'field_1', name: 'qty', label: '數量', type: 'integer' },
    { fieldKey: 'field_2', name: 'qty_text', label: '數量', type: 'string' },
    { fieldKey: 'field_3', name: 'out', label: '產出', type: 'integer' },
    { fieldKey: 'field_4', name: 'out2', label: '產出', type: 'integer' },
  ] } };
  const rows = publishedRows(twins, [{ id: 'a', values: { field_1: 10, field_2: '999', field_3: 1, field_4: 2 } }]);
  assert.deepEqual(rows[0].data, { '數量（field_1）': 10, '數量（field_2）': '999', '產出（field_3）': 1, '產出（field_4）': 2 });
  assert.deepEqual(numericHeadings(twins), ['數量（field_1）', '產出（field_3）', '產出（field_4）']);
  assert.deepEqual(summarise(rows, numericHeadings(twins)).map(row => [row.field, row.sum]), [['數量（field_1）', 10], ['產出（field_3）', 1], ['產出（field_4）', 2]]);
});
