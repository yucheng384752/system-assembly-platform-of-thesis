// 消融的 D261 變體（docs/verification/generated-tests/public-path-variant.mjs）的目錄生命週期。
// 為什麼重要：run-ablation.mjs 不加 --write 時承諾不寫入；舊版把變體建在工作目錄並先遞迴刪除同名目錄，重跑會刪掉既有證據。
// 這裡確認變體只建在本次新建的暫存目錄、結束（含丟錯）後只清掉它，工作目錄內預先放的檔案原封不動。
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withPublicPathVariant } from '../../../docs/verification/generated-tests/public-path-variant.mjs';

/** 工作目錄裡所有檔案的相對路徑與內容。 @param {string} root */
function snapshot(root) {
  /** @type {Record<string, string>} */
  const files = {};
  const walk = (/** @type {string} */ dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else files[path.relative(root, full)] = readFileSync(full, 'utf8');
    }
  };
  walk(root);
  return files;
}

test('the D261 variant is built in a temporary directory of its own and leaves the work directory untouched', () => {
  const work = mkdtempSync(path.join(os.tmpdir(), 'ablation-work-'));
  try {
    const baseline = path.join(work, 'baseline/system');
    mkdirSync(path.join(baseline, 'permissions'), { recursive: true });
    writeFileSync(path.join(baseline, 'permissions/entry_points.json'), JSON.stringify({ entryPoints: [], publicPaths: ['/healthz', '/api/auth/login'] }));
    // Evidence a previous run may have left under the variant's name: it must survive.
    mkdirSync(path.join(work, 'd261-public-path-wrong/system'), { recursive: true });
    writeFileSync(path.join(work, 'd261-public-path-wrong/marker.txt'), 'earlier evidence');
    const before = snapshot(work);

    let seen = '';
    const result = withPublicPathVariant(baseline, { from: '/api/auth/login', to: '/api/auth/me' }, (system, publicPaths) => {
      seen = system;
      assert.ok(path.relative(work, system).startsWith('..'), 'the variant is outside the work directory');
      assert.deepEqual(JSON.parse(readFileSync(path.join(system, 'permissions/entry_points.json'), 'utf8')).publicPaths, ['/healthz', '/api/auth/me']);
      return publicPaths;
    });
    assert.deepEqual(result, ['/healthz', '/api/auth/me']);
    assert.equal(existsSync(path.dirname(seen)), false, 'the temporary directory is removed afterwards');
    assert.deepEqual(snapshot(work), before, 'nothing in the work directory changed');

    assert.throws(() => withPublicPathVariant(baseline, { from: '/missing', to: '/x' }, () => assert.fail('not reached')), /公開路徑沒有 \/missing/);
    assert.throws(() => withPublicPathVariant(baseline, { from: '/healthz', to: '/x' }, system => { seen = system; throw new Error('judge failed'); }), /judge failed/);
    assert.equal(existsSync(path.dirname(seen)), false, 'removed after an error too');
    assert.deepEqual(snapshot(work), before);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
