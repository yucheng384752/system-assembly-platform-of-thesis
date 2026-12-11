import type { ProjectFile } from '../../../libs/aov-core';
import { contentSha256, validateAovBundle, type AovBundle } from '../../../libs/aov-integration';
import { convertCanvas } from '../../../libs/aov-integration/canvasToProject';
import { emptyFormLibrary, type FormLibrary } from '../../../libs/aov-integration/formLibrary';
import { emptyProjectDetails, materialTypeId, type ProjectDetails } from '../../../libs/aov-integration/projectDetails';
import { preparePlan, projectFieldIssue, type PrepInput } from '../../../libs/aov-integration/publishPrep';
import { explanations } from './CaseProblems';
import { projectToCanvas } from './projectToCanvas';
import { exportAovGraph, graphErrors, integrityErrors, logicRoots, toCurrentCanvas, type AovGraphDocument } from './workflowGraph';

// D230: the canvas and the case library exchange one file, the bundle. Its flow document is the whole canvas; its project
// is one production logic. Node details and the form library are not fields of the bundle, so what the project cannot
// carry is written into the bundle's report when it is made and shown again when it is read: nothing is dropped silently.
// D242: a flow whose steps are operations (signing in, uploading, querying) has no material flow, so its nodes have no
// material flow kind to set. Such a flow is saved only when the person declares it: the project inside the bundle is then
// empty (no node is given a kind it does not have) and the declaration is written into the bundle's report under
// NON_MATERIAL_PATH. Without the declaration nothing changes: a node without a material flow kind still stops the save.
// With it, factoryId and graphId are not used: no production logic is converted.
export type CanvasBundleInput = Required<Pick<PrepInput, 'forms'>> & Omit<PrepInput, 'forms' | 'mapping'> & { nonMaterial?: boolean };
export const NON_MATERIAL_PATH = '/declaration/non-material-flow';
export type CanvasBundleResult = { ok: true; text: string; bundle: AovBundle } | { ok: false; issues: string[] };
// Details and forms always come with the flow: node details are looked up by node identifier, so settings left over from the
// flow that was on the canvas would be applied to nodes of the loaded flow that happen to share an identifier.
export interface BundleImport { value: AovGraphDocument; notices: string[]; details: ProjectDetails; forms: FormLibrary }

const SELF_CHECK: Record<string, string> = {
  secret: '流程、物料或表單裡有看起來像密碼、金鑰或連線字串的名稱或內容，請改名或移除後再保存。',
  data: '表單或設定裡有名為資料列的項目，整合包不得包含實際資料列，請改名或移除。',
};
const reasons = (errors: { code: string }[]) => [...new Set(errors.map(e => SELF_CHECK[e.code] ?? explanations[e.code] ?? '整合包內容不符合規格。'))];
const report = (sourcePath: string, summary: string, suggestedAction: string) => ({ sourcePath, summary, suggestedAction });

