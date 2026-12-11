import { expect, test } from 'vitest';
import faAfter from '../../../docs/thesis-case/form-analysis-compare/form-analysis-after.aov.json';
import faBefore from '../../../docs/thesis-case/form-analysis-compare/form-analysis-before.aov.json';
import legacyBundle from '../../../fixtures/aov-merge/bundle/v1.valid.json';
import { canonicalJson, contentSha256, validateAovBundle, type AovBundle } from '../../../libs/aov-integration';
import { emptyFormLibrary } from '../../../libs/aov-integration/formLibrary';
import { emptyProjectDetails } from '../../../libs/aov-integration/projectDetails';
import { convertCanvas } from '../../../libs/aov-integration/canvasToProject';
import { bundleToCanvas, canvasToBundle, NON_MATERIAL_PATH } from './canvasBundle';
import { bundleCanvas, bundleInput } from './canvasBundle.fixture';
import { importAny, importAnyFile } from './importAny';
import { exportAovGraph, importAovGraph, integrityErrors } from './workflowGraph';
import { asOldVersion } from './oldVersion.fixture';

async function made(input = bundleInput()) {
  const result = await canvasToBundle(input);
  if (!result.ok) throw new Error(result.issues.join('；'));
  return result;
}

// Why: the case library only keeps what its own check accepts (D180). If the canvas produced a file that check refuses, or one
// that says something else than the canvas, "save the canvas as a version" would either never work or keep the wrong flow.
test('畫布組出的整合包通過整合包檢查，流程是整張畫布（含資料流連線），專案與下載專案檔相同', async () => {
  const input = bundleInput();
  const { text, bundle } = await made(input);
  expect((await validateAovBundle(text)).ok).toBe(true);
  expect(bundle.platform).toEqual(JSON.parse(exportAovGraph(input.doc)));
  expect(bundle.platform.version).toBe(10);
  expect(bundle.platform.graphs.find(g => g.id === 'sub')!.edges).toContainEqual({ id: 'sub-data', from: 's1', to: 's2', kind: 'dataflow', formIds: [] });
  const project = convertCanvas({ ...input, meta: { id: 'Tin_Bar', name: '錫棒入庫', version: 2, status: 'published' } });
  expect(project.ok && bundle.aov).toEqual(project.ok && project.project);
  expect(bundle.bindings.nodes.map(n => [n.platformNodeId, n.aovNodeId])).toEqual(['n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6'].map(id => [id, id]));
  expect(bundle.manifest.map(m => [m.path, m.sourceProject, m.sourceVersion])).toEqual(['platform.json', 'aov.json', 'bindings.json', 'migration-report.json'].map(path => [path, 'Tin_Bar', '2']));
});

// Why: the bundle's project covers one production logic, and node details are not a field of the bundle. Someone who saves and
// later loads the version back must be told, at save time and in the file itself, exactly what did not go along.
test('整合包沒有帶走的內容逐項寫進整合包：其他生產邏輯、沒用到的物料與表單、填單節點會用到的欄位', async () => {
  const { bundle } = await made();
  expect(bundle.migrationReport.map(r => r.summary)).toEqual([
    '節點細項只包含生產邏輯「測試流程」；其餘 1 個生產邏輯只保存流程。',
    '有 1 個節點的物料流設定不屬於生產邏輯「測試流程」，沒有保存。',
    '這個生產邏輯沒有用到的物料型別沒有保存：備用料。',
    '沒有被填單節點用到的表單沒有保存：未使用的表單。',
    '填單節點「流程會用到的欄位」沒有保存：填單。',
  ]);
  const whole = bundleCanvas();
  const nothingLost = await made({ ...bundleInput({ doc: { ...whole.doc, factories: [{ ...whole.doc.factories[0], logicGraphIds: ['g'] }], graphs: whole.doc.graphs.filter(g => g.id !== 'g2'), layout: { g: whole.doc.layout.g, sub: whole.doc.layout.sub } },
    details: { ...whole.details, materials: whole.details.materials.slice(0, 1), nodes: Object.fromEntries(Object.entries(whole.details.nodes).filter(([id]) => id !== 'm1').map(([id, b]) => [id, b.kind === 'fill' ? { ...b, requires: {} } : b])) },
    forms: { ...whole.forms, forms: whole.forms.forms.slice(0, 1) } }) });
  expect(nothingLost.bundle.migrationReport, '沒有損失時報告是空的，不寫不存在的損失').toEqual([]);
});

