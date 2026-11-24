import type { CSSProperties } from "react";
import { checkView, type PublishCheckResult } from "./publishCheck";

const cell: CSSProperties = { padding: "6px 8px", border: "1px solid #ddd", textAlign: "left" };
const btn = (color: string): CSSProperties => ({
  padding: "5px 12px", background: color, color: "#fff", border: "none", borderRadius: 4, cursor: "pointer", fontSize: 13,
});

// What publishing the draft would do, shown before anything is published (D214, contract 13.5): each change with its
// tier, the older records that no longer fit, and what holds the publish. All text is the server's or fixed, shown as
// plain text.
export function PublishCheckPanel({ check, busy, onConfirm, onCancel }: {
  check: PublishCheckResult;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const view = checkView(check);
  const tone = view.canPublish ? { background: "#fffbeb", border: "1px solid #fbbf24" } : { background: "#fef2f2", border: "1px solid #fca5a5" };
  return (
    <div role="dialog" aria-label="發布前的影響檢查" style={{ ...tone, borderRadius: 6, padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ fontSize: 13, color: "#374151" }}>{view.heading}</div>
      <table style={{ borderCollapse: "collapse", width: "100%", fontSize: 13, background: "#fff" }}>
        <thead>
          <tr style={{ background: "#f9fafb" }}>
            <th style={cell}>修改</th>
            <th style={cell}>級別</th>
            <th style={cell}>舊紀錄</th>
          </tr>
        </thead>
        <tbody>
          {view.lines.map((line, i) => (
            <tr key={i}>
              <td style={cell}>{line.text}</td>
              <td style={cell}>{line.tier}</td>
              <td style={cell}>{line.records}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ display: "flex", gap: 8 }}>
        {view.canPublish && (
          <button style={btn("#16a34a")} onClick={onConfirm} disabled={busy}>
            {busy ? "發布中…" : view.needsConfirm ? "已了解影響，確認發布" : "發布"}
          </button>
        )}
        <button style={btn("#6b7280")} onClick={onCancel} disabled={busy}>{view.canPublish ? "取消" : "關閉"}</button>
      </div>
    </div>
  );
}
