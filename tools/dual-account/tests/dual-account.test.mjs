// 這些測試守住的是「兩個帳號不會互相踩」的前提，不是實作細節：
// - 非持有者不能寫入或搶鎖（否則嚴格輪流形同虛設）；不同分支互不影響（worktree 並行）
// - 鎖的身分是「本次執行」不是帳號：同帳號的第二個執行也要被擋，否則兩個 A 會同時改同一個工作樹
// - 鏡像只動自己建立的檔案，不覆蓋、不刪除對方原有的 session
// - 只有確定是用量上限才自動換人；未知錯誤停下並保留鎖
// - 交接是追加到既有 thread，不改動原內容，thread 不存在要報錯
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { appendHandoff } from '../lib/handoff.mjs';
import { classify, parseStream } from '../lib/limit.mjs';
import { acquire, lockPath, readLock, release, transfer, unlock } from '../lib/lock.mjs';
import { runLoop } from '../lib/runner.mjs';
import { applyMirror, planMirror } from '../lib/sessions.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'dual-'));

test('鎖：非持有者不能取得、交棒或釋放', () => {
  const d = tmp();
  const a = acquire(d, 'feature/x', 'A');
  assert.throws(() => acquire(d, 'feature/x', 'B'), /帳號 A/);
  assert.throws(() => transfer(d, 'feature/x', 'not-the-token', 'A'), /不是分支 feature\/x 鎖的持有者/);
  assert.throws(() => release(d, 'feature/x', 'not-the-token'), /不能釋放/);
  assert.equal(transfer(d, 'feature/x', a.token, 'B').holder, 'B');
  assert.throws(() => acquire(d, 'feature/x', 'A'), /帳號 B/);
});

// 掃描第 2 項的故障：同一分支開兩個從 A 開始的 run，原本第二個 A 會覆寫鎖並一起工作
test('鎖：同一個帳號的第二個執行也取不到鎖', () => {
  const d = tmp();
  const first = acquire(d, 'feature/x', 'A');
  assert.throws(() => acquire(d, 'feature/x', 'A'), /不可再開一個執行/);
  assert.equal(readLock(d, 'feature/x').token, first.token);
});

// 若第一個執行的鎖被人工清掉、第二個執行接著取得，第一個執行結束時不能把別人的鎖釋放或交棒
test('鎖：拿舊 token 的執行（即使同帳號）不能釋放或交棒現任執行的鎖', () => {
  const d = tmp();
  const stale = acquire(d, 'feature/x', 'A');
  unlock(d, 'feature/x');
  const live = acquire(d, 'feature/x', 'A');
  assert.notEqual(stale.token, live.token);
  assert.throws(() => release(d, 'feature/x', stale.token), /不能釋放/);
  assert.throws(() => transfer(d, 'feature/x', stale.token, 'B'), /不能交棒/);
  assert.throws(() => release(d, 'feature/x', undefined), /不能釋放/);
  assert.deepEqual(readLock(d, 'feature/x'), live);
});

test('鎖：交棒後 token 不變，同一個執行可繼續交棒與釋放', () => {
  const d = tmp();
  const a = acquire(d, 'feature/x', 'A');
  const b = transfer(d, 'feature/x', a.token, 'B');
  assert.equal(b.token, a.token);
  assert.equal(b.turns, 1);
  assert.equal(transfer(d, 'feature/x', a.token, 'A').turns, 2);
  release(d, 'feature/x', a.token);
  assert.equal(readLock(d, 'feature/x'), null);
});

test('鎖：不同分支各自獨立，可由不同帳號並行', () => {
  const d = tmp();
  acquire(d, 'feature/x', 'A');
  acquire(d, 'feature/y', 'B');
  assert.equal(readLock(d, 'feature/x').holder, 'A');
  assert.equal(readLock(d, 'feature/y').holder, 'B');
});

test('鎖：損毀的鎖檔要報錯，不當作沒有鎖', () => {
  const d = tmp();
  acquire(d, 'b', 'A');
  writeFileSync(lockPath(d, 'b'), '{壞');
  assert.throws(() => readLock(d, 'b'), /鎖檔損毀/);
});

// 掃描第 11 項：舊檔名把非白名單字元都換成底線，feature/a 與 feature_a 共用一把鎖，
// 不同 worktree 互相阻擋，搭配同帳號問題還可能互相釋放
test('鎖：分支名稱只差在被替換的字元時，鎖檔不同、互不影響', () => {
  const d = tmp();
  assert.notEqual(lockPath(d, 'feature/a'), lockPath(d, 'feature_a'));
  const a = acquire(d, 'feature/a', 'A');
  const b = acquire(d, 'feature_a', 'B');
  assert.equal(readLock(d, 'feature/a').holder, 'A');
  assert.equal(readLock(d, 'feature_a').holder, 'B');
  assert.throws(() => release(d, 'feature_a', a.token), /不能釋放/);
  release(d, 'feature/a', a.token);
  assert.equal(readLock(d, 'feature/a'), null);
  assert.equal(readLock(d, 'feature_a').token, b.token);
});

