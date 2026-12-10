// D261 的「公開路徑寫錯」變體：複製基準系統到這次執行新建的暫存目錄，把入口目錄 publicPaths 的一條改掉，交給 use 判讀，
// 結束（含丟錯）後只刪掉這個暫存目錄。不寫入、不刪除工作目錄內任何既有的東西。
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * @template T
 * @param {string} baselineSystem 基準系統目錄（只讀）
 * @param {{from: string, to: string}} replace
 * @param {(system: string, publicPaths: string[]) => T} use
 * @returns {T}
 */
export function withPublicPathVariant(baselineSystem, replace, use) {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'd261-variant-'));
  try {
    const system = path.join(temp, 'system');
    cpSync(baselineSystem, system, { recursive: true });
    const file = path.join(system, 'permissions/entry_points.json');
    const directory = JSON.parse(readFileSync(file, 'utf8'));
    if (!directory.publicPaths.includes(replace.from)) throw new Error(`基準系統的公開路徑沒有 ${replace.from}，變形不成立`);
    directory.publicPaths = directory.publicPaths.map(/** @param {string} entry */ entry => (entry === replace.from ? replace.to : entry));
    writeFileSync(file, `${JSON.stringify(directory, null, 2)}\n`);
    return use(system, directory.publicPaths);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
