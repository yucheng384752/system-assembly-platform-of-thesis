// What the forms screen says about publishing a change to a published form, by tier (D214, contract 13.4, 13.5). No
// JSX and no imports, so the rules can be tested on their own (kits/generic-forms-kit/tests/form-fields.test.mjs).

export type Tier = 1 | 2 | "engineer";

export interface CheckChange {
  field: string | null;
  kind: string;
  tier: Tier;
  text: string;           // the change in the words of the person making it, written by the server
  records: number | null; // older records that no longer fit (second tier only), counted when the check was made
}

// GET /api/forms/{code}/publish-check, and detail.check of a publish that was held.
export interface PublishCheckResult {
  tier: Tier | "blocked";
  changes: CheckChange[];
  blocked: { text: string }[];
  fingerprint: string;
}

export interface CheckView {
  heading: string;
  canPublish: boolean;     // false: nothing the person can do here makes it publishable
  needsConfirm: boolean;   // a second-tier change: published only with the fingerprint of this check
  lines: { text: string; tier: string; records: string }[];
}

const TIER_SAID: Record<string, string> = { 1: "即時", 2: "需確認影響", engineer: "需要工程師處理" };

function recordsSaid(change: CheckChange): string {
  if (change.records == null) return "";
  if (change.kind === "disable") return `${change.records} 筆舊紀錄有值，仍照常保存與顯示`;
  return change.records === 0 ? "沒有舊紀錄不符" : `${change.records} 筆舊紀錄不符，不會被轉換，仍照原樣保存與顯示`;
}

export function checkView(check: PublishCheckResult): CheckView {
  const lines = check.changes.map(change => ({ text: change.text, tier: TIER_SAID[String(change.tier)] ?? "", records: recordsSaid(change) }));
  if (check.tier === "engineer") {
    return { heading: "這次的修改會改變資料表本身，需要工程師處理，無法在這裡發布。請移除標示「需要工程師處理」的修改，或洽工程師。",
             canPublish: false, needsConfirm: false, lines };
  }
  if (check.tier === "blocked") {
    return { heading: "停用的欄位仍被下列關聯比對，停用後新紀錄不會再相連，所以不能發布。請先調整關聯，或不要停用這個欄位。",
             canPublish: false, needsConfirm: false, lines: [...lines, ...check.blocked.map(one => ({ text: one.text, tier: "擋下", records: "" }))] };
  }
  if (check.tier === 2) {
    return { heading: "這次的修改會收緊規則，下列筆數是現在不符合新規則的舊紀錄。發布後新寫入與修改的值都要符合新規則；請確認後再發布。",
             canPublish: true, needsConfirm: true, lines };
  }
  return { heading: "這次的修改可以直接發布。", canPublish: true, needsConfirm: false, lines };
}

// Whether a publish answered 409 because the check it confirmed is no longer the one that stands; then the screen
// shows the check it was given back instead of a bare message.
export function heldCheck(detail: unknown): PublishCheckResult | null {
  if (!detail || typeof detail !== "object") return null;
  const check = (detail as { check?: unknown }).check;
  return check && typeof check === "object" && Array.isArray((check as PublishCheckResult).changes) ? check as PublishCheckResult : null;
}
