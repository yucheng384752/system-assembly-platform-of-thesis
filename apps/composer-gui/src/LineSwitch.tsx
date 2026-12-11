import type { AovLine } from './workflowGraph';

// D259: which production line's flow is on screen. Only shown for a document that declares lines. The options
// sit beside the 產線 button, so there is no separate caption: the row has to fit without widening the toolbar group (D239).
export function LineSwitch({ lines, value, onChange }: { lines: AovLine[]; value: string; onChange: (code: string) => void }) {
  return <select className="line-switch" aria-label="檢視產線" value={value} onChange={e => onChange(e.target.value)}>
    <option value="">預設流程</option>
    {lines.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
  </select>;
}
