// 把 UT 的 P1、P2、P3 表單 CSV 去識別化後寫到另一個資料夾。
// 用法：node tools/ut-deidentify/deidentify.mjs <來源資料夾> <輸出資料夾> [--keep-values]
//   來源資料夾底下要有 P1/P1_*.csv、P2/P2_*.csv、csv/P3_*.csv；來源只讀取，不修改。
//   輸出資料夾必須不存在或是空的，而且不能在來源資料夾裡面。
// 方法見同資料夾的 README.md。對照表與縮放倍率只存在於這次執行的記憶體，不寫到任何檔案。
import { createHash, randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const keepValues = args.includes('--keep-values');
const [srcDir, outDir] = args.filter(a => !a.startsWith('--')).map(a => path.resolve(a));
if (!srcDir || !outDir) {
  console.error('用法：node tools/ut-deidentify/deidentify.mjs <來源資料夾> <輸出資料夾> [--keep-values]');
  process.exit(2);
}
if ((outDir + path.sep).startsWith(srcDir + path.sep)) throw new Error('輸出資料夾不能在來源資料夾裡面');
if (existsSync(outDir) && readdirSync(outDir).length > 0) throw new Error(`輸出資料夾不是空的：${outDir}`);

// ---------- CSV ----------
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (quoted) throw new Error('CSV 的引號沒有結束');
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}
const csvCell = v => (/[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
const toCsv = (rows, eol) => '﻿' + rows.map(r => r.map(csvCell).join(',')).join(eol) + eol;

// ---------- 欄位分類：每一欄都要明確列出，沒列到的欄位會讓程式停下 ----------
const temps = kind => Array.from({ length: 16 }, (_, i) => `${kind} Temp_C${i + 1}(℃)`);
const col = (rule, ...names) => names.map(name => [name, rule]);
const scale = group => ({ type: 'scale', group });
const KEEP = { type: 'keep' };
const P1_COLUMNS = new Map([
  ...col({ type: 'lot' }, 'LOT NO.'),
  ...col({ type: 'date' }, 'Production Date'),
  ...col({ type: 'code', kind: 'thickness', prefix: 'TH' }, 'Specification'),
  ...col({ type: 'code', kind: 'material', prefix: 'MA' }, 'Material'),
  ...col(scale('p1-width'), 'Semi-finished Sheet Width(mm)'),
  ...col(scale('p1-length'), 'Semi-finished Length(M)'),
  ...col(scale('p1-weight'), 'Weight(Kg)'),
  ...col(scale('p1-temp-c'), ...temps('Actual'), ...temps('Set')),
  ...col(scale('p1-temp-bucket'), ...['Actual', 'Set'].flatMap(k => ['A', 'B', 'C'].map(b => `${k} Temp_${b} bucket(℃)`))),
  ...col(scale('p1-temp-roll'), ...['Actual', 'Set'].flatMap(k => ['Top', 'Mid', 'Bottom'].map(b => `${k} Temp_${b}(℃)`))),
  ...col(scale('p1-line-speed'), 'Line Speed(M/min)'),
  ...col(scale('p1-screw-pressure'), 'Screw Pressure(psi)'),
  ...col(scale('p1-screw-output'), 'Screw Output(%)'),
  ...col(scale('p1-pad'), 'Left Pad Thickness (mm)', 'Right Pad Thickness (mm)'),
  ...col(scale('p1-current'), 'Current(A)'),
  ...col(scale('p1-extruder-speed'), 'Extruder Speed (rpm)'),
  ...col(scale('p1-quant-pressure'), 'Quantitative Pressure(psi)'),
  ...col(scale('p1-quant-output'), 'Quantitative Output(%)'),
  ...col(scale('p1-frame'), 'Frame (cm)'),
  ...col(scale('p1-filter-pressure'), 'Filter Pressure(psi)'),
]);
const P2_COLUMNS = new Map([
  ...col({ type: 'code', kind: 'product', prefix: 'PR' }, 'format'),
  ...col({ type: 'code', kind: 'material', prefix: 'MA' }, 'Material'),
  ...col({ type: 'lot' }, 'Semi-finished productsLOT NO'),
  ...col({ type: 'date' }, '分條時間'),
  ...col(KEEP, 'Slitting machine', 'Semi-finished products impedance', 'Winder number', 'Appearance', 'rough edge', 'Striped Results'),
  ...col(scale('p2-heat-gun'), 'Heat gun temperature'),
  ...col(scale('p2-gasket'), 'Rubber wheel gasket thickness (in)', 'Rubber wheel gasket thickness (out)'),
  ...col(scale('p2-torque'), 'Rewind torque'),
  ...col(scale('p2-speed'), 'Slitting speed'),
  ...col(scale('p2-meters'), 'Meters completed'),
  ...col(scale('p2-width'), 'Board Width(mm)'),
  ...col(scale('p2-thickness'), 'Thicknessss High(μm)', 'Thicknessss Low(μm)'),
  ...col({ type: 'diff', minuend: 'Thicknessss High(μm)', subtrahend: 'Thicknessss Low(μm)', group: 'p2-thickness' }, 'Thickness diff'),
  ...col({ type: 'person', role: 'inspector' }, ' Qaulity inspecrion'),
  ...col({ type: 'person', role: 'qc' }, 'Qaulity control'),
]);
const P3_COLUMNS = new Map([
  ...col({ type: 'date' }, 'year-month-day'),
  ...col({ type: 'code', kind: 'product', prefix: 'PR' }, 'Specification'),
  ...col({ type: 'code', kind: 'tape', prefix: 'BT' }, 'Bottom Tape'),
  ...col({ type: 'code', kind: 'machine', prefix: 'M' }, 'Machine NO'),
  ...col({ type: 'code', kind: 'mold', prefix: 'D' }, 'Mold NO'),
  ...col(scale('p3-iron-temp'), 'paste iron temp', 'blow iron temp'),
  ...col(scale('p3-a-size'), 'first A size', 'last A size'),
  ...col(scale('p3-b-size'), 'first B size', 'last B size'),
  ...col({ type: 'lot' }, 'lot no'),
  ...col(scale('p3-e-value'), 'E Value'),
  ...col(KEEP, '10PO', 'Burr', 'Shift', 'Iron', 'Mold', 'Rubber Wheel', 'glue', 'lot', 'Adjustment Record', 'Finish'),
  ...col({ type: 'person', role: 'operator' }, 'operator'),
]);

// ---------- 讀取 ----------
function readSet(sub, pattern, columns, optional = []) {
  const dir = path.join(srcDir, sub);
  const files = readdirSync(dir).filter(n => pattern.test(n)).sort();
  if (files.length === 0) throw new Error(`${dir} 裡沒有符合 ${pattern} 的檔案`);
  return files.map(name => {
    const text = readFileSync(path.join(dir, name), 'utf8').replace(/^﻿/, '');
    const [header, ...rows] = parseCsv(text);
    const unknown = header.filter(h => !columns.has(h));
    const missing = [...columns.keys()].filter(h => !header.includes(h) && !optional.includes(h));
    if (unknown.length || missing.length) throw new Error(`${sub}/${name} 的欄位與預期不同：多出 ${JSON.stringify(unknown)}，缺少 ${JSON.stringify(missing)}`);
    const ragged = rows.findIndex(r => r.length !== header.length);
    if (ragged >= 0) throw new Error(`${sub}/${name} 第 ${ragged + 2} 列的欄數與表頭不同`);
    return { name, header, rows, eol: text.includes('\r\n') ? '\r\n' : '\n' };
  });
}
const sets = {
  P1: { columns: P1_COLUMNS, files: readSet('P1', /^P1_\d{7}_\d{2}\.csv$/, P1_COLUMNS) },
  P2: { columns: P2_COLUMNS, files: readSet('P2', /^P2_\d{7}_\d{2}\.csv$/, P2_COLUMNS) },
  P3: { columns: P3_COLUMNS, files: readSet('csv', /^P3_\d{4}_[A-Za-z0-9]+(_\d+)?\.csv$/, P3_COLUMNS, ['operator']) },
};
const eachCell = function* () {
  for (const [form, set] of Object.entries(sets)) for (const file of set.files) for (const [r, row] of file.rows.entries()) {
    for (const [c, value] of row.entries()) yield { form, file, r, c, header: file.header[c], rule: set.columns.get(file.header[c]), value: value.trim() };
  }
};

// ---------- 日期 ----------
const DAY = 86400000;
const utc = (y, m, d) => {
  const t = Date.UTC(y, m - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) throw new Error(`不是有效日期：${y}-${m}-${d}`);
  return t;
};
const pad = (n, w = 2) => String(n).padStart(w, '0');
// 回傳 { t, format }；format 用來把位移後的日期寫回原本的寫法
function parseDate(value) {
  let m;
  if ((m = /^(\d{2})(\d{2})(\d{2})$/.exec(value))) return { t: utc(2000 + +m[1], +m[2], +m[3]), format: d => pad(d.getUTCFullYear() % 100) + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) };
  if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(value))) return { t: utc(+m[1], +m[2], +m[3]), format: d => d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) };
  if ((m = /^(\d{2,3})年(\s*)(\d{1,2})月(\s*)(\d{1,2})日(.*)$/.exec(value))) {
    const padded = m[3].length === 2 && m[5].length === 2 && (+m[3] < 10 || +m[5] < 10);
    const p = n => (padded ? pad(n) : String(n));
    if (m[6] && !/^\d{1,2}:\d{2}$/.test(m[6])) throw new Error(`日期後面的文字看不懂：${value}`);
    // 民國年只寫兩位數（少了開頭的 1）視為筆誤，補回後再換算；輸出一律寫完整年份
    const roc = +m[1] < 100 ? +m[1] + 100 : +m[1];
    return { t: utc(1911 + roc, +m[3], +m[5]), format: d => `${d.getUTCFullYear() - 1911}年${m[2]}${p(d.getUTCMonth() + 1)}月${m[4]}${p(d.getUTCDate())}日${m[6]}` };
  }
  throw new Error(`看不懂的日期寫法：${value}`);
}

