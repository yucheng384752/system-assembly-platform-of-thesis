// 這些測試守住的是 S4 判準的前提，不是實作細節：
// - 凍結清單的每一項都有情境（否則「全部相同」不代表全部比過）
// - 合成資料可重現、不含實際批號樣式
// - 比對不會把執行錯誤或缺少的情境算成通過；排除項目一定要有理由
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import { createSourceDriver } from '../adapters/source.mjs';
import { classifyPdfRequest, createFakePdfServer } from '../fake-pdf-server.mjs';
import { buildManifest } from '../generate-inputs.mjs';
import { allSame, assertCompleteRun, assertSameInputs, compareRuns, noUnexplained, renderMarkdown, rulesFor } from '../lib/compare.mjs';
import { buildForm } from '../lib/http.mjs';
import { assertMainPhaseOnly, buildRunOutput, runScenarios } from '../lib/runner.mjs';
import {
  PERMISSION_ROW_KEYS,
  ROLES,
  SCENARIOS,
  STEP_IDS,
  THROTTLE_IDS,
  UI_ONLY_STEPS,
} from '../lib/scenarios.mjs';
import { HEADERS, inputFiles, pdfConversionOutputs } from '../lib/synthetic.mjs';
import { buildStoredZip } from '../lib/zip.mjs';

// ---- 涵蓋範圍 ----

test('凍結清單的 52 個步驟，每一個都有情境或明列為只在畫面上發生', () => {
  assert.equal(STEP_IDS.length, 52);
  const covered = new Set(SCENARIOS.flatMap((scenario) => scenario.steps));
  const missing = STEP_IDS.filter((step) => !covered.has(step) && !(step in UI_ONLY_STEPS));
  assert.deepEqual(missing, []);
  // 明列為只在畫面上的步驟必須真的在清單內，而且要寫理由
  for (const [step, reason] of Object.entries(UI_ONLY_STEPS)) {
    assert.ok(STEP_IDS.includes(step), `${step} 不在凍結清單內`);
    assert.ok(reason.trim().length > 0);
  }
});

test('權限表 21 列都有情境，T1 至 T10 都有情境', () => {
  assert.equal(PERMISSION_ROW_KEYS.length, 21);
  const rows = SCENARIOS.filter((scenario) => scenario.permissionRow).map((scenario) => scenario.permissionRow);
  assert.deepEqual(rows, PERMISSION_ROW_KEYS);
  const covered = new Set(SCENARIOS.flatMap((scenario) => scenario.steps));
  assert.deepEqual(THROTTLE_IDS.filter((id) => !covered.has(id)), []);
});

// 替身：記下被呼叫的操作，回傳形狀足夠讓情境走完
function stubDriver() {
  const calls = [];
  return {
    calls,
    hasAltAddress: true,
    sleep: async () => {},
    currentToken: () => 'stub-token',
    provision: async () => {},
    async call(role, name, args) {
      calls.push({ role, name, args });
      const created = name.startsWith('create') || name === 'uploadPdf';
      return {
        obs: { status: created ? 201 : 200, state: 'READY', rows: [], files: [{ name: 'P2_x.csv', csv: 'a\n1\n' }], steps: {}, statuses: [], codes: [] },
        ref: 'stub-ref',
      };
    },
  };
}

test('每個情境都跑得完，用到的操作轉接層都有提供，權限表每列都對五種身分各做一次', async () => {
  const provided = new Set(createSourceDriver({ baseUrl: 'http://127.0.0.1:1', adminKey: 'stub' }).operations);
  for (const phase of ['main', 'after-restart']) {
    const driver = stubDriver();
    const results = await runScenarios(SCENARIOS, driver, { phase, shared: { t6LockedAt: Date.now() } });
    assert.deepEqual(results.filter((result) => result.error), []);
    const unknown = [...new Set(driver.calls.map((call) => call.name))].filter((name) => !provided.has(name));
    assert.deepEqual(unknown, []);
    for (const result of results.filter((r) => r.id.startsWith('PERM-') && r.id !== 'PERM-00-準備帳號')) {
      assert.deepEqual(Object.keys(result.observed), ROLES, result.id);
    }
  }
});

test('T4 沒有第二個來源位址、T6 超過時限時記為執行錯誤，不產生可比對的結果', async () => {
  const driver = { ...stubDriver(), hasAltAddress: false };
  const t4 = await runScenarios(SCENARIOS.filter((s) => s.id.startsWith('T4')), driver);
  assert.match(t4[0].error, /未執行/);
  const late = await runScenarios(SCENARIOS, stubDriver(), { phase: 'after-restart', shared: { t6LockedAt: Date.now() - 120_000 } });
  assert.match(late[0].error, /未執行/);
});

