import type { FormLibrary } from '../../../libs/aov-integration/formLibrary';
import type { ProjectDetails } from '../../../libs/aov-integration/projectDetails';
import { canvasToBundle } from './canvasBundle';
import type { AovGraphDocument } from './workflowGraph';

// What a version saved from the canvas needs besides the canvas itself (D230): which production logic's node details go
// along, and the name, identifier and version the project inside the version carries.
export interface CanvasSource { graph: AovGraphDocument; details: ProjectDetails; forms: FormLibrary }
export interface VersionFields { choice: string; projectName: string; projectId: string; version: string }
export const emptyVersionFields: VersionFields = { choice: '', projectName: '', projectId: '', version: '1' };

const logicsOf = (graph: AovGraphDocument) => graph.factories.flatMap(f => f.logicGraphIds.flatMap(id => {
  const g = graph.graphs.find(g => g.id === id);
  return g ? [{ key: `${f.id}/${id}`, factoryId: f.id, graphId: id, name: g.name, label: `${f.name.trim() || '（未命名工廠）'} / ${g.name.trim() || '（未命名生產邏輯）'}` }] : [];
}));
export const chosenLogic = (canvas: CanvasSource, fields: VersionFields) => logicsOf(canvas.graph).find(l => l.key === fields.choice);

/** The bundle for the chosen production logic, or every reason the canvas cannot be saved yet. Nothing is sent from here. */
export async function canvasVersionContent(canvas: CanvasSource, fields: VersionFields) {
  const logic = chosenLogic(canvas, fields);
  if (!logic) return { ok: false as const, issues: ['請選擇要保存節點細項的生產邏輯。'] };
  return canvasToBundle({ doc: canvas.graph, details: canvas.details, forms: canvas.forms, factoryId: logic.factoryId, graphId: logic.graphId,
    projectId: fields.projectId.trim(), projectName: fields.projectName, version: Number(fields.version) });
}

export function CanvasVersionFields({ canvas, value, onChange, disabled }: { canvas: CanvasSource; value: VersionFields; onChange: (value: VersionFields) => void; disabled: boolean }) {
  const logics = logicsOf(canvas.graph);
  if (!logics.length) return <p role="status">目前畫布上沒有流程，請先在流程畫布建立工廠與生產邏輯。</p>;
  return <>
    <p>整張畫布的流程都會保存；節點細項只保存所選生產邏輯的部分，其餘會在保存後列出。</p>
    <label>要保存節點細項的生產邏輯<select value={value.choice} disabled={disabled} onChange={e => onChange({ ...value, choice: e.target.value, projectName: logics.find(l => l.key === e.target.value)?.name ?? '' })}>
      <option value="">請選擇</option>{logics.map(l => <option key={l.key} value={l.key}>{l.label}</option>)}</select></label>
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
