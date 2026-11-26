// Reading field names and types out of a sample text. No screen is involved, so this file runs without a DOM;
// the upload on the screen is in localData.test.tsx.
import { expect, test } from 'vitest';
import { inferFields, inferSample, sampleNotes } from './localData';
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
