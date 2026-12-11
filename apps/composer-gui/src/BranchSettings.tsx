import { useId } from 'react';
import { sequenceEdges, type Graph, type GraphNode } from './workflowGraph';

// D249: which of a node's two outgoing lines is taken when it passes. One choice sets both lines, so the document never holds half a pair.
export function BranchSettings({ graph, node, onChoose, onConcession }: { graph: Graph; node: GraphNode; onChoose: (passEdgeId: string) => void; onConcession: (allow: boolean) => void }) {
  const id = useId();
  const out = sequenceEdges(graph).filter(e => e.from === node.id);
  if (out.length !== 2) return null;
  const name = (nodeId: string) => graph.nodes.find(n => n.id === nodeId)?.name.trim() || '（未命名節點）';
  return <fieldset><legend>分支條件</legend>
    <label htmlFor={id}>這一站之後怎麼走</label>
    <select id={id} value={out.find(e => e.condition === 'pass')?.id ?? ''} onChange={e => onChoose(e.target.value)}>
      <option value="">不設條件（兩邊都做）</option>
      {out.map((e, i) => <option key={e.id} value={e.id}>通過走「{name(e.to)}」，不通過走「{name(out[1 - i].to)}」</option>)}
    </select>
    <p>這裡只記下哪一邊是通過、哪一邊是不通過；怎樣算通過由現場的檢驗設定決定。</p>
    {out.some(e => e.condition !== undefined) && <>
      <label><input type="checkbox" role="switch" checked={node.allowConcession === true} onChange={e => onConcession(e.target.checked)} />允許特採放行</label>
      <p>開啟後，這一站可以特採放行，走「通過」那一邊；誰能放行、放行前要什麼，由現場的檢驗設定決定。</p>
    </>}
  </fieldset>;
}
