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
  // The record field keys of each version records were written under, by version id (D214).
  version_fields?: Record<string, string[]> | null;
  // The version records are written to and an upload is checked against; `fields` above is the latest, a draft
  // included, for the editing screen only. null for a form with drafts only (D218, contract 14).
  in_use?: { fields: FieldDef[]; item_fields?: FieldDef[] | null; unique_key_fields?: string[] | null } | null;
}

export const EMPTY_FIELDS: FieldDef[] = [];

// The form as the upload page, the record list and the edit window must see it: the version in use, never a draft
// that is not published yet (a draft turned a number into text, and the upload page said text while the server
// checked the number; thread section 12). A form with drafts only has no fields here, so nothing can be mapped.
export function inUse(form: FormFields): FormFields {
  return { fields: form.in_use?.fields ?? null, unique_key_fields: form.in_use?.unique_key_fields ?? null,
    version_fields: form.version_fields, in_use: form.in_use };
}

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

// What heads a column of records, and names the field in the edit window and in the messages of an upload: its
// display name (label). Since D214 the display name is shown and changed on the editing screen itself, so it is what
// a person reads everywhere; before, it could not be seen or changed there, and a field renamed on the screen was
// headed by its name instead. A field without a display name falls back to its name.
export function columnTitle(f: FieldDef): string {
  return f.label || f.name;
}

// A field after its name is changed on the editing screen. A field already saved whose display name is the same as
// its name keeps the two the same; a display name the author set apart is kept. A new field's display name stays as
// the person left it, empty until they fill it in (the box shows the name as a hint, and saving fills an empty one
// with the name): copying the name into it while they type would leave text they cannot see is there.
export function renamed(f: FieldDef, name: string): FieldDef {
  return { ...f, name, ...(f.fieldKey !== undefined && f.label !== "" && f.label === f.name ? { label: name } : {}) };
}

// The fields the edit window shows for one record, each headed as the table of records heads it: its current name, not
// the label kept from an earlier save. An older record keeps the definition it was written with (D214): a record of a
// published form names its version, and only the fields of that version are shown, so a field added later is not
// offered to fill in. The records route returns every key of the current definition for every record (null where the
// record never had the field), so the keys of the values cannot tell this; the version can. A field switched off is
// not shown either: it cannot be changed (contract 13.3). Without a known version (a form not yet published, or a form
// list from before D214), the keys of the values decide, as before.
export function editWindowFields(form: FormFields, values: Record<string, unknown> | undefined, versionId?: string | null): FieldDef[] {
  const keys = versionId ? form.version_fields?.[versionId] : undefined;
  const shown = fieldsOf(form).filter(f => !f.disabled).filter(f =>
    keys ? f.fieldKey !== undefined && keys.includes(f.fieldKey) : values ? f.fieldKey !== undefined && f.fieldKey in values : true);
  return shown.map(f => ({ ...f, label: columnTitle(f) }));
}

// The forms the list shows for what the person typed in its search box (D214, thread section 9): a form whose name or
// code contains it, ignoring case and the spaces around it; everything when nothing is typed. Order is kept.
export function matchingForms<T extends { code: string; name: string }>(forms: T[], query: string): T[] {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return forms;
  return forms.filter(form => form.name.toLowerCase().includes(wanted) || form.code.toLowerCase().includes(wanted));
}

// How the list of a published form's records is sorted: newest first, and records written together (one upload is one
// transaction, so they share created_at) by their key fields (D214, thread section 9). The server adds the record id
// last, so the order is the same every time and paging never shows a record twice or skips one, keys or not.
export function recordsSort(form: FormFields): string {
  const keys = form.unique_key_fields && form.unique_key_fields.length > 0
    ? form.unique_key_fields
    : fieldsOf(form).filter(f => f.is_key && f.fieldKey).map(f => f.fieldKey as string);
  return ["-created_at", ...keys].join(",");
}

// The fields whose columns an upload reads, as the upload page lists them: a field switched off is not read (contract
// 13.2, 13.3), so it is not listed; a column of it in a file is kept only, and the upload result says so.
export function readColumns(fields: FieldDef[]): FieldDef[] {
  return fields.filter(f => !f.disabled);
}
