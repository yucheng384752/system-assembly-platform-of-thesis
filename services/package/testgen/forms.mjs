// Form and relation cases (stage 2). Written from the flow document alone: the form definition the system should carry,
// the link between forms it should carry, and synthetic CSV files (one valid, one violating each rule, boundary values,
// detail rows) for the HTTP executor. Nothing here reads the assembler or its delivered-forms module.

/** Composer field type to the type of the system's field definition. */
const TYPES = /** @type {Record<string, string>} */ ({ text: 'string', integer: 'integer', decimal: 'decimal', date: 'date', boolean: 'boolean' });
/** Rules a Composer field may carry that the system's field definition has no place for. */
const NOT_CARRIED = /** @type {const} */ (['maxLength', 'minimumDate', 'maximumDate']);

/** A Composer field id as the system's field key: hyphens become underscores. @param {string} id */
export const fieldKey = id => id.replaceAll('-', '_');
/** @param {unknown} value @returns {string | undefined} */
const limitText = value => (typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined);
const isNumeric = (/** @type {string} */ type) => type === 'integer' || type === 'decimal';

/** The definition file the system should carry for a form. @param {import('./flow.mjs').FlowForm} form */
export function expectedDefinition(form) {
  /** @type {Record<string, unknown>[]} */
  const recordFields = [];
  /** @type {Record<string, unknown>[]} */
  const itemFields = [];
  /** @type {string[]} */
  const keys = [];
  for (const field of form.fields) {
    const type = TYPES[field.type];
    /** @type {Record<string, unknown>} */
    const out = { fieldKey: fieldKey(field.id), sourceName: field.sourceName ?? field.name, label: field.name, type, required: field.required };
    const { minimum, maximum, allowedValues } = field.validation;
    if (isNumeric(field.type)) {
      if (limitText(minimum) !== undefined) out.min = limitText(minimum);
      if (limitText(maximum) !== undefined) out.max = limitText(maximum);
    }
    if (field.type === 'text' && Array.isArray(allowedValues)) out.options = allowedValues;
    if (field.layer === 'item') itemFields.push(out);
    else {
      recordFields.push(out);
      if (field.isKey) keys.push(fieldKey(field.id));
    }
  }
  return { code: form.id, name: form.name, recordFields, itemFields: itemFields.length ? itemFields : null, uniqueKeyFields: keys };
}

/** Rules the flow sets that the system cannot hold: declared in the flow, no behaviour to test.
 * @param {import('./flow.mjs').FlowForm} form @returns {string[]} the declarations */
export function notCarriedRules(form) {
  return form.fields.flatMap(field => NOT_CARRIED.filter(rule => field.validation[rule] !== undefined).map(rule => `forms[${form.id}].fields[${field.id}].validation.${rule}`));
}

/** The link the system should carry for a relation, or null when an end is missing or on the detail layer.
 * @param {import('./flow.mjs').Flow} flow @param {{id: string, from: any, to: any}} relation */
export function expectedLink(flow, relation) {
  const ends = [relation.from, relation.to].map(end => {
    const form = flow.forms.find(candidate => candidate.id === end?.formId);
    return { form, field: form?.fields.find(candidate => candidate.id === end?.fieldId) };
  });
  if (ends.some(end => !end.field || end.field.layer === 'item')) return null;
  const [from, to] = ends;
  return { relationId: relation.id, fromCode: /** @type {any} */ (from.form).id, toCode: /** @type {any} */ (to.form).id, rules: [{ from: fieldKey(/** @type {any} */ (from.field).id), to: fieldKey(/** @type {any} */ (to.field).id) }], sortOrder: 0 };
}

/** @param {string} value */
const cell = value => (/[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

/** A value that satisfies every rule of the field, optionally the nth distinct one. @param {import('./flow.mjs').FlowField} field @param {number} [n] */
function validValue(field, n = 0) {
  const { minimum, maximum, allowedValues } = field.validation;
  if (field.type === 'text') return Array.isArray(allowedValues) && allowedValues.length ? allowedValues[n % allowedValues.length] : `value-${n + 1}`;
  if (isNumeric(field.type)) {
    const base = typeof minimum === 'number' ? minimum : typeof maximum === 'number' ? maximum : 1;
    return String(field.type === 'integer' ? Math.ceil(base) : base);
  }
  if (field.type === 'date') return '2026-01-15';
  return 'true';
}

/** The synthetic CSV cases of one form: the file text and whether the import should accept or reject it.
 * @param {import('./flow.mjs').FlowForm} form @returns {{id: string, expect: {kind: 'csv-import', formCode: string, outcome: 'accept' | 'reject', rule: string, csv: string}}[]} */
export function csvCases(form) {
  const fields = form.fields;
  if (!fields.length || fields.some(field => typeof field.validation.minimum === 'number' && typeof field.validation.maximum === 'number' && field.validation.minimum > field.validation.maximum)) return [];
  const order = [...fields.filter(field => field.layer === 'record'), ...fields.filter(field => field.layer === 'item')];
  const header = order.map(field => cell(field.sourceName ?? field.name)).join(',');
  /** @param {Record<string, string>} [over] @param {number} [n] */
  const row = (over = {}, n = 0) => order.map(field => cell(field.id in over ? over[field.id] : validValue(field, n))).join(',');
  /** @type {{id: string, expect: any}[]} */
  const out = [];
  /** @param {string} id @param {'accept' | 'reject'} outcome @param {string} rule @param {string[]} rows */
  const add = (id, outcome, rule, rows) => out.push({ id: `form-csv:${form.id}:${id}`, expect: { kind: 'csv-import', formCode: form.id, outcome, rule, csv: `${[header, ...rows].join('\n')}\n` } });

  add('valid', 'accept', 'valid', [row()]);
  const hasItems = fields.some(field => field.layer === 'item');
  if (hasItems) {
    add('item-rows', 'accept', 'item-layer', [row({}, 0), row({}, 0)]);
    const loose = fields.find(field => field.layer === 'record' && !field.isKey && field.type === 'text' && !field.validation.allowedValues);
    if (loose) add('item-record-mismatch', 'reject', 'item-layer', [row({}, 0), row({ [loose.id]: 'other-record-value' }, 0)]);
  }
  for (const field of order) {
    const { minimum, maximum, allowedValues } = field.validation;
    if (field.required) add(`${field.id}:required`, 'reject', 'required', [row({ [field.id]: '' })]);
    if (field.type === 'integer' || field.type === 'decimal' || field.type === 'date') add(`${field.id}:type`, 'reject', 'type', [row({ [field.id]: field.type === 'date' ? 'not-a-date' : 'abc' })]);
    if (isNumeric(field.type) && typeof minimum === 'number') {
      add(`${field.id}:at-minimum`, 'accept', 'minimum', [row({ [field.id]: String(minimum) })]);
      add(`${field.id}:below-minimum`, 'reject', 'minimum', [row({ [field.id]: String(minimum - 1) })]);
    }
    if (isNumeric(field.type) && typeof maximum === 'number') {
      add(`${field.id}:at-maximum`, 'accept', 'maximum', [row({ [field.id]: String(maximum) })]);
      add(`${field.id}:above-maximum`, 'reject', 'maximum', [row({ [field.id]: String(maximum + 1) })]);
    }
    if (field.type === 'text' && Array.isArray(allowedValues) && allowedValues.length) add(`${field.id}:not-allowed`, 'reject', 'allowed-values', [row({ [field.id]: 'not-an-allowed-value' })]);
  }
  return out;
}
