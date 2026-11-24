// The rules of the upload page that need no screen. No JSX and no imports, so they can be tested on their own
// (services/package/tests/upload-page-forms.test.mjs).

// A form as the form list returns it, the part the upload page reads. `in_use` is the version an upload is checked
// against and records are written to; null for a form with drafts only (D218, contract 14). `published_version` is
// set when the form has been published into a table of its own (D209).
export interface ListedForm { code: string; name: string; schema_version: number | null; published_version?: number | null; in_use: object | null }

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
