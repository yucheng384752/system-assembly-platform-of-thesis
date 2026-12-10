// What the delivery refuses (D229, D255, D256). The delivery builds a package for the whole flow document or not at all: one
// declaration it refuses means there is no system to test. This file states those conditions again, from the rules in the
// decision log and the flow schema, and does not import the delivery module; the test file compares the two on a set of flows.
// Only reading the flow schema is shared with the delivery, which is allowed for schemas.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';

const schemaFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../schemas/aov.schema.json');
/** @type {import('ajv').ValidateFunction | undefined} */
let validateFlow;
/** @param {unknown} doc @returns {string | null} the schema errors, or null when the document is a flow document */
function schemaErrors(doc) {
  if (!validateFlow) {
    const ajv = new Ajv2020({ allErrors: true, strict: false, allowUnionTypes: true });
    ajv.addFormat('email', /^[^\s@]+@[^\s@]+\.[^\s@]+$/);
    validateFlow = ajv.compile(JSON.parse(readFileSync(schemaFile, 'utf8')));
  }
  if (validateFlow(doc)) return null;
  return (validateFlow.errors ?? []).slice(0, 5).map(error => `${error.instancePath || '/'} ${error.message}`).join('；');
}

/** Names Windows takes as devices whatever the extension. */
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const SAFE_CODE = /^[a-z0-9-]+$/;
const FIELD_KEY = /^[a-z][a-z0-9_]{0,47}$/;
const CODE_MAX = 20;
const TYPES = ['text', 'integer', 'decimal', 'date', 'boolean'];
/** Rules the system's field definition has no place for. */
const NOT_CARRIED = ['maxLength', 'minimumDate', 'maximumDate'];

/** @typedef {{declaration: string, message: string}} Refusal */

/** @param {any} value @returns {value is Record<string, any>} */
const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The refusals of the forms. @param {any[]} forms @param {Map<string, string>} kitForms code -> name of the forms the selected Kits ship with @returns {Refusal[]} */
function formRefusals(forms, kitForms) {
  /** @type {Refusal[]} */
  const found = [];
  /** @param {string} declaration @param {string} message */
  const refuse = (declaration, message) => found.push({ declaration, message });
  const codes = new Set();
  for (const form of forms) {
    const code = typeof form?.id === 'string' ? form.id : '';
    const at = `forms[${code}]`;
    if (!code || code.length > CODE_MAX) refuse(`${at} (code)`, `表單識別碼須為 1 到 ${CODE_MAX} 個字元`);
    else if (!SAFE_CODE.test(code) || RESERVED.test(code)) refuse(`${at} (code)`, '表單識別碼不能當檔案名稱（小寫英文字母、數字與連字號，不能是 con、nul 等保留名稱）');
    if (codes.has(code)) refuse(`${at} (duplicate code)`, '表單識別碼重複');
    codes.add(code);
    if (kitForms.has(code)) refuse(`${at} (code of a Kit form)`, `識別碼與所選功能內附的表單「${kitForms.get(code)}」相同，安裝時會互相覆蓋`);
    const fields = Array.isArray(form?.fields) ? form.fields : [];
    const keys = new Set();
    let recordFields = 0;
    let itemFields = 0;
    let recordKeys = 0;
    for (const field of fields) {
      const where = `${at}.fields[${field?.id}]`;
      const key = typeof field?.id === 'string' ? field.id.replaceAll('-', '_') : '';
      if (!FIELD_KEY.test(key)) refuse(`${where} (field key)`, '欄位識別碼轉成的欄位鍵不合規則');
      else if (keys.has(key)) refuse(`${where} (duplicate field key)`, '欄位鍵與同一張表單的另一個欄位相同');
      keys.add(key);
      const type = field?.type;
      if (!TYPES.includes(type)) refuse(`${where} (type)`, `型別 ${String(type)} 系統不支援`);
      const rules = isObject(field?.validation) ? field.validation : {};
      for (const rule of NOT_CARRIED) if (rules[rule] !== undefined) refuse(`${where}.validation.${rule}`, `系統的欄位定義沒有 ${rule} 這種規則`);
      const numeric = type === 'integer' || type === 'decimal';
      for (const rule of ['minimum', 'maximum']) {
        const value = rules[rule];
        if (value === undefined) continue;
        if (!numeric) refuse(`${where}.validation.${rule} (not a number field)`, `${rule} 只能用在數字欄位`);
        else if (typeof value !== 'number' || !Number.isFinite(value)) refuse(`${where}.validation.${rule} (not a number)`, `${rule} 不是數字`);
        else if (type === 'integer' && !Number.isInteger(value)) refuse(`${where}.validation.${rule} (not an integer)`, `整數欄位的 ${rule} 須為整數`);
      }
      if (typeof rules.minimum === 'number' && typeof rules.maximum === 'number' && rules.minimum > rules.maximum) refuse(`${where}.validation (minimum greater than maximum)`, '下限大於上限');
      if (rules.allowedValues !== undefined) {
        const values = rules.allowedValues;
        if (type !== 'text') refuse(`${where}.validation.allowedValues (not a text field)`, '可選的值只能用在文字欄位');
        else if (!Array.isArray(values) || !values.length || values.some(value => typeof value !== 'string' || !value.trim()) || new Set(values).size !== values.length) {
          refuse(`${where}.validation.allowedValues (values)`, '可選的值須為至少一個、不重複、不是空白的文字');
        }
      }
      const layer = field?.layer ?? 'record';
      if (layer !== 'record' && layer !== 'item') refuse(`${where} (layer)`, `層 ${String(layer)} 不是 record 或 item`);
      if (layer === 'item' && field?.isKey === true) refuse(`${where} (key layer)`, '唯一鍵不能在明細層');
      if (layer === 'item') itemFields += 1;
      else recordFields += 1;
      if (field?.isKey === true && layer !== 'item') recordKeys += 1;
    }
    if (!recordFields && !itemFields) refuse(`${at} (no fields)`, '表單沒有欄位');
    else if (itemFields && !recordFields) refuse(`${at} (layers)`, '欄位全部是明細欄位');
    else if (itemFields && !recordKeys) refuse(`${at} (unique key)`, '有明細欄位的表單須至少有一個紀錄層的唯一鍵欄位');
  }
  return found;
}

