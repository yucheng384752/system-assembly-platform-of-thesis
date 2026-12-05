// 兩支去識別化腳本共用的部分：CSV、日期、數字、對照表與倍率。方法見同資料夾的 README.md。
import { randomInt } from 'node:crypto';

// ---------- CSV ----------
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false, closed = false; // closed：這一格的引號已經結束
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') { quoted = false; closed = true; }
      else cell += ch;
    } else if (ch === '"') {
      // 引號只能出現在欄位開頭；其他位置的引號代表檔案不是標準 CSV，不猜測怎麼讀
      if (cell !== '' || closed) throw new Error('CSV 的引號位置不合規則');
      quoted = true;
    } else if (ch === ',') { row.push(cell); cell = ''; closed = false; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; closed = false; }
    else if (ch === '\r') continue;
    else if (closed) throw new Error('CSV 的引號結束後還有文字');
    else cell += ch;
  }
  if (quoted) throw new Error('CSV 的引號沒有結束');
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}
export const csvCell = v => (/[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);

// ---------- 數字 ----------
export const NUMBER = /^-?\d+(\.\d+)?$/;
// 有些數字的小數點被寫成連字號；sep 是原本用的小數符號
export const readNumber = value => {
  const sep = value.includes('.') ? '.' : value.slice(1).includes('-') ? '-' : '';
  return { sep, decimals: sep ? value.length - value.lastIndexOf(sep) - 1 : 0, n: Number(sep === '-' ? value.replace(/(?<=\d)-/, '.') : value) };
};
export const writeNumber = (n, { sep, decimals }) => n.toFixed(decimals).replace('.', sep || '.');

// ---------- 日期 ----------
export const DAY = 86400000;
export const utc = (y, m, d) => {
  const t = Date.UTC(y, m - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) throw new Error('不是有效日期');
  return t;
};
export const pad = (n, w = 2) => String(n).padStart(w, '0');
// 回傳 { t, format }；format 用來把位移後的日期寫回原本的寫法
export function parseDate(value) {
  let m;
  if ((m = /^(\d{2})(\d{2})(\d{2})$/.exec(value))) return { t: utc(2000 + +m[1], +m[2], +m[3]), format: d => { if (d.getUTCFullYear() > 2099) throw new Error('平移後超過 2099 年，六碼日期寫不下'); return pad(d.getUTCFullYear() % 100) + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()); } };
  if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(value))) return { t: utc(+m[1], +m[2], +m[3]), format: d => d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) };
  if ((m = /^(\d{2,3})年(\s*)(\d{1,2})月(\s*)(\d{1,2})日(.*)$/.exec(value))) {
    // 月與日各自判斷原本有沒有補零；兩位數而看不出來時（例如 11 月），跟另一個的寫法走
    const zeroM = m[3][0] === '0', zeroD = m[5][0] === '0';
    const padM = zeroM || (m[3].length === 2 && (zeroD || m[5].length === 2));
    const padD = zeroD || (m[5].length === 2 && (zeroM || m[3].length === 2));
    const time = /^(\d{1,2}):(\d{2})$/.exec(m[6]);
    if (m[6] && !(time && +time[1] < 24 && +time[2] < 60)) throw new Error('日期後面的文字不是「時:分」');
    // 民國年只寫兩位數（少了開頭的 1）視為筆誤，補回後再換算；輸出一律寫完整年份
    const roc = +m[1] < 100 ? +m[1] + 100 : +m[1];
    return { t: utc(1911 + roc, +m[3], +m[5]), format: d => `${d.getUTCFullYear() - 1911}年${m[2]}${padM ? pad(d.getUTCMonth() + 1) : d.getUTCMonth() + 1}月${m[4]}${padD ? pad(d.getUTCDate()) : d.getUTCDate()}日${m[6]}` };
  }
  throw new Error('看不懂的日期寫法');
}

// ---------- 對照表與倍率 ----------
export const normCode = v => v.replace(/\s+/g, '').toUpperCase();
export const lotParts = v => /^(\d{7})\s*([-_]\d{2})((?:_\d{1,2})?)$/.exec(v);
// 最小值。不用 Math.min(...values)：陣列有十幾萬個元素時，展開成引數會超過引擎的上限而丟出 RangeError
export const least = values => values.reduce((a, b) => (b < a ? b : a), Infinity);
export const numbered = (values, make) => new Map([...values].sort().map((v, i) => [v, make(i + 1)]));
// 量測值：同一群組的欄位乘上同一個倍率（0.80 到 0.95 或 1.05 到 1.20），每次執行重新抽，只存在記憶體
export function makeFactors(keepValues) {
  const factors = new Map();
  const factorOf = group => {
    if (!factors.has(group)) {
      const step = randomInt(0, 151) / 1000;
      factors.set(group, keepValues ? 1 : randomInt(0, 2) === 0 ? 0.8 + step : 1.05 + step);
    }
    return factors.get(group);
  };
  return { factors, factorOf };
}
