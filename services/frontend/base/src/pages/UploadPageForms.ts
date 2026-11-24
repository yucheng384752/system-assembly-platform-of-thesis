// The forms the upload page offers. No JSX and no imports, so the rule can be tested on its own
// (services/package/tests/upload-page-forms.test.mjs).

// A form as the form list returns it, the part the upload page reads. `in_use` is the version an upload is checked
// against and records are written to; null for a form with drafts only (D218, contract 14).
export interface ListedForm { code: string; name: string; schema_version: number | null; in_use: object | null }

// Only a form an upload can go to: one with a version in use. A form with drafts only has a schema version too, so
// listing by schema version offered it, and the server refused the upload only after a file was chosen and sent.
export function uploadableForms<T extends Pick<ListedForm, 'in_use'>>(forms: T[]): T[] {
  return forms.filter((form) => form.in_use !== null)
}
