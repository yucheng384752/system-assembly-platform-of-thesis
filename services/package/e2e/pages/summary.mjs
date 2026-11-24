// usage: node summary.mjs <report-<combination>.json>: counts, and for each expected failure the error that really happened.
import { readFileSync } from 'node:fs';
const r = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const out = { passed: 0, expectedFail: 0, skipped: 0, failed: 0 };
const walk = s => { for (const spec of s.specs ?? []) for (const t of spec.tests) { const res = t.results.at(-1); const st = res?.status ?? 'skipped';
  if (st === 'skipped') out.skipped++; else if (t.expectedStatus === 'failed' && st === 'failed') { out.expectedFail++; console.log('XFAIL', spec.title.slice(0, 60), '|', (res.error?.message ?? '').replace(/\u001b\[[0-9;]*m/g, '').split('\n').filter(Boolean).slice(0, 4).join(' / ').slice(0, 260)); }
  else if (t.status === 'expected') out.passed++; else { out.failed++; console.log('FAIL', spec.title); } } for (const c of s.suites ?? []) walk(c); };
for (const s of r.suites) walk(s);
console.log(JSON.stringify(out));
