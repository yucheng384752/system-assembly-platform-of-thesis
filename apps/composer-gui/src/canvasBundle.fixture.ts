import type { FormLibrary } from '../../../libs/aov-integration/formLibrary';
import type { ProjectDetails } from '../../../libs/aov-integration/projectDetails';
import { example } from './roundTrip.fixture';
import type { AovGraphDocument, GraphNode } from './workflowGraph';

// Synthetic canvas for the bundle tests (no real data): two production logics, a sub-flow with a dataflow line (version 6),
// and settings the bundle's project cannot carry, so every loss the bundle reports is present at least once.
export function bundleCanvas(): { doc: AovGraphDocument; details: ProjectDetails; forms: FormLibrary } {
  const { graph, details, forms } = example();
  const step = (id: string, name: string, kind: GraphNode['kind'] = 'node'): GraphNode =>
    ({ id, kind, name, when: kind === 'node' ? '每天' : '', owner: kind === 'node' ? '操作員' : '', actionId: null, params: {}, formId: null, childGraphId: null });
  const doc: AovGraphDocument = {
    ...graph,
    factories: [{ ...graph.factories[0], logicGraphIds: ['g', 'g2'] }],
    graphs: [
      { ...graph.graphs[0], nodes: graph.graphs[0].nodes.map(n => n.id === 'n1' ? { ...n, childGraphId: 'sub' } : n) },
      { id: 'sub', name: '填單細節', nodes: [step('sub-start', '開始', 'start'), step('s1', '秤重'), step('s2', '登記'), step('sub-end', '結束', 'end')],
        edges: [{ id: 'sub-e1', from: 'sub-start', to: 's1' }, { id: 'sub-e2', from: 's1', to: 's2' }, { id: 'sub-e3', from: 's2', to: 'sub-end' },
          { id: 'sub-data', from: 's1', to: 's2', kind: 'dataflow', formId: null }] },
      { id: 'g2', name: '另一條生產邏輯', nodes: [step('g2-start', '開始', 'start'), step('m1', '領料二'), step('g2-end', '結束', 'end')],
        edges: [{ id: 'g2-e1', from: 'g2-start', to: 'm1' }, { id: 'g2-e2', from: 'm1', to: 'g2-end' }] },
    ],
    layout: { ...graph.layout,
      sub: { 'sub-start': { x: 0, y: 0 }, s1: { x: 100, y: 0 }, s2: { x: 200, y: 0 }, 'sub-end': { x: 300, y: 0 } },
      g2: { 'g2-start': { x: 0, y: 0 }, m1: { x: 100, y: 0 }, 'g2-end': { x: 200, y: 0 } } },
  };
  return {
    doc,
    details: { ...details,
      materials: [...details.materials, { key: 'spare', name: '備用料', dimension: 'count', baseUnit: 'pcs' }],
      nodes: { ...details.nodes, m1: { kind: 'pick', material: 'tin', location: 'raw' } } },
    forms: { ...forms, forms: [...forms.forms, { id: 'unused', name: '未使用的表單', subject: ['lot.tin'], fields: { note: { type: 'string', label: '備註' } } }] },
  };
}
export const bundleInput = (canvas = bundleCanvas()) => ({ ...canvas, factoryId: 'g', graphId: 'g', projectId: 'Tin_Bar', projectName: '錫棒入庫', version: 2 });
