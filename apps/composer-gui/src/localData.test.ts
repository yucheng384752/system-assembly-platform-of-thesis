// Reading field names and types out of a sample text. No screen is involved, so this file runs without a DOM;
// the upload on the screen is in localData.test.tsx.
import { expect, test } from 'vitest';
import { formError, inferFields, inferSample, sampleNotes } from './localData';
test('CSV/TSV inference handles BOM, quoted separators, newlines and escaped quotes without returning rows', () => {
  const fields = inferFields('\uFEFF名稱,數量,日期,備註\r\n"示範,資料",2,2026-09-30,"換行\n文字"\r\n"另一""筆",2.5,2026-09-29,\r\n', ',');
  expect(fields.map(f => f.type)).toEqual(['text', 'decimal', 'date', 'text']);
  expect(fields[3].required).toBe(false);
  expect(JSON.stringify(fields)).not.toContain('示範');
  expect(inferFields('代碼\t啟用\n001\ttrue', '\t').map(f => f.type)).toEqual(['text', 'boolean']);
  for (const text of ['', 'a,a\n1,2', 'a,b\n1', 'a\n"未結束', 'a\n"x"z']) expect(() => inferFields(text, ',')).toThrow();
  expect(inferFields('日期\n2026-02-30', ',')[0].type).toBe('text');
});

// D227. A sample is a few rows of one file. What it suggests is offered for the person to check, never as a rule the
// other files must then pass: on real forms the inferred "required" and "whole number" refused files of the same
// form (docs/verification/ut-deidentified-system-run).
test('D227: nothing is marked required from a sample, whatever its rows hold', () => {
  const full = inferSample('批號,數量\nL1,3\nL2,4\n', ',');
  expect(full.fields.map(f => f.required)).toEqual([false, false]);
  expect(inferSample('批號,數量\nL1,\n', ',').fields.map(f => f.required)).toEqual([false, false]);
});

test('D227: the report says how many rows were read and which fields need a second look, without any cell value', () => {
  const { fields, report } = inferSample('批號, 檢驗員 ,卷號,備註\nL1,甲,1,\nL1,乙,2,\n,,,\n', ',');
  expect(fields.map(f => f.name)).toEqual(['批號', '檢驗員', '卷號', '備註']);
  expect(report.rows).toBe(2);                                  // the row without any value is not counted
  expect(report.paddedTitles).toEqual(['field-2']);             // the title had spaces around it in the file
  expect(report.repeated).toEqual(['field-1']);                 // the lot is the same in both rows; the winder is not
  expect(report.empty).toEqual(['field-4']);
  expect(JSON.stringify(report)).not.toMatch(/L1|甲|乙/);
});

test('D227: the notes name fields by their present name and leave out a field that is gone', () => {
  const { fields, report } = inferSample(' 批號 ,空欄\nL1,\n', ',');
  const renamed = fields.map(f => f.id === 'field-1' ? { ...f, name: '半成品批號' } : f);
  const notes = sampleNotes(report, renamed).join('\n');
  expect(notes).toContain('1 筆資料');
  expect(notes).toContain('欄名前後有空白');
  expect(notes).toContain('「半成品批號」');
  expect(sampleNotes(report, renamed.filter(f => f.id !== 'field-2')).join('\n')).not.toContain('沒有任何值');
  const many = inferSample(`${Array.from({ length: 7 }, (_, i) => `c${i}`).join(',')}\n,,,,,,\n`, ',');
  expect(sampleNotes(many.report, many.fields).join('\n')).toContain('等 7 個');
});

// D228. A file was refused whole because its title began with a space and the field name did not (the upload matches
// a column by its title, character for character). The name people read and the title files carry are two things.
test('D228: a title with spaces around it is kept as written beside the trimmed name, and only for such a title', () => {
  const { fields } = inferSample(' 檢驗員,批號\n甲,L1\n', ',');
  expect(fields[0]).toMatchObject({ name: '檢驗員', sourceName: ' 檢驗員' });
  expect('sourceName' in fields[1]).toBe(false);                 // nothing to keep: the file is matched by the name
  expect(sampleNotes(inferSample(' 檢驗員\n甲\n', ',').report, [fields[0]]).join('\n')).toMatch(/記在「檔案中的欄名」.*「檢驗員」/);
});

