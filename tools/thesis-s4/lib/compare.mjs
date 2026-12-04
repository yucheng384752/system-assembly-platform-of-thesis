// 比對兩份執行結果（來源系統的基準與產出系統）。
//
// 規則（docs/handoff-product-and-thesis.md 第 4.2 節 S4）：
// - 兩邊都只比「正規化後的可觀察結果」，不比時間戳記、內部識別碼、文字措辭。
// - 預期會不同的地方必須在比對「之前」列入排除清單並寫理由；排除清單隨報告輸出。
// - 失敗的項目照實列出，不得調整成通過。
// - 「全部相同」只在兩份結果都正好涵蓋凍結情境清單（含重啟後階段）時才成立；缺跑、重複或空結果一律拒絕。
// - 「相同」只指觀察結果原樣相同。靠排除清單才沒有剩餘差異的情境另外計數，不併入相同：
//   「事先定義的差異」（兩邊的值都事先寫明）與「未驗證」（比對對象的值事先無法得知）。
//   後兩種是兩個系統行為不同的地方，結論只能說「沒有未說明的差異」，不能說行為相同。
import { SCENARIOS } from './scenarios.mjs';

/**
 * 排除清單的一筆：
 * { scenario: '情境編號', path: '以 . 分隔的欄位路徑，* 代表任一層', reason: '理由',
 *   baseline: 基準預期的值, candidate: 比對對象預期的值 }
 *
 * 一筆只排除「基準是這個值、比對對象是那個值」的差異。路徑對得上但值不是事先寫下的那兩個，就不排除，
 * 照常列為不同：排除的是事先講好的那一種差異，不是那個欄位上的任何差異。
 * 比對對象的值事先無法得知時（來源的機制在產出系統刻意不重做），以 anyCandidate: true 取代 candidate，
 * 並在理由中說明；基準的值仍須寫明。「不知道會回什麼」只指「不知道是哪一個回應碼」，所以這種條目只接受
 * 100 到 499 的整數回應碼：伺服器錯誤（500 以上）、缺欄位、字串、物件、null、0 都不是回應碼，照常列為不同，
 * 否則比對對象的任何失敗都會被這一筆吞掉。基準是拒絕（4xx）時，比對對象也必須是拒絕：
 * 來源拒絕的操作在比對對象成功，是權限放行，不是事先無法得知的差異。
 * 用到這種條目的情境判為「未驗證」，不算相同。
 */

const isStatus = (value, from, to) => Number.isInteger(value) && value >= from && value < to;

/** anyCandidate 的條目可以蓋住的比對對象值：一個不是伺服器錯誤的回應碼，而且不把基準的拒絕變成成功。 */
function unknownStatusAllowed(baselineValue, candidateValue) {
  if (!isStatus(candidateValue, 100, 500)) return false;
  return !(isStatus(baselineValue, 400, 500) && !isStatus(candidateValue, 400, 500));
}

function pathMatches(pattern, path) {
  // 根路徑（observed 本身不是物件時）不被任何條目蓋住：'*' 是「某一層的任一個鍵」，不是「整個結果」。
  if (path === '') return false;
  const want = pattern.split('.');
  const have = path.split('.');
  if (want.length !== have.length) return false;
  return want.every((segment, index) => segment === '*' || segment === have[index]);
}

/** 路徑對得上這個欄位的條目（不看值）。用來檢查清單本身有沒有對不到任何欄位的條目。 */
export function rulesFor(exclusions, scenarioId, path) {
  return exclusions.filter(
    (rule) => (rule.scenario === '*' || rule.scenario === scenarioId) && pathMatches(rule.path, path),
  );
}

/** 排除這一筆差異的條目：路徑對得上，而且兩邊的值正是條目事先寫下的。沒有就回傳 undefined。 */
export function isExcluded(exclusions, scenarioId, path, baselineValue, candidateValue) {
  return rulesFor(exclusions, scenarioId, path).find(
    (rule) =>
      JSON.stringify(rule.baseline) === JSON.stringify(baselineValue) &&
      (rule.anyCandidate === true
        ? unknownStatusAllowed(baselineValue, candidateValue)
        : JSON.stringify(rule.candidate) === JSON.stringify(candidateValue)),
  );
}