// ---- 合成資料 ----

test('合成輸入可重現：兩次產生的清單（含 SHA-256）完全相同', () => {
  assert.deepEqual(buildManifest(), buildManifest());
});

test('合成資料的批號都以 99 開頭，不會與實際批號樣式（年份 2x）相同', () => {
  const texts = [
    ...Object.values(inputFiles()).filter((file) => file.name.endsWith('.csv')).map((file) => file.data.toString('utf8')),
    ...pdfConversionOutputs().map((entry) => String(entry.data)),
  ];
  const lots = texts.flatMap((text) => text.match(/\b\d{7}_\d{2}\b/g) ?? []);
  assert.ok(lots.length > 0);
  assert.deepEqual(lots.filter((lot) => !lot.startsWith('99')), []);
});

test('P2 的 PDF 轉檔輸出刻意沒有收卷機欄（來源會注入），一般 P2 檔則有', () => {
  const converted = pdfConversionOutputs().find((entry) => entry.name.startsWith('P2_'));
  assert.ok(!String(converted.data).split('\n')[0].includes('Winder number'));
  assert.ok(HEADERS.P2.includes('Winder number'));
});

// ---- 假的 PDF 轉檔服務 ----

function readStoredZip(buffer) {
  const entries = [];
  let offset = 0;
  while (buffer.readUInt32LE(offset) === 0x04034b50) {
    const size = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString('utf8');
    const data = buffer.subarray(offset + 30 + nameLength, offset + 30 + nameLength + size);
    assert.equal(buffer.readUInt32LE(offset + 14), crc32(data) >>> 0, `${name} 的 CRC`);
    entries.push({ name, text: data.toString('utf8') });
    offset += 30 + nameLength + size;
  }
  return entries;
}

test('ZIP 封裝的內容讀得回來，CRC 正確', () => {
  const entries = readStoredZip(buildStoredZip([{ name: 'a.csv', data: 'x,y\n1,2\n' }, { name: 'empty.csv', data: '' }]));
  assert.deepEqual(entries, [{ name: 'a.csv', text: 'x,y\n1,2\n' }, { name: 'empty.csv', text: '' }]);
});

test('假轉檔服務的三種情況：固定回傳、錯誤、不回應', async () => {
  assert.equal(classifyPdfRequest('P2_fail_sample.pdf'), 'fail');
  assert.equal(classifyPdfRequest('P2_hang_sample.pdf'), 'hang');
  assert.equal(classifyPdfRequest('P2_9905055_05.pdf'), 'ok');

  const fake = createFakePdfServer();
  const port = await fake.listen();
  const post = (name, signal) =>
    fetch(`http://127.0.0.1:${port}/process`, {
      method: 'POST',
      body: buildForm({ table: 'P2' }, [{ field: 'files', name, data: Buffer.from('%PDF-'), type: 'application/pdf' }]),
      signal,
    });
  try {
    const ok = await post('P2_9905055_05.pdf');
    assert.equal(ok.status, 200);
    assert.ok(!(ok.headers.get('content-type') || '').includes('json')); // 來源把非 JSON 的回應當作 ZIP
    const names = readStoredZip(Buffer.from(await ok.arrayBuffer())).map((entry) => entry.name);
    assert.deepEqual(names, pdfConversionOutputs().map((entry) => entry.name));

    assert.equal((await post('P2_fail_sample.pdf')).status, 500);
    await assert.rejects(post('P2_hang_sample.pdf', AbortSignal.timeout(300)));
  } finally {
    await fake.close();
  }
});

// ---- 比對 ----

const run = (scenarios) => ({ scenarios });
const scenario = (id, observed, extra = {}) => ({ id, steps: ['U3'], observed, ...extra });

test('相同的結果判為相同；不同的欄位逐一列出路徑', () => {
  const base = run([scenario('a', { status: 201, rows: [{ lot: '9901011_01' }] })]);
  assert.equal(compareRuns(base, structuredClone(base)).summary.same, 1);

  const other = run([scenario('a', { status: 400, rows: [{ lot: '9901011_01' }, { lot: 'extra' }] })]);
  const report = compareRuns(base, other);
  assert.equal(report.results[0].verdict, 'different');
  assert.deepEqual(report.results[0].differences.map((d) => d.path).sort(), ['rows.1', 'status']);
});

