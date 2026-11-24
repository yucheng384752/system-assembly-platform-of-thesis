import { logicsToCanvas } from './thesisAovCase';
import type { AovGraphDocument } from './workflowGraph';

// 論文主案例：來源系統（Form-analysis）的流程資料。依據 docs/thesis-source-inventory.md（已凍結）。
export type StepCoverage = 'action' | 'partial' | 'none' | 'browser';
export interface SourceStepNode {
  id: string; step: string; name: string; actionId: string | null; coverage: string; basis: string;
}
export interface SourceFlow {
  factory: string;
  logics: { id: string; name: string; nodes: SourceStepNode[]; edges: { from: string; to: string; basis: string }[] }[];
}

/** 凍結清單的 52 個步驟（清單第 0 節的凍結範圍）。 */
export const FROZEN_STEPS: string[] = [
  'P0',
  ...([['L', 7], ['U', 18], ['Q', 8], ['A', 6], ['M', 9], ['X', 3]] as const)
    .flatMap(([prefix, count]) => Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`)),
];

/** S1 的前提：每個凍結步驟恰好一個節點；有動作與「沒有對應」的標示不得互相矛盾。違反時列出全部問題。 */
export function sourceFlowProblems(flow: SourceFlow, steps = FROZEN_STEPS): string[] {
  const nodes = flow.logics.flatMap(logic => logic.nodes);
  const problems: string[] = [];
  for (const step of steps) {
    const count = nodes.filter(node => node.step === step).length;
    if (count !== 1) problems.push(`步驟 ${step} 對應到 ${count} 個節點，應為 1 個。`);
  }
  for (const node of nodes) {
    if (!steps.includes(node.step)) problems.push(`節點 ${node.id} 的步驟 ${node.step} 不在凍結清單內。`);
    if (node.id !== node.step.toLowerCase()) problems.push(`節點 ${node.id} 的識別碼應為步驟代號的小寫。`);
    if (!['action', 'partial', 'none', 'browser'].includes(node.coverage)) problems.push(`節點 ${node.id} 的對應程度 ${node.coverage} 不合法。`);
    const hasAction = node.actionId !== null, claims = node.coverage === 'action' || node.coverage === 'partial';
    if (hasAction !== claims) problems.push(`節點 ${node.id} 的動作與對應程度（${node.coverage}）矛盾。`);
    if (!node.basis.trim()) problems.push(`節點 ${node.id} 沒有寫依據。`);
  }
  for (const logic of flow.logics) for (const edge of logic.edges) {
    if (!edge.basis.trim()) problems.push(`連線 ${edge.from} → ${edge.to} 沒有寫依據。`);
  }
  return problems;
}

export function sourceFlowToCanvas(flow: SourceFlow): AovGraphDocument {
  const problems = sourceFlowProblems(flow);
  if (problems.length) throw new Error(problems.join(' '));
  return logicsToCanvas(flow.factory, flow.logics);
}

/** 各對應程度的步驟代號，供 S1 報告使用。 */
export function coverageSummary(flow: SourceFlow): Record<StepCoverage, string[]> {
  const summary: Record<StepCoverage, string[]> = { action: [], partial: [], none: [], browser: [] };
  for (const node of flow.logics.flatMap(logic => logic.nodes)) summary[node.coverage as StepCoverage].push(node.step);
  return summary;
}
