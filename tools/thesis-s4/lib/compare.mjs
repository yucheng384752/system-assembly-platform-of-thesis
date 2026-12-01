// 比對兩份執行結果（來源系統的基準與產出系統）。
//
// 規則（docs/handoff-product-and-thesis.md 第 4.2 節 S4）：
// - 兩邊都只比「正規化後的可觀察結果」，不比時間戳記、內部識別碼、文字措辭。
// - 預期會不同的地方必須在比對「之前」列入排除清單並寫理由；排除清單隨報告輸出。
// - 失敗的項目照實列出，不得調整成通過。
// - 「全部相同」只在兩份結果都正好涵蓋凍結情境清單（含重啟後階段）時才成立；缺跑、重複或空結果一律拒絕。
import { SCENARIOS } from './scenarios.mjs';

/**
 * 排除清單的一筆：
 * { scenario: '情境編號', path: '以 . 分隔的欄位路徑，* 代表任一層', reason: '理由',
 *   baseline: 基準預期的值, candidate: 比對對象預期的值 }
 *
 * 一筆只排除「基準是這個值、比對對象是那個值」的差異。路徑對得上但值不是事先寫下的那兩個，就不排除，
 * 照常列為不同：排除的是事先講好的那一種差異，不是那個欄位上的任何差異。
 * 比對對象的值事先無法得知時（來源的機制在產出系統刻意不重做），以 anyCandidate: true 取代 candidate，
 * 並在理由中說明；基準的值仍須寫明。
 */

function pathMatches(pattern, path) {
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
      (rule.anyCandidate === true || JSON.stringify(rule.candidate) === JSON.stringify(candidateValue)),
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

/** 研究結論的「全部相同」：至少比了一個情境，而且每一個都相同。 */
export function allSame(report) {
  return report.summary.total > 0 && report.summary.same === report.summary.total;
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
      if (rule) excluded.push({ ...difference, reason: rule.reason });
      else differences.push(difference);
    }
    results.push({
      id: base.id,
      steps: base.steps,
      verdict: differences.length === 0 ? 'same' : 'different',
      differences,
      excluded,
    });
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
      different: count('different'),
      missing: count('missing'),
      extra: count('extra'),
      error: count('error'),
    },
    exclusions,
    results,
  };
}

export function renderMarkdown(report, { baselineLabel, candidateLabel }) {
  const lines = [];
  const { summary } = report;
  lines.push('# S4 行為等價比對結果', '');
  lines.push(`- 基準：${baselineLabel}`);
  lines.push(`- 比對對象：${candidateLabel}`);
  lines.push(
    `- 情境 ${summary.total} 個：相同 ${summary.same}、不同 ${summary.different}、比對對象沒有 ${summary.missing}、基準沒有 ${summary.extra}、執行錯誤 ${summary.error}`,
  );
  lines.push('', '## 排除清單（比對前定義）', '');
  if (report.exclusions.length === 0) {
    lines.push('沒有排除項目。');
  } else {
    lines.push('| 情境 | 欄位 | 基準預期 | 比對對象預期 | 理由 |', '|---|---|---|---|---|');
    for (const rule of report.exclusions) {
      const expected = rule.anyCandidate === true ? '（無法事先得知）' : JSON.stringify(rule.candidate);
      lines.push(`| ${rule.scenario} | ${rule.path} | ${JSON.stringify(rule.baseline)} | ${expected} | ${rule.reason} |`);
    }
  }
  lines.push('', '## 逐情境結果', '');
  lines.push('| 情境 | 對應步驟 | 結果 | 不同的欄位數 |', '|---|---|---|---|');
  const label = { same: '相同', different: '不同', missing: '比對對象沒有', extra: '基準沒有', error: '執行錯誤' };
  for (const result of report.results) {
    lines.push(`| ${result.id} | ${result.steps.join('、')} | ${label[result.verdict]} | ${result.differences.length} |`);
  }
  const failing = report.results.filter((result) => result.verdict !== 'same');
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
  return `${lines.join('\n')}\n`;
}
