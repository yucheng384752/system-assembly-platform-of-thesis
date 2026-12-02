// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { bundleToCanvas, canvasToBundle, NON_MATERIAL_PATH } from '../../../apps/composer-gui/src/canvasBundle';
import { exportAovGraph, importAovGraph } from '../../../apps/composer-gui/src/workflowGraph';
import faAfter from '../../../docs/thesis-case/form-analysis-compare/form-analysis-after.aov.json';
import faBefore from '../../../docs/thesis-case/form-analysis-compare/form-analysis-before.aov.json';
import { canonicalJson, type AovBundle } from '../../../libs/aov-integration';
import { emptyFormLibrary } from '../../../libs/aov-integration/formLibrary';
import { emptyProjectDetails } from '../../../libs/aov-integration/projectDetails';
import { openCaseStore, type FlowCase, type FlowVersion } from '../../../libs/case-store';
import { handle } from '../src/handler';

// D242。為什麼重要：Form-analysis 使用 AoV 前後的兩份流程是論文的重要比較（D241），user 要它們存進案例庫。
// 這兩份流程的步驟是登入、上傳、查詢這類操作，沒有物料流；案例庫要保存的是「畫布上的那一份流程」，不是替它編出來的物料流。
// 這裡用真的資料檔（暫存資料夾，不是 data/case-store.sqlite3）走完整條路：畫布 → 整合包 → 伺服器自己驗證 → 寫入 →
// 關閉後重新開啟 → 讀回 → 匯回畫布。任何一步把流程改掉、或沒宣告也放行，測試就會失敗。
const cleanup: (() => void)[] = [];
afterEach(() => { for (const clean of cleanup.splice(0).reverse()) clean(); });
function database() {
  const dir = mkdtempSync(path.join(tmpdir(), 'case-store-non-material-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'case-store.sqlite3');
}
function service(file: string) {
  const store = openCaseStore(file);
  let open = true;
  const close = () => { if (open) { open = false; store.close(); } };
  cleanup.push(close);
  return { call: (method: string, route: string, body: unknown = null) => handle(store, { method, path: route, body }), close };
}
const canvas = (doc: unknown) => ({ doc: importAovGraph(JSON.stringify(doc)).value, details: emptyProjectDetails, forms: emptyFormLibrary,
  factoryId: '', graphId: '', projectId: 'form-analysis', projectName: 'Form-analysis', version: 1 });
const FLOWS: [string, unknown][] = [['Form-analysis 使用 AoV 前', faBefore], ['Form-analysis 使用 AoV 加 Kit 後', faAfter]];

it('使用前與使用後兩份流程宣告沒有物料流後，各存成一個案例的版本 1，關閉再開啟後讀回的流程與原檔相同', async () => {
  const file = database();
  const first = service(file);
  const stored: { caseId: string; text: string }[] = [];
  for (const [name, doc] of FLOWS) {
    const made = await canvasToBundle({ ...canvas(doc), nonMaterial: true });
    if (!made.ok) throw new Error(made.issues.join('；'));
    const flowCase = (await first.call('POST', '/cases', { name })).body as FlowCase;
    const saved = await first.call('POST', `/cases/${flowCase.case_id}/versions`, { expectedParent: null, content: made.text, changeReason: '初版', author: '測試者' });
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    const report = JSON.parse((saved.body as FlowVersion).verified_report) as { passed: boolean; steps: { name: string; ok: boolean }[] };
    expect(report.passed).toBe(true);
    expect(report.steps).toEqual([{ name: 'bundle', ok: true }, { name: 'compile', ok: true }]);
    stored.push({ caseId: flowCase.case_id, text: made.text });
  }
  first.close();

  // 重新開啟同一個資料檔：讀到的是寫進檔案的內容，不是記憶體裡的物件。
  const second = service(file);
  expect(((await second.call('GET', '/cases')).body as FlowCase[]).map(c => c.name).sort()).toEqual(FLOWS.map(([name]) => name).sort());
  for (const [i, [, doc]] of FLOWS.entries()) {
    const version = (await second.call('GET', `/cases/${stored[i].caseId}/versions/1`)).body as FlowVersion;
    expect(version.content).toBe(canonicalJson(JSON.parse(stored[i].text)));
    const bundle = JSON.parse(version.content) as AovBundle;
    const original = importAovGraph(JSON.stringify(doc)).value;
    expect(canonicalJson(bundle.platform)).toBe(canonicalJson(JSON.parse(exportAovGraph(original))));
    expect(bundle.platform.graphs.flatMap(g => g.nodes).filter(n => n.kind === 'node')).toHaveLength(52);
    expect(bundle.platform.factories[0].logicGraphIds).toHaveLength(6);
    // 沒有替任何節點編物料流類別，宣告留在版本裡。
    expect(bundle.aov.nodes).toEqual([]);
    expect(bundle.migrationReport.map(r => r.sourcePath)).toEqual([NON_MATERIAL_PATH]);
    const loaded = await bundleToCanvas(version.content);
    expect(canonicalJson(JSON.parse(exportAovGraph(loaded.value)))).toBe(canonicalJson(JSON.parse(exportAovGraph(original))));
  }
});

it('沒有宣告時，同一份流程組不出整合包，案例庫沒有多出版本', async () => {
  const { call } = service(database());
  const flowCase = (await call('POST', '/cases', { name: '沒有宣告' })).body as FlowCase;
  const made = await canvasToBundle({ ...canvas(faBefore), factoryId: 'login', graphId: 'login' });
  expect(made.ok).toBe(false);
  expect(!made.ok && made.issues.every(issue => issue.includes('還沒有設定物料流類別'))).toBe(true);
  expect((await call('GET', `/cases/${flowCase.case_id}/versions`)).body).toEqual([]);
});
