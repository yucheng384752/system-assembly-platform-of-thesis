// 依序執行情境，收集每個情境「正規化後的可觀察結果」。
// 情境之間共用同一個資料庫狀態，所以順序固定、不平行執行。

/**
 * @typedef {object} Scenario
 * @property {string} id            情境編號
 * @property {string[]} steps       對應凍結清單的步驟、權限表或 T 情境編號
 * @property {'main'|'after-restart'} [phase]
 * @property {(driver: object, shared: object) => Promise<unknown>} run
 */

export async function runScenarios(scenarios, driver, { phase = 'main', log = () => {}, shared = {} } = {}) {
  const results = [];
  for (const scenario of scenarios) {
    if ((scenario.phase ?? 'main') !== phase) continue;
    log(`執行 ${scenario.id}`);
    try {
      const observed = await scenario.run(driver, shared);
      results.push({ id: scenario.id, steps: scenario.steps, observed });
    } catch (error) {
      // 嚴禁靜默失敗：情境本身跑不起來時記成 error，比對時不會被當成通過。
      const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      log(`情境 ${scenario.id} 執行錯誤：${message}`);
      results.push({ id: scenario.id, steps: scenario.steps, error: message });
    }
  }
  return results;
}

/**
 * 補跑重啟後階段前核對 --previous：必須是只有主階段的結果。已含重啟後情境的檔案（例如上一次補跑的輸出）
 * 再補跑一次會把同一情境追加第二筆，所以在連線服務之前就拒絕，而不是取代舊的那筆：
 * 重啟後情境要在主階段鎖住後 55 秒內跑，舊檔的鎖住時間早已過期，重跑的結果不能與它拼成一份基準。
 */
export function assertMainPhaseOnly(previous, frozen) {
  if (!previous || !Array.isArray(previous.scenarios)) throw new Error('--previous 的檔案沒有情境清單（scenarios），不是 run.mjs 的結果檔');
  const later = new Set(frozen.filter((scenario) => (scenario.phase ?? 'main') !== 'main').map((scenario) => scenario.id));
  const already = previous.scenarios.filter((item) => later.has(item?.id)).map((item) => item.id);
  if (already.length || previous.meta?.afterRestart) {
    throw new Error(
      `--previous 已含重啟後階段的結果${already.length ? `（${already.join('、')}）` : ''}，再補跑會重複追加同一情境。` +
        '請從主階段重新執行，或改用只有主階段的結果檔。',
    );
  }
}

/**
 * 組出結果檔。partial 只在情境「正好涵蓋凍結清單的每一個情境（含重啟後階段）」時才是 false：
 * 只跑主階段、用了 --only，或補跑時主階段的結果本來就不完整，都是 partial。
 */
export function buildRunOutput({ runMeta, previous, results, frozen, only = false }) {
  const scenarios = previous ? [...previous.scenarios, ...results] : results;
  const ran = new Set(scenarios.map((item) => item.id));
  const partial = Boolean(only) || !frozen.every((scenario) => ran.has(scenario.id));
  return {
    // 重啟後補跑時保留主階段的 meta（階段、時間、是否有第二個位址），只附加補跑那次的時間與備註；
    // 否則結果檔會誤記成「只跑了補跑階段、沒有第二個位址」。
    meta: previous
      ? {
          ...previous.meta,
          partial,
          afterRestart: { startedAt: runMeta.startedAt, finishedAt: runMeta.finishedAt, notes: runMeta.notes },
        }
      : { ...runMeta, partial },
    // 補跑時把主階段的結果帶過來，合成一份完整結果
    scenarios,
  };
}

/** 輪詢直到條件成立；逾時就丟錯，不回傳半成品。 */
export async function pollUntil(read, isDone, { timeoutMs = 60_000, intervalMs = 250, what = '狀態' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last;
  for (;;) {
    last = await read();
    if (isDone(last)) return last;
    if (Date.now() >= deadline) {
      throw new Error(`等待${what}逾時（${timeoutMs} 毫秒），最後一次讀到：${JSON.stringify(last).slice(0, 300)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
