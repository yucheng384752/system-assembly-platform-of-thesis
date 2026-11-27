export function downloadJson(text: string, filename: string): void {
  downloadBlob(new Blob([text], { type: 'application/json;charset=utf-8' }), filename);
}
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = filename;
  document.body.append(link);
  try { link.click(); }
  finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
export const MAX_JSON_FILE_BYTES = 2 * 1024 * 1024;
export async function readJsonFile(file: File, maxBytes = MAX_JSON_FILE_BYTES): Promise<string> {
  if (file.size > maxBytes) throw new Error(maxBytes === MAX_JSON_FILE_BYTES ? '設定檔不可超過 2 MB。' : '檔案不可超過 10 MB。');
  if (!/\.json$/i.test(file.name)) throw new Error('請選擇 JSON 設定檔。');
  return (await file.text()).replace(/^\uFEFF/, '');
}
