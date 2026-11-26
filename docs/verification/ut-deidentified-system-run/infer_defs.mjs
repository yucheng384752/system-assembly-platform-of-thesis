// Writes the form definitions the Composer infers today (D227) from the same three sample files the walkthrough
// used, in the shape load_forms.py reads. The key fields are copied from the walkthrough's flow document: they are
// the person's choice, not something inferred.
// usage: node infer_defs.mjs <repo root> <walkthrough workflow.aov.json> <de-identified folder> <out.json>
// Names and counts only are written; no data value leaves the sample files.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [repo, workflowFile, data, out] = process.argv.slice(2).map(p => path.resolve(p));
const { inferSample, sampleNotes } = await import(pathToFileURL(path.join(repo, 'apps/composer-gui/src/localData.ts')).href);
const workflow = JSON.parse(readFileSync(workflowFile, 'utf8'));
const samples = { 'form-1': 'P1', 'form-3': 'P2', 'form-7': 'P3' };
const forms = [];
for (const [id, folder] of Object.entries(samples)) {
  const before = workflow.forms.find(form => form.id === id);
  const file = readdirSync(path.join(data, folder)).filter(name => name.endsWith('.csv')).sort()[0];
  const text = readFileSync(path.join(data, folder, file), 'utf8').replace(/^﻿/, '');
  const { fields, report } = inferSample(text, ',');
  if (fields.length !== before.fields.length || fields.some((field, i) => field.name !== before.fields[i].name)) throw new Error(`${id}: the fields differ from the walkthrough's`);
  const keyed = fields.map((field, i) => ({ ...field, isKey: before.fields[i].isKey }));
  const keys = keyed.filter(field => field.isKey);
  // The column titles as the file writes them, for the fields the report says were written with spaces around them.
  // Read from the title row here, because the report keeps only which fields, not how they were written. The row
  // is split at commas without the quoting rules of the Composer's own reader: a quoted title is not found and the
  // script stops below instead of writing a wrong one.
  const titles = text.split(/\r?\n/, 1)[0].split(',');
  const writtenAs = Object.fromEntries(report.paddedTitles.map(fieldId => {
    const field = keyed.find(f => f.id === fieldId);
    const title = titles.find(t => t !== field.name && t.trim() === field.name);
    if (title === undefined) throw new Error(`${id}: the title of a field the report names was not found in the title row (quoted titles are not handled)`);
    return [field.name, title];
  }));
  forms.push({
    id, name: before.name, sample: file, fields: keyed,
    changedFromWalkthrough: {
      type: keyed.filter((f, i) => f.type !== before.fields[i].type).length,
      required: keyed.filter((f, i) => f.required !== before.fields[i].required).length,
    },
    reminders: {
      rows: report.rows, notesBesidesKeys: sampleNotes(report, keyed).length, writtenAs,
      empty: report.empty.length,
      // The screen shows this one only when every chosen key field repeats in the sample.
      keysRepeat: keys.length > 0 && keys.every(field => report.repeated.includes(field.id)),
    },
  });
  console.log(id, file, 'fields', keyed.length, 'required', keyed.filter(f => f.required).length, 'changed', JSON.stringify(forms.at(-1).changedFromWalkthrough), 'reminders', JSON.stringify({ ...forms.at(-1).reminders, writtenAs: Object.keys(writtenAs).length }));
}
mkdirSync(path.dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify({ forms }, null, 2) + '\n');
