import { useState } from 'react';
import { addLineSubflow, lineOwnerOf, lineWalks, removeLineSubflow } from './lineEditing';
import { describeEndpoint } from './workflow';
import { MAX_DEPTH, type AovGraphDocument, type GraphNode } from './workflowGraph';

// D259: for each production line, whether this node walks the default sub-flow or one of its own. Edited in the default flow only.
export function LineSubflows({ value, node, depth, onChange, onEnter }: {
  value: AovGraphDocument; node: GraphNode; depth: number; onChange: (next: AovGraphDocument) => boolean; onEnter: (graphId: string) => void;
}) {
  const [removing, setRemoving] = useState('');
  const [problem, setProblem] = useState('');
  const graph = value.graphs.find(g => g.nodes.some(n => n.id === node.id));
  // The node is read from the document itself: the one on screen may be a computed copy without the per-line entries.
  const stored = graph?.nodes.find(n => n.id === node.id);
  if (!value.lines?.length || !graph || !stored || lineOwnerOf(value, graph.id) !== undefined) return null;
  const create = (code: string) => {
    const result = addLineSubflow(value, node.id, code);
    if ('problem' in result) { setProblem(result.problem); return; }
    if (onChange(result.value)) { setProblem(''); onEnter(result.graphId); }
  };
  return <fieldset><legend>各產線的子流程</legend>
    {depth >= MAX_DEPTH ? <p>流程已到第 {MAX_DEPTH} 層，不能再建立子流程。</p> : <ul className="line-list">{value.lines.map(line => {
      const own = stored.childGraphByLine && Object.hasOwn(stored.childGraphByLine, line.code) ? stored.childGraphByLine[line.code] : undefined;
      const removal = removing === line.code && own ? removeLineSubflow(value, node.id, line.code) : undefined;
      return <li key={line.code}>
        <p>{line.name}：{own ? '專用子流程' : '用預設'}{lineWalks(value, node.id, line.code) ? '' : '（這條產線走不到這個節點：上層已用專用子流程）'}</p>
        {removal ? <section role="region" aria-label="確認改回預設"><p>「{line.name}」的專用子流程會刪除：</p>
          <ul>{removal.graphs.map(g => <li key={g.id}>子流程：{g.name}</li>)}{removal.nodes.map(n => <li key={n.id}>節點：{n.name}</li>)}{removal.forms.map(f => <li key={f.id}>表單：{f.name}</li>)}{removal.relations.map(r => <li key={r.id}>關聯：{describeEndpoint(value, r.from)}至{describeEndpoint(value, r.to)}</li>)}</ul>
          <div className="actions"><button className="danger" onClick={() => { if (onChange(removal.value)) setRemoving(''); }}>確認改回預設</button><button onClick={() => setRemoving('')}>取消</button></div>
        </section> : own ? <div className="actions"><button onClick={() => onEnter(own)}>進入「{line.name}」的子流程</button><button onClick={() => setRemoving(line.code)}>「{line.name}」改回預設</button></div>
          : lineWalks(value, node.id, line.code) ? <button onClick={() => create(line.code)}>建立「{line.name}」專用的子流程</button> : null}
      </li>;
    })}</ul>}
    <p>建立時以預設子流程複製一份（節點與表單都是新的複本）；節點細項步驟的物料流設定不會複製。下層原本已替這條產線建立的專用子流程會一起移到複本裡。</p>
    <p role={problem ? 'alert' : undefined}>{problem}</p>
  </fieldset>;
}