// ---------- 第一輪：收集要置換的值 ----------
const lotBases = new Set();
const codes = new Map(); // kind -> Set(正規化後的值)
const people = new Map(); // role -> Set
const dates = [];
const normCode = v => v.replace(/\s+/g, '').toUpperCase();
const lotParts = v => /^(\d{7})\s*([-_]\d{2})((?:_\d{1,2})?)$/.exec(v);
const problems = [];
for (const cell of eachCell()) {
  const { rule, value } = cell;
  if (value === '') continue;
  const where = `${cell.form}/${cell.file.name} 第 ${cell.r + 2} 列「${cell.header}」`;
  try {
    if (rule.type === 'lot') {
      const m = lotParts(value);
      if (!m) throw new Error('批號寫法不符');
      lotBases.add(m[1]);
    } else if (rule.type === 'date') dates.push(parseDate(value).t);
    else if (rule.type === 'code') {
      if (!codes.has(rule.kind)) codes.set(rule.kind, new Set());
      codes.get(rule.kind).add(normCode(value));
    } else if (rule.type === 'person' && value.toLowerCase() !== cell.header.trim().toLowerCase()) {
      // 值與欄名相同的那幾格是表頭被重複貼進資料列，不是人名，原樣保留
      if (!people.has(rule.role)) people.set(rule.role, new Set());
      people.get(rule.role).add(value.toLowerCase());
    } else if (rule.type === 'scale' || rule.type === 'diff') {
      if (!/^-?\d+([.-]\d+)?$/.test(value)) throw new Error('不是數字');
    }
  } catch (error) { problems.push(`${where}：${error.message}`); }
}
for (const [form, set] of Object.entries(sets)) for (const file of set.files) {
  const m = form === 'P3' ? null : /^P\d_(\d{7})_/.exec(file.name);
  if (m) lotBases.add(m[1]);
}
if (problems.length) {
  console.error(`有 ${problems.length} 個值無法處理，沒有寫出任何檔案（為避免把原始值印到畫面，只列位置與原因）：`);
  for (const p of problems.slice(0, 40)) console.error('  ' + p);
  process.exit(1);
}