function assertRule(rule) {
  const has = (name) => Object.prototype.hasOwnProperty.call(rule, name) && rule[name] !== undefined;
  if (!rule.scenario || !rule.path || !rule.reason || !String(rule.reason).trim()) {
    throw new Error(`排除清單的每一筆都要有 scenario、path 與 reason：${JSON.stringify(rule)}`);
  }
  if (!has('baseline')) throw new Error(`排除清單的每一筆都要寫明基準預期的值（baseline）：${JSON.stringify(rule)}`);
  if (has('candidate') === (rule.anyCandidate === true)) {
    throw new Error(`排除清單的每一筆都要寫明比對對象預期的值（candidate），或以 anyCandidate: true 表示無法事先得知，兩者擇一：${JSON.stringify(rule)}`);
  }
  if (has('anyCandidate') && rule.anyCandidate !== true) throw new Error(`anyCandidate 只能是 true：${JSON.stringify(rule)}`);
}

function describe(value) {
  return value === undefined ? '（沒有這個欄位）' : JSON.stringify(value);
}

function walk(baseline, candidate, path, out) {
  const bothObjects =
    baseline !== null &&
    candidate !== null &&
    typeof baseline === 'object' &&
    typeof candidate === 'object' &&
    Array.isArray(baseline) === Array.isArray(candidate);

  if (!bothObjects) {
    if (JSON.stringify(baseline) !== JSON.stringify(candidate)) {
      out.push({ path, baseline: describe(baseline), candidate: describe(candidate), values: [baseline, candidate] });
    }
    return;
  }

  const keys = Array.isArray(baseline)
    ? Array.from({ length: Math.max(baseline.length, candidate.length) }, (_, index) => String(index))
    : [...new Set([...Object.keys(baseline), ...Object.keys(candidate)])].sort();

  for (const key of keys) {
    walk(baseline[key], candidate[key], path ? `${path}.${key}` : key, out);
  }
}

/**
 * @param {{ scenarios: Array<{ id: string, steps: string[], observed: unknown, error?: string }> }} baseline
 * @param {{ scenarios: Array<{ id: string, steps: string[], observed: unknown, error?: string }> }} candidate
 * @param {Array<{ scenario: string, path: string, reason: string, baseline: unknown, candidate?: unknown, anyCandidate?: true }>} exclusions
 */
/** S4 的前提是「同一批輸入」：兩份結果記錄的輸入檔清單（含 SHA-256）必須完全相同。 */
export function assertSameInputs(baseline, candidate) {
  const a = baseline.meta?.inputs;
  const b = candidate.meta?.inputs;
  if (!a || !b) throw new Error('其中一份結果沒有記錄輸入檔清單（meta.inputs），無法確認兩邊用的是同一批輸入');
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error('兩份結果的輸入檔清單不同（meta.inputs 的檔名或 SHA-256 不一致），不是同一批輸入，拒絕比對');
  }
}

/**
 * 正式比對前核對一份結果是否完整：情境必須正好是凍結清單（含重啟後階段），編號不重複、對應步驟一致，
 * 每一筆只有 observed 或 error 其中之一。否則「全部相同」可能只是兩邊漏跑了同一批情境。
 */
