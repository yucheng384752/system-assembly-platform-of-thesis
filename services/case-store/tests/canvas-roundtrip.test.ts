// @vitest-environment node
import { afterEach, expect, it } from 'vitest';
import { bundleToCanvas, canvasToBundle } from '../../../apps/composer-gui/src/canvasBundle';
import { bundleInput } from '../../../apps/composer-gui/src/canvasBundle.fixture';
import { exportAovGraph } from '../../../apps/composer-gui/src/workflowGraph';
import legacyBundle from '../../../fixtures/aov-merge/bundle/v1.valid.json';
import cProject from '../../../fixtures/aov-merge/c/project.valid.json';
import { canonicalJson, contentSha256, validateAovBundle, type AovBundle } from '../../../libs/aov-integration';
import { emptyProjectDetails } from '../../../libs/aov-integration/projectDetails';
import { openCaseStore, type FlowCase, type FlowVersion } from '../../../libs/case-store';
import { handle } from '../src/handler';
import { asOldVersion } from '../../../apps/composer-gui/src/oldVersion.fixture';

const cleanup: (() => void)[] = [];
afterEach(() => { for (const clean of cleanup.splice(0).reverse()) clean(); });
function service() {
  const store = openCaseStore(':memory:'); cleanup.push(() => store.close());
  return (method: string, path: string, body: unknown = null) => handle(store, { method, path, body });
}
const save = (text: string, expectedParent: number | null) => ({ expectedParent, content: text, changeReason: '由畫布保存', author: '測試者' });

// D230, thread 20261127-case-store-canvas-link section 2.5. "Same" means:
//   1. the flow document the reloaded canvas exports equals the one the original canvas exports (factories, production logics,
//      nodes, sequence and dataflow lines, positions, forms, relations), compared with object keys sorted;
//   2. a bundle made again from the reloaded canvas with the same project name, identifier and version has the same flow
//      document, project and bindings as the first one.
// The loss report is outside "same": what the project could not carry was left behind at the first save.
//
// Why it matters: the case library is where a verified flow is kept for years. If drawing, saving and loading back changed
// the flow (a dropped data line, a moved node, a node whose material setting came back different), every later version
// would be built on something nobody verified, and the version history would describe a flow that was never on a canvas.
it('畫布 → 整合包 → 案例庫（伺服器自己驗證）→ 下載 → 匯回畫布，流程內容相同', async () => {
  const call = service();
  const input = bundleInput();
  const first = await canvasToBundle(input);
  if (!first.ok) throw new Error(first.issues.join('；'));

  const flowCase = (await call('POST', '/cases', { name: '錫棒入庫' })).body as FlowCase;
  const saved = await call('POST', `/cases/${flowCase.case_id}/versions`, save(first.text, null));
  expect(saved.status, JSON.stringify(saved.body)).toBe(201);
  const report = JSON.parse((saved.body as FlowVersion).verified_report) as { passed: boolean; steps: { name: string; ok: boolean }[] };
  expect(report.steps, '保存的門檻是伺服器自己跑的整合包檢查與規則編譯').toEqual([{ name: 'bundle', ok: true }, { name: 'compile', ok: true }]);

  const downloaded = ((await call('GET', `/cases/${flowCase.case_id}/versions/1`)).body as FlowVersion).content;
  const loaded = await bundleToCanvas(downloaded);
  expect(canonicalJson(JSON.parse(exportAovGraph(loaded.value)))).toBe(canonicalJson(JSON.parse(exportAovGraph(input.doc))));
  expect(loaded.value.graphs.find(g => g.id === 'sub')!.edges.filter(e => e.kind === 'dataflow')).toEqual([{ id: 'sub-data', from: 's1', to: 's2', kind: 'dataflow', formIds: [] }]);

  const second = await canvasToBundle({ ...input, doc: loaded.value, details: loaded.details!, forms: loaded.forms! });
  if (!second.ok) throw new Error(second.issues.join('；'));
  for (const part of ['platform', 'aov', 'bindings'] as const) expect(canonicalJson(second.bundle[part]), part).toBe(canonicalJson(first.bundle[part]));
  expect(second.bundle.migrationReport.map(r => r.sourcePath), '第二次保存只剩「其他生產邏輯只保存流程」這一項').toEqual(['/platform/factories']);

  // The reloaded canvas can be saved as the next version of the same case, and version 1 is still what was stored.
  const next = await call('POST', `/cases/${flowCase.case_id}/versions`, save(second.text, 1));
  expect(next.status, JSON.stringify(next.body)).toBe(201);
  expect(((await call('GET', `/cases/${flowCase.case_id}/versions/1`)).body as FlowVersion).content).toBe(downloaded);
});