test('排除清單：每一筆都要有理由；被排除的差異不計入，但仍列在報告裡', () => {
  const base = run([scenario('a', { status: 401, note: 'x' })]);
  const other = run([scenario('a', { status: 403, note: 'x' })]);
  const rule = { scenario: 'a', path: 'status', reason: '登入機制為刻意差異（清單 3.4）', baseline: 401, candidate: 403 };
  assert.throws(() => compareRuns(base, other, [{ ...rule, reason: ' ' }]), /reason/);

  const report = compareRuns(base, other, [rule]);
  // 兩邊的值不同：靠排除條目才沒有列為不同，所以不是「相同」，另外計數。
  assert.equal(report.results[0].verdict, 'declared');
  assert.deepEqual([report.summary.same, report.summary.declared], [0, 1]);
  assert.equal(report.results[0].excluded.length, 1);
  const text = renderMarkdown(report, { baselineLabel: 'A', candidateLabel: 'B' });
  assert.match(text, /登入機制為刻意差異/);
  assert.match(text, /\| a \| status \| 401 \| 403 \|/);
  // 排除規則只對指定的情境生效
  assert.equal(compareRuns(base, other, [{ ...rule, scenario: 'b' }]).results[0].verdict, 'different');
});

test('排除的是事先寫下的那一種差異，不是那個欄位上的任何差異', () => {
  const base = run([scenario('a', { status: 401 })]);
  const rule = { scenario: 'a', path: 'status', reason: '已登入的帳號被拒絕時回 403', baseline: 401, candidate: 403 };
  const verdict = (candidateStatus, rules = [rule]) => compareRuns(base, run([scenario('a', { status: candidateStatus })]), rules).results[0].verdict;
  assert.equal(verdict(403), 'declared');
  // 比對對象若是成功或伺服器錯誤，那不是講好的差異，必須照實列為不同。
  for (const unexpected of [200, 500, 404, '403', null]) assert.equal(verdict(unexpected), 'different', String(unexpected));
  // 基準的值與寫下的不同時，條目同樣不適用（例如基準重跑後變了）。
  assert.equal(compareRuns(run([scenario('a', { status: 200 })]), run([scenario('a', { status: 403 })]), [rule]).results[0].verdict, 'different');
  // 沒被排除的差異照常出現在明細，排除的條目不會把它吃掉。
  const report = compareRuns(base, run([scenario('a', { status: 500 })]), [rule]);
  assert.deepEqual(report.results[0].differences, [{ path: 'status', baseline: '401', candidate: '500' }]);
  assert.deepEqual(report.results[0].excluded, []);

  // 比對對象無法事先得知時要明講，而且基準的值仍要寫明。
  const open = { scenario: 'a', path: 'status', reason: '來源的機制刻意不重做', baseline: 401, anyCandidate: true };
  // 這種條目只確認了「不是伺服器錯誤」，所以用到它的情境是未驗證，不是相同。
  for (const unknown of [404, 405, 403, 400]) assert.equal(verdict(unknown, [open]), 'unverified', String(unknown));
  // 「不知道會回什麼」不包含「壞掉了」：基準與條目相符時，比對對象回 500 以上仍是不同，不被這一筆吞掉。
  for (const failure of [500, 502, 503]) assert.equal(verdict(failure, [open]), 'different', String(failure));
  // 也不包含「不是回應碼」：缺欄位、字串、物件、null、布林、0、負數、小數都照常列為不同。
  for (const notStatus of [undefined, '500', '404', 'ECONNREFUSED', { status: 500 }, {}, [404], null, true, 0, -1, 99, 404.5]) {
    assert.equal(verdict(notStatus, [open]), 'different', JSON.stringify(notStatus) ?? 'undefined');
  }
  // 基準是拒絕（401）時，比對對象成功或轉址不是「事先無法得知」，是權限放行：列為不同。
  for (const allowed of [200, 201, 204, 302]) assert.equal(verdict(allowed, [open]), 'different', String(allowed));
  // 基準是成功時，比對對象回哪一種非伺服器錯誤的回應碼都可能（沒有這個端點、或有別的做法）。
  const openOk = { ...open, baseline: 200 };
  const fromOk = (status) => compareRuns(run([scenario('a', { status: 200 })]), run([scenario('a', { status })]), [openOk]).results[0].verdict;
  assert.deepEqual([201, 404, 405, 403].map(fromOk), ['unverified', 'unverified', 'unverified', 'unverified']);
  assert.equal(fromOk(500), 'different');
  // 同一個情境同時有兩種條目：只要有一筆是事先無法得知的，整個情境就是未驗證，不升級成事先定義的差異。
  const two = compareRuns(run([scenario('a', { status: 401, other: 401 })]), run([scenario('a', { status: 404, other: 403 })]),
    [open, { scenario: 'a', path: 'other', reason: '講好的', baseline: 401, candidate: 403 }]);
  assert.equal(two.results[0].verdict, 'unverified');
  // 整個結果不是物件時，萬用字元的條目不能把它整個蓋掉。
  const root = { scenario: 'a', path: '*', reason: '任一層', baseline: 401, candidate: 403 };
  assert.equal(compareRuns(run([scenario('a', 401)]), run([scenario('a', 403)]), [root]).results[0].verdict, 'different');
  assert.equal(compareRuns(run([scenario('a', { status: 200 })]), run([scenario('a', { status: 500 })]), [open]).results[0].verdict, 'different');
  assert.match(renderMarkdown(compareRuns(base, base, [open]), { baselineLabel: 'A', candidateLabel: 'B' }), /無法事先得知/);

  // 兩個預期值缺一不可；也不能兩種寫法並用。
  const { baseline: _b, ...noBaseline } = rule;
  const { candidate: _c, ...noCandidate } = rule;
  for (const bad of [noBaseline, noCandidate, { ...rule, anyCandidate: true }, { ...noCandidate, anyCandidate: false }, { ...noCandidate, anyCandidate: 'yes' }]) {
    assert.throws(() => compareRuns(base, base, [bad]), /baseline|candidate|anyCandidate/, JSON.stringify(bad));
  }
});

