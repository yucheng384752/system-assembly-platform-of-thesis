import type { FormLibrary } from '../../../libs/aov-integration/formLibrary';
import type { ProjectDetails } from '../../../libs/aov-integration/projectDetails';
import { canvasToBundle } from './canvasBundle';
import type { AovGraphDocument } from './workflowGraph';

// What a version saved from the canvas needs besides the canvas itself (D230): which production logic's node details go
// along, and the name, identifier and version the project inside the version carries.
export interface CanvasSource { graph: AovGraphDocument; details: ProjectDetails; forms: FormLibrary }
// nonMaterial (D242): the person declares that the whole flow has no material flow; no production logic is chosen then.
export interface VersionFields { choice: string; projectName: string; projectId: string; version: string; nonMaterial: boolean }
export const emptyVersionFields: VersionFields = { choice: '', projectName: '', projectId: '', version: '1', nonMaterial: false };

const logicsOf = (graph: AovGraphDocument) => graph.factories.flatMap(f => f.logicGraphIds.flatMap(id => {
  const g = graph.graphs.find(g => g.id === id);
  return g ? [{ key: `${f.id}/${id}`, factoryId: f.id, graphId: id, name: g.name, label: `${f.name.trim() || '（未命名工廠）'} / ${g.name.trim() || '（未命名生產邏輯）'}` }] : [];
}));
export const chosenLogic = (canvas: CanvasSource, fields: VersionFields) => logicsOf(canvas.graph).find(l => l.key === fields.choice);
/** Whether the fields say what goes into the version: a production logic, or the declaration that there is no material flow. */
export const versionSourceReady = (canvas: CanvasSource, fields: VersionFields) => fields.nonMaterial ? logicsOf(canvas.graph).length > 0 : Boolean(chosenLogic(canvas, fields));

/** The bundle for the chosen production logic, or every reason the canvas cannot be saved yet. Nothing is sent from here. */
export async function canvasVersionContent(canvas: CanvasSource, fields: VersionFields) {
  const project = { projectId: fields.projectId.trim(), projectName: fields.projectName, version: Number(fields.version) };
  if (fields.nonMaterial) return canvasToBundle({ doc: canvas.graph, details: canvas.details, forms: canvas.forms, factoryId: '', graphId: '', nonMaterial: true, ...project });
  const logic = chosenLogic(canvas, fields);
  if (!logic) return { ok: false as const, issues: ['請選擇要保存節點細項的生產邏輯。'] };
  return canvasToBundle({ doc: canvas.graph, details: canvas.details, forms: canvas.forms, factoryId: logic.factoryId, graphId: logic.graphId, ...project });
}

export function CanvasVersionFields({ canvas, value, onChange, disabled }: { canvas: CanvasSource; value: VersionFields; onChange: (value: VersionFields) => void; disabled: boolean }) {
  const logics = logicsOf(canvas.graph);
  if (!logics.length) return <p role="status">目前畫布上沒有流程，請先在流程畫布建立工廠與生產邏輯。</p>;
  return <>
    <label><input type="checkbox" role="switch" checked={value.nonMaterial} disabled={disabled} aria-describedby="canvas-version-non-material-note"
      onChange={e => onChange({ ...value, nonMaterial: e.target.checked, choice: '' })} />這份流程沒有物料流</label>
    <p id="canvas-version-non-material-note">步驟是登入、上傳、查詢這類操作，沒有領料、填單、入庫或出庫時才開啟。開啟後不必設定節點的物料流類別，版本會記下這項宣告。</p>
    <p>整張畫布的流程都會保存；節點細項只保存所選生產邏輯的部分，其餘會在保存後列出。</p>
    {/* D239: declaring must not move the fields below, so the choice stays where it is, disabled, and says why. */}
    <label>要保存節點細項的生產邏輯<select value={value.nonMaterial ? '' : value.choice} disabled={disabled || value.nonMaterial} onChange={e => onChange({ ...value, choice: e.target.value, projectName: logics.find(l => l.key === e.target.value)?.name ?? '' })}>
      <option value="">{value.nonMaterial ? '不適用：已宣告沒有物料流，不保存節點細項' : '請選擇'}</option>{logics.map(l => <option key={l.key} value={l.key}>{l.label}</option>)}</select></label>
    <label>版本內的專案名稱<input maxLength={80} value={value.projectName} disabled={disabled} onChange={e => onChange({ ...value, projectName: e.target.value })} /></label>
    <label>版本內的專案識別碼（英文字母、數字、底線與連字號）<input maxLength={60} value={value.projectId} disabled={disabled} onChange={e => onChange({ ...value, projectId: e.target.value })} /></label>
    <label>版本內的專案版本<input type="number" min={1} step={1} value={value.version} disabled={disabled} onChange={e => onChange({ ...value, version: e.target.value })} /></label>
  </>;
}

export function CanvasIssues({ issues }: { issues: string[] }) {
  return issues.length ? <div role="alert"><p>畫布內容還不能保存為版本；未保存。</p><ul>{issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul></div> : null;
}
export function CanvasLosses({ losses }: { losses: string[] }) {
  return losses.length ? <div role="status"><p>這個版本沒有包含下列內容：</p><ul>{losses.map((loss, i) => <li key={i}>{loss}</li>)}</ul></div> : null;
}
