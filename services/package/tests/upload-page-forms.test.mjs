// Which forms the upload page of upload-validation-kit offers (D218, contract 14): only a form an upload can go to. A form with drafts only
// has a schema version, so listing by schema version offered it, and the server refused the file only after it was
// chosen and sent. Run: node --experimental-strip-types --test <this file>.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { afterDetection, csvHeader, detectForm, refusedRows, uploadableForms, writesWhole } from '../../../kits/upload-validation-kit/src/frontend/src/pages/UploadPageForms.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = path.resolve(here, '../../frontend/base/src');
const kit = path.resolve(here, '../../../kits/upload-validation-kit/src/frontend/src');
const fields = [{ fieldKey: 'field_1', name: 'lot', type: 'string' }];

// Each form as GET /api/forms returns it: schema_version is the latest version, a draft included; in_use is the one an
// upload is checked against.
const published = { code: 'QC', name: '品質抽查', schema_version: 2, published_version: 1, in_use: { fields } };
const draftOnly = { code: 'NEW', name: '新表單', schema_version: 1, published_version: null, in_use: null };
const legacy = { code: 'P1', name: '舊表單', schema_version: 1, published_version: null, in_use: { fields } }; // records in generic_records, never published
const empty = { code: 'BARE', name: '空表單', schema_version: null, in_use: null };

test('a form with drafts only is not offered, though it has a schema version', () => {
  assert.deepEqual(uploadableForms([published, draftOnly, legacy, empty]).map(f => f.code), ['QC', 'P1']);
});

test('a form still on the older records is offered: its upload reads the active version', () => {
  assert.deepEqual(uploadableForms([legacy]), [legacy]);
});

test('when no form can take an upload the list is empty, so the page says so', () => {
  assert.deepEqual(uploadableForms([draftOnly, empty]), []);
  const page = readFileSync(path.join(kit, 'pages/UploadPage.tsx'), 'utf8');
  assert.match(page, /forms !== null && forms\.length === 0 && !error \? <p role="status">\{t\('uploadImport\.noForms'\)\}<\/p>/);
  for (const locale of ['zh-TW', 'en']) {
    const text = JSON.parse(readFileSync(path.join(base, `locales/${locale}/common.json`), 'utf8')).uploadImport.noForms;
    assert.match(text, locale === 'zh-TW' ? /發布/ : /publish/, locale);
  }
});

test('the page lists the forms through this rule, not by schema version', () => {
  const page = readFileSync(path.join(kit, 'pages/UploadPage.tsx'), 'utf8');
  assert.match(page, /setForms\(uploadableForms\(all\)\)/);
  assert.doesNotMatch(page, /schema_version/);
});

// D220. The finding of the page tests (2026-11-24): the page offered published forms and sent them to the row-by-row
// routes, which refuse every published form, so on a new system nothing could be uploaded here.
test('a published form is written whole, a form on the older records row by row', () => {
  assert.equal(writesWhole(published), true);
  assert.equal(writesWhole(legacy), false);
  // A list from a server that does not send the field is read as the older kind, never as published.
  assert.equal(writesWhole({}), false);
});

test('the rows a file was refused for are read from the answer; any other answer is not taken for rows', () => {
  const rows = [{ row: 2, errors: ['鍵已存在，無法匯入'] }, { row: 3, errors: ['「qty」的值「十二」不是整數'] }];
  assert.deepEqual(refusedRows({ detail: { message: '2 列無法匯入，整個檔案都沒有寫入', errors: rows } }),
    { message: '2 列無法匯入，整個檔案都沒有寫入', errors: rows });
  // A plain reason (a missing required column) is shown as a reason, not as an empty list of rows.
  assert.equal(refusedRows({ detail: '檔案缺少必填欄位：批號' }), null);
  assert.equal(refusedRows(null), null);
  assert.equal(refusedRows({ detail: { errors: [{ line: 2 }] } }), null);
});

test('every text the page asks for exists in both languages', () => {
  const page = readFileSync(path.join(kit, 'pages/UploadPage.tsx'), 'utf8');
  const keys = [...new Set([...page.matchAll(/'uploadImport\.([A-Za-z]+)'/g)].map(match => match[1]))];
  assert.ok(keys.length > 15, String(keys.length));
  for (const locale of ['zh-TW', 'en']) {
    const texts = JSON.parse(readFileSync(path.join(base, `locales/${locale}/common.json`), 'utf8')).uploadImport;
    assert.deepEqual(keys.filter(key => typeof texts[key] !== 'string'), [], locale);
  }
});

