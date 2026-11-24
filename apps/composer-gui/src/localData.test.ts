// Reading field names and types out of a sample text. No screen is involved, so this file runs without a DOM;
// the upload on the screen is in localData.test.tsx.
import { expect, test } from 'vitest';
import { inferFields } from './localData';
test('CSV/TSV inference handles BOM, quoted separators, newlines and escaped quotes without returning rows', () => {
  const fields = inferFields('\uFEFF名稱,數量,日期,備註\r\n"示範,資料",2,2026-09-30,"換行\n文字"\r\n"另一""筆",2.5,2026-09-29,\r\n', ',');
  expect(fields.map(f => f.type)).toEqual(['text', 'decimal', 'date', 'text']);
  expect(fields[3].required).toBe(false);
  expect(JSON.stringify(fields)).not.toContain('示範');
  expect(inferFields('代碼\t啟用\n001\ttrue', '\t').map(f => f.type)).toEqual(['text', 'boolean']);
  for (const text of ['', 'a,a\n1,2', 'a,b\n1', 'a\n"未結束', 'a\n"x"z']) expect(() => inferFields(text, ',')).toThrow();
  expect(inferFields('日期\n2026-02-30', ',')[0].type).toBe('text');
});