// ---------- 對照表 ----------
const numbered = (values, make) => new Map([...values].sort().map((v, i) => [v, make(i + 1)]));
const lotMap = numbered(lotBases, i => String(9900000 + i));
const codeMaps = new Map([...codes].map(([kind, values]) => {
  const prefix = [P1_COLUMNS, P2_COLUMNS, P3_COLUMNS].flatMap(m => [...m.values()]).find(r => r.kind === kind).prefix;
  return [kind, numbered(values, i => prefix + pad(i))];
}));
const personMaps = new Map([...people].map(([role, values]) => [role, numbered(values, i => role + pad(i))]));
// 日期整批平移同一個天數：最早的一天落在 2099-01-05，日期之間的間隔不變
const shiftDays = Math.round((Date.UTC(2099, 0, 5) - Math.min(...dates)) / DAY);
const shiftDate = value => { const { t, format } = parseDate(value); return format(new Date(t + shiftDays * DAY)); };
// 量測值：同一群組的欄位乘上同一個倍率（0.80 到 0.95 或 1.05 到 1.20），保留原本的小數位數
const factors = new Map();
const factorOf = group => {
  if (!factors.has(group)) {
    const step = randomInt(0, 151) / 1000;
    factors.set(group, keepValues ? 1 : randomInt(0, 2) === 0 ? 0.8 + step : 1.05 + step);
  }
  return factors.get(group);
};
function scaleNumber(value, group) {
  const sep = value.includes('.') ? '.' : value.slice(1).includes('-') ? '-' : '';
  const decimals = sep ? value.length - value.lastIndexOf(sep) - 1 : 0;
  const n = Number(sep === '-' ? value.replace(/(?<=\d)-/, '.') : value);
  return (n * factorOf(group)).toFixed(decimals).replace('.', sep || '.');
}