test('鎖：鎖檔內容的分支與要讀的分支不符就報錯，不當成自己的鎖', () => {
  const d = tmp();
  acquire(d, 'feature/x', 'A');
  writeFileSync(lockPath(d, 'feature/y'), readFileSync(lockPath(d, 'feature/x')));
  assert.throws(() => readLock(d, 'feature/y'), /與 feature\/y 不符/);
  assert.throws(() => acquire(d, 'feature/y', 'B'), /不符/);
});

// 升級前留下的舊檔名鎖（多半是出錯停下、等人檢查的）不能因為換了檔名就被忽略
test('鎖：舊檔名的鎖仍會擋住新執行，unlock 可清除；其他分支碰撞過來的舊鎖不理會', () => {
  const d = tmp();
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'feature_x.json'), JSON.stringify({ branch: 'feature/x', holder: 'A', since: 't', turns: 0 }));
  assert.equal(readLock(d, 'feature/x').legacy, true);
  assert.throws(() => acquire(d, 'feature/x', 'B'), /舊格式鎖/);
  assert.equal(readLock(d, 'feature_x'), null);
  acquire(d, 'feature_x', 'B');
  assert.equal(unlock(d, 'feature/x').holder, 'A');
  assert.ok(!existsSync(join(d, 'feature_x.json')));
  acquire(d, 'feature/x', 'A');

  // 升級前就開始、鎖在舊檔名的執行，仍可用自己的 token 交棒與釋放
  writeFileSync(join(d, 'feature_y.json'), JSON.stringify({ branch: 'feature/y', holder: 'A', token: 't1', since: 't', turns: 0 }));
  assert.equal(transfer(d, 'feature/y', 't1', 'B').holder, 'B');
  assert.equal(JSON.parse(readFileSync(join(d, 'feature_y.json'), 'utf8')).legacy, undefined);
  release(d, 'feature/y', 't1');
  assert.equal(readLock(d, 'feature/y'), null);
});

function makeConfig(files) {
  const dir = tmp();
  mkdirSync(join(dir, 'sessions'));
  for (const [f, c] of Object.entries(files)) writeFileSync(join(dir, 'sessions', f), c);
  return dir;
}

test('鏡像：只複製活著的 session；已結束的鏡像會被清掉；對方原有檔案不被覆蓋或刪除', () => {
  const key = 'a'.repeat(64);
  const A = makeConfig({ '100.json': '{"pid":100}', [`100.${key}.key`]: 'k', '200.json': '{"pid":200}' });
  const B = makeConfig({ '100.json': '對方自己的同名檔', '999.json': '對方的 session' });
  const alive = (pid) => pid === 100;

  const plan = planMirror(A, B, 'A', alive);
  assert.deepEqual(plan.copy, [`100.${key}.key`]);
  assert.deepEqual(plan.skippedConflict, ['100.json']);
  applyMirror(plan);
  assert.equal(readFileSync(join(B, 'sessions', '100.json'), 'utf8'), '對方自己的同名檔');
  assert.equal(readFileSync(join(B, 'sessions', '999.json'), 'utf8'), '對方的 session');
  assert.ok(existsSync(join(B, 'sessions', `100.${key}.key`)));

  // 來源 session 結束後，只移除我們鏡像過的檔案
  const plan2 = planMirror(A, B, 'A', () => false);
  assert.deepEqual(plan2.remove, [`100.${key}.key`]);
  applyMirror(plan2);
  assert.ok(!existsSync(join(B, 'sessions', `100.${key}.key`)));
  assert.ok(existsSync(join(B, 'sessions', '999.json')));
});

test('鏡像：A 鏡像到 B 的檔案不會被 B 往回鏡像給 A（回音）', () => {
  const A = makeConfig({ '100.json': '{"pid":100}' });
  const B = makeConfig({});
  applyMirror(planMirror(A, B, 'A', () => true));
  const back = planMirror(B, A, 'B', () => true);
  assert.deepEqual(back.copy, []);
  assert.deepEqual(back.skippedConflict, []);
});

// 2026-11-16 的實際故障：account2 在上次同步後才開的背景 session 沒有被鏡像，account1 找不到它，
// 只能把訊息送到已移交對話的舊視窗而被扣住。持續同步靠的就是「下一輪會補上新 session 並更新舊內容」。
test('鏡像：下一輪同步會補上之後才開的 session，並更新已鏡像檔案的內容', () => {
  const A = makeConfig({ '100.json': '{"pid":100,"status":"idle"}' });
  const B = makeConfig({});
  applyMirror(planMirror(A, B, 'A', () => true));
  writeFileSync(join(A, 'sessions', '200.json'), '{"pid":200}');
  writeFileSync(join(A, 'sessions', '100.json'), '{"pid":100,"status":"busy"}');
  const next = planMirror(A, B, 'A', () => true);
  assert.deepEqual(next.copy.filter((f) => !next.mirrored.includes(f)), ['200.json']);
  applyMirror(next);
  assert.equal(readFileSync(join(B, 'sessions', '200.json'), 'utf8'), '{"pid":200}');
  assert.equal(readFileSync(join(B, 'sessions', '100.json'), 'utf8'), '{"pid":100,"status":"busy"}');
});

