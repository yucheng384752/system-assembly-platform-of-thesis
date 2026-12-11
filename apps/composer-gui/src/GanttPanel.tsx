import { useMemo, useState } from 'react';
import { Modal } from './Modal';
import { downloadBlob } from './fileTransfer';
import { branchPoints, estimateGraphGantt, type BranchChoices } from './graphGantt';
import { renderGanttSvg } from '../../../libs/planning/ganttSvg';
import { sequenceEdges, type Graph } from './workflowGraph';

// Gantt estimate of the open graph. The picture is shown as an image from a data URI, never injected as HTML, and is only
// downloaded: it is not written into the delivery package. 可改善項目見 docs/decision-log.md。
export function GanttPanel({ graph, lineName = '', onLocate, onClose }: { graph: Graph; lineName?: string; onLocate: (nodeId: string) => void; onClose: () => void }) {
  const [choices, setChoices] = useState<BranchChoices>({});
  // A choice whose line was deleted since is dropped here, so the estimate never fails on a stale choice. Only a sequence line
  // can be a branch: a dataflow line is not a way the work can go next.
  const valid = useMemo(() => Object.fromEntries(Object.entries(choices).filter(([nodeId, edgeId]) => sequenceEdges(graph).some(e => e.id === edgeId && e.from === nodeId))), [choices, graph]);
  const result = useMemo(() => estimateGraphGantt(graph, valid), [graph, valid]);
  const points = useMemo(() => branchPoints(graph, valid), [graph, valid]);
  // The downloaded drawing says which production line it is of (D259).
  const svg = result.ok ? renderGanttSvg(lineName ? { ...result, conditions: [`產線：${lineName}`, ...result.conditions] } : result) : '';
  const choose = (nodeId: string, edgeId: string) => setChoices(edgeId === '' ? Object.fromEntries(Object.entries(valid).filter(([id]) => id !== nodeId)) : { ...valid, [nodeId]: edgeId });
  return <Modal title={`甘特圖：${graph.name.trim() || '流程'}${lineName ? `（${lineName}）` : ''}`} onClose={onClose}>
    <p>依節點的標準工時與連線的移轉時間估算，只供參考，不是排程。多條出線預設視為平行；可在下方指定只走其中一條。「通過」與「不通過」的分支只會走一邊，預設走「通過」。</p>
    {points.length > 0 && <fieldset><legend>分支選擇</legend>{points.map(p => <div key={p.nodeId}>
      <label htmlFor={`branch-${p.nodeId}`}>「{p.name}」之後</label>
      <select id={`branch-${p.nodeId}`} value={p.chosen ?? ''} onChange={e => choose(p.nodeId, e.target.value)}>
        {!p.edges.some(e => e.condition) && <option value="">全部平行進行</option>}
        {p.edges.map(e => <option key={e.id} value={e.id}>{e.condition ? `${e.condition === 'pass' ? '通過' : '不通過'}：走「${e.toName}」` : `只走「${e.toName}」`}</option>)}
      </select>
    </div>)}</fieldset>}
    {!result.ok && <section role="alert" aria-label="尚無法產生甘特圖"><h4>尚無法產生甘特圖</h4><ul>{result.errors.map((e, i) => <li key={i}>{e.message}
      {e.nodeId && <> <button onClick={() => { onLocate(e.nodeId!); onClose(); }}>前往填寫</button></>}</li>)}</ul></section>}
    {result.ok && <>
      <img alt={`甘特圖，總時長 ${result.total ?? '未知'} 分鐘，共 ${result.rows.length} 個項目`} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} style={{ maxWidth: '100%' }} />
      <div className="actions"><button className="primary" onClick={() => downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `gantt-${graph.id}.svg`)}>下載 SVG</button></div>
    </>}
  </Modal>;
}
