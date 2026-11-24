// Page operation tests of a deployed system (D219). See README.md.
// The system under test is one Kit combination running on the test VM, reached through an ssh port forward on 127.0.0.1.
import os from 'node:os';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

const out = process.env.PT_OUT ?? path.join(os.tmpdir(), 'page-tests');

export default defineConfig({
  testDir: './specs',
  // One stack, one database: the tests of a run share it, so they run one after another, in file order.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  outputDir: path.join(out, 'results'),
  reporter: [['list'], ['json', { outputFile: path.join(out, `report-${process.env.PT_CONFIG ?? 'unknown'}.json`) }]],
  use: {
    baseURL: process.env.PT_BASE_URL ?? 'http://127.0.0.1:18090',
    // The installed Chrome; no browser is downloaded.
    channel: 'chrome',
    locale: 'zh-TW',
    // No trace: a trace keeps request bodies, the sign-in request with its password among them (Codex review, 2026-11-24).
    trace: 'off',
    screenshot: 'only-on-failure',
  },
});
