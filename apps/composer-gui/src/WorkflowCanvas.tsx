import { addIndustryTemplate, industryTemplates } from './industryTemplates';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { lineCodesOf, resolveLine } from './lines';
import { BranchSettings } from './BranchSettings';
import { LineSwitch } from './LineSwitch';
import { LineManager } from './LineManager';
import { LineSubflows } from './LineSubflows';
import { lineOwnerOf } from './lineEditing';
import { coveredFrom, revealShift } from './canvasReveal';
import { ReactFlow, ReactFlowProvider, Handle, Position, ConnectionLineType, useReactFlow, type NodeProps } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { actionCatalog, describeEndpoint } from './workflow';
import { BRANCH_RULE, graphDepths, graphPlaces, integrityErrors, isSequence, MAX_DEPTH, MAX_GRAPHS, MAX_NODES, suggestActions, type AovGraphDocument, type GraphNode } from './workflowGraph';
import { addCanvasNode, addChildGraph, clearedConditions, droppedConcessions, setConcession, connectCanvasNodes, reconnectCanvasEdge, deleteCanvasNode, setBranch, setEdgeForms, writeRefusal } from './canvasEditing';
import { parentContext, expandedView, layeredView, toLayoutPosition, frameAt, type CanvasView } from './canvasView';
import { CanvasViewSwitch, CanvasEdgeKindSwitch, FrameNode, BandNode, FrameGapList, edgeTypes, flowElements, frameGapSummaries, viewConnection, type BusinessNode, type EdgeKindChoice, type NodeSize, type ViewFlowNode, type ViewMode } from './CanvasViewElements';
import { Column } from './Column';
import { FactoryPage } from './FactoryPage';
import { Icon } from './Icons';
import { NodeDetails } from './NodeDetails';
import { GanttPanel } from './GanttPanel';
import { ExampleHintProvider, ExampleHintSwitch } from './ExampleHintSettings';
import type { Lifecycle } from './caseStoreClient';

// Press and release within this many pixels is a click (selects, opens the details); moving further is a drag (moves the node and nothing else).
const DRAG_PX = 4;
function CircleNode({ data }: NodeProps<BusinessNode>) {
  return <div className={`business-node business-node-${data.kind}`} title={data.label}>
    {data.kind !== 'start' && <Handle type="target" position={Position.Left} aria-label="前置連線" />}
    <span>{data.label}</span>
    {data.kind !== 'end' && <Handle type="source" position={Position.Right} aria-label="後續連線" />}
    {data.layerSource && <Handle id="layer" className="canvas-layer-handle" type="source" position={Position.Bottom} isConnectable={false} />}
  </div>;
}
const nodeTypes = { business: CircleNode, frame: FrameNode, band: BandNode };

// path: the opened graphs, kept by the caller so leaving the step and coming back returns to the same flow; empty means the factory list (D79).
interface CanvasProps { value: AovGraphDocument; onChange: (value: AovGraphDocument) => void; path: string[]; onPathChange: (path: string[]) => void; toolbarExtra?: ReactNode; resetKey?: number; locate?: { nodeId: string; fieldId?: string; request: number }; lifecycle?: Lifecycle;
  // Keyed by node identifier: the nodes that hold settings in the node details step. Only read to say, before a node is deleted, that its settings go with it.
  nodeSettings?: Readonly<Record<string, unknown>>;
  // D259: the production line on screen ('' is the default flow). Held by the caller when another step reads it too, otherwise here.
  line?: string; onLineChange?: (code: string) => void }
