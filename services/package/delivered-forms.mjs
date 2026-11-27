import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** @type {import('ajv').ValidateFunction | undefined} */
let checkFlow;
/** The flow document is checked against the Composer's own schema before anything is read from it, as the Composer
 * checks it before exporting: a document that is not one is refused, never partly read. */
function flowSchema() {
  if (!checkFlow) {
    const ajv = new Ajv2020({ allErrors: true, strict: false, allowUnionTypes: true });
    ajv.addFormat('email', /^[^\s@]+@[^\s@]+\.[^\s@]+$/);
    checkFlow = ajv.compile(JSON.parse(readFileSync(path.join(repository, 'schemas/aov.schema.json'), 'utf8')));
  }
  return checkFlow;
}
/** Names Windows will not take as a file name, whatever the extension: a package must unpack on any machine. */
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
/** What the flow document's schema allows for an id (schemas/aov.schema.json $defs/id): lowercase letters, digits and
 * hyphens, a hyphen at either end included. Such a name has no separator, dot or other character a file system treats
 * specially; the reserved names above and the check that the file lands in its directory (merge-delivery.mjs) cover the rest. */
const SAFE_CODE = /^[a-z0-9-]+$/;

/** Where the system package carries the forms of the Composer flow document (D229). Under backend/ because the
 * installation step runs in the backend image, which copies backend/ only. */
export const DELIVERED_DIR = 'backend/app/form_definitions_delivered';

/** Composer field type -> type of the system's field definition (contract 7.1). */
const TYPES = /** @type {Record<string, string>} */ ({ text: 'string', integer: 'integer', decimal: 'decimal', date: 'date', boolean: 'boolean' });
const CODE_MAX = 20;
const FIELD_KEY = /^[a-z][a-z0-9_]{0,47}$/;
/** The rules of a Composer field the system's field definition has no place for (contract 13.2 has number limits and
 * text options only). */
const UNSUPPORTED = /** @type {Record<string, string>} */ ({ maxLength: '最大長度', minimumDate: '最早日期', maximumDate: '最晚日期' });
/** What a rule the system cannot hold does to the package (D229). 'refuse': the package is not built, every such rule
 * is listed (a rule set and not enforced is worse than a clear refusal; the person can remove it in the Composer).
 * 'list': the form is delivered without the rule and the rule is listed in system-manifest.json (delivery.notCarried).
 * Decided 'refuse' for now on 2026-11-27; this constant is the one place to change. */
export const UNSUPPORTED_RULES = /** @type {'refuse' | 'list'} */ ('refuse');

/** A limit as the system's definition writes it: decimal text (contract 13.2). @param {unknown} value */
const limitText = value => (typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined);

/**
 * The forms of a Composer flow document (composer-aov-list, `forms`) as the system's form definitions, one file per
 * form in the shape of the definitions a Kit ships with: {code, name, recordFields, itemFields: null, uniqueKeyFields}.
 * Every problem of every form is listed before anything is returned, so a package is never built with some forms only.
 * A flow document without forms gives no file at all.
 * @param {Buffer | string} workflowBytes the flow document as the delivery package carries it
 * @param {Map<string, string>} [kitForms] code -> name of the forms the selected Kits ship with; a delivered form may
 *   not share a code with one of them, or the installation would publish one definition over the other
 * @returns {{entries: Map<string, Buffer>, forms: {code: string, sha256: string}[], notCarried: {form: string, field: string, rule: string, value: unknown, message: string}[]}}
 */