test('D228: a title that cannot be kept is not cut to fit, and the note says it was not kept', () => {
  const long = `${' '.repeat(120)}${'欄'.repeat(100)}`;           // the name fits, the title as written does not
  const { fields, report } = inferSample(`${long},"\n換行"\n1,2\n`, ',');
  expect(fields.map(f => f.sourceName)).toEqual([undefined, undefined]);
  expect(sampleNotes(report, fields).join('\n')).toMatch(/沒有記下檔案裡的寫法/);
  // cleared by the person afterwards: the note follows what the field holds now
  const kept = inferSample(' 批號\nL1\n', ',');
  expect(sampleNotes(kept.report, kept.fields.map(f => ({ ...f, sourceName: undefined }))).join('\n')).toMatch(/沒有記下檔案裡的寫法/);
  // replaced by the person with a title without spaces: neither note is true any more
  expect(sampleNotes(kept.report, kept.fields.map(f => ({ ...f, sourceName: '半成品批號' }))).join('\n')).not.toContain('空白');
});

test('D228: two fields may not be matched by one column of a file, and a title must fit on one line', () => {
  const field = (id: string, name: string, sourceName?: string) => ({ id, name, type: 'text' as const, required: false, isKey: false, ...(sourceName !== undefined ? { sourceName } : {}) });
  const form = (...fields: ReturnType<typeof field>[]) => ({ id: 'form-1', name: '檢驗', fields });
  expect(formError(form(field('a', '批號'), field('b', '舊批號', '批號')))).toBe('兩個欄位對應到檔案中的同一個欄名。');
  expect(formError(form(field('a', '批號'), field('b', '檢驗員', ' 批號')))).toBe('');   // the file has both columns
  // the name counts as it is written into the document, spaces included: that is what a file is compared with
  expect(formError(form(field('a', ' 批號'), field('b', '檢驗員', ' 批號')))).toBe('兩個欄位對應到檔案中的同一個欄名。');
  expect(formError(form(field('a', ' 批號'), field('b', '檢驗員', '批號')))).toBe('');
  expect(formError(form(field('a', '批號', '批號')))).toBe('');                        // its own name, written out
  expect(formError(form(field('a', '批號', '批\n號')))).toContain('不可換行');
  // 200 characters as the schema counts them: a character outside the basic plane is one, not two
  expect(formError(form(field('a', '批號', '\u{20000}'.repeat(200))))).toBe('');
  expect(formError(form(field('a', '批號', '\u{20000}'.repeat(201))))).toContain('最多 200 字');
  expect(formError(form(field('a', '批號', 'x'.repeat(201))))).toContain('最多 200 字');
});

// D255. Why it matters: the schema only says a field's layer is record or item; a form whose key sits under the record, or whose
// fields are all item rows, cannot be delivered (the installed form needs a record key to gather rows into one record), so the
// Composer must say so while the form is being made, not when the package is built.
test('D255: the layer rules of a form with item fields are checked in the document', () => {
  const field = (id: string, name: string, extra: { isKey?: boolean; layer?: 'record' | 'item' } = {}) => ({ id, name, type: 'text' as const, required: false, isKey: false, ...extra });
  const form = (...fields: ReturnType<typeof field>[]) => ({ id: 'form-1', name: '分條', fields });
  expect(formError(form(field('a', '批號', { isKey: true }), field('b', '收卷機號', { layer: 'item' })))).toBe('');
  expect(formError(form(field('a', '批號'), field('b', '收卷機號'))), 'no item field: no key needed, as before').toBe('');
  expect(formError(form(field('a', '批號', { isKey: true, layer: 'record' }), field('b', '收卷機號', { layer: 'record' })))).toBe('');
  expect(formError(form(field('a', '批號', { isKey: true }), field('b', '收卷機號', { isKey: true, layer: 'item' })))).toMatch(/識別欄位必須是紀錄欄位/);
  expect(formError(form(field('a', '批號'), field('b', '收卷機號', { layer: 'item' })))).toMatch(/至少有一個識別欄位是紀錄欄位/);
  expect(formError(form(field('b', '收卷機號', { layer: 'item' })))).toMatch(/全部是明細欄位/);
});
