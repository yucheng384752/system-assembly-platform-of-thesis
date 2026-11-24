// What the tests know about the stack they run against: which Kit combination it is, which pages that combination
// must show, and the synthetic accounts made for this run. Nothing here is a secret: passwords are read at run time
// from a file outside the repository (PT_ACCOUNTS) and are never printed.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect } from '@playwright/test';

const here = path.dirname(fileURLToPath(import.meta.url));
const { configs } = JSON.parse(readFileSync(path.join(here, '../configs.json'), 'utf8'));

export const configName = process.env.PT_CONFIG ?? '';
const config = configs[configName];
if (!config) throw new Error(`PT_CONFIG must name a combination of configs.json (got "${configName}"): ${Object.keys(configs).join(', ')}`);
export const enabledKits = /** @type {string[]} */ (config.enabledKits);

/** Tab labels as the zh-TW locale of the base frontend shows them. */
export const TAB_LABELS = {
  upload: '檔案上傳', query: '資料查詢', analysis: '資料分析', forms: '通用表格', dataflows: '資料流管理',
  editReasons: '編輯原因管理', logs: '日誌', analyticalFour: '製造數據分析',
};

/** Page ids this combination must show. Stated in configs.json by hand: taking them from the assembler's own table
 *  would let a page dropped there disappear from the expectation too (Codex review, 2026-11-24). */
export const pageIds = /** @type {(keyof typeof TAB_LABELS)[]} */ (config.pages);
export const hasPage = (/** @type {keyof typeof TAB_LABELS} */ id) => pageIds.includes(id);

/** @returns {Record<string, { password: string }>} */
function accounts() {
  const file = process.env.PT_ACCOUNTS;
  if (!file) throw new Error('PT_ACCOUNTS must point to the accounts file fetched from the stack (run.sh does this)');
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** A value no other run used: form codes and lot numbers are registered once per deployment. */
// run.sh sets PT_RUN once for the whole run, so a restarted worker keeps the same codes.
export const runId = (process.env.PT_RUN ?? Date.now().toString(36)).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(-6);

/** Signs in through the sign-in page, as a user does. */
export async function signIn(/** @type {import('@playwright/test').Page} */ page, /** @type {string} */ username) {
  const account = accounts()[username];
  if (!account) throw new Error(`no account "${username}" in PT_ACCOUNTS`);
  await page.goto('/');
  await page.getByLabel('帳號').fill(username);
  await page.getByLabel('密碼').fill(account.password);
  await page.getByRole('button', { name: '登入' }).click();
  await expect(page.getByRole('button', { name: '登出' })).toBeVisible();
}

/** Opens a main page by its tab. */
export async function openTab(/** @type {import('@playwright/test').Page} */ page, /** @type {keyof typeof TAB_LABELS} */ id) {
  await page.locator('.app-main-tabs').getByRole('button', { name: TAB_LABELS[id], exact: true }).click();
}

/** A CSV file for an upload control, made in memory: nothing is written to disk. */
export const csvFile = (/** @type {string} */ name, /** @type {string} */ text) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text, 'utf8') });
