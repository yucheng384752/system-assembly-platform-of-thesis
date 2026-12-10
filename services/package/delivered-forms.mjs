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
/** Where the system package carries the confirmed relations of the flow document (D256): one file, because "no loop"
 * and "one relation per pair of forms" are properties of the whole set and are checked on the whole set. */
export const DELIVERED_LINKS_FILE = 'backend/app/form_links_delivered/form-links.json';
/** The flow the installed system follows when none is named (the trace of query-traceability-kit, its query page). */
export const DELIVERED_FLOW_CODE = 'default';

/** A Composer field id as the system's field key (D229): hyphens become underscores. The one place this is written,
 * so a delivered relation always names the key its form was delivered with. @param {string} id */
export const fieldKeyOf = id => id.replaceAll('-', '_');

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
 * form in the shape of the definitions a Kit ships with: {code, name, recordFields, itemFields, uniqueKeyFields}.
 * A field is on the record unless it says `layer: "item"` (D255); a form with no item field has `itemFields: null`, as
 * before. The unique key is made of record fields only.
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
  return formDefinitions(forms, kitForms);
}

/**
 * The definitions of already-read forms (the part of deliveredForms after the document is parsed and checked against
 * the schema). Exported so the layer rules can be tested before the schema allows `layer` (D255 stage 2).
 * @param {any[]} forms `forms` of a flow document
 * @param {Map<string, string>} [kitForms] see deliveredForms
 */