export function deliveredForms(workflowBytes, kitForms = new Map()) {
  /** @type {any} */
  let workflow;
  try { workflow = JSON.parse(String(workflowBytes).replace(/^﻿/, '')); }
  catch (error) { throw new Error(`流程規格無法讀取：${error instanceof Error ? error.message : error}`); }
  const forms = Array.isArray(workflow?.forms) ? workflow.forms : [];
  // A document without forms is left as it was before D229 (an empty "{}" included); one with forms must be a flow
  // document, since its ids become file names and codes.
  if (forms.length && !flowSchema()(workflow)) {
    throw new Error(`流程規格不符合格式，表單無法帶進系統：${(flowSchema().errors ?? []).slice(0, 5).map(e => `${e.instancePath || '/'} ${e.message}`).join('；')}`);
  }
  /** @type {string[]} */
  const problems = [];
  /** @type {Map<string, Buffer>} */
  const entries = new Map();
  /** @type {{code: string, sha256: string}[]} */
  const listed = [];
  /** @type {{form: string, field: string, rule: string, value: unknown, message: string}[]} */
  const notCarried = [];
  const codes = new Set();
  for (const form of forms) {
    const code = typeof form?.id === 'string' ? form.id : '';
    const at = `表單「${form?.name ?? code}」（${code}）`;
    if (!code || code.length > CODE_MAX) problems.push(`${at}的識別碼須為 1 到 ${CODE_MAX} 個字元，系統以它當表單代碼`);
    else if (!SAFE_CODE.test(code) || RESERVED.test(code)) {
      problems.push(`${at}的識別碼不能當作檔案名稱（只能用小寫英文字母、數字與連字號，不能是 con、nul 等系統保留名稱），系統以它當表單代碼與定義檔名`);
    }
    if (codes.has(code)) problems.push(`${at}的識別碼重複`);
    codes.add(code);
    if (kitForms.has(code)) problems.push(`${at}的識別碼與所選功能內附的表單「${kitForms.get(code)}」相同，安裝時兩者會互相覆蓋`);
    /** @type {Record<string, unknown>[]} */
    const recordFields = [];
    /** @type {string[]} */
    const keys = [];
    const seen = new Set();
    for (const field of Array.isArray(form?.fields) ? form.fields : []) {
      const name = String(field?.name ?? '');
      const where = `${at}的欄位「${name}」`;
      const fieldKey = typeof field?.id === 'string' ? field.id.replaceAll('-', '_') : '';
      if (!FIELD_KEY.test(fieldKey)) problems.push(`${where}的識別碼（${field?.id}）轉成欄位鍵 ${fieldKey} 不合規則：須為小寫英文字母開頭，只含小寫英文字母、數字與連字號，最長 48 個字元`);
      else if (seen.has(fieldKey)) problems.push(`${where}的欄位鍵 ${fieldKey} 與另一個欄位相同`);
      seen.add(fieldKey);
      const type = TYPES[field?.type];
      if (!type) problems.push(`${where}的型別（${field?.type}）系統不支援`);
      /** @type {Record<string, unknown>} */
      const out = { fieldKey, sourceName: field?.sourceName ?? name, label: name, type, required: field?.required === true };
      const rules = field?.validation ?? {};
      for (const [rule, label] of Object.entries(UNSUPPORTED)) {
        if (rules[rule] === undefined) continue;
        const said = `${where}設有${label}（${rule}），系統的欄位定義沒有這種規則`;
        if (UNSUPPORTED_RULES === 'refuse') problems.push(said);
        else notCarried.push({ form: code, field: name, rule, value: rules[rule], message: said });
      }
      for (const [rule, side] of /** @type {const} */ ([['minimum', 'min'], ['maximum', 'max']])) {
        if (rules[rule] === undefined) continue;
        const text = limitText(rules[rule]);
        if (type !== 'integer' && type !== 'decimal') problems.push(`${where}不是數字欄位，不能設定${side === 'min' ? '下限' : '上限'}`);
        else if (text === undefined) problems.push(`${where}的${side === 'min' ? '下限' : '上限'}不是數字`);
        else if (type === 'integer' && !Number.isInteger(rules[rule])) problems.push(`${where}是整數欄位，${side === 'min' ? '下限' : '上限'}須為整數`);
        else out[side] = text;
      }
      if (typeof rules.minimum === 'number' && typeof rules.maximum === 'number' && rules.minimum > rules.maximum) {
        problems.push(`${where}的下限大於上限`);
      }
      if (rules.allowedValues !== undefined) {
        const values = rules.allowedValues;
        if (type !== 'string') problems.push(`${where}不是文字欄位，不能設定可選的值`);
        else if (!Array.isArray(values) || !values.length || values.some(v => typeof v !== 'string' || !v.trim()) || new Set(values).size !== values.length) {
          problems.push(`${where}的可選的值須為至少一個、不重複、不是空白的文字`);
        } else out.options = values;
      }
      if (field?.isKey === true) keys.push(fieldKey);
      recordFields.push(out);
    }
    if (!recordFields.length) problems.push(`${at}沒有欄位`);
    const definition = { code, name: form?.name, recordFields, itemFields: null, uniqueKeyFields: keys };
    const bytes = Buffer.from(JSON.stringify(definition, null, 2) + '\n');
    entries.set(`${DELIVERED_DIR}/${code}.json`, bytes);
    listed.push({ code, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  if (problems.length) throw new Error(`流程規格的表單無法帶進系統：${problems.join('；')}`);
  return { entries, forms: listed, notCarried };
}