// ---------- 第二輪：轉換 ----------
function convert(cell, row, file) {
  const { rule, value } = cell;
  if (value === '' || rule.type === 'keep') return value;
  if (rule.type === 'lot') { const m = lotParts(value); return lotMap.get(m[1]) + m[2] + m[3]; }
  if (rule.type === 'date') return shiftDate(value);
  if (rule.type === 'code') return codeMaps.get(rule.kind).get(normCode(value));
  if (rule.type === 'person') return personMaps.get(rule.role).get(value.toLowerCase()) ?? value;
  if (rule.type === 'scale') return scaleNumber(value, rule.group);
  if (rule.type === 'diff') {
    // 差值欄：原本等於兩欄相減時，用轉換後的兩欄重算，否則照倍率縮放
    const a = row[file.header.indexOf(rule.minuend)].trim(), b = row[file.header.indexOf(rule.subtrahend)].trim();
    if (a !== '' && b !== '' && Math.abs(Number(a) - Number(b) - Number(value)) < 1e-9) {
      const decimals = value.includes('.') ? value.length - value.indexOf('.') - 1 : 0;
      return (Number(scaleNumber(a, rule.group)) - Number(scaleNumber(b, rule.group))).toFixed(decimals);
    }
    return scaleNumber(value, rule.group);
  }
  throw new Error(`沒有處理的規則：${rule.type}`);
}
function newName(form, name) {
  if (form !== 'P3') return name.replace(/^(P\d_)(\d{7})/, (_, p, base) => p + lotMap.get(base));
  // P3 檔名是「月日_機台」；年份取自檔案內第一個日期
  const m = /^P3_(\d{2})(\d{2})_([A-Za-z0-9]+)((?:_\d+)?)\.csv$/.exec(name);
  const machine = codeMaps.get('machine')?.get(normCode(m[3]));
  if (!machine) throw new Error(`P3 檔名裡的機台不在資料欄位出現過：${name.replace(/\d/g, 'N')}`);
  const file = sets.P3.files.find(f => f.name === name);
  const first = file.rows.map(r => r[file.header.indexOf('year-month-day')].trim()).find(Boolean);
  if (!first) throw new Error('P3 檔案裡沒有日期，無法換算檔名');
  const d = new Date(utc(new Date(parseDate(first).t).getUTCFullYear(), +m[1], +m[2]) + shiftDays * DAY);
  return `P3_${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}_${machine}${m[4]}.csv`;
}

