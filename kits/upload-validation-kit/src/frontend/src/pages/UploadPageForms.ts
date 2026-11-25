// The rules of the upload page that need no screen. No JSX and no imports, so they can be tested on their own
// (services/package/tests/upload-page-forms.test.mjs).

// A form as the form list returns it, the part the upload page reads. `in_use` is the version an upload is checked
// against and records are written to; null for a form with drafts only (D218, contract 14). `published_version` is
// set when the form has been published into a table of its own (D209).
export interface ListedForm { code: string; name: string; schema_version: number | null; published_version?: number | null; in_use: FormColumns | null }

export interface RowError { row: number; errors: string[] }

// Only a form an upload can go to: one with a version in use. A form with drafts only has a schema version too, so
// listing by schema version offered it, and the server refused the upload only after a file was chosen and sent.
export function uploadableForms<T extends Pick<ListedForm, 'in_use'>>(forms: T[]): T[] {
  return forms.filter((form) => form.in_use !== null)
}

// A published form takes a file whole or not at all, through the common data entry; a form still on the older records
// is imported row by row. The page must send each to its own route: the row-by-row routes refuse a published form.
export function writesWhole(form: Pick<ListedForm, 'published_version'>): boolean {
  return form.published_version != null
}

// The rows a published form refused a file for, from the body of a 409 or 422. Null when the body is anything else
// (a plain reason, such as a missing required column), which the page then shows as it shows any refusal.
export function refusedRows(body: unknown): { message: string; errors: RowError[] } | null {
  const detail = (body as { detail?: unknown } | null)?.detail
  if (!detail || typeof detail !== 'object') return null
  const { message, errors } = detail as { message?: unknown; errors?: unknown }
  if (!Array.isArray(errors)) return null
  const rows = errors.filter((e): e is RowError => typeof e?.row === 'number' && Array.isArray(e?.errors))
  if (rows.length !== errors.length) return null
  return { message: typeof message === 'string' ? message : '', errors: rows }
}

// D226: which form a file is for, told from its column names, so the person does not have to find the form in a list.

// A field of the version in use, the part that says which column of a file it reads.
export interface FormField { name?: string; sourceName?: string | null; required?: boolean; is_key?: boolean; disabled?: boolean }
export interface FormColumns { fields?: FormField[] | null; item_fields?: FormField[] | null }

// The column names of a CSV text: its first record. Quoted names may hold commas, line breaks and doubled quotes.
// Names are kept as written (the server compares them exactly); empty ones are left out.
export function csvHeader(text: string): string[] {
  const names: string[] = []
  let cell = ''
  let quoted = false
  const source = text.replace(/^﻿/, '')
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]
    if (quoted) {
      if (ch !== '"') cell += ch
      else if (source[i + 1] === '"') { cell += '"'; i += 1 }
      else quoted = false
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === ',') { names.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') break
    else cell += ch
  }
  names.push(cell)
  return names.filter((name) => name !== '')
}

// The columns a form reads from a file and the ones a file must have, as the server reads them: a field switched off
// is not read, and a field without a column name of its own reads the column named like the field. A key field counts
// as one the file must have: a row without its key cannot become a record.
function columnsOf(form: FormColumns | null): { all: string[]; required: string[] } {
  const fields = [...(form?.fields ?? []), ...(form?.item_fields ?? [])].filter((field) => !field.disabled)
  const column = (field: FormField) => field.sourceName || field.name || ''
  return {
    all: [...new Set(fields.map(column).filter(Boolean))],
    required: [...new Set(fields.filter((field) => field.required || field.is_key).map(column).filter(Boolean))],
  }
}

// The forms a file could be for, the likeliest first, and the one to choose when there is no doubt.
// A form fits when the file has every column the form requires and at least one column the form reads. Among those,
// the form that reads more of the file's columns comes first, then the one with fewer columns the file lacks.
// `best` is set only when one form is ahead of all the others: when two fit equally the page asks, it does not guess.
// This only chooses the entry in the list; whether the file can be written is still the server's answer.
export function detectForm<T extends { in_use: FormColumns | null }>(header: string[], forms: T[]): { best: T | null; fits: T[] } {
  const present = new Set(header)
  const scored = forms.map((form) => {
    const { all, required } = columnsOf(form.in_use)
    const read = all.filter((name) => present.has(name)).length
    return { form, read, absent: all.length - read, fits: read > 0 && required.every((name) => present.has(name)) }
  }).filter((entry) => entry.fits).sort((a, b) => b.read - a.read || a.absent - b.absent)
  const tied = scored.filter((entry) => entry.read === scored[0].read && entry.absent === scored[0].absent)  // empty when nothing fits
  return { best: tied.length === 1 ? tied[0].form : null, fits: scored.map((entry) => entry.form) }
}