export function assertCompleteRun(run, label, frozen = SCENARIOS) {
  if (!run || !Array.isArray(run.scenarios)) throw new Error(`${label}沒有情境清單（scenarios），拒絕比對`);
  const expected = new Map(frozen.map((scenario) => [scenario.id, scenario]));
  const seen = new Set();
  const problems = [];
  for (const item of run.scenarios) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || item.id === '') {
      problems.push(`有一筆沒有情境編號：${JSON.stringify(item)?.slice(0, 200)}`);
      continue;
    }
    if (seen.has(item.id)) problems.push(`情境 ${item.id} 重複出現`);
    seen.add(item.id);
    const spec = expected.get(item.id);
    if (!spec) problems.push(`情境 ${item.id} 不在凍結清單內`);
    else if (JSON.stringify(item.steps) !== JSON.stringify(spec.steps)) problems.push(`情境 ${item.id} 的對應步驟與凍結清單不同`);
    const hasObserved = Object.prototype.hasOwnProperty.call(item, 'observed') && item.observed !== undefined;
    const hasError = typeof item.error === 'string' && item.error.trim() !== '';
    if (hasObserved === hasError) problems.push(`情境 ${item.id} 必須只有 observed 或 error 其中之一`);
  }
  for (const spec of frozen) {
    if (!seen.has(spec.id)) problems.push(`缺少情境 ${spec.id}（${spec.phase ?? 'main'} 階段）`);
  }
  if (problems.length > 0) throw new Error(`${label}不是完整的結果，拒絕比對：\n- ${problems.join('\n- ')}`);
}

function assertUniqueIds(run, label) {
  const seen = new Set();
  for (const scenario of run.scenarios) {
    if (seen.has(scenario.id)) throw new Error(`${label}的情境 ${scenario.id} 重複出現，無法確定要比哪一筆`);
    seen.add(scenario.id);
  }
}

/** 研究結論的「全部相同」：至少比了一個情境，而且每一個的觀察結果都原樣相同（沒有靠任何排除條目）。 */
export function allSame(report) {
  return report.summary.total > 0 && report.summary.same === report.summary.total;
}

/**
 * 「沒有未說明的差異」：每個情境不是原樣相同，就是差異全部落在排除清單內。
 * 這比「全部相同」弱：事先定義的差異與未驗證的情境仍是兩個系統不同的地方，要與相同分開報告。
 */
export function noUnexplained(report) {
  const { total, same, declared, unverified } = report.summary;
  return total > 0 && same + declared + unverified === total;
}

export function compareRuns(baseline, candidate, exclusions = []) {
  for (const rule of exclusions) assertRule(rule);
  assertUniqueIds(baseline, '基準');
  assertUniqueIds(candidate, '比對對象');

  const candidateById = new Map(candidate.scenarios.map((scenario) => [scenario.id, scenario]));
  const baselineIds = new Set(baseline.scenarios.map((scenario) => scenario.id));
  const results = [];

  for (const base of baseline.scenarios) {
    const other = candidateById.get(base.id);
    if (!other) {
      results.push({ id: base.id, steps: base.steps, verdict: 'missing', differences: [], excluded: [] });
      continue;
    }
    // 基準本身沒跑成功時不能當作比對依據，也不能算通過。
    if (base.error || other.error) {
      results.push({
        id: base.id,
        steps: base.steps,
        verdict: 'error',
        differences: [],
        excluded: [],
        baselineError: base.error ?? null,
        candidateError: other.error ?? null,
      });
      continue;
    }

    const raw = [];
    walk(base.observed, other.observed, '', raw);
    const differences = [];
    const excluded = [];
    for (const { values, ...difference } of raw) {
      const rule = isExcluded(exclusions, base.id, difference.path, values[0], values[1]);
      if (rule) excluded.push({ ...difference, reason: rule.reason, unverified: rule.anyCandidate === true });
      else differences.push(difference);
    }
    // 原樣相同才是 same。差異都在排除清單內時：有任何一筆的比對對象值事先不知道，就是未驗證，否則是事先定義的差異。
    const verdict =
      differences.length > 0 ? 'different'
      : excluded.length === 0 ? 'same'
      : excluded.some((item) => item.unverified) ? 'unverified'
      : 'declared';
    results.push({ id: base.id, steps: base.steps, verdict, differences, excluded });
  }

  for (const other of candidate.scenarios) {
    if (!baselineIds.has(other.id)) {
      results.push({ id: other.id, steps: other.steps, verdict: 'extra', differences: [], excluded: [] });
    }
  }

  const count = (verdict) => results.filter((result) => result.verdict === verdict).length;
  return {
    summary: {
      total: results.length,
      same: count('same'),
      declared: count('declared'),
      unverified: count('unverified'),
      different: count('different'),
      missing: count('missing'),
      extra: count('extra'),
      error: count('error'),
    },
    exclusions,
    results,
  };
}

