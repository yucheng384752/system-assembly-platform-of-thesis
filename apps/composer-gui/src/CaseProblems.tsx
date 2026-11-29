import { actionCatalog } from './workflow';
import type { CaseResult } from './caseStoreClient';

// What the case library says when something is refused, shared by the case page and the form that saves the canvas (D230).
export const actionName = (id: string) => actionCatalog.actions.find(a => a.id === id)?.name ?? '未列於工具箱的節點';
export const validText = (text: string, max: number) => Boolean(text.trim()) && [...text].length <= max && !text.includes('\0');
export type Failure = Extract<CaseResult<never>, { ok: false }>;
export const isOffline = (failure: Failure) => failure.errors.some(e => e.code === 'E-CONNECTION' || e.code === 'E-RESPONSE');
export const explanations: Record<string, string> = {
  'E-VERSION-CONFLICT': '其他人已先保存版本，請重新載入後再保存。',
  'E-CASE-RETIRED': '這個案例已淘汰，還原後才能保存新版本。', 'E-CASE-STATE': '案例的狀態已經是這樣了，可能是其他人先做了同一件事。',
  'E-NOT-VERIFIED': '整合包驗證未通過。', 'E-INVALID-INPUT': '填寫內容不符合要求，請檢查必填欄位與字數。',
  'E-BAD-CONTENT': '整合包內容不完整或超過大小限制。', 'E-NOT-FOUND': '找不到所選案例或版本，請重新載入。',
  'E-BUSY': '案例庫忙碌中，請稍後重試。', 'E-CORRUPT': '保存的內容已損壞，請聯絡管理人員。',
  'E-ALIAS-CYCLE': '這兩個節點無法合併，請重新選擇保留方。',
  size: '整合包超過大小限制。', json: '整合包檔案格式無法讀取。', depth: '整合包內容層次過多。',
  secret: '整合包含有機密資訊，請先移除。', data: '整合包不得包含實際資料列。',
  'S0-shape': '整合包結構不完整。', format: '整合包格式不受支援。', version: '整合包版本不受支援。',
  'duplicate-id': '整合包有重複的項目。', 'version-conflict': '所引用的動作版本不一致。',
  dependency: '整合包缺少所引用的內容或對應不一致。', checksum: '整合包內容與保存時的紀錄不符。', manifest: '整合包內容清單不完整。',
  'S0-format': '流程格式不受支援。', 'S1-id': '流程有重複的項目。', 'S2-flow': '連線的起點或終點不存在。',
  'S4-cycle': '流程連線形成循環。', 'S5-type': '節點使用了未定義的資料型別。', 'S5-card': '節點數量設定不合法。',
  'S6-type': '資料型別設定不完整。', 'R1-linearity': '實體輸出不能連到多個下游。', 'R2-terminate': '實體路徑尚未接到終點。',
  'R3-carrier': '載具必須回到載具倉。', 'R4-compat': '相連節點的資料型別不相容。', 'R8-yield': '產出比例必須介於零與一。',
};
export function Problems({ failure }: { failure?: Failure }) {
  if (!failure) return null;
  const report = failure.report;
  const diagnostics = typeof report === 'object' && report !== null && 'diagnostics' in report && Array.isArray(report.diagnostics)
    ? report.diagnostics.filter((d: unknown): d is { code: string; message: string } => typeof d === 'object' && d !== null && 'code' in d && typeof d.code === 'string' && 'message' in d && typeof d.message === 'string') : [];
  return <div role="alert"><p>操作未完成；本次變更未保存。</p><ul>{failure.errors.map((e, i) => <li key={i}>{e.code === 'E-DEPRECATED'
    ? e.nodeId ? `${actionName(e.nodeId)}已淘汰或已合併${e.replacement ? `，請改用${actionName(e.replacement)}` : ''}。` : '所選節點或組合已淘汰或已合併，請重新載入現況。'
    : explanations[e.code] ?? '案例庫無法完成要求，請重試或查看進階說明。'}</li>)}</ul>
    {diagnostics.length > 0 && <ol aria-label="驗證原因">{diagnostics.map((d, i) => <li key={i}>{explanations[d.code] ?? '流程規則未通過，請檢查該項驗證說明。'}</li>)}</ol>}
    <details><summary>進階：錯誤與驗證報告</summary><pre>{JSON.stringify({ errors: failure.errors, report }, null, 2)}</pre></details>
  </div>;
}