const outputs = [];
for (const [form, set] of Object.entries(sets)) for (const file of set.files) {
  const rows = file.rows.map((row, r) => row.map((value, c) => convert({ rule: set.columns.get(file.header[c]), value: value.trim() }, row, file)));
  outputs.push({ form, source: file.name, name: newName(form, file.name), data: toCsv([file.header, ...rows], file.eol), body: toCsv(rows, file.eol), header: file.header, cells: rows, columns: set.columns, rows: rows.length });
}
const names = outputs.map(o => `${o.form}/${o.name}`);
const clash = names.find((n, i) => names.indexOf(n) !== i);
if (clash) throw new Error(`轉換後的檔名重複：${clash}`);

// ---------- 外洩檢查：原始的識別值不得出現在輸出 ----------
const originals = [
  ...[...lotBases].map(v => ({ label: '批號', value: v })),
  ...[...people.values()].flatMap(s => [...s]).map(v => ({ label: '人名', value: v })),
  ...[...codes].flatMap(([kind, s]) => [...s].filter(v => v.length >= 4).map(v => ({ label: `代碼(${kind})`, value: v }))),
];
const leaks = [];
for (const o of outputs) {
  const haystack = (o.name + '\n' + o.body).toUpperCase(); // 只看檔名與資料列，表頭是欄位名稱
  for (const { label, value } of originals) if (haystack.includes(value.toUpperCase())) leaks.push(`${o.form}/${o.name}：${label}`);
}
// 短代碼（例如兩三個字元）用子字串比對會誤判，改成逐格比對代碼欄
for (const o of outputs) for (const row of o.cells) for (const [c, value] of row.entries()) {
  const rule = o.columns.get(o.header[c]);
  if (rule.type === 'code' && value !== '' && codes.get(rule.kind).has(normCode(value))) leaks.push(`${o.form}/${o.name}：代碼(${rule.kind})`);
}
if (leaks.length) {
  console.error(`外洩檢查沒過，沒有寫出任何檔案（${leaks.length} 處）：`);
  for (const l of [...new Set(leaks)].slice(0, 20)) console.error('  ' + l);
  process.exit(1);
}

// ---------- 寫出 ----------
const sha256 = data => createHash('sha256').update(data).digest('hex');
for (const o of outputs) {
  mkdirSync(path.join(outDir, o.form), { recursive: true });
  writeFileSync(path.join(outDir, o.form, o.name), o.data);
}
const summary = {
  method: 'tools/ut-deidentify/README.md',
  measurementsScaled: !keepValues,
  counts: Object.fromEntries(Object.keys(sets).map(f => [f, { files: outputs.filter(o => o.form === f).length, rows: outputs.filter(o => o.form === f).reduce((n, o) => n + o.rows, 0) }])),
  replaced: {
    lotNumbers: lotMap.size,
    dates: dates.length,
    persons: Object.fromEntries([...personMaps].map(([k, v]) => [k, v.size])),
    codes: Object.fromEntries([...codeMaps].map(([k, v]) => [k, v.size])),
    measurementGroups: factors.size,
  },
  files: outputs.map(o => ({ path: `${o.form}/${o.name}`, rows: o.rows, sha256: sha256(o.data) })),
};
writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(`已寫出 ${outputs.length} 個檔案到 ${outDir}`);
console.log(JSON.stringify({ counts: summary.counts, replaced: summary.replaced }, null, 2));