// Why: a half-finished flow kept as a "version" would look verified later. People also should not fix one problem per attempt:
// every missing piece is named at once, in the words the canvas uses, and no file is produced.
test('畫布內容不足時不產生整合包，逐條指出缺什麼（節點用名稱不用代號）', async () => {
  const canvas = bundleCanvas();
  const doc = { ...canvas.doc, graphs: canvas.doc.graphs.map(g => g.id === 'g2' ? { ...g, edges: [] } : g.id === 'sub' ? { ...g, name: ' ' } : g) };
  const { n2: _removed, ...nodes } = canvas.details.nodes;
  const result = await canvasToBundle({ ...bundleInput({ ...canvas, doc, details: { ...canvas.details, nodes } }) });
  expect(result).toEqual({ ok: false, issues: [
    '流程尚未完成：有生產邏輯或子流程尚未命名。',
    '流程尚未完成：節點「領料二」尚未接到開始與結束。',
    '節點「入庫」還沒有設定物料流類別（領料、入庫或出庫）。',
  ] });
  const badId = await canvasToBundle({ ...bundleInput(), projectId: '1 錫棒' });
  expect(badId).toEqual({ ok: false, issues: ['專案識別碼只能用英文字母、數字、底線與連字號，且必須以英文字母開頭。'] });
  const half = await canvasToBundle(bundleInput({ ...canvas, details: { ...canvas.details, nodes: { ...canvas.details.nodes, n0: { kind: 'pick', material: 'tin', location: '' } } } }));
  expect(half.ok ? [] : half.issues, '填到一半的節點細項以節點名稱指出').toEqual([expect.stringContaining('節點「領料」的倉位代碼')]);
});

// Why: a bundle is kept for years and handed to other people (M01, security baseline). A field that looks like a credential must
// stop the save here with a sentence a person can act on, not with the checker's internal code after the upload.
test('表單欄位名稱看起來像密碼或金鑰時不產生整合包，並說明要改名', async () => {
  const canvas = bundleCanvas();
  const forms = { ...canvas.forms, forms: [{ ...canvas.forms.forms[0], fields: { ...canvas.forms.forms[0].fields, api_key: { type: 'string' as const, label: '代碼' } } }, canvas.forms.forms[1]] };
  expect(await canvasToBundle(bundleInput({ ...canvas, forms }))).toEqual({ ok: false, issues: ['流程、物料或表單裡有看起來像密碼、金鑰或連線字串的名稱或內容，請改名或移除後再保存。'] });
});

// Why: every version already in the case library is a version 5 bundle that was not made by the canvas. It must still open,
// and where its project cannot become node details the person is told, instead of getting an empty or guessed setting.
test('既有的第 5 版整合包可以匯回畫布：流程完整，專案無法還原與用不到的內容逐項提示', async () => {
  const result = await bundleToCanvas(JSON.stringify(legacyBundle));
  expect(result.value.version).toBe(10);
  expect(integrityErrors(result.value)).toEqual([]);
  expect(asOldVersion(result.value, 5)).toEqual(legacyBundle.platform);
  expect(result.details, '還原不出來就清空，不猜').toEqual(emptyProjectDetails); expect(result.forms).toEqual(emptyFormLibrary);
  expect(result.notices.some(n => n.startsWith('整合包的專案內容無法還原成節點細項（') && n.endsWith('只匯入流程；節點細項與表單庫已清空，原本畫布上的設定不再套用，請重新設定。'))).toBe(true);
  expect(result.notices).toContain(`整合包附帶的動作庫 ${legacyBundle.libraries.length} 個、動作對應 ${legacyBundle.bindings.actions.length} 筆、表單對應 ${legacyBundle.bindings.forms.length} 筆是畫布用不到的內容，沒有匯入。`);
});

