// 設定收斂 M1：基線清單加目錄覆寫的合併規則只剩 libs/kit-catalog/catalog.mjs 一份。
// 以前四處各寫一份時，kitCheck.test.mjs 用「兩份實作算出同一個答案」互相對照；收斂後所有使用者共用一份，
// 載入器寫錯時它們會一起錯而彼此仍然相等。所以這裡補兩種保險：
// 一、規則測試：用小型假資料逐條說明合併規則，載入器改錯會在這裡失敗。
// 二、golden：真實目錄的結果逐筆寫死。改 Kit 清單或覆寫時必須回來改這裡，等於每次目錄變動都有人看過結果。
import { expect, test } from 'vitest';
import { catalogKits, packagedKitVersion, readCatalogSources, requiredKitIds } from '../../../libs/kit-catalog/node.mjs';
import { catalogData, composerMinimum, declaredDependencies } from '../../../services/package/kit-check.mjs';
import { policyData } from '../../../services/preview/assemble.mjs';
import { kits } from './catalog';

const suite = { kits: [
  { id: 'core-kit', displayName: '核心', businessCapability: '基線文字', required: true, dependencies: [] },
  { id: 'old-auth-kit', displayName: '舊登入', businessCapability: '已廢除', required: true, dependencies: ['core-kit'] },
  { id: 'report-kit', displayName: '報表', businessCapability: '基線文字', version: '2.0.0', dependencies: ['core-kit', 'old-auth-kit'] },
] };
const overlay = {
  version: 'shared-1', replacements: { 'old-auth-kit': 'new-auth-kit' }, extraDependencies: { 'report-kit': ['new-auth-kit', 'chart-kit'] },
  presentation: { 'core-kit': { displayName: '系統基本功能', businessCapability: '業務說明' } },
  add: [{ id: 'new-auth-kit', displayName: '新登入', businessCapability: '取代舊登入', version: '0.1.0', required: false, dependencies: ['core-kit'] },
    { id: 'chart-kit', displayName: '圖表', businessCapability: '畫圖', dependencies: [] }],
};

test('被取代的 Kit 不出現在目錄，指向它的相依改指向取代者：否則已廢除的 Kit 會被當成必選或缺少的相依', () => {
  const result = catalogKits(suite, overlay);
  expect(result.map(k => k.id)).toEqual(['core-kit', 'report-kit', 'new-auth-kit', 'chart-kit']);
  expect(result.flatMap(k => k.dependencies)).not.toContain('old-auth-kit');
  // old-auth-kit 在基線是必要的，但它已被取代；取代者是否必要由覆寫自己決定，不繼承。
  expect(requiredKitIds(suite, overlay)).toEqual(['core-kit']);
});

test('覆寫補上的相依併入且不重複：前端實際需要而基線沒寫的相依，要讓選 Kit 與組裝都看得到', () => {
  expect(catalogKits(suite, overlay).find(k => k.id === 'report-kit')?.dependencies).toEqual(['core-kit', 'new-auth-kit', 'chart-kit']);
});

test('顯示文字用覆寫的業務語言，其餘欄位保留基線原值', () => {
  expect(catalogKits(suite, overlay).find(k => k.id === 'core-kit')).toMatchObject({ displayName: '系統基本功能', businessCapability: '業務說明', required: true });
  expect(catalogKits(suite, overlay).find(k => k.id === 'report-kit')).toMatchObject({ displayName: '報表', businessCapability: '基線文字' });
});

test('版本：Kit 自己寫了就用自己的，沒寫才用覆寫的共用版本；流程描述與手冊都以這個版本對應', () => {
  expect(Object.fromEntries(catalogKits(suite, overlay).map(k => [k.id, k.version])))
    .toEqual({ 'core-kit': 'shared-1', 'report-kit': '2.0.0', 'new-auth-kit': '0.1.0', 'chart-kit': 'shared-1' });
});

test('合併不改動輸入：基線清單是唯讀副本', () => {
  const before = JSON.stringify([suite, overlay]);
  catalogKits(suite, overlay);
  expect(JSON.stringify([suite, overlay])).toBe(before);
});