/** The refusals of the relations (D256): an end that does not exist or is on the detail layer, a link to the same form, two
 * fields of different types, a second relation between one pair of forms, and a loop anywhere in the set.
 * @param {any} doc @returns {Refusal[]} */
export function linkRefusals(doc) {
  /** @type {Refusal[]} */
  const found = [];
  /** @param {string} id @param {string} reason @param {string} message */
  const refuse = (id, reason, message) => found.push({ declaration: `relations[${id}] (${reason})`, message });
  const forms = new Map((Array.isArray(doc?.forms) ? doc.forms : []).map(/** @param {any} form */ form => [form?.id, form]));
  const pairs = new Set();
  /** @type {Map<string, string[]>} */
  const graph = new Map();
  for (const relation of Array.isArray(doc?.relations) ? doc.relations : []) {
    const id = String(relation?.id);
    const ends = [relation?.from, relation?.to].map(end => {
      const form = forms.get(end?.formId);
      return { formId: end?.formId, form, field: (Array.isArray(form?.fields) ? form.fields : []).find(/** @param {any} candidate */ candidate => candidate?.id === end?.fieldId) };
    });
    const missing = ends.filter(end => !end.field);
    for (const end of missing) refuse(id, end.form ? 'missing field' : 'missing form', end.form ? `用到表單 ${end.formId} 沒有的欄位` : `用到流程規格裡沒有的表單 ${end.formId}`);
    if (missing.length) continue;
    const onItems = ends.filter(end => end.field.layer === 'item');
    for (const end of onItems) refuse(id, 'detail layer', `用到表單 ${end.formId} 的明細欄位，關聯只能用紀錄欄位`);
    if (onItems.length) continue;
    const [from, to] = ends;
    if (from.formId === to.formId) { refuse(id, 'same form', '兩端是同一張表單'); continue; }
    if (from.field.type !== to.field.type) refuse(id, 'types differ', '兩個欄位的型別不同，無法比對相等');
    const pair = [from.formId, to.formId].sort().join('|');
    if (pairs.has(pair)) refuse(id, 'second relation of a pair', '這兩張表單之間已有另一條關聯，一對表單只能有一條');
    pairs.add(pair);
    graph.set(from.formId, [...(graph.get(from.formId) ?? []), to.formId]);
  }
  // A loop: a form met again on the way down from itself. Followed from every form, each form is settled once it is clear.
  /** @type {Set<string>} */
  const clear = new Set();
  /** @param {string} id @param {string[]} trail @returns {boolean} */
  const loops = (id, trail) => {
    if (trail.includes(id)) return true;
    if (clear.has(id)) return false;
    if ((graph.get(id) ?? []).some(next => loops(next, [...trail, id]))) return true;
    clear.add(id);
    return false;
  };
  if ([...graph.keys()].sort().some(id => loops(id, []))) found.push({ declaration: 'relations (loop)', message: '關聯形成循環' });
  return found;
}

/**
 * Every declaration of the flow document the delivery refuses. Empty: the delivery can build the package. The document is
 * checked against the flow schema first, as the delivery does when it has forms (or, with the link Kit, relations) to carry; a
 * document that fails the schema is refused as a whole and nothing else is listed.
 * @param {any} doc the flow document @param {{kitForms: Map<string, string>, linkKit: boolean}} context the forms the selected
 *   Kits ship with, and whether station-data-link-kit is among them (without it the relations are not delivered, D256)
 * @returns {Refusal[]} unique by declaration */
export function flowRefusals(doc, { kitForms, linkKit }) {
  const forms = Array.isArray(doc?.forms) ? doc.forms : [];
  const relations = Array.isArray(doc?.relations) ? doc.relations : [];
  if (forms.length || (linkKit && relations.length)) {
    const errors = schemaErrors(doc);
    if (errors) return [{ declaration: 'flow document (schema)', message: `流程規格不符合格式：${errors}` }];
  }
  const all = [...formRefusals(forms, kitForms), ...(linkKit ? linkRefusals(doc) : [])];
  return [...new Map(all.map(entry => [entry.declaration, entry])).values()];
}