// Why: loading a saved version replaces the node details on the canvas. The person must see what came back and what did not,
// including the losses recorded when the version was saved, or they will trust settings that are no longer there.
test('畫布產生的整合包匯回時還原節點細項與表單庫，並列出保存時記下的每一項損失', async () => {
  const input = bundleInput();
  const { text, bundle } = await made(input);
  const result = await bundleToCanvas(text);
  expect(canonicalJson(JSON.parse(exportAovGraph(result.value)))).toBe(canonicalJson(JSON.parse(exportAovGraph(input.doc))));
  expect(Object.keys(result.details!.nodes).sort()).toEqual(['n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6']);
  expect(result.details!.nodes.n1).toEqual({ kind: 'fill', material: 'tin', form: 'slip', requires: {} });
  expect(result.details!.materials.map(m => m.key)).toEqual(['tin']);
  expect(result.forms!.forms.map(f => f.id)).toEqual(['slip']);
  expect(result.notices).toEqual([
    '已還原 1 個物料型別、7 個節點的物料流設定與 1 張表單，取代目前的節點細項與表單庫。',
    '填單節點「流程會用到的欄位」不在整合包內，已留空。',
    ...bundle.migrationReport.map(r => `保存時的紀錄：${r.summary}${r.suggestedAction}`),
  ]);
});

// Why: a file whose flow, project, bindings or report was changed after it left the case library is not the saved version any
// more. Loading it as if it were would put an unverified flow on the canvas under a version's name; it is refused and the canvas
// keeps what it had. The limit of this check is stated too: the source project and source version written in the content list
// are not covered by any checksum (an existing boundary of the bundle contract, not widened here).
test('內容區塊與檢查碼不符的整合包不匯入，說明原因且保留原流程；內容清單的來源資訊不在檢查範圍內', async () => {
  const { bundle } = await made();
  bundle.platform.graphs[0].nodes[1].name = '被改掉的名稱';
  await expect(bundleToCanvas(JSON.stringify(bundle))).rejects.toThrow('整合包未通過檢查：整合包內容與保存時的紀錄不符。原流程已保留。');
  await expect(bundleToCanvas('{"format":"composer-aov-bundle","version":2}')).rejects.toThrow(/^整合包未通過檢查：.*原流程已保留。$/);
  const relabelled = (await made()).bundle;
  relabelled.manifest[0].sourceProject = 'someone-else'; relabelled.manifest[0].sourceVersion = '99';
  expect((await bundleToCanvas(JSON.stringify(relabelled))).value.graphs).toHaveLength(3);
});

async function seal(bundle: AovBundle) {
  const parts: [string, unknown][] = [['platform.json', bundle.platform], ['aov.json', bundle.aov], ['bindings.json', bundle.bindings], ['migration-report.json', bundle.migrationReport]];
  bundle.manifest = await Promise.all(parts.map(async ([path, part]) => ({ path, sha256: await contentSha256(part), sourceProject: 'synthetic', sourceVersion: '1' })));
  return JSON.stringify(bundle);
}

// Why: node details are looked up by node identifier, and two flows often share identifiers (n0, node-1). If loading flow B
// kept the details of flow A that was on the canvas, saving B afterwards would write A's warehouse and material into B's
// version: a verified-looking record of settings nobody chose for that flow.
test('匯入整合包時節點細項跟著流程替換：還原不出來就清空，原畫布同識別碼節點的設定不會進到之後保存的整合包', async () => {
  const canvasA = bundleCanvas();
  expect(canvasA.details.nodes.n0).toEqual({ kind: 'pick', material: 'tin', location: 'raw' });
  // Flow B: the same node identifiers, but a project the canvas cannot turn back into node details.
  const other = (await made()).bundle;
  (other.aov.nodes[0] as { category: string }).category = 'transform';
  const loaded = await bundleToCanvas(await seal(other));
  expect(loaded.value.graphs[0].nodes.map(n => n.id)).toContain('n0');
  expect(loaded.details).toEqual(emptyProjectDetails); expect(loaded.forms).toEqual(emptyFormLibrary);
  expect(loaded.notices.filter(n => n.includes('已清空，原本畫布上的設定不再套用'))).toHaveLength(1);
  // What a host does with the result: details and forms are replaced together with the flow, never merged with canvas A's.
  const afterImport = { doc: loaded.value, details: loaded.details, forms: loaded.forms };
  const saved = await canvasToBundle(bundleInput(afterImport));
  expect(saved.ok, '沒有細項就存不成，而不是拿 A 的設定存').toBe(false);
  expect(saved.ok ? [] : saved.issues).toContain('節點「領料」還沒有設定物料流類別（領料、入庫或出庫）。');
  expect(JSON.stringify(saved)).not.toContain('"raw"');
});