const ev = (result, isError) => JSON.stringify({ type: 'result', is_error: isError, result });
const asst = (text) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } });

test('判斷：只有符合上限樣式的失敗才算 limit，其餘失敗是 error', () => {
  const limit = parseStream([asst('做到一半'), ev('Claude usage limit reached. Resets at 5pm', true)].join('\n'));
  assert.equal(classify(limit, 1).kind, 'limit');
  assert.equal(classify(limit, 1).text, '做到一半');
  const other = parseStream(ev('Invalid API key', true));
  assert.equal(classify(other, 1).kind, 'error');
  assert.equal(classify([], 1).kind, 'error'); // 沒有 result 事件不可當成完成
  assert.equal(classify(parseStream(ev('ok', false)), 0).kind, 'done');
});

function harness(script) {
  const dir = tmp();
  const thread = join(dir, 'thread.md');
  writeFileSync(thread, '# 原內容\n');
  let t = 0;
  const calls = [];
  const opts = {
    branch: 'feature/x', worktree: 'wt', lockDir: join(dir, 'locks'), thread, start: 'A', task: '任務',
    runClaude: async (account, prompt) => {
      calls.push({ account, prompt });
      t += script[calls.length - 1].ms;
      return script[calls.length - 1].out;
    },
    gitStatus: () => ' M a.txt',
    now: () => new Date(1_000_000 + t),
  };
  return { opts, calls, thread };
}

test('輪流：A 到上限後交給 B，B 完成；交接寫進 thread、鎖已釋放', async () => {
  const { opts, calls, thread } = harness([
    { ms: 120_000, out: { kind: 'limit', text: '改到第三步' } },
    { ms: 120_000, out: { kind: 'done', text: '完成' } },
  ]);
  const r = await runLoop(opts);
  assert.equal(r.status, 'done');
  assert.deepEqual(calls.map((c) => c.account), ['A', 'B']);
  assert.match(calls[1].prompt, /Handoff/);
  assert.ok(!calls[0].prompt.includes('Handoff'));
  const md = readFileSync(thread, 'utf8');
  assert.ok(md.startsWith('# 原內容\n'));
  assert.match(md, /帳號 A 交給帳號 B/);
  assert.match(md, /改到第三步/);
  assert.equal(readLock(opts.lockDir, 'feature/x'), null);
});

test('輪流：兩個帳號都立刻碰到上限就停止，不空轉', async () => {
  const { opts, calls } = harness([
    { ms: 1_000, out: { kind: 'limit', text: '' } },
    { ms: 1_000, out: { kind: 'limit', text: '' } },
  ]);
  assert.equal((await runLoop(opts)).status, 'both-limited');
  assert.equal(calls.length, 2);
});

test('輪流：未知錯誤不換人，鎖保留給人檢查', async () => {
  const { opts, calls } = harness([{ ms: 5_000, out: { kind: 'error', text: '', detail: 'Invalid API key' } }]);
  const r = await runLoop(opts);
  assert.equal(r.status, 'error');
  assert.equal(calls.length, 1);
  assert.equal(readLock(opts.lockDir, 'feature/x').holder, 'A');
});

test('輪流：超過交棒上限停止', async () => {
  const long = (k) => ({ ms: 120_000, out: { kind: 'limit', text: k } });
  const { opts, calls } = harness([long('1'), long('2'), long('3')]);
  const r = await runLoop({ ...opts, maxSwitches: 2 });
  assert.equal(r.status, 'max-switches');
  assert.equal(calls.length, 3);
});

test('輪流：同一分支同時開兩個從 A 開始的執行，第二個被拒且不呼叫代理', async () => {
  let finish;
  const gate = new Promise((r) => { finish = r; });
  const { opts, calls } = harness([]);
  const first = runLoop({ ...opts, runClaude: async (account, prompt) => { calls.push({ account, prompt }); await gate; return { kind: 'done', text: '完成' }; } });
  await assert.rejects(runLoop({ ...opts, runClaude: async () => assert.fail('第二個執行不該開始工作') }), /不可再開一個執行/);
  finish();
  assert.equal((await first).status, 'done');
  assert.equal(calls.length, 1);
  assert.equal(readLock(opts.lockDir, 'feature/x'), null);
});

test('交接：thread 不存在要報錯，不默默建立', () => {
  assert.throws(() => appendHandoff(join(tmp(), '無.md'), {}), /找不到 thread/);
});