// D226: the page finds the form of a file by its column names. What matters: it chooses only when there is no doubt,
// it never offers a form the file lacks a required column of, it reads the names the way the server's reader names
// them or not at all, and a form the person chose is never replaced.
const form = (code, record, items = null, more = {}) => ({ code, name: `表單${code}`, in_use: { fields: record, item_fields: items, ...more } });
const col = (name, more = {}) => ({ fieldKey: `k_${name}`, name, sourceName: name, ...more });
const codes = result => ({ best: result.best?.code ?? null, fits: result.fits.map(f => f.code) });

test('the column names of a file are its first record, read as a CSV reader reads them', () => {
  assert.deepEqual(csvHeader('﻿批號,數量,日期\r\nA,1,2026-11-01\r\n'), ['批號', '數量', '日期']);
  assert.deepEqual(csvHeader('"名稱, 含逗號","有""引號""",一般\nx,y,z'), ['名稱, 含逗號', '有"引號"', '一般']);
  assert.deepEqual(csvHeader('"跨\n行",b\n1,2'), ['跨\n行', 'b']);
  // The server's reader skips empty lines before the heading.
  assert.deepEqual(csvHeader('\r\n\n批號,數量\nA,1\n'), ['批號', '數量']);
  // A whole file that is only its heading, and an empty file.
  assert.deepEqual(csvHeader('a,b'), ['a', 'b']);
  assert.deepEqual(csvHeader(''), []);
  // Names are compared exactly by the server, so they are not trimmed here either.
  assert.deepEqual(csvHeader(' a ,b'), [' a ', 'b']);
});

test('names that cannot be told for certain are not told at all', () => {
  // The server's reader renames a repeated column "a.1" and an empty one "Unnamed: 1": the names read here would not
  // be the ones it compares, so a form reading a and a.1 would lose to one reading only a.
  assert.equal(csvHeader('a,a\n1,2\n'), null);
  assert.equal(csvHeader('a,,b\n1,2,3\n'), null);
  assert.equal(csvHeader('a,b,\n1,2,3\n'), null);
  // Only the beginning of a file, and the heading has not ended: the columns after the cut are unknown.
  assert.equal(csvHeader('a,很長的欄名', false), null);
  assert.deepEqual(csvHeader('a,b\n1,', false), ['a', 'b']);
  // A quote that never closes.
  assert.equal(csvHeader('"a,b'), null);
  assert.equal(csvHeader('"a,b\n1,2\n', false), null);
});

