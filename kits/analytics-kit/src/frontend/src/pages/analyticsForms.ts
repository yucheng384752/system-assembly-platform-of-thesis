// The rules of the analytics page that need no screen: how the records of a form are read and which of their values
// are numbers. No JSX and no imports, so they can be tested on their own (kits/analytics-kit/tests).

// A field of the version records are written to, as GET /api/forms returns it under `in_use` (D218).
export interface InUseField { fieldKey?: string; name?: string; label?: string; type?: string; disabled?: boolean }
// A form as the form list returns it, the part this page reads. `published_version` is set when the form has been
// published into a table of its own (D209): its records are then read from /api/form-records, by its id.
export interface FormDef { id: string; code: string; name?: string; published_version?: number | null; in_use?: { fields?: InUseField[] } | null }
export interface RecordRow { id: string; data?: Record<string, unknown>; created_at?: string }
// A record of a published form as /api/form-records returns it: values by field key.
export interface PublishedRecord { id: string; created_at?: string; values?: Record<string, unknown> }

const NUMERIC = new Set(['integer', 'decimal']);

export function isPublished(form: Pick<FormDef, 'published_version'>): boolean {
  return form.published_version != null;
}

// What the record list calls a field: its display name, else its name, else its key.
function heading(field: InUseField): string {
  return field.label || field.name || field.fieldKey || '';
}

function shownFields(form: Pick<FormDef, 'in_use'>): InUseField[] {
  return (form.in_use?.fields ?? []).filter((field) => !field.disabled && field.fieldKey && heading(field));
}

// Field key -> the name its values are shown and summarised under. Two fields may carry the same display name; each
// then gets its field key added, so the values of one are never read as the other's (a text field sharing the name
// of a number field would otherwise be summed as that number).
function names(form: Pick<FormDef, 'in_use'>): [InUseField, string][] {
  const fields = shownFields(form);
  const count = new Map<string, number>();
  for (const field of fields) count.set(heading(field), (count.get(heading(field)) ?? 0) + 1);
  return fields.map((field) => [field, (count.get(heading(field)) ?? 0) > 1 ? `${heading(field)}（${field.fieldKey}）` : heading(field)]);
}

// The records of a published form in the shape the page summarises: values under the names the record list shows,
// not under field keys, and without fields that are switched off.
export function publishedRows(form: Pick<FormDef, 'in_use'>, records: PublishedRecord[]): RecordRow[] {
  const fields = names(form);
  return records.map((record) => ({
    id: record.id,
    created_at: record.created_at,
    data: Object.fromEntries(fields.map(([field, name]) => [name, record.values?.[field.fieldKey as string] ?? null])),
  }));
}

// The fields of a published form that are numbers by definition. Only these are summarised: a lot number made of
// digits is not a quantity.
export function numericHeadings(form: Pick<FormDef, 'in_use'>): string[] {
  return names(form).filter(([field]) => NUMERIC.has(String(field.type ?? '').toLowerCase())).map(([, name]) => name);
}

// A value as a number, or null. An empty value is no number: read as 0 it would pull every average down.
export function numberValue(value: unknown): number | null {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  const text = String(value).replace(/,/g, '').trim();
  if (text === '') return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

export interface FieldSummary { field: string; count: number; sum: number; avg: number; min: number; max: number }

// Count, sum, average, smallest and largest of each numeric field over the records given. `only`: the fields to
// summarise (a published form names them); without it, every field whose values read as numbers, as before.
export function summarise(records: RecordRow[], only?: string[]): FieldSummary[] {
  const fields = new Map<string, number[]>();
  for (const name of only ?? []) fields.set(name, []);
  for (const record of records) {
    for (const [key, value] of Object.entries(record.data || {})) {
      if (only && !fields.has(key)) continue;
      const n = numberValue(value);
      if (n == null) continue;
      fields.set(key, [...(fields.get(key) || []), n]);
    }
  }
  return Array.from(fields.entries()).filter(([, values]) => values.length > 0).map(([field, values]) => {
    const sum = values.reduce((a, b) => a + b, 0);
    return { field, count: values.length, sum, avg: sum / values.length, min: Math.min(...values), max: Math.max(...values) };
  });
}