test('執行錯誤、缺少或多出的情境都不算相同', () => {
  const base = run([scenario('a', { status: 200 }), scenario('b', undefined, { error: '未執行' }), scenario('c', { status: 200 })]);
  const other = run([scenario('a', { status: 200 }), scenario('b', undefined, { error: '未執行' }), scenario('d', { status: 200 })]);
  const report = compareRuns(base, other);
  assert.deepEqual(
    Object.fromEntries(report.results.map((r) => [r.id, r.verdict])),
    { a: 'same', b: 'error', c: 'missing', d: 'extra' },
  );
  assert.equal(report.summary.same, 1);
});

test('本案例的排除清單只蓋住事先決定的差異：每一筆都對得到基準的欄位，限流與來源允許的操作不在其中', () => {
  const read = (name) => JSON.parse(readFileSync(new URL(`../../../docs/thesis-case/${name}`, import.meta.url), 'utf8'));
  const exclusions = read('form-analysis-exclusions.json');
  const baseline = read('s4-baseline-source.json');
  // 每一筆都有 scenario、path、理由與兩個預期值，否則比對在開始前就會拒絕。
  compareRuns(baseline, baseline, exclusions);
  // 凍結基準本身必須是完整結果（含重啟後階段），否則正式比對會拒絕。
  assertCompleteRun(baseline, '凍結基準');
  const leaves = (value, path = []) =>
    value !== null && typeof value === 'object'
      ? Object.entries(value).flatMap(([key, child]) => leaves(child, [...path, key]))
      : [{ path: path.join('.'), value }];
  const hits = new Map(exclusions.map((rule) => [rule, []]));
  for (const item of baseline.scenarios) {
    for (const leaf of leaves(item.observed)) {
      for (const rule of rulesFor(exclusions, item.id, leaf.path)) hits.get(rule).push({ id: item.id, ...leaf });
    }
  }
  for (const [rule, found] of hits) {
    // 情境編號或路徑打錯的條目什麼都不排除，卻會印在報告的排除清單裡，讓人以為那個差異已經處理。
    assert.ok(found.length > 0, `排除條目對不到基準的任何欄位：${rule.scenario} ${rule.path}`);
    // 一筆只管一個情境；用 * 會把沒有人決定過的差異一起蓋掉。
    assert.notEqual(rule.scenario, '*');
    // 條目寫的基準值必須就是凍結基準在它涵蓋的每個欄位上的值，否則這一筆在那個欄位永遠不會生效，等於寫錯。
    for (const hit of found) assert.deepEqual(hit.value, rule.baseline, `${hit.id} ${hit.path}`);
    // 寫成「兩邊相同」的條目沒有意義。
    if (rule.anyCandidate !== true) assert.notDeepEqual(rule.candidate, rule.baseline, `${rule.scenario} ${rule.path}`);
  }
  // 限流是 user 指定要比的項目（清單 3.5）；T6 預期不同，必須照實出現在報告裡，不能被排除。
  const touched = new Set([...hits.values()].flat().map((hit) => hit.id));
  for (const item of baseline.scenarios) if (/^T\d/.test(item.id)) assert.ok(!touched.has(item.id), item.id);
  // 只有金鑰自己改密碼：來源 401，但產出系統的對應身分是已登入的帳號，會成功，不是 401 對 403，所以不排除。
  assert.deepEqual(rulesFor(exclusions, 'PERM-03-自己改密碼', 'keyOnly'), []);
  // 改密碼成功 204 對 200 決定「列為差異」，不是排除：三處都要照常出現在報告裡。
  assert.deepEqual(rulesFor(exclusions, 'L5-自己改密碼', 'change'), []);
  assert.deepEqual(rulesFor(exclusions, 'PERM-03-自己改密碼', 'user'), []);
  // 無法事先得知比對對象的值，只用在來源機制刻意不重做的管理者解鎖（L7）。
  for (const rule of exclusions) if (rule.anyCandidate === true) assert.match(rule.scenario, /解鎖/, rule.scenario);
});

