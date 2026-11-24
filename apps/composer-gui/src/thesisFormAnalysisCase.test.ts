import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import flow from '../../../docs/thesis-case/form-analysis-source.json';
import { coverageSummary, FROZEN_STEPS, sourceFlowProblems, sourceFlowToCanvas, type SourceFlow } from './thesisFormAnalysisCase';
import { exportAovGraphDraft, graphActionIds } from './workflowGraph';
import { importAny } from './importAny';
import { actionCatalog } from './workflow';

// S1（流程涵蓋）的依據：凍結清單的每個步驟在畫布上恰好一個節點。
// 清單凍結後不得為了通過而改，所以步驟數在這裡獨立寫死，與資料檔互相檢查。
it('covers each of the 52 frozen source steps with exactly one canvas node', () => {
  expect(FROZEN_STEPS).toHaveLength(52);
  expect(new Set(FROZEN_STEPS).size).toBe(52);
  expect(sourceFlowProblems(flow)).toEqual([]);
  const value = sourceFlowToCanvas(flow);
  const working = value.graphs.flatMap(graph => graph.nodes.filter(node => node.kind === 'node'));
  expect(working.map(node => node.id).sort()).toEqual(FROZEN_STEPS.map(step => step.toLowerCase()).sort());
  expect(value.factories).toEqual([{ id: 'login', name: flow.factory, logicGraphIds: ['login', 'upload', 'query', 'analysis', 'manage', 'external'] }]);
});

it('loads in the standalone canvas without structural errors and keeps names, actions and connections', () => {
  const value = sourceFlowToCanvas(flow);
  expect(importAny(exportAovGraphDraft(value))).toEqual({ value, notices: [] });
  value.graphs.forEach((graph, i) => {
    const logic = flow.logics[i];
    const working = graph.nodes.filter(node => node.kind === 'node');
    expect(working.map(node => [node.id, node.name, node.actionId])).toEqual(logic.nodes.map(node => [node.id, node.name, node.actionId]));
    expect(graph.edges.filter(edge => working.some(node => node.id === edge.from) && working.some(node => node.id === edge.to))
      .map(({ from, to }) => ({ from, to }))).toEqual(logic.edges.map(({ from, to }) => ({ from, to })));
  });
});

it('only names actions that exist, and never claims an action for a browser-only or uncovered step', () => {
  const known = new Set(actionCatalog.actions.map(action => action.id));
  for (const id of graphActionIds(sourceFlowToCanvas(flow))) expect(known.has(id), id).toBe(true);
  const summary = coverageSummary(flow);
  // 清單把這五步列為只在瀏覽器內發生（tools/thesis-s4/lib/scenarios.mjs 的 UI_ONLY_STEPS），L6 登出不呼叫後端
  expect(summary.browser.sort()).toEqual(['A1', 'L6', 'U1', 'U11', 'U2', 'U7']);
  expect(Object.values(summary).flat()).toHaveLength(52);
});

const node = (id: string, patch: Partial<SourceFlow['logics'][number]['nodes'][number]> = {}) =>
  ({ id, step: id.toUpperCase(), name: id, actionId: null, coverage: 'none', basis: '測試', ...patch });
const small = (nodes: ReturnType<typeof node>[], edges: SourceFlow['logics'][number]['edges'] = []): SourceFlow =>
  ({ factory: '測試', logics: [{ id: 'one', name: '一', nodes, edges }] });

it('reports missing, duplicated and unknown steps instead of producing an incomplete canvas', () => {
  const steps = ['A1', 'A2'];
  expect(sourceFlowProblems(small([node('a1'), node('a2')]), steps)).toEqual([]);
  expect(sourceFlowProblems(small([node('a1')]), steps)).toEqual(['步驟 A2 對應到 0 個節點，應為 1 個。']);
  expect(sourceFlowProblems(small([node('a1'), node('a2'), node('a2')]), steps)).toContain('步驟 A2 對應到 2 個節點，應為 1 個。');
  expect(sourceFlowProblems(small([node('a1'), node('a2'), node('a3')]), steps)).toContain('節點 a3 的步驟 A3 不在凍結清單內。');
  expect(() => sourceFlowToCanvas(small([node('a1')]))).toThrow('對應到 0 個節點');
});

it('rejects a node whose action and coverage label contradict each other, or that lacks a basis', () => {
  const steps = ['A1'];
  expect(sourceFlowProblems(small([node('a1', { actionId: 'sign-in' })]), steps)).toEqual(['節點 a1 的動作與對應程度（none）矛盾。']);
  expect(sourceFlowProblems(small([node('a1', { coverage: 'action' })]), steps)).toEqual(['節點 a1 的動作與對應程度（action）矛盾。']);
  expect(sourceFlowProblems(small([node('a1', { coverage: 'browser', actionId: 'sign-in' })]), steps)).toHaveLength(1);
  expect(sourceFlowProblems(small([node('a1', { coverage: 'done' })]), steps)).toContain('節點 a1 的對應程度 done 不合法。');
  expect(sourceFlowProblems(small([node('a1', { basis: ' ' })]), steps)).toEqual(['節點 a1 沒有寫依據。']);
  expect(sourceFlowProblems(small([node('a1')], [{ from: 'a1', to: 'a1', basis: '' }]), steps)).toEqual(['連線 a1 → a1 沒有寫依據。']);
});

it('keeps the generated canvas in sync (THESIS_CASE_UPDATE=1 updates it)', () => {
  const expected = exportAovGraphDraft(sourceFlowToCanvas(flow)) + '\n';
  const file = path.resolve(__dirname, '../../../docs/thesis-case/form-analysis.aov.json');
  if (process.env.THESIS_CASE_UPDATE === '1') writeFileSync(file, expected, 'utf8');
  expect(readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), 'form-analysis.aov.json 過期；請以 THESIS_CASE_UPDATE=1 更新').toBe(expected);
});