// Why: the bundle contract allows 10,000,000 bytes, and the case library stores bundles of that size. An import entry that
// stops at the 2 MB of a flow file would let people save a version they can never load back.
test('超過 2 MB 的合法整合包可以匯回；其他格式維持 2 MB，超過 10 MB 的一律拒絕', async () => {
  const big = (await made()).bundle;
  big.migrationReport = Array.from({ length: 1000 }, (_, i) => ({ sourcePath: `/note/${i}`, summary: '紀'.repeat(1000), suggestedAction: '無。' }));
  const text = await seal(big);
  expect(new TextEncoder().encode(text).length).toBeGreaterThan(2 * 1024 * 1024);
  const loaded = await importAnyFile(text);
  expect(loaded.value.graphs).toHaveLength(3); expect(loaded.notices.filter(n => n.startsWith('保存時的紀錄：'))).toHaveLength(1000);
  const flow = exportAovGraph(bundleCanvas().doc);
  expect(() => importAnyFile(flow + ' '.repeat(2 * 1024 * 1024))).toThrow('流程規格與專案檔不可超過 2 MB；只有整合包可以到 10 MB。原流程已保留。');
  expect(() => importAnyFile(text + ' '.repeat(10_000_000))).toThrow('檔案不可超過 10 MB。原流程已保留。');
});

// Why: people use one import button for every file. A bundle must be recognised there, and the files that worked before must be
// answered exactly as before (at once, same result).
test('匯入入口認得整合包；其他檔案的結果與原本相同', async () => {
  const { text } = await made();
  const pending = importAnyFile(text);
  expect(pending).toBeInstanceOf(Promise);
  expect((await pending).value.graphs.map(g => g.id)).toEqual(['g', 'sub', 'g2']);
  const flow = exportAovGraph(bundleCanvas().doc);
  expect(importAnyFile(flow)).toEqual(importAny(flow));
  expect(() => importAnyFile('{broken')).toThrow('無法辨識的檔案格式。原流程已保留。');
});

// D242。為什麼重要：Form-analysis 前後比較的兩份流程（D241）的步驟是登入、上傳、查詢這類操作，沒有物料流。
// 要存進案例庫，只有兩條路：替每個節點編一個它沒有的物料流類別（失真），或由人明確宣告整份流程沒有物料流。
// 下面四個測試釘住後者的邊界：沒宣告照舊被擋、宣告後存的是空專案加一筆宣告紀錄、宣告不能拿來繞過已有的物料流設定、
// 匯回時說的是實情。拿掉其中任何一條規則，對應的測試會失敗。
const faFlow = (doc: unknown) => ({ doc: importAovGraph(JSON.stringify(doc)).value, details: emptyProjectDetails, forms: emptyFormLibrary,
  factoryId: 'login', graphId: 'login', projectId: 'form-analysis', projectName: 'Form-analysis', version: 1 });

test.each([['使用前', faBefore], ['使用後', faAfter]])('沒有宣告時，%s流程的節點沒有物料流類別，照舊不能組成整合包', async (_label, doc) => {
  const result = await canvasToBundle(faFlow(doc));
  expect(result.ok).toBe(false);
  expect(!result.ok && result.issues.length).toBeGreaterThan(0);
  expect(!result.ok && result.issues.every(issue => issue.includes('還沒有設定物料流類別'))).toBe(true);
});

