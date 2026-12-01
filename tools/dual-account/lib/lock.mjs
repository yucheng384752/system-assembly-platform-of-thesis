// 嚴格輪流：同一個分支（工作樹）同一時間只有一個執行（run）可寫檔。
// 不同分支各有各的鎖，所以不同 worktree 可以並行。
// 鎖放在 git common dir（所有 worktree 共用、不進版控），而不是 mailbox。
// 鎖的身分是本次執行的 token，不是帳號：同一個帳號開兩個 run 也會被擋；
// 交棒與釋放必須拿著取得鎖時的 token，避免另一個執行（即使同帳號）動到別人的鎖。
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const slug = (branch) => branch.replace(/[^A-Za-z0-9._-]+/g, '_');
export const lockPath = (lockDir, branch) => join(lockDir, `${slug(branch)}.json`);

export function readLock(lockDir, branch) {
  const p = lockPath(lockDir, branch);
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch (e) {
    throw new Error(`鎖檔損毀，請人工確認後刪除：${p}（${e.message}）`);
  }
}

// 新執行一律排他建立（wx）：鎖已存在就失敗，不論持有者是哪個帳號。
// 上一個執行出錯留下的鎖，要由人確認後用 unlock 清掉再重跑（明確的接續路徑）。
export function acquire(lockDir, branch, holder, now = new Date()) {
  mkdirSync(lockDir, { recursive: true });
  const next = { branch, holder, token: randomUUID(), since: now.toISOString(), turns: 0 };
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
export function transfer(lockDir, branch, token, to, now = new Date()) {
  const cur = readLock(lockDir, branch);
  assertOwner(cur, token, branch, '交棒');
  const next = { ...cur, holder: to, since: now.toISOString(), turns: cur.turns + 1 };
  const p = lockPath(lockDir, branch);
  const tmp = `${p}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(next, null, 2));
  renameSync(tmp, p);
  return next;
}

export function release(lockDir, branch, token) {
  const cur = readLock(lockDir, branch);
  if (!cur) return;
  assertOwner(cur, token, branch, '釋放');
  rmSync(lockPath(lockDir, branch));
}

// 人工清除（cli 的 unlock）：不核對 token，只在人確認上一個執行已停止後使用。
export function unlock(lockDir, branch) {
  const cur = readLock(lockDir, branch);
  if (!cur) return null;
  rmSync(lockPath(lockDir, branch));
  return cur;
}