export function WorkflowCanvas(props: CanvasProps) {
  return <ExampleHintProvider><ReactFlowProvider><Canvas {...props} /></ReactFlowProvider></ExampleHintProvider>;
}
// Tools grouped by the category each action declares (catalog order); the business node, which adds no function, is its own group.
const toolGroups: [string, { id: string; name: string }[]][] = (() => {
  const groups = new Map<string, { id: string; name: string }[]>();
  for (const action of actionCatalog.actions) groups.set(action.category, [...(groups.get(action.category) ?? []), action]);
  groups.set('一般', [...(groups.get('一般') ?? []), { id: '', name: '業務節點' }]);
  return [...groups];
})();
// The locate requests already acted on, kept outside the component because it is remounted between steps.
const handledLocates = new WeakSet<object>();
function Canvas({ value, onChange, path, onPathChange: setPath, toolbarExtra, resetKey = 0, locate, lifecycle, nodeSettings, line, onLineChange }: CanvasProps) {
  const [ownLine, setOwnLine] = useState('');
  const chooseLine = onLineChange ?? setOwnLine;
  const asked = onLineChange ? line ?? '' : ownLine;
  // A line the document no longer declares is the default flow again.
  const activeLine = lineCodesOf(value).includes(asked) ? asked : '';
  const lineName = value.lines?.find(l => l.code === activeLine)?.name ?? '';
  // What is on screen: one line's flow, or the document itself. A line's flow is read only, since an edit there would change the shared steps.
  const shown = activeLine ? resolveLine(value, activeLine) : value;
  const unavailable = (id: string | null) => {
    const state = lifecycle?.nodes.find(n => n.node_id === id);
    return state?.state === 'deprecated' ? `已淘汰：${state.reason}` : state?.state === 'merged'
      ? `已合併，請改用 ${actionCatalog.actions.find(a => a.id === state.replaced_by)?.name ?? '替代節點'}：${state.reason}` : '';
  };
  const [industry, setIndustry] = useState('');
  const [toolSearch, setToolSearch] = useState('');
  const [selected, setSelected] = useState('');
  const [mode, setMode] = useState<ViewMode>('single');
  const [edgeKind, setEdgeKind] = useState<EdgeKindChoice>('sequence');
  const [dragView, setDragView] = useState<CanvasView | null>(null);
  // The node sizes React Flow measured, handed back with the nodes on every render (see flowElements).
  const [measured, setMeasured] = useState<ReadonlyMap<string, NodeSize>>(new Map());
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [ganttOpen, setGanttOpen] = useState(false);
  const [managingLines, setManagingLines] = useState(false);
  const linesButton = useRef<HTMLButtonElement>(null);
  // The toolbox opens in two steps, category then tool (D85); all categories start closed.
  const [openGroups, setOpenGroups] = useState<string[]>([]);
  const focus = useRef(false);
  // True from the moment a drag really starts until just after it ends: the click the browser sends when the button is released over
  // the dragged node must not select it or open its details (D87).
  const dragged = useRef(false);
  const dragNodes = useRef<CanvasView['nodes'] | null>(null);
  const selectName = useRef(false);
  useLayoutEffect(() => {
    if (focus.current) { const input = document.getElementById('node-name'); input?.focus(); if (selectName.current && input instanceof HTMLInputElement) input.select(); focus.current = false; selectName.current = false; }
  }, [selected, value]);
  const flow = useReactFlow<ViewFlowNode>();
  // A new import replaces the document: clear the selection (the caller resets the path; the toolbar, with its import notices, stays mounted).
  useEffect(() => { setSelected(''); setDeleting(false); setError(''); setOwnLine(''); }, [resetKey]);
  const graph = shown.graphs.find(g => g.id === path.at(-1));
  // A removal can take away a sub-flow that is open (a line's own, when the line is removed): stay on the deepest level that is left.
  useEffect(() => {
    const left = path.findIndex(id => !shown.graphs.some(g => g.id === id));
    if (left >= 0) setPath(path.slice(0, left));
  }, [value, path]);
  useEffect(() => { setMode('single'); setEdgeKind('sequence'); setDragView(null); dragNodes.current = null; }, [resetKey, graph?.id]);
  const view = dragView ?? (graph ? mode === 'expanded' ? expandedView(shown, graph.id) : mode === 'layered' ? layeredView(shown, graph.id) : {
    nodes: graph.nodes.map((node, i) => ({ id: node.id, graphId: graph.id, node, position: shown.layout[graph.id]?.[node.id] ?? { x: i * 180, y: 0 }, offset: { x: 0, y: 0 } })),
    frames: [], edges: graph.edges.map(e => ({ ...e, graphId: graph.id })), issues: [],
  } satisfies CanvasView : undefined);
  const selectedView = view?.nodes.find(n => n.id === selected);
  const editGraph = shown.graphs.find(g => g.id === selectedView?.graphId) ?? graph;
  const node = selectedView?.node;
  const centerRequest = useRef(false);
  const canvasBox = useRef<HTMLDivElement>(null);
  // A message that points at a node means the node of the document, so it is shown in the default flow.
  // Only a new request: the canvas is mounted again on every return to this step while the caller still holds the last request.
  useEffect(() => { if (locate && !handledLocates.has(locate)) { handledLocates.add(locate); chooseLine(''); } }, [locate]);
  useEffect(() => { if (locate && graph?.nodes.some(n => n.id === locate.nodeId)) { setSelected(locate.nodeId); setDeleting(false); centerRequest.current = true; } }, [locate, graph?.id]);
  useEffect(() => {
    if (!graph || !selected) return;
    let frame = 0, stopped = false, attempts = 0;
    const center = () => {
      if (stopped) return;
      const n = flow.getNode(selected);
      if ((!n?.measured?.width || !n?.measured?.height) && attempts++ < 60) { frame = requestAnimationFrame(center); return; }
      if (!n) return;
      const centre = centerRequest.current; centerRequest.current = false;
      // Asked only when the canvas really moves: most selections move nothing.
      const motion = () => ({ duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180 });
      // The details lie over the right of the canvas (D239): keep the picked node in the part they leave free (D240).
      const pane = canvasBox.current?.querySelector('.react-flow')?.getBoundingClientRect();
      const to = pane && coveredFrom(pane, canvasBox.current?.closest('.workflow-columns')?.querySelector('.workflow-details')?.getBoundingClientRect());
      const { x, y, zoom } = flow.getViewport();
      if (pane && to !== undefined) {
        if (centre) void flow.setViewport({ x: (to - pane.left) / 2 - (n.position.x + 32) * zoom, y: pane.height / 2 - (n.position.y + 32) * zoom, zoom }, motion());
        else {
          const shift = revealShift(pane.left + x + n.position.x * zoom, (n.measured?.width ?? 64) * zoom, pane.left, to);
          if (shift) void flow.setViewport({ x: x + shift, y, zoom }, motion());
        }
      } else if (centre) void flow.setCenter(n.position.x + 32, n.position.y + 32, { zoom, ...motion() });
      if (!centre) return;
      const field = locate?.fieldId && document.getElementById(`${locate.fieldId}-name`);
      (field || document.getElementById('node-name'))?.focus({ preventScroll: true });
    };
    frame = requestAnimationFrame(center); return () => { stopped = true; cancelAnimationFrame(frame); };
  }, [selected, graph?.id, locate, flow]);

  const readOnlyReason = `正在檢視產線「${lineName}」的流程，不能修改；要修改請切回「預設流程」。`;
  function commit(next: AovGraphDocument) {
    // Nothing is written while a line is on screen, nor anything that would lose the other lines (writeRefusal).
    const refusal = writeRefusal(value, next, activeLine ? readOnlyReason : undefined);
    if (refusal) { setError(refusal); return false; }
    const problems = integrityErrors(next);
    if (problems.length) {
      // The refusal about a pass/fail pair says where to undo it (D249).
      setError(`${problems.join(' ')}${problems.some(p => p.endsWith(BRANCH_RULE)) ? ' 要再接別條線，請先在那個節點的「分支條件」改成不設條件。' : ''}`);
      return false;
    }
    const cleared = clearedConditions(value, next), closed = droppedConcessions(value, next);
    onChange(next);
    setError([cleared.length ? `分支只剩一邊，已解除這些連線的「通過／不通過」條件：${cleared.join('、')}。需要時請到來源節點的「分支條件」重新設定。` : '',
      closed.length ? `這些節點已沒有分支，「允許特採放行」一併關閉：${closed.join('、')}。` : ''].join(''));
    return true;
  }
  if (!graph || !editGraph || !view) return <div className="workflow-page"><div className="canvas-toolbar">{null}<div><ExampleHintSwitch />{toolbarExtra}</div>{null}</div><FactoryPage value={value} commit={commit} onOpen={id => { setPath([id]); setSelected(''); setDeleting(false); }} /></div>;
  const place = graphPlaces(shown).get(graph.id);
  const owner = activeLine ? undefined : lineOwnerOf(value, graph.id);
  const ownerName = owner === undefined ? '' : value.lines?.find(l => l.code === owner)?.name ?? owner;
  const parent = parentContext(shown, graph.id);
  const depth = graphDepths(shown).get(editGraph.id) ?? 1;
  const elements = flowElements(view, selected, frameGapSummaries(shown, view), measured);
  // Switching keeps as much of the opened path as the other flow has: a sub-flow only one line uses is left behind.
  const switchLine = (code: string) => {
    const next = code ? resolveLine(value, code) : value;
    const kept: string[] = [];
    for (const id of path) {
      const above = next.graphs.find(g => g.id === kept.at(-1));
      if (!next.graphs.some(g => g.id === id) || (above && !above.nodes.some(n => n.childGraphId === id))) break;
      kept.push(id);
    }
    chooseLine(code); setPath(kept); setSelected(''); setDeleting(false); setError('');
  };
  // Dataflow lines exist in sub-flows only (D208), so their controls appear only where a sub-flow is on the canvas.
  const subFlowShown = (graphDepths(shown).get(graph.id) ?? 1) > 1 || view.frames.length > 0;
  const drawnKind = subFlowShown && edgeKind === 'dataflow' ? 'dataflow' : undefined;
  const add = (actionId: string | null, position?: { x: number; y: number }) => {
    const frame = position && mode !== 'single' ? frameAt(view, position) : undefined;
    const target = frame ? value.graphs.find(g => g.id === frame.graphId)! : editGraph;
    const origin = frame ?? (target.id === graph.id ? undefined : view.frames.find(f => f.graphId === target.id));
    const layoutPosition = position && origin ? toLayoutPosition(origin, position) : position;
    if (unavailable(actionId)) { setError(unavailable(actionId)); return; }
    if (target.nodes.length >= MAX_NODES) { setError('每個流程最多 100 個節點。'); return; }
    if (actionId !== null && !actionCatalog.actions.some(a => a.id === actionId)) return;
    const next = addCanvasNode(value, target.id, actionId, layoutPosition);
    if (commit(next)) { focus.current = true; selectName.current = true; setSelected(next.graphs.find(g => g.id === target.id)!.nodes.at(-1)!.id); setDeleting(false); }
  };
  const removal = node && deleting && !activeLine ? deleteCanvasNode(value, node.id) : undefined;
  // Details exist only while a node is selected, so the canvas keeps the whole width otherwise.
  const closeDetails = () => {
    setSelected(''); setDeleting(false);
    const heading = document.getElementById('canvas-title'); heading?.setAttribute('tabindex', '-1'); heading?.focus();
  };
  // Lines are edited on the node they lead to; the end cannot be a predecessor and the start has none (D80).
  // This list manages sequence lines only; the dataflow lines of a sub-flow have their own list below it.
  // In a sub-flow only one line walks, a dataflow line can pass only the forms that line has (D259).
  const editOwner = activeLine ? undefined : lineOwnerOf(value, editGraph.id);
  const passable = editOwner === undefined ? shown.forms : resolveLine(value, editOwner).forms;
  const predecessors = (target: GraphNode) => <><fieldset><legend>接續在哪些節點之後</legend>{editGraph.nodes.filter(n => n.id !== target.id && n.kind !== 'end').map(n => <label key={n.id}><input type="checkbox" checked={editGraph.edges.some(e => isSequence(e) && e.from === n.id && e.to === target.id)} onChange={e => commit(connectCanvasNodes(value, editGraph.id, n.id, target.id, e.target.checked))} />{n.name || '（未命名節點）'}</label>)}</fieldset>
    {depth > 1 && <fieldset className="dataflow-sources"><legend>資料來自哪些節點</legend>{editGraph.nodes.filter(n => n.id !== target.id && n.kind !== 'end').map(n => {
      const line = editGraph.edges.find(e => !isSequence(e) && e.from === n.id && e.to === target.id);
      const name = n.name || '（未命名節點）';
      return <div key={n.id}>
        <label><input type="checkbox" checked={Boolean(line)} onChange={e => commit(connectCanvasNodes(value, editGraph.id, n.id, target.id, e.target.checked, 'dataflow'))} /><span className="visually-hidden">資料來自：</span>{name}</label>
        {line && <fieldset className="dataflow-forms"><legend>「{name}」傳遞的表單{line.formIds?.length ? '' : '（尚未指定）'}</legend>
          {passable.map(f => <label key={f.id}><input type="checkbox" checked={Boolean(line.formIds?.includes(f.id))} onChange={e => commit(setEdgeForms(value, line.id, e.target.checked ? [...(line.formIds ?? []), f.id] : (line.formIds ?? []).filter(id => id !== f.id)))} />{f.name.trim() || '（未命名表單）'}</label>)}</fieldset>}
      </div>;
    })}</fieldset>}</>;
  // On a line's flow the settings are shown but cannot be changed; moving into a sub-flow stays possible.
  const locked = (content: ReactNode) => activeLine ? <fieldset disabled className="read-only-scope">{content}</fieldset> : content;
  const selectNode = (id: string) => {
    if (!view.nodes.some(n => n.id === id)) return;
    setSelected(id); setDeleting(false);
  };
  const connect = (from: string, to: string, edgeId?: string) => {
    const connection = viewConnection(view, from, to, edgeId);
    if (!connection) { setError('連線只能在同一個流程內。'); return; }
    commit(edgeId ? reconnectCanvasEdge(value, connection.graphId, edgeId, connection.from, connection.to)
      : connectCanvasNodes(value, connection.graphId, connection.from, connection.to, true, drawnKind));
  };
  const childPath = (child: string) => {
    const ancestors = [editGraph.id];
    let context = parentContext(shown, editGraph.id);
    while (context && !ancestors.includes(context.parentGraphId)) {
      ancestors.unshift(context.parentGraphId); context = parentContext(shown, context.parentGraphId);
    }
    return [...ancestors, child];
  };
  const selectionList = (graphId: string) => <ul className="step-list">{view.nodes.filter(n => n.graphId === graphId).map(n => <li key={n.id}><button aria-current={n.id === selected ? true : undefined} onClick={() => { centerRequest.current = true; focus.current = true; selectNode(n.id); }}>{n.node.name || '（未命名節點）'}</button></li>)}</ul>;
  // The toolbar sits in the same slot for the factory list and the canvas, so the import button keeps its panel and notices when the view changes.
  const suggestions = suggestActions(value);
  return <div className="workflow-page">
    <div className="canvas-toolbar"><nav aria-label="流程層級" className="actions"><button onClick={() => { chooseLine(''); setPath([]); setSelected(''); setDeleting(false); }}>工廠</button><span className="crumb">{place?.factory.name || '（未命名工廠）'}</span>{path.filter(id => value.graphs.some(g => g.id === id)).map((id, index) => <button key={id} aria-current={id === graph.id ? 'location' : undefined} onClick={() => { setPath(path.slice(0, index + 1)); setSelected(''); setDeleting(false); }}>{value.graphs.find(g => g.id === id)!.name}</button>)}</nav>
      <div><div className="toolbar-first-row"><ExampleHintSwitch />{value.lines?.length ? <LineSwitch lines={value.lines} value={activeLine} onChange={switchLine} /> : null}<button ref={linesButton} className="line-manage" aria-haspopup="dialog" onClick={() => { if (activeLine) switchLine(''); setManagingLines(true); }}>產線</button></div>{toolbarExtra}<button onClick={() => setGanttOpen(true)}>甘特圖</button></div>
      {managingLines && <LineManager value={value} onChange={commit} returnFocusTo={linesButton} onClose={() => setManagingLines(false)} />}
      {ganttOpen && <GanttPanel graph={graph} lineName={lineName} onLocate={nodeId => { centerRequest.current = true; setSelected(nodeId); setDeleting(false); }} onClose={() => setGanttOpen(false)} />}
      <div className="actions canvas-zoom"><button onClick={() => void flow.zoomIn({ duration: 0 })}>放大</button><button onClick={() => void flow.zoomOut({ duration: 0 })}>縮小</button><button onClick={() => void flow.fitView({ duration: 0 })}>適合畫面</button></div>
      <CanvasViewSwitch value={mode} onChange={next => { setMode(next); setDragView(null); dragNodes.current = null; setSelected(''); setDeleting(false); setError(''); }} />
      {subFlowShown && <CanvasEdgeKindSwitch value={edgeKind} onChange={setEdgeKind} />}
    </div>
    {parent && <nav aria-label="上一層的前後節點" className="canvas-parent-context">
      <strong>上一層</strong>
      <span>前置</span>{parent.before.length ? parent.before.map(n => <button key={n.id} onClick={() => { setPath(path.slice(0, -1)); setSelected(n.id); setDeleting(false); focus.current = true; }}>{n.name || '（未命名節點）'}</button>) : <span>（無）</span>}
      <span aria-current="true">目前所在：{parent.node.name || '（未命名節點）'}</span>
      <span>後續</span>{parent.after.length ? parent.after.map(n => <button key={n.id} onClick={() => { setPath(path.slice(0, -1)); setSelected(n.id); setDeleting(false); focus.current = true; }}>{n.name || '（未命名節點）'}</button>) : <span>（無）</span>}
    </nav>}
    <div className={node ? 'columns workflow-columns has-details' : 'columns workflow-columns'}>
    <Column id="canvas-tools" title="工具箱" lead="選擇動作加入畫布，也可拖放至所需位置。" className="workflow-tools" scroll>
      <details><summary>產業紀錄範本（{industryTemplates.length}）</summary>
        <p>提供表單欄位起點；使用既有表單功能，不代表設備控制、庫存或簽核引擎。加入後請確認欄位型別、必填與規格。</p>
        <label>搜尋產業節點<input type="search" value={toolSearch} onChange={e => setToolSearch(e.target.value)} /></label>
        <label>產業分類<select value={industry} onChange={e => setIndustry(e.target.value)}><option value="">全部</option>{[...new Set(industryTemplates.map(t => t.industry))].map(i => <option key={i}>{i}</option>)}</select></label>
        {unavailable('define-form') && <p role="status">{unavailable('define-form')}</p>}
        {industryTemplates.filter(t => (!industry || t.industry === industry) && t.name.includes(toolSearch)).map(t => <div className="tool-card" key={t.id}><span>{t.name}</span><button disabled={Boolean(activeLine) || Boolean(unavailable('define-form'))} aria-label={`加入產業節點：${t.name}`} onClick={() => { if (unavailable('define-form')) return; try { const next = addIndustryTemplate(value, editGraph.id, t.id); if (commit(next)) { setSelected(next.graphs.find(g => g.id === editGraph.id)!.nodes.at(-1)!.id); centerRequest.current = true; } } catch (error) { setError(error instanceof Error ? error.message : '無法新增範本'); } }}>＋</button></div>)}
      </details>
      {toolGroups.map(([group, tools], index) => {
        const open = openGroups.includes(group);
        return <section className="tool-group" key={group}>
          <h3><button aria-expanded={open} aria-controls={`tool-group-${index}`} onClick={() => setOpenGroups(open ? openGroups.filter(g => g !== group) : [...openGroups, group])}><Icon name="chevron" className="group-icon" />{group}</button></h3>
          <div id={`tool-group-${index}`} hidden={!open}>
            {tools.map(action => <section className="flow-card tool-card" key={action.id}
              draggable={!activeLine && !unavailable(action.id)} onDragStart={e => { if (unavailable(action.id)) { e.preventDefault(); return; } e.dataTransfer.setData('application/x-workflow-action', action.id || 'business'); e.dataTransfer.effectAllowed = 'copy'; }}>
              {unavailable(action.id) ? <div><h4>{action.name}</h4><p role="status" id={`case-tool-${action.id}`}>{unavailable(action.id)}</p></div> : <h4>{action.name}</h4>}
              <button className="icon-button" title={`加入到畫布：${action.name}`} aria-describedby={unavailable(action.id) ? `case-tool-${action.id}` : undefined} disabled={Boolean(activeLine) || editGraph.nodes.length >= MAX_NODES || Boolean(unavailable(action.id))} onClick={() => add(action.id || null)}><Icon name="plus" /><span className="visually-hidden">加入到畫布：{action.name}</span></button>
            </section>)}
          </div>
        </section>;
      })}
      <h3>選取節點</h3>{mode === 'single' ? selectionList(graph.id) : [...new Set(view.nodes.map(n => n.graphId))].map(id => <section key={id} aria-label={shown.graphs.find(g => g.id === id)!.name}><h4>{shown.graphs.find(g => g.id === id)!.name}</h4>{selectionList(id)}</section>)}
    </Column>
    <Column id="canvas" title="流程畫布" lead="連線表示先後順序，多條出線表示平行作業。" className="workflow-canvas-column">
      <div className="workflow-canvas" ref={canvasBox} onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }} onDrop={e => {
        e.preventDefault(); const action = e.dataTransfer.getData('application/x-workflow-action');
        if (action) add(action === 'business' ? null : action, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
      }}>
        <ReactFlow<ViewFlowNode> key={`${resetKey}:${graph.id}:${mode}:${activeLine}`} nodes={elements.nodes} edges={elements.edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
          deleteKeyCode={null} connectOnClick={false} selectNodesOnDrag={false} nodeDragThreshold={DRAG_PX} nodeClickDistance={DRAG_PX} nodesFocusable edgesFocusable={false} autoPanOnNodeFocus={false}
          ariaLabelConfig={{ 'node.a11yDescription.default': '按 Enter 或空白鍵選取節點，方向鍵移動；先後順序與刪除請使用節點細項。', 'node.a11yDescription.keyboardDisabled': '請使用工具箱選取節點。', 'node.a11yDescription.ariaLiveMessage': ({ x, y }) => `節點已移至橫向 ${x}、縱向 ${y}。`, 'edge.a11yDescription.default': '請在節點細項調整先後順序。', 'handle.ariaLabel': '連線接點' }}
          onNodeDragStart={() => { dragged.current = true; dragNodes.current = view.nodes; if (mode !== 'single') setDragView(view); }}
          onNodeDragStop={() => { window.setTimeout(() => { dragged.current = false; dragNodes.current = null; setDragView(null); }, 0); }}
          onNodeClick={(_, n) => { if (dragged.current) return; selectNode(n.id); }}
          onNodesChange={changes => {
            const sizes = changes.flatMap(c => c.type === 'dimensions' && c.dimensions ? [[c.id, c.dimensions] as const] : []);
            if (sizes.length) setMeasured(known => sizes.some(([id, size]) => known.get(id)?.width !== size.width || known.get(id)?.height !== size.height) ? new Map([...known, ...sizes]) : known);
            const positions = changes.filter(c => c.type === 'position').filter(c => c.position);
            if (positions.length) {
              const layout = { ...value.layout };
              let changed = false;
              for (const change of positions) {
                const item = (dragNodes.current ?? view.nodes).find(n => n.id === change.id);
                if (!item) continue;
                layout[item.graphId] = { ...layout[item.graphId], [item.id]: toLayoutPosition(item, change.position!) }; changed = true;
              }
              if (changed && commit({ ...value, layout }) && dragView) {
                setDragView({ ...dragView, nodes: dragView.nodes.map(n => ({ ...n, position: positions.find(c => c.id === n.id)?.position ?? n.position })) });
              }
            }
            const picked = changes.find(c => c.type === 'select' && c.selected);
            if (picked?.type === 'select' && !dragged.current) { selectNode(picked.id); }
          }}
          edgesReconnectable={!activeLine} nodesDraggable={!activeLine} nodesConnectable={!activeLine} reconnectRadius={28} connectionLineType={ConnectionLineType.Straight}
          onReconnect={(edge, connection) => connect(connection.source, connection.target, edge.id)}
          onConnect={c => connect(c.source, c.target)}
          onPaneClick={() => { setSelected(''); setDeleting(false); }}
          fitView fitViewOptions={{ duration: 0 }} />
        {/* Laid over the canvas, not above or below it, so they come and go without moving it (D239). */}
        {activeLine && <p role="status" className="canvas-corner canvas-corner-top">{readOnlyReason}</p>}
        {!activeLine && ownerName && mode !== 'layered' && <p role="status" className="canvas-corner canvas-corner-top">這是產線「{ownerName}」專用的子流程，只有這條產線會走到。</p>}
        {!activeLine && mode === 'layered' && <p role="status" className="canvas-corner canvas-corner-top">系統邏輯疊層：公司需要，待開發。僅供檢視與編輯流程，不影響計畫與工單。</p>}
        {!activeLine && suggestions.length > 0 && <div className="canvas-corner canvas-corner-bottom">{suggestions.map(s => <div key={s.actionId} className="canvas-suggestion note" role="status"><div><p>{s.reason}</p>{unavailable(s.actionId) && <p>{unavailable(s.actionId)}</p>}<button disabled={editGraph.nodes.length >= MAX_NODES || Boolean(unavailable(s.actionId))} onClick={() => add(s.actionId)}>加入「{actionCatalog.actions.find(a => a.id === s.actionId)!.name}」節點</button></div></div>)}</div>}
      </div>
      {view.issues.length > 0 && <div className="note" role="status"><ul>{view.issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul></div>}
      <FrameGapList doc={shown} view={view} />
      <p role={error ? 'alert' : undefined}>{error}</p>
    </Column>
    {node && <Column id="node-details" title="節點細項" lead="設定內容、先後順序與子流程。" className="workflow-details" scroll aside={<button onClick={closeDetails}>關閉細項</button>}>
      <>
        {activeLine && <p role="status">{readOnlyReason}</p>}
        {node.kind !== 'node' ? <><p>「{node.name}」由系統建立，每個流程各有一個，不能修改或刪除。</p>{node.kind === 'end' && locked(predecessors(node))}</> : <>
        {locked(<>
          <NodeDetails key={node.id} value={shown} node={node} onChange={commit} />
          {predecessors(node)}
          <BranchSettings graph={editGraph} node={node} // Taking the condition off here is what the person asked for, so it is not reported as something that got lost.
            onChoose={passEdgeId => { if (commit(setBranch(value, node.id, passEdgeId))) setError(''); }}
            onConcession={allow => { if (commit(setConcession(value, node.id, allow))) setError(''); }} />
        </>)}
        {node.childGraphId ? <button onClick={() => { setPath(childPath(node.childGraphId!)); setSelected(''); setDeleting(false); }}>進入子流程</button>
          : !activeLine && <><button disabled={depth >= MAX_DEPTH || value.graphs.length >= MAX_GRAPHS} aria-describedby="depth-note" onClick={() => { const next = addChildGraph(value, node.id); if (commit(next)) { const child = next.graphs.find(g => g.id === editGraph.id)!.nodes.find(n => n.id === node.id)!.childGraphId; if (child) { setPath(childPath(child)); setSelected(''); setDeleting(false); } } }}>建立子流程</button><p id="depth-note">{depth >= MAX_DEPTH ? '已達第 3 層，不可再建立子流程。' : value.graphs.length >= MAX_GRAPHS ? `整份流程最多 ${MAX_GRAPHS} 張圖。` : '流程最多 3 層。'}</p></>}
        {!activeLine && <LineSubflows value={value} node={node} depth={depth} onChange={commit} onEnter={graphId => { setPath(childPath(graphId)); setSelected(''); setDeleting(false); }} />}
        {!activeLine && <>
        <button className="danger" onClick={() => setDeleting(true)}>刪除節點</button>
        {removal && <section role="region" aria-label="確認刪除節點"><h3>確認刪除以下內容</h3><ul>
          {removal.nodes.map(n => <li key={n.id}>節點：{n.name}</li>)}{removal.graphs.map(g => <li key={g.id}>子流程：{g.name}</li>)}{removal.forms.map(f => <li key={f.id}>表單：{f.name}</li>)}
          {removal.relations.map(r => <li key={r.id}>關聯：{describeEndpoint(value, r.from)}至{describeEndpoint(value, r.to)}</li>)}
        </ul><p>相關的流程連線也會移除。</p>{nodeSettings && removal.nodes.some(n => Object.hasOwn(nodeSettings, n.id)) && <p>這些節點在「節點細項」步驟的物料流設定也會移除。</p>}<div className="actions"><button className="danger" onClick={() => { if (commit(removal.value)) { setSelected(''); setDeleting(false); } }}>確認刪除</button><button onClick={() => setDeleting(false)}>取消</button></div></section>}
        </>}
        </>}
      </>
    </Column>}
    </div>
  </div>;
}
