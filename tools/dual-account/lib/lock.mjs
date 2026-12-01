// 嚴格輪流：同一個分支（工作樹）同一時間只有一個執行（run）可寫檔。
// 不同分支各有各的鎖，所以不同 worktree 可以並行。
// 鎖放在 git common dir（所有 worktree 共用、不進版控），而不是 mailbox。
// 鎖的身分是本次執行的 token，不是帳號：同一個帳號開兩個 run 也會被擋；
// 交棒與釋放必須拿著取得鎖時的 token，避免另一個執行（即使同帳號）動到別人的鎖。
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// 檔名 = 可讀的前綴 + 完整分支名稱的 sha256：前綴只給人看，唯一性靠 hash，
// 所以 feature/a 與 feature_a 不會落在同一個檔案。
const slug = (branch) => branch.replace(/[^A-Za-z0-9._-]+/g, '_');
const hash = (branch) => createHash('sha256').update(branch, 'utf8').digest('hex');
export const lockPath = (lockDir, branch) => join(lockDir, `${slug(branch).slice(0, 60)}.${hash(branch)}.json`);
// 舊版檔名（只有 slug，會碰撞）；只為了認出升級前留下的鎖
const legacyLockPath = (lockDir, branch) => join(lockDir, `${slug(branch)}.json`);

function parseLock(p) {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch (e) {
    throw new Error(`鎖檔損毀，請人工確認後刪除：${p}（${e.message}）`);
  }
}

// 找出本分支的鎖檔。新檔名的內容必須是本分支，不符就報錯，不當成自己的鎖；
// 舊檔名只有在內容的 branch 正好是本分支時才算（其他分支碰撞過來的舊鎖不理會）。
function findLock(lockDir, branch) {
  const p = lockPath(lockDir, branch);
  if (existsSync(p)) {
    const lock = parseLock(p);
    if (lock?.branch !== branch) {
      throw new Error(`鎖檔內容的分支（${lock?.branch}）與 ${branch} 不符，請人工確認：${p}`);
    }
    return { path: p, lock };
  }
  const old = legacyLockPath(lockDir, branch);
  if (existsSync(old)) {
    const lock = parseLock(old);
    if (lock?.branch === branch) return { path: old, lock: { ...lock, legacy: true } };
  }
  return null;
}

export function readLock(lockDir, branch) {
  return findLock(lockDir, branch)?.lock ?? null;
}

// 新執行一律排他建立（wx）：鎖已存在就失敗，不論持有者是哪個帳號。
// 上一個執行出錯留下的鎖，要由人確認後用 unlock 清掉再重跑（明確的接續路徑）。
export function acquire(lockDir, branch, holder, now = new Date()) {
  mkdirSync(lockDir, { recursive: true });
  const next = { branch, holder, token: randomUUID(), since: now.toISOString(), turns: 0 };
  const legacy = findLock(lockDir, branch);
  if (legacy?.lock.legacy) {
    throw new Error(`分支 ${branch} 有升級前留下的舊格式鎖（帳號 ${legacy.lock.holder}）：${legacy.path}；確認上一個執行已停止後用 unlock 清除再重跑`);
  }
  try {
    writeFileSync(lockPath(lockDir, branch), JSON.stringify(next, null, 2), { flag: 'wx' });
  } catch (e) {
    if (e.code !== 'EEXIST') throw new Error(`取得鎖失敗：${e.message}`);
    const cur = readLock(lockDir, branch);
    throw new Error(
      `分支 ${branch} 已有執行持有鎖（帳號 ${cur?.holder ?? '不明'}，自 ${cur?.since ?? '不明'}），帳號 ${holder} 不可再開一個執行；`
      + '若確認上一個執行已停止，先用 unlock 清除再重跑',
    );
  }
  return next;
}

function assertOwner(cur, token, branch, action) {
  if (typeof token !== 'string' || token === '' || !cur || cur.token !== token) {
    throw new Error(`本次執行不是分支 ${branch} 鎖的持有者，不能${action}`);
  }
}

// 只有持有 token 的執行能交棒；token 隨鎖保留（同一個執行換帳號繼續）。
// 寫回找到的那個檔案：升級前就開始的執行，其鎖在舊檔名，也要能交棒與釋放。
export function transfer(lockDir, branch, token, to, now = new Date()) {
  const found = findLock(lockDir, branch);
  assertOwner(found?.lock, token, branch, '交棒');
  const { legacy, ...cur } = found.lock;
  const next = { ...cur, holder: to, since: now.toISOString(), turns: cur.turns + 1 };
  const p = found.path;
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(next, null, 2));
  renameSync(tmp, p);
  return next;
}

export function release(lockDir, branch, token) {
  const found = findLock(lockDir, branch);
  if (!found) return;
  assertOwner(found.lock, token, branch, '釋放');
  rmSync(found.path);
}

// 人工清除（cli 的 unlock）：不核對 token，只在人確認上一個執行已停止後使用。
export function unlock(lockDir, branch) {
  const found = findLock(lockDir, branch);
  if (!found) return null;
  rmSync(found.path);
  return found.lock;
}