test('兩份結果的輸入檔清單不同或缺少時拒絕比對（S4 的前提是同一批輸入）', () => {
  const inputs = buildManifest();
  const withInputs = (value) => ({ meta: { inputs: value }, scenarios: [] });
  assert.doesNotThrow(() => assertSameInputs(withInputs(inputs), withInputs(buildManifest())));

  const changed = structuredClone(inputs);
  changed.files[0].sha256 = '0'.repeat(64);
  assert.throws(() => assertSameInputs(withInputs(inputs), withInputs(changed)), /不是同一批輸入/);
  assert.throws(() => assertSameInputs(withInputs(inputs), { meta: {}, scenarios: [] }), /沒有記錄輸入檔清單/);
});

test('情境丟出的錯誤被記錄下來，後面的情境照常執行', async () => {
  const results = await runScenarios(
    [
      { id: 'x', steps: [], run: async () => { throw new Error('壞了'); } },
      { id: 'y', steps: [], run: async () => ({ ok: true }) },
    ],
    {},
  );
  assert.match(results[0].error, /壞了/);
  assert.deepEqual(results[1].observed, { ok: true });
});

// ---- 完整性：缺跑的情境不能變成「全部相同」的研究結論 ----

const frozenBaseline = () =>
  JSON.parse(readFileSync(new URL('../../../docs/thesis-case/s4-baseline-source.json', import.meta.url), 'utf8'));

function runCompareCli(baseline, candidate, exclusionsFile) {
  const dir = mkdtempSync(join(tmpdir(), 's4-compare-'));
  try {
    writeFileSync(join(dir, 'baseline.json'), JSON.stringify(baseline));
    writeFileSync(join(dir, 'candidate.json'), JSON.stringify(candidate));
    const cli = new URL('../compare.mjs', import.meta.url);
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(cli), '--baseline', join(dir, 'baseline.json'), '--candidate', join(dir, 'candidate.json'), '--out', join(dir, 'report'), ...(exclusionsFile ? ['--exclusions', exclusionsFile] : [])],
      { encoding: 'utf8' },
    );
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('正式比對入口：兩邊共同漏跑、空結果或重複情境時不能判成全部相同，結束碼非 0', () => {
  const full = frozenBaseline();
  // 對照組：完整的結果與自己比，才是成功。
  assert.equal(runCompareCli(full, full).status, 0);

  // 兩邊都忘了補跑 T6 重啟後階段：其餘結果完全一致，仍不能得到成功的研究結論。
  const withoutRestart = { ...full, scenarios: full.scenarios.filter((item) => item.id !== 'T6-重啟後-計數是否清空') };
  const commonGap = runCompareCli(withoutRestart, structuredClone(withoutRestart));
  assert.notEqual(commonGap.status, 0);
  assert.match(commonGap.output, /缺少情境 T6-重啟後-計數是否清空/);

  // 兩份空清單
  const empty = { ...full, scenarios: [] };
  assert.notEqual(runCompareCli(empty, structuredClone(empty)).status, 0);

  // 比對對象的同一情境出現兩次（例如補跑重複追加）：不能讓後一筆悄悄蓋掉前一筆。
  const duplicated = { ...full, scenarios: [...full.scenarios, full.scenarios[0]] };
  const dup = runCompareCli(full, duplicated);
  assert.notEqual(dup.status, 0);
  assert.match(dup.output, /重複出現/);
});

