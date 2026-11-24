// Which forms the upload page of upload-validation-kit offers (D218, contract 14): only a form an upload can go to. A form with drafts only
// has a schema version, so listing by schema version offered it, and the server refused the file only after it was
// chosen and sent. Run: node --experimental-strip-types --test <this file>.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { refusedRows, uploadableForms, writesWhole } from '../../../kits/upload-validation-kit/src/frontend/src/pages/UploadPageForms.ts';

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
