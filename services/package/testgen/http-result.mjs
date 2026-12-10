// Merges the result file of the HTTP executor (run-http.py) into the report. The result is trusted only as far as it can be checked:
// it must name the plan it ran by hash, every case in it must be a case of that plan, and a case the file does not mention was not run.
import { sha256 } from './inputs.mjs';

/** @typedef {{id: string, item: string, status: 'pass' | 'fail' | 'skipped', detail: string}} HttpCaseResult */

/** @param {any} plan @param {string} planText the plan file exactly as read @param {any} result the parsed result file
 * @returns {{failed: HttpCaseResult[], skipped: HttpCaseResult[], notRun: string[], passed: number, verifiedItems: Set<string>}}
 * @throws {Error} when the result file is not a result of this plan */
export function mergeHttpResult(plan, planText, result) {
  if (!result || result.format !== 'composer-http-result' || result.version !== 1 || !Array.isArray(result.results)) throw new Error('HTTP 結果檔的格式不對（format composer-http-result、version 1、results 陣列）');
  if (result.planSha256 !== sha256(planText)) throw new Error('HTTP 結果檔不是這份計畫的結果：planSha256 與計畫檔的校驗碼不同');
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
  return { failed: entries.filter(entry => entry.status === 'fail'), skipped: entries.filter(entry => entry.status === 'skipped'), notRun, passed: entries.filter(entry => entry.status === 'pass').length, verifiedItems };
}