// Why it matters: the versions people saved before this change are version 5 bundles. They are the history the case library
// exists to keep; a format step forward must not make them unreadable or unloadable.
it('案例庫裡的第 5 版整合包照舊可存可讀，下載後可以匯回畫布', async () => {
  const call = service();
  // Same construction the service tests use: the fixture's flow with a project the core compiler accepts.
  const bundle = structuredClone(legacyBundle) as AovBundle;
  bundle.aov = structuredClone(cProject) as unknown as AovBundle['aov'];
  bundle.bindings = { nodes: [], forms: [], actions: [] };
  const parts: [string, unknown][] = [['platform.json', bundle.platform], ['aov.json', bundle.aov], ['bindings.json', bundle.bindings],
    ['migration-report.json', bundle.migrationReport], ...bundle.libraries.map((lib, i): [string, unknown] => [`libraries/${i}.json`, lib])];
  bundle.manifest = await Promise.all(parts.map(async ([path, part]) => ({ path, sha256: await contentSha256(part), sourceProject: 'synthetic', sourceVersion: '1' })));

  const flowCase = (await call('POST', '/cases', { name: '舊版本' })).body as FlowCase;
  const saved = await call('POST', `/cases/${flowCase.case_id}/versions`, save(JSON.stringify(bundle), null));
  expect(saved.status, JSON.stringify(saved.body)).toBe(201);
  const stored = (await call('GET', `/cases/${flowCase.case_id}/versions/1`)).body as FlowVersion;
  expect(stored.content).toBe(canonicalJson(bundle));
  expect((JSON.parse(stored.content) as AovBundle).platform.version, '存入的內容不被改寫成第 6 版').toBe(5);

  const loaded = await bundleToCanvas(stored.content);
  expect(asOldVersion(loaded.value, 5)).toEqual(legacyBundle.platform);
  expect(loaded.details, '不是畫布產生的專案不被猜成節點細項').toEqual(emptyProjectDetails);
  expect(loaded.notices.some(n => n.includes('只匯入流程；節點細項與表單庫已清空，原本畫布上的設定不再套用'))).toBe(true);
});

// Why it matters: the threshold for a version is the server's own verification (D180), and it has two gates: the bundle
// contract and the core rule compile. This bundle passes the first gate on purpose (asserted below), so the test fails if the
// server ever stops running the compile: a flow that breaks a rule would then be stored as a verified version.
it('整合包檢查通過但規則編譯不過的內容被伺服器拒絕，案例沒有多出版本', async () => {
  const call = service();
  const made = await canvasToBundle(bundleInput());
  if (!made.ok) throw new Error(made.issues.join('；'));
  const broken = structuredClone(made.bundle);
  // A line to a node that does not exist: the bundle contract does not look inside the project, the core rules do.
  const flows = broken.aov.flows as { id: string; from: { node: string; port: string }; to: { node: string; port: string } }[];
  flows.push({ ...structuredClone(flows[0]), id: 'to-nowhere', to: { node: 'no-such-node', port: 'in' } });
  const parts: [string, unknown][] = [['platform.json', broken.platform], ['aov.json', broken.aov], ['bindings.json', broken.bindings], ['migration-report.json', broken.migrationReport]];
  broken.manifest = await Promise.all(parts.map(async ([path, part]) => ({ path, sha256: await contentSha256(part), sourceProject: 'synthetic', sourceVersion: '1' })));
  const flowCase = (await call('POST', '/cases', { name: '案例' })).body as FlowCase;
  expect((await validateAovBundle(JSON.stringify(broken))).ok, '整合包檢查本身是通過的').toBe(true);
  const refused = await call('POST', `/cases/${flowCase.case_id}/versions`, save(JSON.stringify(broken), null));
  expect(refused.status).toBe(422);
  const body = refused.body as { errors: { code: string }[]; report: { passed: boolean; steps: { name: string; ok: boolean }[] } };
  expect(body.errors.map(e => e.code)).toEqual(['E-NOT-VERIFIED']);
  expect(body.report.passed).toBe(false);
  expect(body.report.steps).toEqual([{ name: 'bundle', ok: true }, { name: 'compile', ok: false }]);
  expect((await call('GET', `/cases/${flowCase.case_id}/versions`)).body).toEqual([]);
});
