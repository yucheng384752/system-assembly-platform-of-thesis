// How the forms screen carries a client's change to a published form (D214, contract 13.2 to 13.5). Run: node --test <this file>.
// The rules live in src/frontend/src/pages/formFields.ts and publishCheck.ts, read by stripping their types.
import assert from 'node:assert/strict';
import test from 'node:test';
import { fieldsOf, forSaving, normalizeField, optionsText, parseOptions } from '../src/frontend/src/pages/formFields.ts';
import { checkView, heldCheck } from '../src/frontend/src/pages/publishCheck.ts';

const published = {
  fields: [
    { fieldKey: 'field_1', name: 'lot', label: 'lot', type: 'string', required: true, is_key: true, sourceName: '批號' },
    { fieldKey: 'field_2', name: 'qty', label: 'qty', type: 'decimal', required: false, is_key: false, sourceName: '數量', min: '0.1', max: 10 },
    { fieldKey: 'field_3', name: 'grade', label: 'grade', type: 'string', required: false, is_key: false, sourceName: '等級', options: ['A', 'B'] },
    { fieldKey: 'field_4', name: 'note', label: 'note', type: 'string', required: false, is_key: false, sourceName: '備註', disabled: true },
  ],
  unique_key_fields: ['field_1'],
};

test('limits, options and the switch survive a round trip through the editor', () => {
  // Saving the form again without them would loosen the published form, and nobody would have asked for that.
  const saved = fieldsOf(published).map(forSaving);
  assert.deepEqual(saved.map(f => [f.min, f.max, f.options, f.disabled]), [
    [undefined, undefined, undefined, undefined], ['0.1', '10', undefined, undefined],
    [undefined, undefined, ['A', 'B'], undefined], [undefined, undefined, undefined, true]]);
  // A limit is text, never a number: 0.1 must reach the server as written.
  assert.equal(typeof saved[1].max, 'string');
});

test('an empty limit box is no limit and a limit left on a field whose type changed is not sent', () => {
  const qty = normalizeField({ ...published.fields[1], min: '' });
  assert.equal(qty.min, undefined);
  assert.deepEqual(forSaving({ ...qty, type: 'string' }).max, undefined);
  assert.deepEqual(forSaving({ ...normalizeField(published.fields[2]), type: 'integer' }).options, undefined);
});

test('options are typed one per line or separated by commas or 、', () => {
  assert.deepEqual(parseOptions('A、B, C\nD ，E'), ['A', 'B', 'C', 'D', 'E']);
  assert.equal(parseOptions(' 、 '), undefined);
  assert.equal(optionsText(normalizeField(published.fields[2])), 'A、B');
});

const change = (tier, kind, records = null) => ({ field: 'field_2', kind, tier, text: `t-${kind}`, records });

test('a tightening change asks for a confirmation and says how many older records no longer fit', () => {
  const view = checkView({ tier: 2, fingerprint: 'f', blocked: [],
    changes: [change(1, 'label'), change(2, 'max_tighten', 3), change(2, 'disable', 5), change(2, 'require', 0)] });
  assert.equal(view.canPublish && view.needsConfirm, true);
  assert.deepEqual(view.lines.map(line => [line.tier, line.records]), [
    ['即時', ''], ['需確認影響', '3 筆舊紀錄不符，不會被轉換，仍照原樣保存與顯示'],
    ['需確認影響', '5 筆舊紀錄有值，仍照常保存與顯示'], ['需確認影響', '沒有舊紀錄不符']]);
});

test('an engineer\'s change and a blocking link cannot be published from the screen', () => {
  const engineer = checkView({ tier: 'engineer', fingerprint: 'f', blocked: [], changes: [change('engineer', 'type')] });
  assert.equal(engineer.canPublish, false);
  assert.match(engineer.heading, /需要工程師處理/);
  assert.equal(engineer.lines[0].tier, '需要工程師處理');
  const blocked = checkView({ tier: 'blocked', fingerprint: 'f', blocked: [{ text: 'link qc' }], changes: [change(2, 'disable', 1)] });
  assert.equal(blocked.canPublish, false);
  assert.deepEqual(blocked.lines.at(-1), { text: 'link qc', tier: '擋下', records: '' });
  assert.equal(checkView({ tier: 1, fingerprint: 'f', blocked: [], changes: [] }).needsConfirm, false);
});

test('a held publish gives back the check that stands now, and nothing else counts as one', () => {
  const check = { tier: 2, fingerprint: 'new', blocked: [], changes: [] };
  assert.equal(heldCheck({ message: 'm', check }), check);
  for (const other of ['text', null, {}, { check: { tier: 2 } }]) assert.equal(heldCheck(other), null);
});

test('the list of forms is narrowed to the ones whose name or code holds what was typed', async () => {
  // With many forms the one wanted cannot be found by scrolling (D214, thread section 9).
  const { matchingForms } = await import('../src/frontend/src/pages/formFields.ts');
  const forms = [{ code: 'QC01', name: '品質抽查' }, { code: 'P2', name: '分條紀錄' }, { code: 'qc-night', name: '夜班抽查' }];
  assert.deepEqual(matchingForms(forms, ' qc ').map(f => f.code), ['QC01', 'qc-night']);
  assert.deepEqual(matchingForms(forms, '抽查').map(f => f.code), ['QC01', 'qc-night']);
  assert.deepEqual(matchingForms(forms, 'QC-N').map(f => f.code), ['qc-night']);  // case is ignored either way
  assert.deepEqual(matchingForms(forms, '分條').map(f => f.code), ['P2']);
  assert.equal(matchingForms(forms, '  '), forms);
  assert.deepEqual(matchingForms(forms, 'zzz'), []);
});

test('records written together are listed by their key fields, after the newest first', async () => {
  // One upload is one transaction: its records share created_at, and were listed in no order a person could follow.
  const { recordsSort } = await import('../src/frontend/src/pages/formFields.ts');
  assert.equal(recordsSort(published), '-created_at,field_1');
  assert.equal(recordsSort({ fields: published.fields.map(f => ({ ...f, is_key: f.fieldKey === 'field_3' })) }), '-created_at,field_3');
  assert.equal(recordsSort({ fields: [], unique_key_fields: ['lot_no_raw', 'winder_number'] }), '-created_at,lot_no_raw,winder_number');
  assert.equal(recordsSort({ fields: published.fields.map(f => ({ ...f, is_key: false })) }), '-created_at');
});

test('the upload page does not list the column of a field switched off', async () => {
  // Seen on the deployed system: after grade was switched off and published, the upload page still listed it as a
  // column to fill in, though an upload no longer reads it (contract 13.2).
  const { readColumns } = await import('../src/frontend/src/pages/formFields.ts');
  assert.deepEqual(readColumns(fieldsOf(published)).map(f => f.fieldKey), ['field_1', 'field_2', 'field_3']);
});
