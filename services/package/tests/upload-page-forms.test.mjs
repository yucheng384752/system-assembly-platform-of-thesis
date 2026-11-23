// Which forms the base upload page offers (D218, contract 14): only a form an upload can go to. A form with drafts only
// has a schema version, so listing by schema version offered it, and the server refused the file only after it was
// chosen and sent. Run: node --experimental-strip-types --test <this file>.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { uploadableForms } from '../../frontend/base/src/pages/UploadPageForms.ts';

const base = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/base/src');
const fields = [{ fieldKey: 'field_1', name: 'lot', type: 'string' }];

// Each form as GET /api/forms returns it: schema_version is the latest version, a draft included; in_use is the one an
// upload is checked against.
const published = { code: 'QC', name: '品質抽查', schema_version: 2, in_use: { fields } };
const draftOnly = { code: 'NEW', name: '新表單', schema_version: 1, in_use: null };
const legacy = { code: 'P1', name: '舊表單', schema_version: 1, in_use: { fields } }; // records in generic_records, never published
const empty = { code: 'BARE', name: '空表單', schema_version: null, in_use: null };

test('a form with drafts only is not offered, though it has a schema version', () => {
  assert.deepEqual(uploadableForms([published, draftOnly, legacy, empty]).map(f => f.code), ['QC', 'P1']);
});

test('a form still on the older records is offered: its upload reads the active version', () => {
  assert.deepEqual(uploadableForms([legacy]), [legacy]);
});

test('when no form can take an upload the list is empty, so the page says so', () => {
  assert.deepEqual(uploadableForms([draftOnly, empty]), []);
  const page = readFileSync(path.join(base, 'pages/UploadPage.tsx'), 'utf8');
  assert.match(page, /forms !== null && forms\.length === 0 && !error \? <p role="status">\{t\('uploadImport\.noForms'\)\}<\/p>/);
  for (const locale of ['zh-TW', 'en']) {
    const text = JSON.parse(readFileSync(path.join(base, `locales/${locale}/common.json`), 'utf8')).uploadImport.noForms;
    assert.match(text, locale === 'zh-TW' ? /發布/ : /publish/, locale);
  }
});

test('the page lists the forms through this rule, not by schema version', () => {
  const page = readFileSync(path.join(base, 'pages/UploadPage.tsx'), 'utf8');
  assert.match(page, /setForms\(uploadableForms\(all\)\)/);
  assert.doesNotMatch(page, /schema_version/);
});
