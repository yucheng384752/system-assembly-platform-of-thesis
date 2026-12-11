import type { AovLine } from './workflowGraph';

// D259: which production line's flow is on screen. Only shown for a document that declares lines, so others look as before. The options
// say what they are, so there is no separate caption: it has to fit beside the first toolbar item without widening the group (D239).
export function LineSwitch({ lines, value, onChange }: { lines: AovLine[]; value: string; onChange: (code: string) => void }) {
  return <select className="line-switch" aria-label="檢視產線" value={value} onChange={e => onChange(e.target.value)}>
    <option value="">預設流程</option>
    {lines.map(l => <option key={l.code} value={l.code}>產線：{l.name}</option>)}
  </select>;
}