test('系統包組裝的版本規則維持原樣（只查基線清單）；它與目錄版本的差異由 C2 的已知不一致清單追蹤', () => {
  expect(packagedKitVersion(suite, overlay, 'report-kit')).toEqual({ version: '2.0.0', versionSource: 'kit-manifest' });
  expect(packagedKitVersion(suite, overlay, 'core-kit')).toEqual({ version: 'shared-1', versionSource: 'config/kits/overlay.json' });
  expect(packagedKitVersion(suite, overlay, 'new-auth-kit')).toEqual({ version: 'shared-1', versionSource: 'config/kits/overlay.json' });
});

// 逐筆寫死的真實目錄（2026-12-02，由收斂前 main c4fa69c 的 kit-check.mjs 舊實作算出）：[id, 版本, 是否必要, 相依]。
const GOLDEN = [
  ['platform-core-kit', 'c4b2b7b-ui.1', true, []],
  ['station-data-link-kit', 'c4b2b7b-ui.1', true, ['platform-core-kit', 'entry-permission-kit']],
  ['upload-validation-kit', 'c4b2b7b-ui.1', true, ['platform-core-kit', 'entry-permission-kit', 'generic-forms-kit']],
  ['import-pipeline-kit', 'c4b2b7b-ui.1', false, ['platform-core-kit', 'entry-permission-kit', 'station-data-link-kit']],
  ['query-traceability-kit', 'c4b2b7b-ui.1', false, ['platform-core-kit', 'entry-permission-kit', 'station-data-link-kit']],
  ['analytics-kit', 'c4b2b7b-ui.1', false, ['platform-core-kit', 'entry-permission-kit', 'station-data-link-kit', 'upload-validation-kit']],
  ['station-admin-kit', 'c4b2b7b-ui.1', false, ['platform-core-kit', 'entry-permission-kit', 'station-data-link-kit']],
  ['audit-edit-kit', 'c4b2b7b-ui.1', false, ['platform-core-kit', 'entry-permission-kit', 'station-data-link-kit']],
  ['logs-ops-kit', 'c4b2b7b-ui.1', false, ['platform-core-kit', 'entry-permission-kit']],
  ['mod-subscription-kit', 'c4b2b7b-ui.1', false, ['platform-core-kit', 'entry-permission-kit']],
  ['generic-forms-kit', 'c4b2b7b-ui.1', false, ['platform-core-kit', 'entry-permission-kit', 'station-data-link-kit', 'audit-edit-kit']],
  ['entry-permission-kit', '0.1.0', false, ['platform-core-kit']],
  ['factory-core-kit', '0.1.0', false, ['platform-core-kit', 'entry-permission-kit']],
  ['analytical-four-kit', '0.1.0', false, ['platform-core-kit', 'entry-permission-kit', 'query-traceability-kit']],
];

test('golden：真實目錄的 Kit、版本、必要與相依與逐筆寫死的結果相同', () => {
  const { suite: realSuite, overlay: realOverlay } = readCatalogSources();
  expect(catalogKits(realSuite, realOverlay).map(k => [k.id, k.version, !!k.required, k.dependencies])).toEqual(GOLDEN);
  expect(composerMinimum(catalogData())).toEqual(['audit-edit-kit', 'entry-permission-kit', 'generic-forms-kit', 'import-pipeline-kit',
    'platform-core-kit', 'station-data-link-kit', 'upload-validation-kit']);
});

test('Composer、kit-check、預覽組裝看到的是同一份目錄：三者不一致時，畫面選得出來的組合會組不出系統', async () => {
  const expected = Object.fromEntries(GOLDEN.map(([id, , , dependencies]) => [id, dependencies]));
  expect(Object.fromEntries(kits.map(k => [k.id, k.dependencies]))).toEqual(expected);
  expect(Object.fromEntries(declaredDependencies(catalogData()))).toEqual(expected);
  const policy = await policyData({ included: [] });
  expect(Object.fromEntries(Object.entries(policy.kits).map(([id, k]) => [id, k.dependencies]))).toEqual(expected);
  expect(Object.fromEntries(kits.map(k => [k.id, k.version]))).toEqual(Object.fromEntries(GOLDEN.map(([id, version]) => [id, version])));
});
