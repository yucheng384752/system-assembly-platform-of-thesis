import { describe, expect, it } from 'vitest';
import { emptyGraph, type AovGraphDocument, type GraphNode } from '../../apps/composer-gui/src/workflowGraph';
import { emptyProjectDetails, type NodeBehavior, type ProjectDetails } from './projectDetails';
import { reworkIssues } from './reworkCheck';

const node = (id: string, name: string, childGraphId: string | null = null): GraphNode =>
  ({ id, kind: 'node', name, when: '', owner: '', actionId: null, params: {}, formIds: [], childGraphId });
const seq = (from: string, to: string) => ({ id: `${from}-${to}`, from, to });

// pick -> cast -> draw -> inspect -> rework stock-in; inspect also -> scrap (the fail branch is a plain forward line)
const doc = (extra: Partial<AovGraphDocument> = {}): AovGraphDocument => ({
  ...emptyGraph,
  factories: [{ id: 'f', name: '工廠', logicGraphIds: ['g'] }],
  graphs: [{ id: 'g', name: '生產', nodes: [node('pick', '領料'), node('cast', '澆鑄'), node('draw', '拉伸'), node('check', '檢驗'), node('back', '回鍋入庫'), node('scrap', '報廢')],
    edges: [seq('pick', 'cast'), seq('cast', 'draw'), seq('draw', 'check'), seq('check', 'back'), seq('check', 'scrap')] }],
  ...extra,
});
const behaviors: Record<string, NodeBehavior> = {
  pick: { kind: 'pick', location: 'wh.raw', material: 'bar' },
  cast: { kind: 'process', material: 'bar', operation: 'cast' },
  draw: { kind: 'process', material: 'bar', operation: 'draw' },
  back: { kind: 'sink', direction: 'rework', location: 'wh.rework', material: 'bar' },
  scrap: { kind: 'sink', direction: 'scrap', location: 'wh.scrap', material: 'bar' },
};
const details = (rework: ProjectDetails['rework'], nodes = behaviors): ProjectDetails => ({
  ...emptyProjectDetails,
  materials: [{ key: 'bar', name: '錫棒', dimension: 'mass', baseUnit: 'kg' }, { key: 'oil', name: '油', dimension: 'volume', baseUnit: 'L' }],
  operations: [{ key: 'cast', name: '澆鑄' }, { key: 'draw', name: '拉伸' }],
  rework, nodes,
});

describe('不可逆加工之後只能報廢：各產線的子流程也算（D259）', () => {
  const reworkable = [{ material: 'bar', operation: 'cast', reworkable: true }, { material: 'bar', operation: 'draw', reworkable: false }];
  const nodes: Record<string, NodeBehavior> = {
    safe: { kind: 'process', material: 'bar', operation: 'cast' },
    hard: { kind: 'process', material: 'bar', operation: 'draw' },
    back: { kind: 'sink', direction: 'rework', location: 'wh.rework', material: 'bar' },
  };
  const sub = (id: string, ...ids: GraphNode[]) => ({ id, name: id, nodes: ids, edges: ids.slice(1).map((n, i) => seq(ids[i].id, n.id)) });

  // Why it matters: line B does an irreversible step inside the station; reading only the default sub-flow would let its material be reworked.
  it('只有某條產線的子流程做了不可重工的加工，也擋下之後的回鍋入庫', () => {
    const station: GraphNode = { ...node('station', '加工站', 'sub-a'), childGraphByLine: { B: 'sub-b' } };
    const flow: AovGraphDocument = { ...doc(), lines: [{ code: 'B', name: 'B 線' }], graphs: [
      { id: 'g', name: '生產', nodes: [node('pick', '領料'), station, node('back', '回鍋入庫')], edges: [seq('pick', 'station'), seq('station', 'back')] },
      sub('sub-a', node('safe', '可重工的加工')), sub('sub-b', node('hard', '不可重工的加工'))] };
    expect(reworkIssues(flow, details(reworkable, nodes)).map(i => i.nodeId)).toEqual(['hard']);
  });

  it('回鍋入庫放在某條產線專用的子流程裡，父流程上游的不可重工加工照樣擋', () => {
    const station: GraphNode = { ...node('station', '加工站'), childGraphByLine: { B: 'sub-b' } };
    const flow: AovGraphDocument = { ...doc(), lines: [{ code: 'B', name: 'B 線' }], graphs: [
      { id: 'g', name: '生產', nodes: [node('hard', '不可重工的加工'), station], edges: [seq('hard', 'station')] },
      sub('sub-b', node('look', '看一下'), node('back', '回鍋入庫'))] };
    expect(reworkIssues(flow, details(reworkable, nodes)).map(i => i.nodeId)).toEqual(['hard']);
  });
});

