// The fields of a form as the forms screen and its edit window use them. No JSX and no imports, so that the rules
// below can be tested on their own (kits/generic-forms-kit/tests/form-fields.test.mjs).

export type FieldType = "string" | "integer" | "decimal" | "date" | "datetime" | "boolean";

export interface FieldDef {
  name: string;
  type: FieldType;
  label: string;
  required: boolean;
  is_key: boolean;
  sourceName: string; // CSV column header this field reads from; "" means same as `name`
  // Given by the system when the field is first saved and kept by every later version (D209); absent for a new field.
  fieldKey?: string;
  // What a client may change on a published form (D214, contract 13.2). Limits are decimal text ("0.1"), never numbers,
  // so no digit is lost on the way; "" or absent means no limit. Options only on text, limits only on numbers.
  min?: string;
  max?: string;
  options?: string[];
  disabled?: boolean;
}

// The part of a form these rules read.
export interface FormFields {
  fields: FieldDef[] | null;
  unique_key_fields?: string[] | null;  // the field keys that together identify a record
}

export const EMPTY_FIELDS: FieldDef[] = [];

// Station schemas seeded outside the manager UI (seed_stations / db-bootstrap-plan)
// use a "bootstrap format" — fieldKey/sourceName/role instead of name/label/is_key,
// and capitalized type names (e.g. "Decimal"). The schema editor below assumes every
// field has a non-empty `name` string (used for validation, the input's value, and
// the React key), so an un-normalized bootstrap field crashes the whole tab on render
// (f.name is undefined -> f.name.trim() throws). Normalize once at the intake point
// instead of special-casing every render call site.
//
// sourceName carries the actual CSV column header a field reads from (e.g. "批號" for
// an English field named "lot_no"). It must round-trip through this editor as its own
// value, not get folded into `label` — losing it here silently breaks every future
// upload against that field until someone notices records are landing empty/rejected.
//
// A form that ships with a Kit does not mark its key fields one by one either: the form lists their field keys
// (`keyFields`), so a field without `is_key` is a key when its field key is in that list.
//
// The limits, options and switch of a field must round-trip the same way: a field saved again from this screen without
// them would loosen the published form without anybody having asked for it (D214).
type StoredField = Omit<Partial<FieldDef>, "min" | "max"> & { fieldKey?: string; sourceName?: string; role?: string; min?: string | number | null; max?: string | number | null };

export function normalizeField(f: StoredField, keyFields: string[] = []): FieldDef {
  const name = f.name ?? f.fieldKey ?? "";
  return {
    name,
    type: (String(f.type ?? "string").toLowerCase() as FieldType),
    label: f.label ?? f.sourceName ?? name ?? f.fieldKey ?? "",
    required: f.required ?? false,
    is_key: f.is_key ?? (f.role === "lot" || (f.fieldKey !== undefined && keyFields.includes(f.fieldKey))),
    sourceName: f.sourceName && f.sourceName !== name ? f.sourceName : "",
    ...(f.fieldKey ? { fieldKey: f.fieldKey } : {}),
    ...(f.min != null && f.min !== "" ? { min: String(f.min) } : {}),
    ...(f.max != null && f.max !== "" ? { max: String(f.max) } : {}),
    ...(Array.isArray(f.options) && f.options.length > 0 ? { options: [...f.options] } : {}),
    ...(f.disabled ? { disabled: true } : {}),
  };
}

// The options of a text field as the person types them, one per line or separated by commas or 、. Empty means none.
export function parseOptions(text: string): string[] | undefined {
  const options = text.split(/[\n,，、]/).map(one => one.trim()).filter(one => one !== "");
  return options.length > 0 ? options : undefined;
}

export function optionsText(f: FieldDef): string {
  return (f.options ?? []).join("、");
}

// A field as the save route takes it: limits only on numbers and options only on text, so changing a field's type on
// the screen does not leave a limit behind that the definition would refuse.
export function forSaving(f: FieldDef): FieldDef {
  const numeric = f.type === "integer" || f.type === "decimal";
  const { min, max, options, ...rest } = f;
  return {
    ...rest,
    ...(numeric && min ? { min } : {}),
    ...(numeric && max ? { max } : {}),
    ...(f.type === "string" && options && options.length > 0 ? { options } : {}),
  };
}

// The record fields of a form as the screen uses them: every field has a name, a label and its key mark.
export function fieldsOf(form: FormFields): FieldDef[] {
  return (form.fields ?? EMPTY_FIELDS).map(f => normalizeField(f, form.unique_key_fields ?? []));
}

// What heads a column of records. A field named on this screen keeps the name its author gave it; a field of a form
// that ships with a Kit has no such name (fieldsOf falls back to its key), so it shows its display name instead.
export function columnTitle(f: FieldDef): string {
  return f.fieldKey !== undefined && f.name === f.fieldKey ? (f.label || f.name) : f.name;
}

// The fields the edit window shows for one record, each headed as the table of records heads it: its current name, not
// the label kept from an earlier save. A published form's record carries its values by field key, and only the keys it
// has are shown. Known gap (D214): /api/form-records/{form_id} returns every key of the current definition for every
// record, with null for a field added after the record was written, so a record of an older version is still shown
// the later fields. Showing it the fields of its own version needs the record's schema_version_id and that version's
// definition; this filter cannot do it.
export function editWindowFields(form: FormFields, values: Record<string, unknown> | undefined): FieldDef[] {
  const shown = values ? fieldsOf(form).filter(f => f.fieldKey && f.fieldKey in values) : fieldsOf(form);
  return shown.map(f => ({ ...f, label: columnTitle(f) }));
}