export async function canvasToBundle(input: CanvasBundleInput): Promise<CanvasBundleResult> {
  const { doc, details, forms, graphId } = input;
  const allNodes = doc.graphs.flatMap(g => g.nodes);
  // Detail checks name a node by its identifier; people know it by its name.
  const named = (issue: { message: string; nodeId?: string }) => {
    const node = allNodes.find(n => n.id === issue.nodeId);
    return node ? issue.message.replaceAll(`節點「${issue.nodeId}」`, `節點「${node.name.trim() || '（未命名節點）'}」`) : issue.message;
  };
  // Every reason at once: the same checks as downloading the flow and downloading the project file.
  const issues = [...new Set([...integrityErrors(doc), ...graphErrors(doc)])].map(message => `流程尚未完成：${message}`);
  const meta = { id: input.projectId, name: input.projectName.trim(), version: input.version, status: 'published' } as const;
  let made: ProjectFile;
  if (input.nonMaterial) {
    const field = projectFieldIssue(input);
    if (field) issues.push(field.message);
    const steps = allNodes.filter(n => n.kind === 'node');
    if (!steps.length) issues.push('畫布上還沒有任何節點。');
    // The declaration covers the whole flow. A node that has a material flow setting contradicts it, and saving anyway would
    // drop that setting: the declaration is not a way around the settings of a flow that does move material.
    for (const node of steps) if (Object.hasOwn(details.nodes, node.id)) {
      issues.push(`已宣告這份流程沒有物料流，但節點「${node.name.trim() || '（未命名節點）'}」設定了物料流類別；請取消宣告，或先移除這個節點的物料流設定。`);
    }
    if (issues.length) return { ok: false, issues };
    made = { formatVersion: 1, meta, artifactTypes: [], nodes: [], flows: [] };
  } else {
    const checked = await preparePlan(input);
    if (!checked.ok) issues.push(...checked.issues.map(named));
    if (issues.length) return { ok: false, issues };
    const converted = convertCanvas({ ...input, meta });
    if (!converted.ok) return { ok: false, issues: converted.issues.map(named) };
    made = converted.project;
  }

  const platform = JSON.parse(exportAovGraph(doc)) as AovGraphDocument;
  const project = JSON.parse(JSON.stringify(made)) as ProjectFile; // plain JSON: hashing accepts nothing else
  const inProject = new Set(project.nodes.map(n => n.id));
  const platformNodes = new Map(platform.graphs.flatMap(g => g.nodes).map(n => [n.id, n]));
  const nodes = await Promise.all(project.nodes.map(async n => ({ platformNodeId: n.id, aovNodeId: n.id, sourceVersion: await contentSha256(platformNodes.get(n.id)) })));

  const logicName = doc.graphs.find(g => g.id === graphId)?.name.trim() || '（未命名生產邏輯）';
  const otherLogics = logicRoots(doc).length - 1;
  const otherNodes = Object.keys(details.nodes).filter(id => !inProject.has(id)).length;
  const unusedMaterials = details.materials.filter(m => !project.artifactTypes.some(t => t.id === materialTypeId(m.key)));
  const unusedForms = forms.forms.filter(f => !project.forms?.some(used => used.id === f.id));
  const narrowed = project.nodes.filter(n => { const b = details.nodes[n.id]; return b?.kind === 'fill' && Object.keys(b.requires).length > 0; });
  const keep = '需要保留時，請另外下載節點細項與表單庫。';
  // The project file holds a process node (its operation key rides in the node's description) but not the operations' names or the rework table (D249).
  const tables = details.operations.length || details.rework.length
    ? [report('/details/operations', `加工操作的名稱與可重工對照表（${details.operations.length} 項操作、${details.rework.length} 格）沒有保存；加工節點只留操作識別碼。`, `${keep}匯回畫布後請重新宣告對照表。`)] : [];
  const stepCount = allNodes.filter(n => n.kind === 'node').length;
  const migrationReport = input.nonMaterial ? [
    report(NON_MATERIAL_PATH, `保存時宣告這份流程沒有物料流：${stepCount} 個節點是操作步驟，沒有領料、填單、入庫或出庫，所以版本內的專案沒有節點、連線與物料。`,
      '保存前的規則檢查對象是這個空的專案，沒有檢查任何物料流。日後這些步驟若有物料流，請取消宣告、設定節點的物料流類別後另存新版本。'),
    ...(otherNodes > 0 ? [report('/details/nodes', `有 ${otherNodes} 個物料流設定所屬的節點不在畫布上，沒有保存。`, keep)] : []),
    ...(unusedMaterials.length ? [report('/details/materials', `物料型別沒有保存：${unusedMaterials.map(m => m.name).join('、')}。`, keep)] : []),
    ...tables,
    ...(unusedForms.length ? [report('/forms', `表單庫的表單沒有保存：${unusedForms.map(f => f.name ?? f.id).join('、')}。`, keep)] : []),
  ] : [
    ...(otherLogics > 0 ? [report('/platform/factories', `節點細項只包含生產邏輯「${logicName}」；其餘 ${otherLogics} 個生產邏輯只保存流程。`, '其他生產邏輯請各自保存為版本，或另外下載節點細項。')] : []),
    ...(otherNodes > 0 ? [report('/details/nodes', `有 ${otherNodes} 個節點的物料流設定不屬於生產邏輯「${logicName}」，沒有保存。`, keep)] : []),
    ...(unusedMaterials.length ? [report('/details/materials', `這個生產邏輯沒有用到的物料型別沒有保存：${unusedMaterials.map(m => m.name).join('、')}。`, keep)] : []),
    ...tables,
    ...(unusedForms.length ? [report('/forms', `沒有被填單節點用到的表單沒有保存：${unusedForms.map(f => f.name ?? f.id).join('、')}。`, keep)] : []),
    ...(narrowed.length ? [report('/details/nodes/requires', `填單節點「流程會用到的欄位」沒有保存：${narrowed.map(n => n.name).join('、')}。`, '匯回畫布後請重新勾選。')] : []),
  ];

  const bundle: AovBundle = {
    format: 'composer-aov-bundle', version: 1, platform, aov: project as unknown as AovBundle['aov'], libraries: [],
    bindings: { nodes, forms: [], actions: [] }, manifest: [], migrationReport,
  };
  const parts: [string, unknown][] = [['platform.json', bundle.platform], ['aov.json', bundle.aov], ['bindings.json', bundle.bindings], ['migration-report.json', bundle.migrationReport]];
  bundle.manifest = await Promise.all(parts.map(async ([path, part]) => ({ path, sha256: await contentSha256(part), sourceProject: input.projectId, sourceVersion: String(input.version) })));
  const text = JSON.stringify(bundle);
  // Checked here so the reason reaches the person in their own words; the case library still runs its own check (D180).
  const self = await validateAovBundle(text);
  return self.ok ? { ok: true, text, bundle } : { ok: false, issues: reasons(self.errors) };
}

