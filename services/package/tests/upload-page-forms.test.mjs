// Which forms the upload page of upload-validation-kit offers (D218, contract 14): only a form an upload can go to. A form with drafts only
// has a schema version, so listing by schema version offered it, and the server refused the file only after it was
// chosen and sent. Run: node --experimental-strip-types --test <this file>.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { csvHeader, detectForm, refusedRows, uploadableForms, writesWhole } from '../../../kits/upload-validation-kit/src/frontend/src/pages/UploadPageForms.ts';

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
// it never offers a form the file cannot be written to for lack of a required column, and it reads the names the way
// the server will.
const form = (code, record, items = null) => ({ code, name: code, in_use: { fields: record, item_fields: items } });
const col = (name, more = {}) => ({ fieldKey: `k_${name}`, name, sourceName: name, ...more });
const codes = result => ({ best: result.best?.code ?? null, fits: result.fits.map(f => f.code) });

test('the column names of a file are its first record, read as a CSV reader reads them', () => {
  assert.deepEqual(csvHeader('\uFEFF批號,數量,日期\r\nA,1,2026-11-01\r\n'), ['批號', '數量', '日期']);
  assert.deepEqual(csvHeader('"名稱, 含逗號","有""引號""",一般\nx,y,z'), ['名稱, 含逗號', '有"引號"', '一般']);
  assert.deepEqual(csvHeader('"跨\n行",b\n1,2'), ['跨\n行', 'b']);
  // No line break at all (a file with only its heading), and empty names, which no field can be read from.
  assert.deepEqual(csvHeader('a,,b,'), ['a', 'b']);
  assert.deepEqual(csvHeader(''), []);
  // Names are compared exactly by the server, so they are not trimmed here either.
  assert.deepEqual(csvHeader(' a ,b'), [' a ', 'b']);
});

test('one form that fits is chosen; a form missing a required column of the file is never offered', () => {
  const qc = form('QC', [col('批號', { is_key: true }), col('數量', { required: true }), col('備註')]);
  const ship = form('SHIP', [col('出貨單號', { is_key: true }), col('批號', { required: true }), col('客戶', { required: true })]);
  assert.deepEqual(codes(detectForm(['批號', '數量'], [qc, ship])), { best: 'QC', fits: ['QC'] });
  // This file has what both forms require; SHIP reads three of its columns and QC two, so SHIP is ahead.
  assert.deepEqual(codes(detectForm(['出貨單號', '批號', '客戶', '數量'], [qc, ship])), { best: 'SHIP', fits: ['SHIP', 'QC'] });
  // The key column is absent: the rows could not become records, so the form does not fit though two columns match.
  assert.deepEqual(codes(detectForm(['數量', '備註'], [qc, ship])), { best: null, fits: [] });
  assert.deepEqual(codes(detectForm(['無關', '欄位'], [qc, ship])), { best: null, fits: [] });
  assert.deepEqual(codes(detectForm([], [qc, ship])), { best: null, fits: [] });
});

test('when several forms fit, the one that reads more of the file is ahead; equal ones are left to the person', () => {
  const small = form('SMALL', [col('批號', { is_key: true }), col('重量')]);
  const large = form('LARGE', [col('批號', { is_key: true }), col('重量'), col('溫度')]);
  const twin = form('TWIN', [col('批號', { is_key: true }), col('重量')]);
  // LARGE reads three columns of this file, SMALL two.
  assert.deepEqual(codes(detectForm(['批號', '重量', '溫度'], [small, large])), { best: 'LARGE', fits: ['LARGE', 'SMALL'] });
  // Both read two columns; SMALL has no column the file lacks, LARGE has one.
  assert.deepEqual(codes(detectForm(['批號', '重量'], [large, small])), { best: 'SMALL', fits: ['SMALL', 'LARGE'] });
  // Nothing tells SMALL from TWIN: no guess.
  assert.deepEqual(codes(detectForm(['批號', '重量'], [small, twin])), { best: null, fits: ['SMALL', 'TWIN'] });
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
  // A list from a server that sends no fields fits nothing and breaks nothing.
  assert.deepEqual(codes(detectForm(['a'], [{ code: 'X', in_use: {} }, { code: 'Y', in_use: null }])), { best: null, fits: [] });
});

test('the page never replaces a form the person chose, and tells what it made of the file', () => {
  const page = readFileSync(path.join(kit, 'pages/UploadPage.tsx'), 'utf8');
  assert.match(page, /if \(mine && !byPage\.current\) \{[\s\S]*?return\n\s*\}\n\s*byPage\.current = Boolean\(best\)\n\s*setCode\(best \? best\.code : ''\)/);
  for (const key of ['detected', 'detectedSeveral', 'detectedNone', 'detectedOther', 'detectedMismatch', 'detectFailed']) assert.ok(page.includes(`'uploadImport.${key}'`), key);
});