test('完整性檢查：對照凍結情境清單，核對階段、唯一編號與 observed/error 契約', () => {
  const full = frozenBaseline();
  assert.doesNotThrow(() => assertCompleteRun(full, '基準'));
  const variant = (change) => {
    const copy = structuredClone(full);
    change(copy.scenarios);
    return copy;
  };
  // 只跑主階段的結果也要被擋下（即使 meta.partial 被改成 false）。
  assert.throws(() => assertCompleteRun(variant((s) => s.splice(s.findIndex((i) => i.id === 'T6-重啟後-計數是否清空'), 1)), '基準'), /缺少情境 T6-重啟後/);
  assert.throws(() => assertCompleteRun({ scenarios: [] }, '基準'), /缺少情境/);
  assert.throws(() => assertCompleteRun({}, '基準'), /沒有情境清單/);
  assert.throws(() => assertCompleteRun(variant((s) => s.push(structuredClone(s[0]))), '基準'), /重複出現/);
  assert.throws(() => assertCompleteRun(variant((s) => s.push({ id: '不存在', steps: [], observed: {} })), '基準'), /不在凍結清單內/);
  assert.throws(() => assertCompleteRun(variant((s) => { s[0].steps = ['X']; }), '基準'), /對應步驟/);
  // 沒有 observed 也沒有 error 的一筆不是結果；兩者都有也不是。
  assert.throws(() => assertCompleteRun(variant((s) => { delete s[0].observed; }), '基準'), /observed 或 error/);
  assert.throws(() => assertCompleteRun(variant((s) => { s[0].error = '壞了'; }), '基準'), /observed 或 error/);
  // 情境跑錯（只有 error）是完整的結果，交給比對判成「執行錯誤」，不是在這裡擋。
  assert.doesNotThrow(() => assertCompleteRun(variant((s) => { delete s[0].observed; s[0].error = '未執行'; }), '基準'));
});

test('比對器本身拒絕重複的情境編號；空的比對不算全部相同', () => {
  const base = run([scenario('a', { status: 200 })]);
  assert.throws(() => compareRuns(base, run([scenario('a', { status: 500 }), scenario('a', { status: 200 })])), /重複出現/);
  assert.throws(() => compareRuns(run([scenario('a', {}), scenario('a', {})]), base), /重複出現/);
  assert.equal(allSame(compareRuns(run([]), run([]))), false);
  assert.equal(allSame(compareRuns(base, structuredClone(base))), true);
  assert.equal(noUnexplained(compareRuns(run([]), run([]))), false);
});

test('結論分三級：原樣相同、沒有未說明的差異、有差異；靠排除清單的情境不能讓結論變成全部相同', () => {
  const base = run([scenario('a', { status: 401 }), scenario('b', { status: 200 }), scenario('c', { status: 200 })]);
  const declared = { scenario: 'a', path: 'status', reason: '事先講好的差異', baseline: 401, candidate: 403 };
  const open = { scenario: 'b', path: 'status', reason: '來源的機制刻意不重做', baseline: 200, anyCandidate: true };
  const other = (a, b, c = 200) => run([scenario('a', { status: a }), scenario('b', { status: b }), scenario('c', { status: c })]);

  const report = compareRuns(base, other(403, 404), [declared, open]);
  assert.deepEqual(
    [report.summary.same, report.summary.declared, report.summary.unverified, report.summary.different],
    [1, 1, 1, 0],
  );
  assert.equal(allSame(report), false);
  assert.equal(noUnexplained(report), true);
  const text = renderMarkdown(report, { baselineLabel: 'A', candidateLabel: 'B' });
  assert.match(text, /原樣相同 1、事先定義的差異 1、未驗證 1、不同 0/);
  // 靠排除清單的欄位逐筆列在報告裡，讀的人看得到兩邊實際的值。
  assert.match(text, /\| a \| status \| 401 \| 403 \| 事先定義的差異 \|/);
  assert.match(text, /\| b \| status \| 200 \| 404 \| 未驗證 \|/);

  // 同一個情境裡還有一筆沒講好的差異：整個情境是不同，結論不成立。
  const worse = compareRuns(base, other(403, 404, 201), [declared, open]);
  assert.equal(worse.summary.different, 1);
  assert.equal(noUnexplained(worse), false);
});