test('one form that fits is chosen; a form missing a required column of the file is never offered', () => {
  const qc = form('QC', [col('批號', { is_key: true }), col('數量', { required: true }), col('備註')]);
  const ship = form('SHIP', [col('出貨單號', { is_key: true }), col('批號', { required: true }), col('客戶', { required: true })]);
  assert.deepEqual(codes(detectForm(['批號', '數量'], [qc, ship])), { best: 'QC', fits: ['QC'] });
  // This file has what both forms require; SHIP reads three of its columns and QC two, so SHIP is ahead.
  assert.deepEqual(codes(detectForm(['出貨單號', '批號', '客戶', '數量'], [qc, ship])), { best: 'SHIP', fits: ['SHIP', 'QC'] });
  // The key column is absent, so the form is not offered though two columns match.
  assert.deepEqual(codes(detectForm(['數量', '備註'], [qc, ship])), { best: null, fits: [] });
  assert.deepEqual(codes(detectForm(['無關', '欄位'], [qc, ship])), { best: null, fits: [] });
  // The server reads a header that differs from a form's column only by spaces around it as that column, so the page must
  // offer the same form: a form made from a sample file would otherwise not be found for that very file.
  const live = { ...qc, published_version: 1 };
  assert.deepEqual(codes(detectForm([' 批號', '數量 '], [live, ship])), { best: 'QC', fits: ['QC'] });
  // The older import of a form that was never published compares names exactly, so the page must not offer it.
  assert.deepEqual(codes(detectForm([' 批號', '數量 '], [qc, ship])), { best: null, fits: [] });
  // One column of the file is one column: a form that reads both " a" and a required "a" is not satisfied by " a"
  // alone, because the server keeps a name the form already reads and then misses "a" (422).
  const both = { ...form('BOTH', [col(' a'), col('a', { required: true })]), published_version: 1 };
  assert.deepEqual(codes(detectForm([' a'], [both])), { best: null, fits: [] });
  // The page and the server must agree on what a space is. A byte order mark inside the header line is not one for the
  // server (Python's strip leaves it), so the page must not read "﻿a" as "a" and offer a form the server refuses.
  const marked = { ...form('MARK', [col('k'), col('a', { required: true })]), published_version: 1 };
  assert.deepEqual(codes(detectForm(['k', '﻿a'], [marked])), { best: null, fits: [] });
  assert.deepEqual(codes(detectForm(['k', '　a\x1f'], [marked])), { best: 'MARK', fits: ['MARK'] });
  // The form's own columns are the ones the server uses: a field without a column name is read by its key, not by its
  // display name, so a display name " a" does not keep the file's " a" from being read as the required column "a".
  const keyed = { ...form('KEYED', [{ fieldKey: 'a', sourceName: 'a', required: true }], [{ fieldKey: 'b', name: ' a' }]), published_version: 1 };
  assert.deepEqual(codes(detectForm([' a'], [keyed])), { best: 'KEYED', fits: ['KEYED'] });
  // And a name is not read onto one the file also has: " 批號" beside "批號" stays an extra column.
  assert.deepEqual(codes(detectForm(['批號', ' 批號', '數量'], [live])), { best: 'QC', fits: ['QC'] });
  assert.deepEqual(codes(detectForm([], [qc, ship])), { best: null, fits: [] });
});

test('when several forms fit, the one that reads more of the file is ahead; equal ones are left to the person', () => {
  const small = form('SMALL', [col('批號', { is_key: true }), col('重量')]);
  const large = form('LARGE', [col('批號', { is_key: true }), col('重量'), col('溫度')]);
  const twin = form('TWIN', [col('批號', { is_key: true }), col('重量')]);
  const one = form('ONE', [col('批號', { is_key: true })]);
  // LARGE reads three columns of this file, SMALL two.
  assert.deepEqual(codes(detectForm(['批號', '重量', '溫度'], [small, large])), { best: 'LARGE', fits: ['LARGE', 'SMALL'] });
  // Both read two columns; SMALL has no column the file lacks, LARGE has one.
  assert.deepEqual(codes(detectForm(['批號', '重量'], [large, small])), { best: 'SMALL', fits: ['SMALL', 'LARGE'] });
  // Nothing tells SMALL from TWIN: no guess. The forms to ask about are those two, not ONE, which fits but is behind.
  const tie = detectForm(['批號', '重量'], [one, small, twin]);
  assert.deepEqual(codes(tie), { best: null, fits: ['SMALL', 'TWIN', 'ONE'] });
  assert.deepEqual(tie.tied.map(f => f.code), ['SMALL', 'TWIN']);
});