/** A candidate only: the caller keeps its canvas until this returns.
 *  The check covers the four content blocks and every action library against the checksums in the bundle's content list;
 *  the source project and source version written in that list are not covered by any checksum. */
export async function bundleToCanvas(text: string): Promise<BundleImport> {
  const checked = await validateAovBundle(text.replace(/^\uFEFF/, ''));
  if (!checked.ok) throw new Error(`整合包未通過檢查：${reasons(checked.errors).join('')}原流程已保留。`);
  const bundle = checked.value;
  // The check above validated the embedded document against its own version (5 to 10); the older ones are read as version 10 (D248, D255, D259, D263).
  // The bundle's size limit applies, not the smaller one of a flow file on its own.
  const value: AovGraphDocument = toCurrentCanvas(bundle.platform);
  const [broken] = integrityErrors(value);
  if (broken) throw new Error(`${broken}原流程已保留。`);
  const notices: string[] = [];
  const cleared = '節點細項與表單庫已清空，原本畫布上的設定不再套用，請重新設定。';
  let restored: Pick<BundleImport, 'details' | 'forms'> = { details: emptyProjectDetails, forms: emptyFormLibrary };
  // D242: a version saved with the declaration has no project content to restore; saying "could not be matched" would be wrong.
  const declared = bundle.migrationReport.some(item => item.sourcePath === NON_MATERIAL_PATH) && bundle.aov.nodes.length === 0;
  if (declared) notices.push('這個版本保存時宣告沒有物料流，只匯入流程；節點細項與表單庫已清空，原本畫布上的設定不再套用。');
  else try {
    // Only the details are taken; the flow comes from the bundle's own flow document. The project identifier plays no part in them.
    const project = projectToCanvas({ ...(bundle.aov as unknown as ProjectFile), meta: { ...(bundle.aov.meta as ProjectFile['meta']), id: 'bundle' } });
    const onCanvas = new Map(bundle.bindings.nodes.map(b => [b.aovNodeId, b.platformNodeId]));
    const placed = Object.entries(project.details.nodes).flatMap(([id, behavior]) => onCanvas.has(id) ? [[onCanvas.get(id)!, behavior] as const] : []);
    const unplaced = Object.keys(project.details.nodes).length - placed.length;
    if (!placed.length) notices.push(`整合包的專案內容沒有對應到畫布上的節點，只匯入流程；${cleared}`);
    else {
      restored = { details: { ...project.details, nodes: Object.fromEntries(placed) }, forms: project.forms };
      notices.push(`已還原 ${project.details.materials.length} 個物料型別、${placed.length} 個節點的物料流設定與 ${project.forms.forms.length} 張表單，取代目前的節點細項與表單庫。`);
      if (unplaced) notices.push(`專案內有 ${unplaced} 個節點沒有對應到畫布上的節點，其設定沒有匯入。`);
      if (placed.some(([, behavior]) => behavior.kind === 'fill')) notices.push('填單節點「流程會用到的欄位」不在整合包內，已留空。');
    }
  } catch (failure) {
    notices.push(`整合包的專案內容無法還原成節點細項（${failure instanceof Error ? failure.message : '內容不合法。'}），只匯入流程；${cleared}`);
  }
  const unused = bundle.libraries.length + bundle.bindings.actions.length + bundle.bindings.forms.length;
  if (unused) notices.push(`整合包附帶的動作庫 ${bundle.libraries.length} 個、動作對應 ${bundle.bindings.actions.length} 筆、表單對應 ${bundle.bindings.forms.length} 筆是畫布用不到的內容，沒有匯入。`);
  for (const item of bundle.migrationReport) notices.push(`保存時的紀錄：${item.summary}${item.suggestedAction}`);
  return { value, notices, ...restored };
}
