// Merges the result file of the HTTP executor (run-http.py) into the report. The result is trusted only as far as it can be checked:
// it must name the plan it ran by hash, every case in it must be a case of that plan, and a case the file does not mention was not run.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { sha256 } from './inputs.mjs';

/** One hash for a whole system tree: the sorted relative paths with the hash of each file, so the same files give the same hash wherever the tree lies.
 * @param {string} dir @returns {string} */
export function treeSha256(dir) {
  /** @type {string[]} */
  const lines = [];
  /** @param {string} folder */
  const walk = folder => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) lines.push(`${path.relative(dir, full).split(path.sep).join('/')}\0${sha256(readFileSync(full))}`);
    }
  };
  walk(dir);
  return sha256(lines.sort().join('\n'));
}

/** @typedef {{id: string, item: string, status: 'pass' | 'fail' | 'skipped', detail: string}} HttpCaseResult */

/** @param {any} plan @param {string} planText the plan file exactly as read @param {any} result the parsed result file @param {string} systemSha256 the hash of the system tree the report is for
 * @returns {{failed: HttpCaseResult[], skipped: HttpCaseResult[], notRun: string[], passed: number, verifiedItems: Set<string>, run: {base: string, startedAt: string, finishedAt: string, systemSha256: string, planSha256: string}}}
 * @throws {Error} when the result file is not a result of this plan on this system */
export function mergeHttpResult(plan, planText, result, systemSha256) {
  if (!result || result.format !== 'composer-http-result' || result.version !== 1 || !Array.isArray(result.results)) throw new Error('HTTP 結果檔的格式不對（format composer-http-result、version 1、results 陣列）');
  if (result.planSha256 !== sha256(planText)) throw new Error('HTTP 結果檔不是這份計畫的結果：planSha256 與計畫檔的校驗碼不同');
  for (const key of ['base', 'startedAt', 'finishedAt']) if (typeof result[key] !== 'string' || !result[key]) throw new Error(`HTTP 結果檔缺少 ${key}`);
  if (result.systemSha256 !== systemSha256) throw new Error('HTTP 結果檔不是這個系統的結果：systemSha256 與 --system 的系統樹校驗碼不同');
  /** @type {Map<string, {id: string, item: string}>} */
  const planned = new Map(plan.cases.filter(/** @param {{layer: string}} testCase */ testCase => testCase.layer === 'http').map(/** @param {{id: string, item: string}} testCase */ testCase => [testCase.id, testCase]));
  /** @type {Map<string, HttpCaseResult>} */
  const ran = new Map();
  for (const entry of result.results) {
    const known = planned.get(entry?.id);
    if (!known) throw new Error(`HTTP 結果檔有計畫裡沒有的 HTTP 案例：${String(entry?.id)}`);
    if (ran.has(entry.id)) throw new Error(`HTTP 結果檔重複列出案例 ${entry.id}`);
    if (!['pass', 'fail', 'skipped'].includes(entry.status)) throw new Error(`HTTP 結果檔的案例 ${entry.id} 狀態不認得：${String(entry.status)}`);
    ran.set(entry.id, { id: entry.id, item: known.item, status: entry.status, detail: String(entry.detail ?? '') });
  }
  const entries = [...ran.values()];
  const notRun = [...planned.keys()].filter(id => !ran.has(id));
  // An item is verified when it has HTTP cases and every one of them ran and passed.
  const bad = new Set([...entries.filter(entry => entry.status !== 'pass').map(entry => entry.item), ...notRun.map(id => /** @type {{item: string}} */ (planned.get(id)).item)]);
  const verifiedItems = new Set([...planned.values()].map(testCase => testCase.item).filter(item => !bad.has(item)));
  const run = { base: result.base, startedAt: result.startedAt, finishedAt: result.finishedAt, systemSha256: result.systemSha256, planSha256: result.planSha256 };
  return { run, failed: entries.filter(entry => entry.status === 'fail'), skipped: entries.filter(entry => entry.status === 'skipped'), notRun, passed: entries.filter(entry => entry.status === 'pass').length, verifiedItems };
}
