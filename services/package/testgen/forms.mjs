// Form and relation cases. Written from the flow document alone: the form definition the system should carry, the link between
// forms it should carry, the behaviours of a form (one spec item each: a rule of a field, the detail layer, the duplicate key)
// and the synthetic CSV files for the HTTP executor. Nothing here reads the assembler or its delivered-forms module.

/** Composer field type to the type of the system's field definition. */
const TYPES = /** @type {Record<string, string>} */ ({ text: 'string', integer: 'integer', decimal: 'decimal', date: 'date', boolean: 'boolean' });

/** A Composer field id as the system's field key: hyphens become underscores. @param {string} id */
export const fieldKey = id => id.replaceAll('-', '_');
/** @param {unknown} value @returns {string | undefined} */
const limitText = value => (typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined);
const isNumeric = (/** @type {string} */ type) => type === 'integer' || type === 'decimal';

/** The failures of the upload route that the registry declares (D262): the status of each case and what the answer reports. They are read
 * from the registry entry of `forms.upload`, written by a person from the decided design; nothing falls back to a built-in status.
 * @param {any[]} registry @returns {Record<'row-invalid' | 'key-taken', {status: number, reports: string[]}>} @throws {Error} when forms.upload or a case is not declared */
export function uploadOutcomes(registry) {
  const capability = registry.flatMap(entry => entry.capabilities ?? []).find(/** @param {{id: string}} candidate */ candidate => candidate.id === 'forms.upload');
  if (!capability) throw new Error('registry 沒有登錄 forms.upload，產生器無法知道上傳失敗時應回的狀態碼');
  const found = Object.fromEntries((capability.outcomes ?? []).map(/** @param {{case: string}} outcome */ outcome => [outcome.case, outcome]));
  for (const name of ['row-invalid', 'key-taken']) if (!found[name]) throw new Error(`registry 的 forms.upload 沒有宣告 outcomes 的 ${name}`);
  return { 'row-invalid': found['row-invalid'], 'key-taken': found['key-taken'] };
}