test('columns are the ones the server reads: its own column name, not a field switched off, items included', () => {
  // The field is called lot but reads the column 批號; the column of a field switched off is kept and not read.
  const renamed = form('R', [{ fieldKey: 'k1', name: 'lot', sourceName: '批號', is_key: true }, col('舊欄', { disabled: true, required: true })]);
  assert.deepEqual(codes(detectForm(['批號'], [renamed])), { best: 'R', fits: ['R'] });
  assert.deepEqual(codes(detectForm(['lot'], [renamed])), { best: null, fits: [] });
  assert.deepEqual(codes(detectForm(['舊欄'], [renamed])), { best: null, fits: [] });
  // A form on the older records has fields without sourceName: the column is named like the field.
  const old = form('OLD', [{ name: 'lot', is_key: true }, { name: 'qty' }]);
  assert.deepEqual(codes(detectForm(['lot', 'qty'], [old])), { best: 'OLD', fits: ['OLD'] });
  // A record with items is one file: a required item column the file lacks rules the form out.
  const withItems = form('JOB', [col('工單', { is_key: true })], [col('卷號', { required: true }), col('長度')]);
  assert.deepEqual(codes(detectForm(['工單', '長度'], [withItems])), { best: null, fits: [] });
  assert.deepEqual(codes(detectForm(['工單', '卷號'], [withItems])), { best: 'JOB', fits: ['JOB'] });
  // A form the system ships names its key in unique_key_fields, by field key, and marks no field is_key.
  const shipped = form('P9', [{ fieldKey: 'id', sourceName: '編號' }, { fieldKey: 'w', sourceName: '重量' }], [{ fieldKey: 'roll', sourceName: '卷號' }], { unique_key_fields: ['id'] });
  assert.deepEqual(codes(detectForm(['重量', '卷號'], [shipped])), { best: null, fits: [] });
  assert.deepEqual(codes(detectForm(['編號', '重量', '卷號'], [shipped])), { best: 'P9', fits: ['P9'] });
  // A list from a server that sends no fields fits nothing and breaks nothing.
  assert.deepEqual(codes(detectForm(['a'], [{ code: 'X', in_use: {} }, { code: 'Y', in_use: null }])), { best: null, fits: [] });
});

test('the page chooses only when the person chose nothing; their form is kept and only remarked on', () => {
  const a = form('A', [col('批號', { is_key: true }), col('重量')]);
  const b = form('B', [col('單號', { is_key: true }), col('客戶')]);
  const twin = form('A2', [col('批號', { is_key: true }), col('重量')]);
  // Nothing chosen by hand: the page chooses, and says which.
  assert.deepEqual(afterDetection(['批號', '重量'], [a, b], ''), { code: 'A', hint: { key: 'detected', form: '表單A（A）' } });
  // The person chose B and the file is A's: B stays.
  assert.deepEqual(afterDetection(['批號', '重量'], [a, b], 'B'), { code: 'B', hint: { key: 'detectedOther', form: '表單A（A）' } });
  // Their form fits and nothing is ahead of it: nothing to say.
  assert.deepEqual(afterDetection(['批號', '重量'], [a, b], 'A'), { code: 'A', hint: null });
  assert.deepEqual(afterDetection(['批號', '重量'], [a, twin], 'A2'), { code: 'A2', hint: null });
  // Their form does not fit and no other is clearly meant.
  assert.deepEqual(afterDetection(['無關'], [a, b], 'B'), { code: 'B', hint: { key: 'detectedMismatch' } });
  // No choice by hand and no single answer: nothing is chosen.
  assert.deepEqual(afterDetection(['批號', '重量'], [a, twin, b], ''), { code: '', hint: { key: 'detectedSeveral', forms: '表單A（A）、表單A2（A2）', more: 0 } });
  assert.deepEqual(afterDetection(['無關'], [a, b], ''), { code: '', hint: { key: 'detectedNone' } });
  // Names that could not be told: nothing is chosen from them, and the person's form is left alone.
  assert.deepEqual(afterDetection(null, [a, b], ''), { code: '', hint: { key: 'detectUnclear' } });
  assert.deepEqual(afterDetection(null, [a, b], 'B'), { code: 'B', hint: { key: 'detectUnclear' } });
  // More equal forms than the page lists: the rest are counted, not dropped without a word.
  const many = Array.from({ length: 7 }, (_, i) => form(`T${i}`, [col('批號', { is_key: true })]));
  assert.equal(afterDetection(['批號'], many, '').hint.more, 2);
});

test('nothing can be sent while the names are being read, and every text of the detection exists', () => {
  // The order of events on the screen is tested in the browser (e2e/pages/specs/03-upload.spec.mjs); here only that the
  // two guards are still in the page, since without them a check could go to a form the page is about to replace.
  const page = readFileSync(path.join(kit, 'pages/UploadPage.tsx'), 'utf8');
  assert.match(page, /const ready = Boolean\(file && code\) && !detecting &&/);
  assert.match(page, /if \(!file \|\| !code \|\| busy \|\| detecting\) return/);
  for (const key of ['detected', 'detectedSeveral', 'detectedNone', 'detectedOther', 'detectedMismatch', 'detectUnclear', 'detectFailed', 'detecting', 'detectedMore']) assert.ok(page.includes(`'uploadImport.${key}'`), key);
});