describe('不可逆加工之後只能報廢：連到回鍋入庫的連線檢查', () => {
  it('上游的加工都宣告可重工時通過', () => {
    expect(reworkIssues(doc(), details([{ material: 'bar', operation: 'cast', reworkable: true }, { material: 'bar', operation: 'draw', reworkable: true }]))).toEqual([]);
  });

  it('上游有不可重工的加工：連到回鍋入庫被拒，指出是哪個節點，而連到報廢的不受影響', () => {
    const issues = reworkIssues(doc(), details([{ material: 'bar', operation: 'cast', reworkable: true }, { material: 'bar', operation: 'draw', reworkable: false }]));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ nodeId: 'draw', edgeId: 'check-back' });
    expect(issues[0].message).toContain('拉伸');
    expect(issues.some(i => i.edgeId === 'check-scrap')).toBe(false);
  });

  it('對照表漏宣告的格子和宣告不可重工一樣被擋，不採預設值', () => {
    const issues = reworkIssues(doc(), details([{ material: 'bar', operation: 'cast', reworkable: true }]));
    expect(issues.map(i => i.nodeId)).toEqual(['draw']);
    expect(issues[0].message).toContain('尚未在可重工對照表宣告');
  });

  it('只看同一種物料的加工：別種物料的不可逆加工不影響這批料回鍋', () => {
    const nodes = { ...behaviors, draw: { kind: 'process' as const, material: 'oil', operation: 'draw' } };
    expect(reworkIssues(doc(), details([{ material: 'bar', operation: 'cast', reworkable: true }, { material: 'oil', operation: 'draw', reworkable: false }], nodes))).toEqual([]);
  });

  it('只看這條連線上游的加工：不在回鍋之前的加工不算', () => {
    const later = doc({ graphs: [{ id: 'g', name: '生產', nodes: [node('pick', '領料'), node('cast', '澆鑄'), node('back', '回鍋入庫'), node('draw', '拉伸')],
      edges: [seq('pick', 'cast'), seq('cast', 'back'), seq('cast', 'draw')] }] });
    expect(reworkIssues(later, details([{ material: 'bar', operation: 'cast', reworkable: true }, { material: 'bar', operation: 'draw', reworkable: false }]))).toEqual([]);
  });

  it('上游節點展開成子流程時，子流程內的加工全部都要可重工', () => {
    const withSub = doc({
      graphs: [
        { id: 'g', name: '生產', nodes: [node('pick', '領料'), node('cast', '澆鑄', 'sub'), node('back', '回鍋入庫')], edges: [seq('pick', 'cast'), seq('cast', 'back')] },
        { id: 'sub', name: '澆鑄細節', nodes: [node('draw', '拉伸')], edges: [] },
      ],
    });
    const ok = reworkIssues(withSub, details([{ material: 'bar', operation: 'cast', reworkable: true }, { material: 'bar', operation: 'draw', reworkable: true }]));
    expect(ok).toEqual([]);
    const bad = reworkIssues(withSub, details([{ material: 'bar', operation: 'cast', reworkable: true }, { material: 'bar', operation: 'draw', reworkable: false }]));
    expect(bad.map(i => i.nodeId)).toEqual(['draw']);
  });

  it('資料流連線不算先後：只靠資料流連到回鍋入庫的不檢查', () => {
    const flow = doc({ graphs: [{ id: 'g', name: '生產', nodes: [node('cast', '澆鑄'), node('back', '回鍋入庫')], edges: [{ id: 'd', from: 'cast', to: 'back', kind: 'dataflow', formIds: [] }] }] });
    expect(reworkIssues(flow, details([{ material: 'bar', operation: 'cast', reworkable: false }]))).toEqual([]);
  });

  it('回鍋入庫在子流程裡時，父流程上游的加工也要檢查', () => {
    const nested = doc({
      graphs: [
        { id: 'g', name: '生產', nodes: [node('pick', '領料'), node('draw', '拉伸'), node('check', '檢驗段', 'sub')], edges: [seq('pick', 'draw'), seq('draw', 'check')] },
        { id: 'sub', name: '檢驗細節', nodes: [node('inspect', '檢驗'), node('back', '回鍋入庫')], edges: [seq('inspect', 'back')] },
      ],
    });
    const issues = reworkIssues(nested, details([{ material: 'bar', operation: 'draw', reworkable: false }]));
    expect(issues.map(i => i.nodeId)).toEqual(['draw']);
    expect(reworkIssues(nested, details([{ material: 'bar', operation: 'draw', reworkable: true }]))).toEqual([]);
  });

  it('子流程互相引用、有環、連到自己都不會卡住或重複回報', () => {
    const loop = doc({
      graphs: [
        { id: 'g', name: '生產', nodes: [node('cast', '澆鑄', 'sub'), node('back', '回鍋入庫')], edges: [seq('cast', 'back'), seq('back', 'cast'), seq('cast', 'cast')] },
        { id: 'sub', name: '澆鑄細節', nodes: [node('draw', '拉伸', 'g')], edges: [] },
      ],
    });
    const issues = reworkIssues(loop, details([{ material: 'bar', operation: 'cast', reworkable: true }, { material: 'bar', operation: 'draw', reworkable: false }]));
    expect(issues.filter(i => i.nodeId === 'draw').length).toBe(1);
  });

  it('分支匯流：兩條路徑都先經過加工再匯到回鍋入庫，同一個加工只回報一次', () => {
    const merge = doc({ graphs: [{ id: 'g', name: '生產', nodes: [node('pick', '領料'), node('cast', '澆鑄'), node('a', 'A'), node('b', 'B'), node('back', '回鍋入庫')],
      edges: [seq('pick', 'cast'), seq('cast', 'a'), seq('cast', 'b'), seq('a', 'back'), seq('b', 'back')] }] });
    const issues = reworkIssues(merge, details([{ material: 'bar', operation: 'cast', reworkable: false }]));
    expect(issues.filter(i => i.nodeId === 'cast')).toHaveLength(2); // one per line into the rework stock-in; each line is reported
  });

  it('訊息用名稱而不是識別碼', () => {
    const [issue] = reworkIssues(doc(), details([{ material: 'bar', operation: 'cast', reworkable: true }, { material: 'bar', operation: 'draw', reworkable: false }]));
    expect(issue.message).toContain('「拉伸」');
    expect(issue.message).toContain('「錫棒」');
    expect(issue.message).not.toContain('draw');
  });

  it('資料流連線不把節點算成上游：只有資料流從加工節點連到上游節點，不連累回鍋入庫', () => {
    const flow = doc({ graphs: [{ id: 'g', name: '生產', nodes: [node('cast', '澆鑄'), node('a', 'A'), node('back', '回鍋入庫')],
      edges: [{ id: 'd', from: 'cast', to: 'a', kind: 'dataflow', formIds: [] }, seq('a', 'back')] }] });
    expect(reworkIssues(flow, details([{ material: 'bar', operation: 'cast', reworkable: false }]))).toEqual([]);
  });

  it('子流程可以有好幾層：最深一層的不可重工加工也要查到', () => {
    const deep = doc({ graphs: [
      { id: 'g', name: '生產', nodes: [node('pick', '領料'), node('l1', '第一層', 'sub1'), node('back', '回鍋入庫')], edges: [seq('pick', 'l1'), seq('l1', 'back')] },
      { id: 'sub1', name: '第一層', nodes: [node('l2', '第二層', 'sub2')], edges: [] },
      { id: 'sub2', name: '第二層', nodes: [node('cast', '澆鑄')], edges: [] },
    ] });
    expect(reworkIssues(deep, details([{ material: 'bar', operation: 'cast', reworkable: false }])).map(i => i.nodeId)).toEqual(['cast']);
  });
});