/** The definition file the system should carry for a form. @param {import('./flow.mjs').FlowForm} form */
export function expectedDefinition(form) {
  /** @type {Record<string, unknown>[]} */
  const recordFields = [];
  /** @type {Record<string, unknown>[]} */
  const itemFields = [];
  /** @type {string[]} */
  const keys = [];
  for (const field of form.fields) {
    /** @type {Record<string, unknown>} */
    const out = { fieldKey: fieldKey(field.id), sourceName: field.sourceName ?? field.name, label: field.name, type: TYPES[field.type], required: field.required };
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

/** The behaviours of a form, each one a spec item that only an HTTP case can cover: one per declared rule of a field, and the
 * detail layer and the duplicate key. The key is `<field>:<rule>` or the form-level name.
 * @param {import('./flow.mjs').FlowForm} form @returns {{key: string, declaration: string}[]} */
export function behaviorsOf(form) {
  /** @type {{key: string, declaration: string}[]} */
  const found = [{ key: 'valid-file', declaration: `forms[${form.id}] a file that satisfies every rule` }];
  for (const field of form.fields) {
    const at = `forms[${form.id}].fields[${field.id}]`;
    const { minimum, maximum, allowedValues } = field.validation;
    if (field.required) found.push({ key: `${field.id}:required`, declaration: `${at}.required` });
    if (['integer', 'decimal', 'date', 'boolean'].includes(field.type)) found.push({ key: `${field.id}:type`, declaration: `${at}.type` });
    if (isNumeric(field.type) && typeof minimum === 'number') found.push({ key: `${field.id}:minimum`, declaration: `${at}.validation.minimum` });
    if (isNumeric(field.type) && typeof maximum === 'number') found.push({ key: `${field.id}:maximum`, declaration: `${at}.validation.maximum` });
    if (field.type === 'text' && Array.isArray(allowedValues) && allowedValues.length) found.push({ key: `${field.id}:allowed`, declaration: `${at}.validation.allowedValues` });
  }
  if (form.fields.some(field => field.layer === 'item')) {
    found.push({ key: 'item-layer-accept', declaration: `forms[${form.id}] detail rows under one key` });
    found.push({ key: 'item-layer-mismatch', declaration: `forms[${form.id}] record fields differ under one key` });
  } else if (form.fields.some(field => field.isKey && field.layer === 'record')) {
    found.push({ key: 'duplicate-key', declaration: `forms[${form.id}] same unique key twice` });
  }
  return found;
}

/** @param {string} value */
const cell = value => (/[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

/** A value that satisfies every rule of the field; `n` makes a different one where the type allows it. @param {import('./flow.mjs').FlowField} field @param {number} [n] */
function validValue(field, n = 0) {
  const { minimum, maximum, allowedValues } = field.validation;
  if (field.type === 'text') return Array.isArray(allowedValues) && allowedValues.length ? allowedValues[n % allowedValues.length] : `value-${n + 1}`;
  if (isNumeric(field.type)) {
    const base = typeof minimum === 'number' ? minimum : typeof maximum === 'number' ? maximum : 1;
    const value = base + n;
    return String(typeof maximum === 'number' && value > maximum ? base : value);
  }
  if (field.type === 'date') return '2026-01-15';
  return 'true';
}

/** @typedef {{kind: 'csv-import', formCode: string, outcome: 'accept' | 'reject', rule: string, csv: string, status?: number, reports?: string[], field?: string, row?: number}} CsvExpect */

/** A text value that is certainly not in the list: the plain stand-in, lengthened until the list does not hold it, so a list that happens
 * to contain the stand-in cannot turn the refusal case into one the system must accept. @param {unknown[]} allowed */
const valueOutside = allowed => {
  let value = 'not-an-allowed-value';
  while (allowed.some(entry => String(entry) === value)) value += '-x';
  return value;
};

/** The synthetic CSV cases of a form that can be delivered (see refusals). A reject case names the status the registry declares for
 * its failure (D262: a repeated key is `key-taken`, every other refusal `row-invalid`), what the answer must report (`reports`: the data
 * row, 1 is the first row after the header, and the field key where the declaration says so). Each case belongs to the behaviour item it covers.
 * @param {import('./flow.mjs').FlowForm} form @param {ReturnType<typeof uploadOutcomes>} outcomes @returns {{id: string, item: string, expect: CsvExpect}[]} */
export function csvCases(form, outcomes) {
  const order = [...form.fields.filter(field => field.layer === 'record'), ...form.fields.filter(field => field.layer === 'item')];
  const header = order.map(field => cell(field.sourceName ?? field.name)).join(',');
  /** Record fields always take the first value so rows under one key agree; only detail fields change with `n`. @param {Record<string, string>} [over] @param {number} [n] */
  const row = (over = {}, n = 0) => order.map(field => cell(Object.hasOwn(over, field.id) ? over[field.id] : validValue(field, field.layer === 'item' ? n : 0))).join(',');
  /** @type {{id: string, item: string, expect: CsvExpect}[]} */
  const out = [];
  /** @param {string} rule @param {{field: string, row: number}} at */
  const failure = (rule, at) => {
    const declared = outcomes[rule === 'duplicate-key' ? 'key-taken' : 'row-invalid'];
    return { status: declared.status, reports: [...declared.reports], ...(declared.reports.includes('row') ? { row: at.row } : {}), ...(declared.reports.includes('field') ? { field: fieldKey(at.field) } : {}) };
  };
  /** @param {string} behavior @param {string} name @param {'accept' | 'reject'} outcome @param {string} rule @param {string[]} rows @param {{field: string, row: number}} [at] */
  const add = (behavior, name, outcome, rule, rows, at) => out.push({
    id: `form-csv:${form.id}:${name}`, item: `form:${form.id}:${behavior}`,
    expect: { kind: 'csv-import', formCode: form.id, outcome, rule, csv: `${[header, ...rows].join('\n')}\n`, ...(at ? failure(rule, at) : {}) },
  });
  add('valid-file', 'valid', 'accept', 'valid', [row()]);
  if (form.fields.some(field => field.layer === 'item')) {
    add('item-layer-accept', 'item-rows', 'accept', 'item-layer', [row({}, 0), row({}, 1)]);
    const loose = form.fields.find(field => field.layer === 'record' && !field.isKey && field.type === 'text' && !field.validation.allowedValues);
    if (loose) add('item-layer-mismatch', 'item-record-mismatch', 'reject', 'item-layer', [row({}, 0), row({ [loose.id]: 'other-record-value' }, 1)], { field: loose.id, row: 2 });
  } else {
    const key = form.fields.find(field => field.isKey && field.layer === 'record');
    if (key) add('duplicate-key', 'duplicate-key', 'reject', 'duplicate-key', [row(), row()], { field: key.id, row: 2 });
  }
  for (const field of order) {
    const { minimum, maximum, allowedValues } = field.validation;
    const reject = (/** @type {string} */ rule, /** @type {string} */ value) => ({ rows: [row({ [field.id]: value })], at: { field: field.id, row: 1 }, rule });
    if (field.required) add(`${field.id}:required`, `${field.id}:required`, 'reject', 'required', [row({ [field.id]: '' })], { field: field.id, row: 1 });
    if (['integer', 'decimal', 'date', 'boolean'].includes(field.type)) {
      const bad = field.type === 'date' ? 'not-a-date' : field.type === 'boolean' ? 'not-a-boolean' : 'abc';
      add(`${field.id}:type`, `${field.id}:type`, 'reject', 'type', [row({ [field.id]: bad })], { field: field.id, row: 1 });
    }
    if (isNumeric(field.type) && typeof minimum === 'number') {
      add(`${field.id}:minimum`, `${field.id}:at-minimum`, 'accept', 'minimum', [row({ [field.id]: String(minimum) })]);
      const below = reject('minimum', String(minimum - 1));
      add(`${field.id}:minimum`, `${field.id}:below-minimum`, 'reject', below.rule, below.rows, below.at);
    }
    if (isNumeric(field.type) && typeof maximum === 'number') {
      add(`${field.id}:maximum`, `${field.id}:at-maximum`, 'accept', 'maximum', [row({ [field.id]: String(maximum) })]);
      const above = reject('maximum', String(maximum + 1));
      add(`${field.id}:maximum`, `${field.id}:above-maximum`, 'reject', above.rule, above.rows, above.at);
    }
    if (field.type === 'text' && Array.isArray(allowedValues) && allowedValues.length) {
      add(`${field.id}:allowed`, `${field.id}:not-allowed`, 'reject', 'allowed-values', [row({ [field.id]: valueOutside(allowedValues) })], { field: field.id, row: 1 });
    }
  }
  return out;
}