export function formDefinitions(forms, kitForms = new Map()) {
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
    /** @type {Record<string, unknown>[]} */
    const itemFields = [];
    /** @type {string[]} */
    const keys = [];
    const seen = new Set();
    for (const field of Array.isArray(form?.fields) ? form.fields : []) {
      const name = String(field?.name ?? '');
      const where = `${at}的欄位「${name}」`;
      const fieldKey = typeof field?.id === 'string' ? fieldKeyOf(field.id) : '';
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
      const layer = field?.layer ?? 'record';
      if (layer !== 'record' && layer !== 'item') problems.push(`${where}的層（${layer}）不是紀錄（record）或明細（item）`);
      if (layer === 'item' && field?.isKey === true) problems.push(`${where}是唯一鍵，唯一鍵必須在紀錄層，不能是明細欄位`);
      if (field?.isKey === true && layer !== 'item') keys.push(fieldKey);
      (layer === 'item' ? itemFields : recordFields).push(out);
    }
    if (!recordFields.length && !itemFields.length) problems.push(`${at}沒有欄位`);
    else if (itemFields.length) {
      if (!recordFields.length) problems.push(`${at}的欄位全部是明細欄位，須至少有一個紀錄欄位`);
      else if (!keys.length) problems.push(`${at}有明細欄位，須至少有一個唯一鍵的紀錄欄位，系統才能把同一個鍵值的多列合成一筆紀錄`);
    }
    const definition = { code, name: form?.name, recordFields, itemFields: itemFields.length ? itemFields : null, uniqueKeyFields: keys };
    const bytes = Buffer.from(JSON.stringify(definition, null, 2) + '\n');
    entries.set(`${DELIVERED_DIR}/${code}.json`, bytes);
    listed.push({ code, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  if (problems.length) throw new Error(`流程規格的表單無法帶進系統：${problems.join('；')}`);
  return { entries, forms: listed, notCarried };
}

/**
 * The confirmed relations of a Composer flow document (`relations`) as the links between forms the installed system
 * keeps (form_links of station-data-link-kit), in one file (D256). The codes and field keys are the ones the forms are
 * delivered with (D229), so the installation needs to know nothing of the Composer's document.
 *
 * The Composer has checked the relations already (D19, D22, D81); they are checked again here because a delivery
 * package need not come from the Composer. Every problem of every relation is listed before anything is returned.
 * A flow document without relations gives the file with an empty list: "this delivery has no relation" is a statement
 * the installation acts on (it removes the links an earlier delivery brought), and is not the same as a system
 * package no delivery was merged into, which carries no file and leaves the links alone.
 * @param {Buffer | string} workflowBytes the flow document as the delivery package carries it
 * @returns {{count: number, bytes: Buffer, sha256: string}}
 */
export function deliveredLinks(workflowBytes) {
  /** @type {any} */
  let workflow;
  try { workflow = JSON.parse(String(workflowBytes).replace(/^\uFEFF/, '')); }
  catch (error) { throw new Error(`流程規格無法讀取：${error instanceof Error ? error.message : error}`); }
  const relations = Array.isArray(workflow?.relations) ? workflow.relations : [];
  if (relations.length && !flowSchema()(workflow)) {
    throw new Error(`流程規格不符合格式，表單關聯無法帶進系統：${(flowSchema().errors ?? []).slice(0, 5).map(e => `${e.instancePath || '/'} ${e.message}`).join('；')}`);
  }
  /** @type {Map<string, any>} */
  const forms = new Map((relations.length ? workflow.forms : []).map(/** @param {any} form */ form => [form.id, form]));
  /** @type {string[]} */
  const problems = [];
  /** @type {{relationId: string, fromCode: string, toCode: string, rules: {from: string, to: string}[], sortOrder: number}[]} */
  const links = [];
  const pairs = new Set();
  /** @type {Map<string, string[]>} */
  const graph = new Map();
  for (const relation of relations) {
    const at = `關聯 ${relation.id}`;
    const ends = [relation.from, relation.to].map(end => {
      const form = forms.get(end.formId);
      return { form, field: form?.fields.find(/** @param {any} f */ f => f.id === end.fieldId), ...end };
    });
    const missing = ends.filter(end => !end.field);
    for (const end of missing) {
      problems.push(end.form ? `${at}用到表單「${end.form.name}」（${end.formId}）沒有的欄位（${end.fieldId}）` : `${at}用到流程規格裡沒有的表單（${end.formId}）`);
    }
    if (missing.length) continue;
    // D255: a relation compares the record layer only; an item field has no value of its own for the record.
    const items = ends.filter(end => end.field?.layer === 'item');
    for (const end of items) problems.push(`${at} 用到表單「${end.form.name}」的明細欄位「${end.field.name}」，關聯只能用紀錄欄位`);
    if (items.length) continue;
    const [from, to] = ends;
    const said = `${at}（「${from.form.name}」的「${from.field.name}」到「${to.form.name}」的「${to.field.name}」）`;
    if (from.formId === to.formId) { problems.push(`${said}的兩端是同一張表單`); continue; }
    if (from.field.type !== to.field.type) problems.push(`${said}兩個欄位的型別不同（${from.field.type}、${to.field.type}），無法比對相等`);
    const pair = [from.formId, to.formId].sort().join('|');
    if (pairs.has(pair)) problems.push(`${said}：這兩張表單之間已有另一條關聯，一對表單只能有一條`);
    pairs.add(pair);
    graph.set(from.formId, [...(graph.get(from.formId) ?? []), to.formId]);
    links.push({ relationId: relation.id, fromCode: from.formId, toCode: to.formId,
      rules: [{ from: fieldKeyOf(from.fieldId), to: fieldKeyOf(to.fieldId) }], sortOrder: 0 });
  }
  // A loop anywhere in the set: followed from every form, a form met again on the way down closes one.
  /** @type {Set<string>} */
  const clear = new Set();
  /** @param {string} id @param {string[]} trail @returns {string[] | undefined} */
  const loopFrom = (id, trail) => {
    if (trail.includes(id)) return [...trail.slice(trail.indexOf(id)), id];
    if (clear.has(id)) return undefined;
    for (const next of graph.get(id) ?? []) {
      const found = loopFrom(next, [...trail, id]);
      if (found) return found;
    }
    clear.add(id);
    return undefined;
  };
  for (const id of [...graph.keys()].sort()) {
    const loop = loopFrom(id, []);
    if (loop) { problems.push(`關聯形成循環：${loop.map(code => `「${forms.get(code)?.name}」（${code}）`).join(' → ')}`); break; }
  }
  if (problems.length) throw new Error(`流程規格的表單關聯無法帶進系統：${problems.join('；')}`);
  links.sort((a, b) => (a.fromCode < b.fromCode ? -1 : a.fromCode > b.fromCode ? 1 : a.toCode < b.toCode ? -1 : a.toCode > b.toCode ? 1 : 0));
  const bytes = Buffer.from(JSON.stringify({ format: 'composer-delivered-form-links', version: 1, flowCode: DELIVERED_FLOW_CODE, links }, null, 2) + '\n');
  return { count: links.length, bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
}