test.each([['使用前', faBefore], ['使用後', faAfter]])('宣告沒有物料流後，%s流程組成整合包：流程是整張畫布，專案是空的，宣告寫在保存紀錄第一筆', async (_label, doc) => {
  const input = { ...faFlow(doc), factoryId: '', graphId: '', nonMaterial: true };
  const { text, bundle } = await made(input);
  expect((await validateAovBundle(text)).ok).toBe(true);
  expect(bundle.platform).toEqual(JSON.parse(exportAovGraph(input.doc)));
  expect(bundle.platform.graphs.flatMap(g => g.nodes).filter(n => n.kind === 'node')).toHaveLength(52);
  // 沒有任何節點被編上物料流類別：專案與節點對應表都是空的。
  expect(bundle.aov).toEqual({ formatVersion: 1, meta: { id: 'form-analysis', name: 'Form-analysis', version: 1, status: 'published' }, artifactTypes: [], nodes: [], flows: [] });
  expect(bundle.bindings).toEqual({ nodes: [], forms: [], actions: [] });
  expect(bundle.migrationReport).toHaveLength(1);
  expect(bundle.migrationReport[0].sourcePath).toBe(NON_MATERIAL_PATH);
  expect(bundle.migrationReport[0].summary).toBe('保存時宣告這份流程沒有物料流：52 個節點是操作步驟，沒有領料、填單、入庫或出庫，所以版本內的專案沒有節點、連線與物料。');
  expect(bundle.migrationReport[0].suggestedAction).toContain('沒有檢查任何物料流');
});

test('宣告不能用來繞過物料流設定：有節點設定了物料流類別時拒絕，並指出每一個節點', async () => {
  const result = await canvasToBundle({ ...bundleInput(), nonMaterial: true });
  expect(result.ok).toBe(false);
  // 測試畫布的 n1 至 n4 與另一條生產邏輯的 m1 都有物料流設定。
  const named = !result.ok ? result.issues.filter(issue => issue.startsWith('已宣告這份流程沒有物料流，但節點「')) : [];
  expect(named).toHaveLength(Object.keys(bundleCanvas().details.nodes).length);
  expect(named[0]).toContain('請取消宣告，或先移除這個節點的物料流設定。');
});

test('宣告時仍檢查流程完整度與專案欄位：識別碼不合規則時不組成整合包', async () => {
  const result = await canvasToBundle({ ...faFlow(faBefore), nonMaterial: true, projectId: '1 壞識別碼' });
  expect(result).toEqual({ ok: false, issues: ['專案識別碼只能用英文字母、數字、底線與連字號，且必須以英文字母開頭。'] });
});

test('宣告保存的整合包匯回畫布：流程相同，說明這個版本宣告沒有物料流，不說成「對應不到節點」', async () => {
  const input = { ...faFlow(faAfter), nonMaterial: true };
  const { text } = await made(input);
  const loaded = await bundleToCanvas(text);
  expect(canonicalJson(JSON.parse(exportAovGraph(loaded.value)))).toBe(canonicalJson(JSON.parse(exportAovGraph(input.doc))));
  expect(loaded.details).toEqual(emptyProjectDetails);
  expect(loaded.notices[0]).toBe('這個版本保存時宣告沒有物料流，只匯入流程；節點細項與表單庫已清空，原本畫布上的設定不再套用。');
  expect(loaded.notices.some(n => n.includes('沒有對應到畫布上的節點'))).toBe(false);
  expect(loaded.notices.some(n => n.startsWith('保存時的紀錄：保存時宣告這份流程沒有物料流'))).toBe(true);
});

// Why (D249): the project file keeps a process node's operation key but not the operations' names or the rework table. Someone who
// saves and loads a version back must be told at save time that the table has to be declared again, not find it empty.
test('加工操作的名稱與可重工對照表不在整合包裡：保存時逐項寫進紀錄；沒有就不寫', async () => {
  const canvas = bundleCanvas();
  const material = canvas.details.materials[0].key;
  const withTables = { ...canvas, details: { ...canvas.details, operations: [{ key: 'cast', name: '澆鑄' }], rework: [{ material, operation: 'cast', reworkable: true }] } };
  const { bundle } = await made(bundleInput(withTables));
  expect(bundle.migrationReport.map(r => r.summary)).toContain('加工操作的名稱與可重工對照表（1 項操作、1 格）沒有保存；加工節點只留操作識別碼。');
  const plain = await made(bundleInput(canvas));
  expect(plain.bundle.migrationReport.some(r => r.sourcePath === '/details/operations')).toBe(false);
});