test('本案例：只把一個解鎖情境的回應碼改成 500，不能再得到全部相同', () => {
  const baseline = frozenBaseline();
  const exclusions = JSON.parse(readFileSync(new URL('../../../docs/thesis-case/form-analysis-exclusions.json', import.meta.url), 'utf8'));
  // 基準與自己比：沒有用到任何排除條目，才是全部原樣相同。
  const self = compareRuns(baseline, structuredClone(baseline), exclusions);
  assert.equal(allSame(self), true);

  // 每一筆「事先無法得知」的條目實際蓋住的欄位（含萬用字元展開後的），逐一變異。
  const fields = [];
  const leaves = (value, path, out) => {
    if (value !== null && typeof value === 'object') for (const [key, item] of Object.entries(value)) leaves(item, path ? `${path}.${key}` : key, out);
    else out.push(path);
    return out;
  };
  for (const item of baseline.scenarios) {
    for (const path of leaves(item.observed, '', [])) {
      if (rulesFor(exclusions, item.id, path).some((rule) => rule.anyCandidate === true)) fields.push({ id: item.id, path });
    }
  }
  assert.equal(fields.length, 12);
  const withValue = ({ id, path }, value) => {
    const copy = structuredClone(baseline);
    const keys = path.split('.');
    let node = copy.scenarios.find((item) => item.id === id).observed;
    for (const key of keys.slice(0, -1)) node = node[key];
    if (value === undefined) delete node[keys.at(-1)];
    else node[keys.at(-1)] = value;
    return compareRuns(baseline, copy, exclusions);
  };
  for (const field of fields) {
    const where = `${field.id} ${field.path}`;
    // 伺服器錯誤、缺欄位、不是回應碼的值：都是不同，結論不成立。
    for (const bad of [500, undefined, '500', { status: 500 }, null, 0]) {
      const report = withValue(field, bad);
      assert.equal(report.results.find((item) => item.id === field.id).verdict, 'different', `${where} ${JSON.stringify(bad)}`);
      assert.equal(noUnexplained(report), false, where);
    }
    // 「沒有這個端點」的回應：不列為不同，但也不是相同，結論不是全部相同。
    const quiet = withValue(field, 404);
    assert.equal(quiet.results.find((item) => item.id === field.id).verdict, 'unverified', where);
    assert.equal(allSame(quiet), false);
    assert.equal(noUnexplained(quiet), true);
    // 無效的金鑰（基準是 401）在比對對象成功：權限放行，必須是不同。
    if (field.path.endsWith('invalidKey')) {
      assert.equal(withValue(field, 200).results.find((item) => item.id === field.id).verdict, 'different', where);
    }
  }
});

test('正式比對入口的結束碼與結論：全部原樣相同、沒有未說明的差異、有差異，三種要分得出來', () => {
  const full = frozenBaseline();
  const exclusionsFile = fileURLToPath(new URL('../../../docs/thesis-case/form-analysis-exclusions.json', import.meta.url));
  const change = (value) => {
    const copy = structuredClone(full);
    copy.scenarios.find((item) => item.id === 'L7-管理者解鎖').observed.validKey = value;
    return copy;
  };
  const same = runCompareCli(full, structuredClone(full), exclusionsFile);
  assert.equal(same.status, 0);
  assert.match(same.output, /全部原樣相同/);

  const unverified = runCompareCli(full, change(404), exclusionsFile);
  assert.equal(unverified.status, 0);
  assert.match(unverified.output, /未驗證 1/);
  assert.match(unverified.output, /不是全部相同/);
  assert.doesNotMatch(unverified.output, /全部原樣相同/);

  for (const broken of [500, '500', null]) {
    const failed = runCompareCli(full, change(broken), exclusionsFile);
    assert.equal(failed.status, 1, JSON.stringify(broken));
    assert.match(failed.output, /不同 1/);
    assert.match(failed.output, /有未說明的差異/);
  }
});