/** 表格的一格：直線會被當成欄位分隔，換行會把一列拆開。 */
const cell = (value) => String(value).replaceAll('|', '\\|').replace(/\r?\n/g, ' ');

export function renderMarkdown(report, { baselineLabel, candidateLabel }) {
  const lines = [];
  const { summary } = report;
  lines.push('# S4 行為等價比對結果', '');
  lines.push(`- 基準：${baselineLabel}`);
  lines.push(`- 比對對象：${candidateLabel}`);
  lines.push(
    `- 情境 ${summary.total} 個：原樣相同 ${summary.same}、事先定義的差異 ${summary.declared}、未驗證 ${summary.unverified}、不同 ${summary.different}、比對對象沒有 ${summary.missing}、基準沒有 ${summary.extra}、執行錯誤 ${summary.error}`,
  );
  lines.push(
    '- 讀法：只有「原樣相同」是兩個系統的觀察結果相同。「事先定義的差異」是兩邊的值不同、而且正是比對前寫下的那兩個值；「未驗證」是比對對象的值事先無法得知，只確認了它是一個不是伺服器錯誤的回應碼，而且沒有把基準拒絕的操作變成成功。這兩種都是行為不同的地方，明細在最後一節。',
  );
  lines.push('', '## 排除清單（比對前定義）', '');
  if (report.exclusions.length === 0) {
    lines.push('沒有排除項目。');
  } else {
    lines.push('| 情境 | 欄位 | 基準預期 | 比對對象預期 | 理由 |', '|---|---|---|---|---|');
    for (const rule of report.exclusions) {
      const expected = rule.anyCandidate === true ? '（無法事先得知）' : JSON.stringify(rule.candidate);
      lines.push(`| ${cell(rule.scenario)} | ${cell(rule.path)} | ${cell(JSON.stringify(rule.baseline))} | ${cell(expected)} | ${cell(rule.reason)} |`);
    }
  }
  lines.push('', '## 逐情境結果', '');
  lines.push('| 情境 | 對應步驟 | 結果 | 不同的欄位數 |', '|---|---|---|---|');
  const label = { same: '原樣相同', declared: '事先定義的差異', unverified: '未驗證', different: '不同', missing: '比對對象沒有', extra: '基準沒有', error: '執行錯誤' };
  for (const result of report.results) {
    lines.push(`| ${result.id} | ${result.steps.join('、')} | ${label[result.verdict]} | ${result.differences.length} |`);
  }
  const failing = report.results.filter((result) => !['same', 'declared', 'unverified'].includes(result.verdict));
  if (failing.length > 0) {
    lines.push('', '## 不相同的明細', '');
    for (const result of failing) {
      lines.push(`### ${result.id}（${label[result.verdict]}）`, '');
      if (result.verdict === 'error') {
        lines.push(`- 基準的錯誤：${result.baselineError ?? '無'}`);
        lines.push(`- 比對對象的錯誤：${result.candidateError ?? '無'}`);
      }
      for (const difference of result.differences) {
        lines.push(`- \`${difference.path}\`：基準 ${difference.baseline}；比對對象 ${difference.candidate}`);
      }
      lines.push('');
    }
  }
  const explained = report.results.filter((result) => result.excluded.length > 0);
  if (explained.length > 0) {
    lines.push('', '## 靠排除清單才沒有列為不同的欄位', '');
    lines.push('| 情境 | 欄位 | 基準 | 比對對象 | 種類 |', '|---|---|---|---|---|');
    for (const result of explained) {
      for (const item of result.excluded) {
        lines.push(`| ${cell(result.id)} | ${cell(item.path)} | ${cell(item.baseline)} | ${cell(item.candidate)} | ${item.unverified ? '未驗證' : '事先定義的差異'} |`);
      }
    }
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}
