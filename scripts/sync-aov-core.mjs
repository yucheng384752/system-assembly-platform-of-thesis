// Copies the core of aov-project into libs/aov-core as a pinned snapshot (D103) and records where it came from.
// Usage: node scripts/sync-aov-core.mjs <path to aov-project>   (a dev tool; nothing at runtime depends on that path)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const source = process.argv[2];
if (!source) { console.error('用法：node scripts/sync-aov-core.mjs <aov-project 路徑>'); process.exit(2); }
const from = resolve(source, 'packages/core/src');
const to = resolve(import.meta.dirname, '../libs/aov-core');

// Hash line endings as LF so a CRLF checkout on Windows still matches the recorded value.
const lfHash = (/** @type {Buffer} */ buffer) => createHash('sha256').update(buffer.toString('utf8').split(String.fromCharCode(13, 10)).join(String.fromCharCode(10))).digest('hex');

/** @param {string} dir @returns {string[]} */
const list = dir => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? list(path) : path.endsWith('.ts') ? [path] : [];
}).sort();

const git = (/** @type {string[]} */ ...args) => execFileSync('git', ['-c', `safe.directory=${resolve(source).split(sep).join('/')}`, '-C', resolve(source), ...args], { encoding: 'utf8' }).trim();
let commit; let dirty;
try { commit = git('rev-parse', 'HEAD'); dirty = git('status', '--porcelain', '--', 'packages/core/src') !== ''; }
catch { console.error('來源不是 git 專案，無法記錄版本；請先在 aov-project 建立提交。'); process.exit(1); }
if (dirty) { console.error('來源的 packages/core/src 有未提交變更，請先提交再同步，否則版本紀錄不可信。'); process.exit(1); }

/** @type {string | undefined} */
let temporary;
let backedUp = false;
const backup = to + '.bak';
try {
  if (!existsSync(from) || !statSync(from).isDirectory()) throw new Error(`來源目錄不存在或不是目錄：${from}`);
  const paths = list(from);
  if (!paths.length) throw new Error(`來源目錄沒有 TypeScript 檔案：${from}`);
  if (existsSync(backup)) throw new Error(`備份目錄已存在，請先確認並處理：${backup}`);
  mkdirSync(join(to, '..'), { recursive: true });
  const staging = mkdtempSync(to + '.tmp-');
  temporary = staging;
  const files = paths.map(path => {
    const rel = relative(from, path).split(sep).join('/');
    const target = join(staging, rel);
    mkdirSync(join(target, '..'), { recursive: true });
    cpSync(path, target);
    return { path: rel, sha256: lfHash(readFileSync(target)) };
  });
  writeFileSync(join(staging, 'VERSION.json'), JSON.stringify({
    note: '固定版本快照，請勿手動修改；以 scripts/sync-aov-core.mjs 重新同步（D103）。',
    source: 'aov-project/packages/core/src', commit, files,
  }, null, 2) + '\n', 'utf8');
  // Keep the old snapshot recoverable until the replacement rename succeeds.
  if (existsSync(to)) { renameSync(to, backup); backedUp = true; }
  renameSync(staging, to);
  temporary = undefined;
  console.log(`已複製 ${files.length} 個檔案，來源提交 ${commit.slice(0, 7)}`);
} catch (failure) {
  console.error(`同步失敗：${failure instanceof Error ? failure.message : String(failure)}`);
  if (backedUp) {
    try { renameSync(backup, to); }
    catch { console.error(`無法還原目錄，原快照保留於：${backup}`); }
  }
  if (temporary) {
    try { rmSync(temporary, { recursive: true, force: true }); }
    catch { console.error(`無法清除暫存目錄，請手動處理：${temporary}`); }
  }
  process.exit(1);
}
if (backedUp) {
  try { rmSync(backup, { recursive: true, force: true }); }
  catch { console.error(`新快照已完成，但無法清除備份目錄：${backup}`); process.exit(1); }
}