test('報告：不相同的明細涵蓋不同與執行錯誤；表格的格子裡有直線或換行時不會多出欄位', () => {
  const base = run([scenario('a', { status: 200 }), scenario('b', { status: 200 }), scenario('c', { note: 'x' })]);
  const other = run([scenario('a', { status: 201 }), scenario('b', undefined, { error: '連不上' }), scenario('c', { note: 'a|b\nc' })]);
  const rule = { scenario: 'c', path: 'note', reason: '理由有 | 直線\n與換行', baseline: 'x', candidate: 'a|b\nc' };
  const text = renderMarkdown(compareRuns(base, other, [rule]), { baselineLabel: 'A', candidateLabel: 'B' });
  assert.match(text, /### a（不同）/);
  assert.match(text, /`status`：基準 200；比對對象 201/);
  assert.match(text, /### b（執行錯誤）/);
  assert.match(text, /比對對象的錯誤：連不上/);
  // 每一列表格的欄數都與它的表頭相同（跳脫過的直線不算分隔）。
  const columns = (line) => line.replaceAll('\\|', '').split('|').length;
  let header = 0;
  for (const line of text.split('\n')) {
    if (!line.startsWith('|')) { header = 0; continue; }
    if (header === 0) header = columns(line);
    assert.equal(columns(line), header, line);
  }
});

// ---- 執行端：結果檔自己要說實話，補跑不能重複追加 ----

const resultsFor = (phase) =>
  SCENARIOS.filter((item) => (item.phase ?? 'main') === phase).map((item) => ({ id: item.id, steps: item.steps, observed: { ok: true } }));
const runMetaFor = (phase) => ({ phase, startedAt: 't0', finishedAt: 't1', notes: [] });

test('執行端：只跑主階段的結果標為 partial；補跑重啟後階段合成完整結果後才是 false', () => {
  const main = buildRunOutput({ runMeta: runMetaFor('main'), previous: null, results: resultsFor('main'), frozen: SCENARIOS });
  // 主階段單獨看起來「沒有錯誤」，但少了 T6 重啟後情境，不能自稱完整。
  assert.equal(main.meta.partial, true);

  const combined = buildRunOutput({ runMeta: runMetaFor('after-restart'), previous: main, results: resultsFor('after-restart'), frozen: SCENARIOS });
  assert.equal(combined.meta.partial, false);
  assert.equal(combined.meta.phase, 'main');
  assert.equal(combined.scenarios.length, SCENARIOS.length);
  assert.doesNotThrow(() => assertCompleteRun(combined, '結果'));

  // --only 的結果永遠是部分結果；主階段本來就缺情境時，補跑完也仍是部分結果。
  assert.equal(buildRunOutput({ runMeta: runMetaFor('main'), previous: null, results: resultsFor('main'), frozen: SCENARIOS, only: 'F' }).meta.partial, true);
  const gappy = { ...main, scenarios: main.scenarios.slice(1) };
  assert.equal(buildRunOutput({ runMeta: runMetaFor('after-restart'), previous: gappy, results: resultsFor('after-restart'), frozen: SCENARIOS }).meta.partial, true);
});

test('執行端：--previous 已含重啟後結果時拒絕補跑，不會把同一情境追加第二筆', () => {
  const main = buildRunOutput({ runMeta: runMetaFor('main'), previous: null, results: resultsFor('main'), frozen: SCENARIOS });
  assert.doesNotThrow(() => assertMainPhaseOnly(main, SCENARIOS));
  const combined = buildRunOutput({ runMeta: runMetaFor('after-restart'), previous: main, results: resultsFor('after-restart'), frozen: SCENARIOS });
  assert.throws(() => assertMainPhaseOnly(combined, SCENARIOS), /T6-重啟後-計數是否清空/);
  assert.throws(() => assertMainPhaseOnly({}, SCENARIOS), /沒有情境清單/);
});

test('執行端 CLI：拿已補跑過的結果檔再補跑，在連線服務前就以非 0 結束，不寫出結果檔', () => {
  const dir = mkdtempSync(join(tmpdir(), 's4-run-'));
  try {
    writeFileSync(join(dir, 'previous.json'), JSON.stringify(frozenBaseline()));
    const out = join(dir, 'again.json');
    const result = spawnSync(
      process.execPath,
      // 連接埠 9 沒有服務：若真的開始跑情境，會得到連線錯誤而不是這裡檢查的訊息。
      [fileURLToPath(new URL('../run.mjs', import.meta.url)), '--system', 'source', '--base-url', 'http://127.0.0.1:9', '--out', out, '--phase', 'after-restart', '--previous', join(dir, 'previous.json')],
      { encoding: 'utf8', env: { ...process.env, S4_ADMIN_KEY: 'test-only' } },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /已含重啟後階段的結果/);
    assert.equal(existsSync(out), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
