// Analytical-Four 跑一次分析要的整組輸入，一次執行轉完（D246）。由 deidentify-analysis-inputs.mjs 呼叫。
// 方法見同資料夾的 README.md。對照表、日期平移的天數與倍率只存在於這次執行的記憶體，不寫到任何檔案。
// 錯誤訊息只列位置與原因，不印原始值。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DAY, NUMBER, csvCell, least, lotParts, makeFactors, numbered, pad, parseCsv, parseDate, readNumber, writeNumber } from './lib.mjs';

/** 停下而且不寫任何檔案；lines 只含位置與原因。 */
export class Stop extends Error {
  constructor(title, lines = []) { super(title); this.lines = lines; }
}

// ---------- 欄位分類：兩張寬表各一份，每一欄都要列出；多出或缺少的欄位會讓程式停下 ----------
const col = (rule, ...names) => names.map(name => [name, rule]);
const scale = group => ({ type: 'scale', group });
// 原樣保留的欄位只接受小的數字（判定值、卷號、機台序號）。六位數以上的數字長得像批號或日期，不放行。
const SMALL_NUMBER = /^-?\d{1,5}(\.\d+)?$/;
const KEEP = { type: 'keep', allow: SMALL_NUMBER };
// 阻抗在寬表裡是展開的大數字，例外：只接受九位以上的整數（可帶 .0）
// 至少九位：八位的是日期、七位的是批號的樣子
const BIG_NUMBER = { type: 'keep', allow: /^\d{9,}(\.0+)?$/ };
const code = kind => ({ type: 'code', kind });
const PERSON = { type: 'person' };
const temps = kind => Array.from({ length: 16 }, (_, i) => `${kind} Temp_C${i + 1}`);
const SHARED = [
  ...col({ type: 'lot' }, 'LOT NO.', 'Semi-finished No.'),
  ...col(KEEP, 'P1.Machine_No.', 'Slitting machine', 'Winder number', 'Appearance', 'rough edge', 'Striped Results'),
  ...col(BIG_NUMBER, 'Semi-finished impedance'),
  ...col({ type: 'date' }, 'Production Date_x', 'Production Date_y', 'Slitting date'),
  ...col(code('spec'), 'P1.Specification', 'P3.Specification', 'format'),
  ...col(code('material'), 'P1.Material', 'P2.Material'),
  ...col(scale('p1-width'), 'Semi-finished Sheet Width(mm)'),
  ...col(scale('p1-length'), 'Semi-finished Length(M)'),
  ...col(scale('p1-weight'), 'Weight(Kg)'),
  ...col(scale('p1-temp-c'), ...temps('Actual'), ...temps('Set')),
  ...col(scale('p1-temp-bucket'), ...['Actual', 'Set'].flatMap(k => ['A', 'B', 'C'].map(b => `${k} Temp_${b} bucket`))),
  ...col(scale('p1-temp-roll'), ...['Actual', 'Set'].flatMap(k => ['Top', 'Mid', 'Bottom'].map(b => `${k} Temp_${b}`))),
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
  ...col(scale('p2-heat-gun'), 'Heat gun temperature'),
  ...col(scale('p2-gasket'), 'Rubber wheel gasket thickness (in)', 'Rubber wheel gasket thickness (out)'),
  ...col(scale('p2-torque'), 'Rewind torque'),
  ...col(scale('p2-speed'), 'Slitting speed'),
  ...col(scale('p2-meters'), 'Meters completed'),
  ...col(scale('p2-width'), 'Board Width(mm)'),
  ...col(code('tape'), 'BottomTape'),
  ...col(code('machine'), 'P3.Machine_No.'),
  ...col(code('mold'), 'Mold No.'),
  ...col(scale('p3-iron-temp'), 'pasteirontemp', 'blowirontemp'),
  ...col(scale('p3-a-size'), 'firstAsize', 'lastAsize'),
  ...col(scale('p3-b-size'), 'firstBsize', 'lastBsize'),
  ...col(scale('p3-e-value'), 'EValue'),
  ...col(KEEP, '10PO', 'Burr', 'Shift', 'Iron', 'Mold', 'RubberWheel', 'glue', 'lot', 'AdjustmentRecord', 'Finish'),
  ...col(PERSON, 'operator'),
  ...col({ type: 'produce' }, 'Produce_No.'),
];
// 厚度上下限的欄名在兩張表寫法不同（其中一張的單位字元是亂碼）。程式靠欄名比對，所以原樣保留，不修正。
const thickness = unit => [
  ...col(scale('p2-thickness'), `Thicknessss High(${unit}m)`, `Thicknessss Low(${unit}m)`),
  ...col({ type: 'diff', minuend: `Thicknessss High(${unit}m)`, subtrahend: `Thicknessss Low(${unit}m)`, group: 'p2-thickness' }, 'Thickness diff'),
];
export const CURRENT_COLUMNS = new Map([
  ...SHARED, ...thickness('\u5f2e'),
  ...col(PERSON, 'Quality inspection', 'Quality control'),
  ...col({ type: 'lot' }, 'Semi_produce_No.'),
  ...col(code('ng'), 'P2.NG_code', 'P3.NG_code'),
]);
export const BASELINE_COLUMNS = new Map([
  ...SHARED, ...thickness('μ'),
  ...col(PERSON, 'Qaulity inspection', 'Qaulity control'),
  ...col({ type: 'lot' }, 'Semi_produce No.', 'Lot_No.'),
  ...col({ type: 'date' }, 'Production Date'),
  ...col(code('spec'), 'Specification_y'),
]);
const PREFIX = { spec: 'SP', material: 'MA', tape: 'BT', machine: 'M', mold: 'D', ng: 'NG', event: 'EVT' };
export const GROUPS = [...new Set([...CURRENT_COLUMNS.values(), ...BASELINE_COLUMNS.values()].filter(r => r.group).map(r => r.group))].sort();
const groupColumns = group => [...new Set([...CURRENT_COLUMNS, ...BASELINE_COLUMNS].filter(([, r]) => r.group === group).map(([name]) => name))];

// 其他檔案的結構：每個鍵都要列出，沒列到的鍵會讓程式停下
const SOP_HEADER = ['Knowledge_ID', 'Station_ID', 'Feature_Target', 'Issue_Category', 'Root_Cause_Description', 'Recommended_Action', 'Source_Ref'];
const KNOWLEDGE_ID = /^[A-Za-z]{1,3}-[A-Za-z]\d-\d{1,4}$/;
const STATION_ID = /^[A-Za-z]\d$/;
// 選項欄的值與幾種鍵：原專案的程式裡是固定的幾個字（README「已知的選項」）。在清單裡的原樣保留；
// 不在清單裡的，值送審，鍵讓腳本停下。只檢查「是不是英文單字」放不掉一個剛好是英文單字的識別字。
const CHOICES = {
  mode: ['daily', 'complain'], method: ['IQR Thresholds', '3sigma', 'min_max'], serializer: ['UT'], observer: ['P1', 'P2', 'P3', 'All'],
  degree: ['high', 'medium', 'low'], warning: ['info', 'warning', 'review'], role: ['parameter', 'outcome'],
};
const KNOWN_KEYS = { role: ['parameter', 'outcome'], category: ['Man', 'Machine', 'Material', 'Method', 'Environment', 'Measurement'], datetime: ['name', 'format', 'components'] };
const choice = name => ({ type: 'choice', values: CHOICES[name] });
// strftime 的格式字串：只有百分號指令與分隔符號
const DATE_FORMAT = /^(?:%[A-Za-z]|[ _:\/.T-])+$/;
// 分數、次數、層級這類數字：整數部分六位以內。七位以上長得像批號或日期。
// 只認純十進位的寫法。科學記號不收：5.501001e6 的尾數只有一位整數，實際上是七碼的數字。
const PLAIN_NUMBER = /^-?\d{1,6}(\.\d+)?$/;
const EXPONENT = /\d[eE][-+]?\d/;
// 科學記號展開成一般的十進位寫法（外洩檢查用）
const plainDecimal = text => { const n = Number(text); return Number.isFinite(n) ? n.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 }) : text; };
const CASE_CATEGORICAL = {
  'Produce_No._or_Semi_produce_No.': { type: 'produceOrLot' }, 'P1.Machine_No.': KEEP, Material: code('material'), 'Slitting machine': KEEP,
  'Winder number': KEEP, 'Quality inspection': PERSON, 'Quality control': PERSON, 'P3.Machine_No.': code('machine'),
};
// 這次輸出用的固定路徑（原本的資料夾與檔名可能帶識別字，不沿用）。照原專案的相對位置擺，可以直接疊到乾淨的原專案上。
export const OUT = {
  config: 'data/raw/config/ut_config_v7.json',
  current: 'data/raw/ut/deid/current.csv',
  baseline: 'data/raw/ut/deid/baseline.csv',
  ngCode: 'data/raw/ut/deid/ng_code.json',
  records: 'data/raw/ut/deid/llm_records.jsonl',
  errorRecords: 'data/raw/ut/deid/llm_error_records.jsonl',
  topology: 'data/raw/topology/topology.json',
  sop: 'data/raw/knowledge/sop_knowledge.csv',
  diagnostic: 'data/raw/ut/deid/baseline_stats.json',
  prescriptive: 'outputs/known_base.json',
  prompts: 'data/raw/ut/deid/prompts.csv',
  vectorDb: './vector_db',
  collection: 'sop_knowledge',
  endpoint: 'http://LLM-ENDPOINT-NOT-SET.invalid/diagnose',
};
export const REVIEW_FILE = '審閱檔.csv';
export const GROUPS_FILE = '量測群組.txt';
const REVIEW_HEADER = ['編號', '類型', '所屬文字', '第一次出現的位置', '出現的欄位', '出現次數', '原文', '數字', '自動置換的對照表值', '疑似代碼或型號', '全形數字', '建議', '決定', '替換文字', '檢查碼'];

// ---------- JSON：數字保留原本的寫法（整數不變成小數，小數位數不變） ----------
class Num { constructor(source) { this.source = source; } }
const parseJson = text => JSON.parse(text.replace(/^\uFEFF/, ''), (key, value, context) => (typeof value === 'number' ? new Num(context?.source ?? String(value)) : value));
const writeJson = (value, indent) => JSON.stringify(value, (key, v) => (v instanceof Num ? JSON.rawJSON(v.source) : v), indent);
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Num);

// ---------- 日期：寬表的六碼、八碼（可帶 .0）、八碼加時分，案例的 ISO 時間 ----------
function dateForm(value) {
  let m;
  if ((m = /^(\d{6}|\d{8})((?:\.0)?)$/.exec(value))) return { core: m[1], write: d => d + m[2] };
  if ((m = /^(\d{8})(_\d{2}_\d{2})$/.exec(value))) return { core: m[1], write: d => d + m[2] };
  if ((m = /^(\d{4})-(\d{2})-(\d{2})(T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)$/.exec(value))) return { core: m[1] + m[2] + m[3], write: d => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}${m[4]}` };
  throw new Error('看不懂的日期寫法');
}

// SOP 的一行照原樣切開：程式不是用 CSV 讀它，而是整行拿去用、再以逗號直接切，所以逗號數與引號都要原樣留著
function splitLine(line) {
  const cells = [];
  let i = 0;
  for (;;) {
    if (line[i] === '"') {
      let j = i + 1, value = '';
      for (;;) {
        if (j >= line.length) throw new Error('引號沒有結束');
        if (line[j] === '"' && line[j + 1] === '"') { value += '"'; j += 2; } else if (line[j] === '"') break; else value += line[j++];
      }
      if (j + 1 < line.length && line[j + 1] !== ',') throw new Error('引號結束後還有文字');
      cells.push({ quoted: true, value });
      i = j + 1;
    } else {
      const j = line.indexOf(',', i) < 0 ? line.length : line.indexOf(',', i);
      const value = line.slice(i, j);
      if (value.includes('"')) throw new Error('引號位置不合規則');
      cells.push({ quoted: false, value });
      i = j;
    }
    if (i >= line.length) return cells;
    i++; // 逗號
    if (i === line.length) { cells.push({ quoted: false, value: '' }); return cells; }
  }
}
const commas = text => text.split(',').length - 1;
const sha = data => createHash('sha256').update(data).digest('hex');
const check = text => 'h' + sha(text).slice(0, 10);
const escapeRe = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// 路徑比較：解析連結與相對段；Windows 的路徑不分大小寫
const canonicalPath = target => {
  let current = path.resolve(target);
  const rest = [];
  for (;;) {
    try { current = realpathSync.native(current); break; } catch {
      const parent = path.dirname(current);
      if (parent === current) break;
      rest.unshift(path.basename(current));
      current = parent;
    }
  }
  const full = path.join(current, ...rest);
  return process.platform === 'win32' ? full.toLowerCase() : full;
};
const inside = (child, parent) => { const c = canonicalPath(child), p = canonicalPath(parent); return c === p || (c + path.sep).startsWith(p + path.sep); };

// ---------- 比對用的正規化 ----------
// 代碼的鍵（哪些寫法算同一個代碼）：全形與半形相同、各種連字號相同、不分大小寫、不計空白；用數字寫的，8642.0、8642.00 與 8642 是同一個。
// 資料表與 JSON 的欄位用 codeKey 判斷；文字裡用 codePattern 找。兩者是同一套規則的兩面：codeKey 會併在一起的寫法，codePattern 都找得到。
const codeKey = value => { const norm = value.normalize('NFKC').replace(/\p{Pd}/gu, '-').replace(/\s+/g, '').toUpperCase(); return /^\d+\.0+$/.test(norm) ? norm.replace(/\.0+$/, '') : norm; };
// 人名的鍵：全形與半形相同、不分大小寫、不計任何空白（含全形空白）
const personKey = value => value.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
// 在文字裡找這個人：字與字之間可以有空白；英數的名字前後不可再接英文字母，含其他文字的名字不需要字邊界
const personPattern = key => { const body = [...key].map(escapeRe).join('\\s*'); return /^[a-z0-9]+$/.test(key) ? `(?<![A-Za-z])${body}(?![A-Za-z])` : body; };
// 外洩檢查：全形與半形視為相同，各種連字號視為同一個，不計空白
const canon = value => value.normalize('NFKC').replace(/\p{Pd}/gu, '-').replace(/\s+/g, '').toUpperCase();
// 句子裡的比對再寬一層：連字號、底線與空白都不計
const squash = value => value.normalize('NFKC').replace(/[\s_\p{Pd}]/gu, '').toUpperCase();
const isSentence = value => /[^\x21-\x7E]/.test(value);
// 以數字開頭或結尾的值，前後不可再接數字（免得與量測值、日期裡的一段數字相撞）
const digitEdges = (body, norm) => `${/^\d/.test(norm) ? '(?<!\\d)' : ''}${body}${/\d$/.test(norm) ? '(?!\\d)' : ''}`;
const WORD_EDGES = ['(?<![A-Za-z0-9])', '(?![A-Za-z0-9])'];
// 用數字寫的代碼在一段文字裡的前後：前面不可接英數，也不可是「數字加小數點」（1.8642 的後半不是代碼，No.8642 是）；
// 後面可以帶 .0、.00，不可接英數或別的小數。
const digitCodeEdges = body => `(?<![A-Za-z0-9])(?<!\\d\\.)${body}(?:\\.0+)?(?![A-Za-z0-9]|\\.\\d)`;
// 在文字裡找一個代碼（key 是 codeKey 的結果）。要用 i 與 u 旗標，文字要先把全形折成半形（foldWidth）。
// 字與字之間可以有空白；連字號可以是任何一種。用數字寫的代碼後面可以帶 .0、.00，但不可以是別的小數（8642.5 是另一個數字），前面不可接數字或小數點。
const codePattern = key => {
  const body = [...key].map(ch => (ch === '-' ? '\\p{Pd}' : escapeRe(ch))).join('\\s*');
  if (/^\d+$/.test(key)) return digitCodeEdges(body);
  return key.length >= 4 ? digitEdges(body, key) : WORD_EDGES[0] + body + WORD_EDGES[1];
};
// 全形的英數與符號折成半形，一個字換一個字，位置不變（文字裡的位置之後還要用來置換）
const foldWidth = text => [...text].map(ch => { const folded = ch.normalize('NFKC'); return folded.length === ch.length ? folded : ch; }).join('');
const smallNumber = value => (value instanceof Num ? value.source : value);

/** 這支腳本所在的 repo、它的主 repo 與其他工作樹的根目錄：輸出不可以寫進其中任何一個。 */
function repoRoots(start) {
  const roots = [path.resolve(start)];
  try {
    const dot = path.join(start, '.git');
    let common = dot;
    if (statSync(dot).isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, 'utf8'));
      if (m) {
        const gitdir = path.resolve(start, m[1].trim());
        const pointer = path.join(gitdir, 'commondir');
        common = existsSync(pointer) ? path.resolve(gitdir, readFileSync(pointer, 'utf8').trim()) : gitdir;
      }
    }
    if (path.basename(common) === '.git') roots.push(path.dirname(common));
    const trees = path.join(common, 'worktrees');
    if (existsSync(trees)) for (const name of readdirSync(trees)) {
      const file = path.join(trees, name, 'gitdir');
      if (existsSync(file)) roots.push(path.dirname(readFileSync(file, 'utf8').trim()));
    }
  } catch { /* 不是 git 的工作樹：只擋給定的資料夾 */ }
  return roots;
}

/** 案例的類別值：轉換前在寬表找得到、轉換後找不到的，回傳 [第幾筆, 哪一個鍵]。 */
/** 案例的量測值與寬表的格子：轉換前數值相等的，轉換後也要相等。回傳不相等的那幾對的位置。 */
export function brokenEqualities(pairs) {
  return pairs.filter(pair => Number(pair.caseValue) !== Number(pair.cellValue)).map(pair => pair.where);
}

export function lostMatches(matched, after, cases, same) {
  const lost = [];
  cases.forEach((categorical, i) => { for (const key of Object.keys(after)) if (matched[i]?.[key] && !after[key].has(same(categorical[key]))) lost.push([i + 1, key]); });
  return lost;
}

/**
 * @param {{ root: string, config: string, out?: string, report?: string, rules?: string, keepValues?: boolean, repo?: string, reviewName?: string, overwrite?: boolean, carry?: string }} options
 * root 是原專案的根目錄（只讀取）；config 是它的設定檔。report 與 out 二擇一：report 只寫審閱檔，out 要有 rules。
 */
export function run(options) {
  const root = path.resolve(options.root);
  const repo = options.repo ? path.resolve(options.repo) : null;
  const target = options.report ?? options.out;
  if (!target || (options.report && options.out)) throw new Stop('要給 --report 或 --out 其中一個');
  if (options.out && !options.rules) throw new Stop('正式轉換一定要給 --rules（審閱後的審閱檔）');
  const targetDir = path.resolve(target);
  if (inside(targetDir, root)) throw new Stop('輸出位置不能在來源資料夾裡面');
  if (repo && repoRoots(repo).some(folder => inside(targetDir, folder))) throw new Stop('輸出位置不能在這個 repo 裡面（它的主 repo 與其他工作樹也不行）');
  if (existsSync(targetDir) && !statSync(targetDir).isDirectory()) throw new Stop(`${options.out ? '--out' : '--report'} 指到的是一個檔案，要給資料夾`);
  if (options.out && existsSync(targetDir) && readdirSync(targetDir).length > 0) throw new Stop('輸出資料夾不是空的');
  const reviewName = options.reviewName ?? REVIEW_FILE;
  if (options.report) {
    if (path.basename(reviewName) !== reviewName || !reviewName.toLowerCase().endsWith('.csv')) throw new Stop('--review-name 要是一個 .csv 檔名，不含資料夾');
    // 審閱檔是人填的：已經有一份時不覆寫
    if (existsSync(path.join(targetDir, reviewName)) && !options.overwrite) throw new Stop('審閱資料夾裡已經有同名的審閱檔，沒有覆寫。用 --review-name 另取檔名，或加 --overwrite');
  }

  const problems = [];
  const fail = (where, reason) => { problems.push(`${where}：${reason}`); };
  const stopIfProblems = title => { if (problems.length) throw new Stop(`${title}（${problems.length} 處，只列位置與原因）`, problems.slice(0, 60)); };

  // ---------- 讀取 ----------
  const read = (label, file) => {
    try { return readFileSync(file); } catch { throw new Stop(`讀不到${label}`); }
  };
  const decode = (label, bytes) => {
    try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { throw new Stop(`${label}不是 UTF-8`); }
  };
  const configFile = path.isAbsolute(options.config) ? options.config : path.join(root, options.config);
  let config;
  try { config = parseJson(decode('設定檔', read('設定檔', configFile))); } catch (error) { if (error instanceof Stop) throw error; throw new Stop('設定檔不是有效的 JSON'); }
  const at = (object, ...keys) => keys.reduce((node, key) => (isObject(node) ? node[key] : undefined), object);
  const sourcePath = (label, ...keys) => {
    const value = at(config, 'data_source', ...keys);
    if (typeof value !== 'string' || value === '') throw new Stop(`設定檔沒有「${keys.join('.')}」（${label}）`);
    return path.isAbsolute(value) ? value : path.join(root, value);
  };
  const load = (label, ...keys) => {
    const bytes = read(label, sourcePath(label, ...keys));
    const text = decode(label, bytes);
    return { label, bom: text.startsWith('\uFEFF'), text: text.replace(/^\uFEFF/, ''), eol: text.includes('\r\n') ? '\r\n' : '\n' };
  };
  const table = (label, columns, ...keys) => {
    const file = load(label, ...keys);
    let parsed;
    try { parsed = parseCsv(file.text); } catch (error) { throw new Stop(`${label}：${error.message}`); }
    const [header = [], ...rows] = parsed;
    const unknown = header.map((h, i) => (columns.has(h) ? 0 : i + 1)).filter(Boolean);
    const missing = [...columns.keys()].filter(h => !header.includes(h));
    const twice = header.map((h, i) => (header.indexOf(h) !== i ? i + 1 : 0)).filter(Boolean);
    // 第一列若其實是資料，把它印出來就是把資料值印出來：多出與重複的欄只列第幾欄。缺少的欄名來自腳本自己的分類表，可以列出。
    if (unknown.length || missing.length || twice.length) {
      throw new Stop(`${label}的欄位與預期不同`, [`不在分類表裡的欄：${unknown.length} 個（第 ${unknown.slice(0, 20).join('、') || '-'} 欄）`,
        `缺少的欄：${missing.length} 個${missing.length ? ' ' + JSON.stringify(missing.slice(0, 20)) : ''}`, `重複的欄：${twice.length} 個（第 ${twice.slice(0, 20).join('、') || '-'} 欄）`]);
    }
    const ragged = rows.findIndex(r => r.length !== header.length);
    if (ragged >= 0) throw new Stop(`${label}第 ${ragged + 2} 列的欄數與表頭不同`);
    // 表頭那一行照原樣寫回去（有沒有引號都不動）
    const headerLine = file.text.split(/\r?\n/, 1)[0];
    let again;
    try { again = parseCsv(headerLine)[0] ?? []; } catch { again = []; }
    if (again.length !== header.length || again.some((h, i) => h !== header[i])) throw new Stop(`${label}的表頭跨了不只一行`);
    return { ...file, header, headerLine, rows, columns };
  };
  const current = table('本次資料', CURRENT_COLUMNS, 'current_data', 'descriptive');
  const baseline = table('基準資料', BASELINE_COLUMNS, 'baseline_data', 'descriptive');
  // 量測欄實際用到的小數位數：兩張表同名的那一欄一起看，去掉尾端的 0 之後最多有幾位。
  // 同一欄在兩張表的寫法可以不同（一張寫 150、另一張寫 150.0）。各照自己的寫法捨入的話，縮放後
  // 兩張表原本相等的值就不再相等，原專案拿本次資料與基準資料的界線比，會把整欄判成離群。
  // 所以縮放後先捨入到這個位數，再照每一格原本的寫法補 0。
  const columnPrecision = new Map();
  for (const file of [current, baseline]) {
    file.header.forEach((name, c) => {
      if (!['scale', 'diff'].includes(file.columns.get(name).type)) return;
      for (const row of file.rows) {
        const cell = row[c].trim();
        if (!/^-?\d+([.-]\d+)?$/.test(cell)) continue;
        const { sep, decimals } = readNumber(cell);
        const used = sep ? decimals - (/0*$/.exec(cell)[0].length) : 0;
        columnPrecision.set(name, Math.max(columnPrecision.get(name) ?? 0, used));
      }
    });
  }
  const precisionOf = name => columnPrecision.get(name);
  const sop = load('SOP 知識', 'baseline_data', 'rag_knowledge');
  const json = (label, ...keys) => {
    const file = load(label, ...keys);
    try { return { ...file, data: parseJson(file.text) }; } catch { throw new Stop(`${label}不是有效的 JSON`); }
  };
  const ngCode = json('不良代碼表', 'baseline_data', 'ng_code');
  const topology = json('製程拓樸', 'baseline_data', 'topology');
  const jsonl = (label, ...keys) => {
    const file = load(label, ...keys);
    const records = [];
    for (const [index, line] of file.text.split(/\r?\n/).entries()) {
      if (line.trim() === '') continue;
      try { records.push(parseJson(line)); } catch { throw new Stop(`${label}第 ${index + 1} 行不是有效的 JSON`); }
    }
    return { ...file, records };
  };
  const caseFiles = [['歷史案例', 'records', jsonl('歷史案例', 'case_data', 'llm_records')], ['錯誤案例', 'errorRecords', jsonl('錯誤案例', 'case_data', 'llm_error_records')]];

  // 原樣保留的名稱只有兩張表的表頭。拓樸、設定檔、案例、SOP 裡的特徵名稱：在表頭裡的照樣保留，不在的當成文字送審。
  const headers = new Set([...current.header, ...baseline.header]);
  const featureGroup = new Map(); // 特徵的 id 或 name -> 寬表的規則
  const featureColumn = new Map(); // 特徵的 id 或 name -> 寬表的欄名
  for (const [name, rule] of [...BASELINE_COLUMNS, ...CURRENT_COLUMNS]) { featureGroup.set(name, rule); featureColumn.set(name, name); }
  let topologyCount = 0;
  for (const part of Object.values(isObject(topology.data?.topology) ? topology.data.topology : {})) {
    if (!isObject(part) || !Array.isArray(part.feature)) throw new Stop('製程拓樸的結構與預期不同');
    for (const f of part.feature) {
      if (!isObject(f) || typeof f.id !== 'string' || typeof f.name !== 'string') throw new Stop('製程拓樸的特徵缺少 id 或 name');
      topologyCount++;
      if (featureGroup.has(f.name) && !featureGroup.has(f.id)) { featureGroup.set(f.id, featureGroup.get(f.name)); featureColumn.set(f.id, f.name); }
    }
  }

  // ---------- 一次走完所有輸入；第一輪收集、第二輪轉換，走的路徑完全相同 ----------
  const lotBases = new Set();
  const codes = new Map(Object.keys(PREFIX).map(kind => [kind, new Set()]));
  const people = new Set();
  const dates = [];
  const sixDigitDates = [];
  // 案例的量測值是從寬表的某一格抄來的。找出那一格（同一筆、同一欄、數值相同），轉換時直接用那一格轉換後的值：
  // 量測欄的捨入看的是寫法（24 與 24.0 的小數位數不同），差值欄是用同一列的上下限重算的，各算各的就可能差一點。
  const ID_COLUMNS = ['Produce_No.', 'Semi_produce_No.', 'Semi_produce No.'];
  const cellsFor = (categorical, feature, value) => {
    const id = isObject(categorical) ? categorical['Produce_No._or_Semi_produce_No.'] : undefined;
    const text = value instanceof Num ? value.source : value;
    const found = [];
    if (typeof id !== 'string' || id === '' || typeof text !== 'string' || !NUMBER.test(text) || !featureColumn.has(feature)) return found;
    for (const [table, file] of [['current', current], ['baseline', baseline]]) {
      const c = file.header.indexOf(featureColumn.get(feature));
      const ids = ID_COLUMNS.map(name => file.header.indexOf(name)).filter(index => index >= 0);
      if (c < 0) continue;
      for (const [r, row] of file.rows.entries()) {
        const cell = row[c].trim();
        if (cell !== '' && NUMBER.test(cell) && Number(cell) === Number(text) && ids.some(index => row[index].trim() === id)) found.push({ table, r, c });
      }
    }
    return found;
  };
  const measurementLinks = []; // 第一輪：{ where, cells, difference }；第二輪用來核對
  const convertedTables = {};  // 第二輪：轉換後兩張表的格子
  const convertedMeasurements = [];
  const produceValues = new Set(); // 整個產品編號：文字裡出現時要整個換，不能只換其中的機台與模具
  const texts = new Map(); // 文字 -> { id, where, fields, count, suggest, sopFeature }
  // 外洩檢查用：每個輸出檔裡，哪些值是「表頭名稱」、哪些是「依寫法檢查後保留的結構用字」，各幾次。
  // 依出現的位置計數，不因為別處有一個相同的字就整個放行。
  const marks = new Map();
  let fileKey = 'config';
  const mark = (kind, value) => {
    if (!marks.has(fileKey)) marks.set(fileKey, new Map());
    const entry = marks.get(fileKey).get(value) ?? { header: 0, structural: 0 };
    entry[kind]++;
    marks.get(fileKey).set(value, entry);
  };
  let maps = null; // 第二輪才有
  let textOut = null; // 第二輪：文字 -> 轉換後的文字

  // 同一段文字可能出現在好幾種欄位（SOP 的一格、案例裡的副本、人填的原因）；它只有一個決定，所以把欄位都列給審閱的人看。
  // 只要有一處是程式會讀的，就不建議清空。
  const field = where => where.replace(/第 \d+ (行|項|筆|列|段|類|個特徵|個角色|個鍵)/g, '').replace(/\[\d+\]/g, '');
  const seeText = (value, where, suggest, sopFeature) => {
    const entry = texts.get(value);
    if (entry) {
      entry.count++; entry.fields.add(field(where));
      if (suggest === 'keep') entry.suggest = 'keep';
      entry.sopFeature ??= sopFeature;
      return;
    }
    texts.set(value, { id: 'T' + pad(texts.size + 1, 3), where, fields: new Set([field(where)]), count: 1, suggest, sopFeature });
  };
  // 每一個值都經過這裡。回傳轉換後的值（第一輪回傳原值）。
  const apply = (rule, raw, where, row, column) => {
    const isNum = raw instanceof Num;
    const value = isNum ? raw.source : raw;
    if (value === '' || value === null || value === undefined) return raw;
    if (typeof value !== 'string') { fail(where, '不是文字也不是數字'); return raw; }
    // JSON 的數字只收純十進位的寫法：以科學記號寫的數字，位數與型態的檢查都看不出它實際是多少
    if (isNum && EXPONENT.test(value)) { fail(where, '數字用了科學記號，不接受（請改成一般的十進位寫法）'); return raw; }
    const convert = () => {
      switch (rule.type) {
        case 'lot': {
          const m = lotParts(value);
          if (!m) throw new Error('批號寫法不符');
          if (!maps) { lotBases.add(m[1]); return raw; }
          return maps.lot.get(m[1]) + m[2] + m[3];
        }
        case 'date': {
          const form = dateForm(value);
          const parsed = parseDate(form.core);
          if (!maps) { dates.push(parsed.t); if (form.core.length === 6) sixDigitDates.push(parsed.t); return raw; }
          return form.write(parsed.format(new Date(parsed.t + maps.shiftDays * DAY)));
        }
        case 'code': {
          if (!maps) { codes.get(rule.kind).add(codeKey(value)); return raw; }
          return maps.codes.get(rule.kind).get(codeKey(value));
        }
        case 'person': {
          if (personKey(value) === '') return raw;
          if (!maps) { people.add(personKey(value)); return raw; }
          return maps.person.get(personKey(value));
        }
        case 'scale': {
          if (!/^-?\d+([.-]\d+)?$/.test(value)) throw new Error('不是數字');
          return maps ? maps.scale(value, rule.group, precisionOf(column)) : raw;
        }
        case 'diff': {
          if (!/^-?\d+([.-]\d+)?$/.test(value)) throw new Error('不是數字');
          if (!maps) return raw;
          // 差值欄：原本等於兩欄相減時，用轉換後的兩欄重算，否則照倍率縮放
          const a = row(rule.minuend), b = row(rule.subtrahend);
          if (a !== '' && b !== '' && Math.abs(readNumber(a).n - readNumber(b).n - readNumber(value).n) < 1e-9) {
            return writeNumber(readNumber(maps.scale(a, rule.group, precisionOf(rule.minuend))).n - readNumber(maps.scale(b, rule.group, precisionOf(rule.subtrahend))).n, readNumber(value));
          }
          return maps.scale(value, rule.group, precisionOf(column));
        }
        case 'keep': {
          if (!rule.allow.test(value)) throw new Error('原樣保留的位置出現不在允許寫法內的值');
          if (maps && !isNum && !NUMBER.test(value)) mark('structural', value);
          return raw;
        }
        case 'produce': {
          // 產品編號是「日期_機台_模具_卷號」：各段照自己的規則轉，再組回去，轉換後仍與各欄對得上
          const parts = value.split('_');
          if (parts.length !== 4 || !SMALL_NUMBER.test(parts[3])) throw new Error('產品編號不是「日期_機台_模具_卷號」');
          if (!maps) produceValues.add(value);
          const done = [apply({ type: 'date' }, parts[0], where), apply(code('machine'), parts[1], where), apply(code('mold'), parts[2], where), parts[3]];
          return maps ? done.join('_') : raw;
        }
        case 'produceOrLot':
          return apply(lotParts(value) ? { type: 'lot' } : { type: 'produce' }, value, where);
        case 'choice':
          // 已知的選項原樣保留；不認得的字送審
          if (rule.values.includes(value)) { if (maps) mark('structural', value); return raw; }
          return apply({ type: 'text', suggest: 'keep' }, value, where);
        case 'feature':
          // 特徵名稱：是兩張表的表頭就原樣保留；不是的（拓樸自己取的 id、SOP 的說明字）當成文字送審
          if (headers.has(value)) { if (maps) mark('header', value); return raw; }
          return apply({ type: 'text', suggest: 'keep' }, value, where);
        case 'measurement': {
          // 案例裡的量測值：依它所屬特徵在寬表那一欄的規則處理。量測欄照倍率；日期欄平移、代碼欄換代號；
          // 判定值這類原樣保留的欄，照那一欄允許的寫法檢查。
          const column = featureGroup.get(rule.feature);
          if (!column) throw new Error('量測值所屬的特徵對不到寬表的欄位，無法決定怎麼處理');
          if (column.type !== 'scale' && column.type !== 'diff') return apply(column, raw, where);
          if (!NUMBER.test(value)) throw new Error('不是數字');
          if (!maps) { measurementLinks.push({ where, cells: rule.cells, difference: column.type === 'diff' }); }
          if (rule.cells.length) {
            if (!maps) return raw;
            const { table, r, c } = rule.cells[0];
            const done = convertedTables[table][r][c].trim();
            convertedMeasurements.push({ where, cells: rule.cells, done });
            return done;
          }
          // 寬表裡找不到同一筆、數值相同的那一格。量測欄：照同一個倍率縮放（捨入照這個值自己的寫法）。
          // 差值欄：分不出它原本是不是上下限相減，也沒有上下限可以重算，不猜。
          if (column.type === 'diff') throw new Error('差值欄的量測值在寬表找不到同一筆、數值相同的那一格，無法決定要重算還是縮放');
          return maps ? maps.scale(value, column.group, precisionOf(featureColumn.get(rule.feature))) : raw;
        }
        case 'text': {
          const trimmed = value.trim();
          if (trimmed === '') return raw;
          if (!maps) { seeText(trimmed, where, rule.suggest, rule.sopFeature); return raw; }
          const lead = value.slice(0, value.indexOf(trimmed));
          return lead + textOut.get(trimmed) + value.slice(lead.length + trimmed.length);
        }
        case 'blank':
          return maps ? '' : raw;
        default:
          throw new Error(`沒有處理的規則：${rule.type}`);
      }
    };
    try {
      const result = convert();
      // JSON 的數字轉完仍是數字時維持數字（寫法照轉換後的字串），變成代號時就是文字
      return isNum && typeof result === 'string' ? (NUMBER.test(result) ? new Num(result) : result) : result;
    } catch (error) { fail(where, error.message); return raw; }
  };
  // 物件的鍵要全部認得；回傳依規則轉換後的新物件，鍵的順序不變
  const shape = (object, where, rules) => {
    if (!isObject(object)) { fail(where, '不是物件'); return object; }
    // 規則只認自己列出的鍵：constructor、toString 這類每個物件都「有」的名字不算。輸出的物件沒有原型，__proto__ 也只是一個普通的鍵。
    const out = Object.create(null);
    for (const [key, value] of Object.entries(object)) {
      const rule = Object.hasOwn(rules, key) ? rules[key] : undefined;
      if (!rule) { fail(where, `有一個沒列在規則裡的鍵（第 ${Object.keys(object).indexOf(key) + 1} 個）`); out[key] = value; continue; }
      out[key] = typeof rule === 'function' ? rule(value, `${where}.${key}`) : apply(rule, value, `${where}.${key}`);
    }
    return out;
  };
  const list = rule => (value, where) => {
    if (!Array.isArray(value)) { fail(where, '不是清單'); return value; }
    return value.map((item, i) => (typeof rule === 'function' ? rule(item, `${where}[${i + 1}]`) : apply(rule, item, `${where}[${i + 1}]`)));
  };
  const plain = (value, where) => {
    if (!(value instanceof Num) && typeof value !== 'boolean' && value !== null) fail(where, '預期是數字、布林或空值');
    else if (value instanceof Num && EXPONENT.test(value.source)) fail(where, '數字用了科學記號，不接受（請改成一般的十進位寫法）');
    else if (value instanceof Num && !PLAIN_NUMBER.test(value.source)) fail(where, '數字的位數超過預期（整數部分最多六位）');
    return value;
  };
  const knownKey = (kind, key, where) => { if (!KNOWN_KEYS[kind].includes(key)) fail(where, '鍵不在已知的清單裡'); };
  const FEATURE = { type: 'feature' };
  const TEXT = { type: 'text', suggest: 'keep' };
  const emptyList = (value, where) => { if (!Array.isArray(value) || value.length) fail(where, '預期是空的清單'); return value; };
  // 鍵是特徵名稱的物件：鍵照特徵名稱的規則走
  const byFeature = (value, where, body) => {
    if (!isObject(value)) { fail(where, '不是物件'); return value; }
    const out = Object.create(null);
    for (const [index, [feature, item]] of Object.entries(value).entries()) {
      const key = apply(FEATURE, feature, `${where}第 ${index + 1} 個特徵`);
      if (typeof key !== 'string' || key === '' || Object.hasOwn(out, key)) { fail(`${where}第 ${index + 1} 個特徵`, '特徵名稱轉換後是空的或與另一個相同'); continue; }
      out[key] = body(item, feature, `${where}第 ${index + 1} 個特徵`);
    }
    return out;
  };

  const walk = () => {
    const out = {};
    // 兩張寬表：表頭那一行原樣寫回；格子前後的空白留著，只含空白的格子不動（原專案會依空格丟列）
    for (const [key, file] of [['current', current], ['baseline', baseline]]) {
      fileKey = key;
      if (maps) for (const name of file.header) mark('header', name);
      const rows = file.rows.map((row, r) => row.map((value, c) => {
        const cell = value.trim();
        if (cell === '') return value;
        const done = apply(file.columns.get(file.header[c]), cell, `${file.label}第 ${r + 2} 列「${file.header[c]}」`, name => row[file.header.indexOf(name)].trim(), file.header[c]);
        const lead = value.slice(0, value.indexOf(cell));
        return lead + done + value.slice(lead.length + cell.length);
      }));
      convertedTables[key] = rows;
      out[key] = { rows: rows.length, cells: rows, data: (file.bom ? '\uFEFF' : '') + [file.headerLine, ...rows.map(r => r.map(csvCell).join(','))].join(file.eol) + file.eol };
    }
    // SOP：逐行處理，逗號數、引號與行數不變
    fileKey = 'sop';
    const sopLines = sop.text.split(/\r?\n/);
    let seenHeader = false;
    const outLines = sopLines.map((line, index) => {
      const where = `SOP 知識第 ${index + 1} 行`;
      if (line.trim() === '') return line;
      let cells;
      try { cells = splitLine(line); } catch (error) { fail(where, error.message); return line; }
      if (!seenHeader) {
        seenHeader = true;
        if (cells.length !== SOP_HEADER.length || cells.some((c, i) => c.value.trim() !== SOP_HEADER[i])) fail(where, `表頭不是預期的 ${SOP_HEADER.length} 欄`);
        else if (maps) for (const c of cells) mark('header', c.value);
        return line;
      }
      if (cells.length !== SOP_HEADER.length) { fail(where, `不是 ${SOP_HEADER.length} 欄`); return line; }
      const feature = cells[2].value.trim();
      const rules = [{ type: 'keep', allow: KNOWLEDGE_ID }, { type: 'keep', allow: STATION_ID }, FEATURE,
        ...SOP_HEADER.slice(3).map(() => ({ type: 'text', suggest: 'keep', sopFeature: feature }))];
      const done = cells.map((c, i) => {
        // 前三欄照寫法或名稱比對（不計前後空白），其餘欄位是文字；前後空白都留著
        const value = c.value.trim();
        if (value === '') return c.quoted ? `"${c.value}"` : c.value;
        const next = apply(rules[i], value, `${where}「${SOP_HEADER[i]}」`);
        const lead = c.value.slice(0, c.value.indexOf(value));
        const text = lead + next + c.value.slice(lead.length + value.length);
        if (/[\r\n]/.test(text)) { fail(`${where}「${SOP_HEADER[i]}」`, '轉換後的文字含換行'); return c.value; }
        if (!c.quoted && /[",]/.test(text)) { fail(`${where}「${SOP_HEADER[i]}」`, '轉換後的文字含逗號或引號，但這一格原本沒有引號'); return c.value; }
        return c.quoted ? `"${text.replaceAll('"', '""')}"` : text;
      }).join(',');
      if (commas(done) !== commas(line)) fail(where, '轉換後這一行的逗號數與原本不同（替換文字多了或少了逗號）');
      return done;
    });
    out.sop = { rows: outLines.filter(l => l.trim() !== '').length, data: (sop.bom ? '\uFEFF' : '') + outLines.join(sop.eol) };
    // 不良代碼表
    fileKey = 'ngCode';
    const ngText = suggest => ({ type: 'text', suggest });
    const ngData = !Array.isArray(ngCode.data) ? (fail('不良代碼表', '不是清單'), ngCode.data) : ngCode.data.map((item, i) => shape(item, `不良代碼表第 ${i + 1} 項`, {
      category: code('ng'),
      details: list((detail, where) => shape(detail, where, { machine: ngText('keep'), process: ngText('blank'), phenomenon: ngText('blank'), cause: ngText('keep'), action: ngText('keep') })),
    }));
    out.ngCode = { rows: Array.isArray(ngData) ? ngData.length : 0, data: writeJson(ngData, 2) + '\n' };
    // 製程拓樸：特徵的 id 與 name 是表頭就原樣保留，不是就送審
    fileKey = 'topology';
    const topologyData = shape(topology.data, '製程拓樸', {
      process: (value, where) => shape(value, where, { stations: list((station, w) => shape(station, w, { id: { type: 'keep', allow: STATION_ID }, order: plain, name: TEXT })) }),
      roles: (value, where) => (isObject(value) ? Object.fromEntries(Object.entries(value).map(([role, body], i) => {
        knownKey('role', role, `${where}第 ${i + 1} 個角色`);
        return [role, shape(body, `${where}第 ${i + 1} 個角色`, { direction: TEXT, level: plain })];
      })) : (fail(where, '不是物件'), value)),
      topology: (value, where) => (isObject(value) ? Object.fromEntries(Object.entries(value).map(([station, part], i) => {
        if (!STATION_ID.test(station)) fail(`${where}第 ${i + 1} 段`, '站代號的寫法不符');
        return [station, shape(part, `${where}第 ${i + 1} 段`, { feature: list((f, w) => shape(f, w, { id: FEATURE, name: FEATURE, role: choice('role'), level: plain })) })];
      })) : (fail(where, '不是物件'), value)),
    });
    out.topology = { rows: topologyCount, data: writeJson(topologyData, 2) + '\n' };
    // 案例：結構化欄位照對照表換；程式沒有讀的自由文字清空；會被讀到的文字與內嵌的 SOP、代碼表文字走審閱規則
    const BLANK = { type: 'blank' };
    const caseRules = {
      schema_version: { type: 'keep', allow: /^\d{1,3}(\.\d{1,3}){0,2}$/ },
      // 事件代號每次執行隨機產生，原專案只拿它當識別。換成流水號；兩個案例檔裡同一個事件仍是同一個代號。
      event_id: code('event'),
      generated_at: { type: 'date' },
      mode: choice('mode'),
      summary: (value, where) => shape(value, where, {
        categorical: (v, w) => shape(v, w, CASE_CATEGORICAL),
        anomaly_count: plain,
        anomaly_features: list(FEATURE),
        anomaly_measurements: (v, w) => byFeature(v, w, (body, feature, at) => shape(body, at, { T2_score: plain, SPE_score: plain, csv_measurement: { type: 'measurement', feature, cells: cellsFor(value?.categorical, feature, body?.csv_measurement) } })),
        sop_keys: list({ type: 'keep', allow: KNOWLEDGE_ID }),
        sop_details: (v, w) => (isObject(v) ? Object.fromEntries(Object.entries(v).map(([key, body], i) => {
          if (!KNOWLEDGE_ID.test(key)) fail(`${w}第 ${i + 1} 筆`, '知識編號的寫法不符');
          const text = { type: 'text', suggest: 'keep', sopFeature: isObject(body) && typeof body.feature === 'string' ? body.feature : undefined };
          return [key, shape(body, `${w}第 ${i + 1} 筆`, { feature: FEATURE, issue: text, suggestion: text, sop_source: text })];
        })) : (fail(w, '不是物件'), v)),
      }),
      diagnosis_results: (value, where) => shape(value, where, {
        suggested_ng_code: code('ng'), confidence_score: plain,
        score_breakdown: (v, w) => shape(v, w, { anomaly: plain, metrics: plain, env: plain }),
        suggested_actions: list(TEXT),
        root_cause: (v, w) => shape(v, w, { machine: TEXT, cause: TEXT }),
      }),
      llm_analysis: (value, where) => shape(value, where, { evidence_for: list(BLANK), evidence_against: list(BLANK), uncertainty: BLANK, similar_cases: emptyList, case_agreement: plain }),
      conclusion: (value, where) => shape(value, where, { final_ng: code('ng'), source: BLANK, confidence: choice('degree'), action: BLANK, needs_human: plain }),
      error_analysis: (value, where) => shape(value, where, {
        was_correct: plain, error_reasons: list(TEXT),
        delta: (v, w) => shape(v, w, {
          distance_to_final_ng: plain, distance_to_confirmed_ng: plain, closer_to: code('ng'), distance_difference: plain, stability: choice('degree'), interpretation: BLANK,
          consistency_warning: (x, y) => shape(x, y, { level: choice('warning'), message: BLANK }),
        }),
      }),
      feedback: (value, where) => shape(value, where, { confirmed_ng: code('ng'), actual_cause: TEXT, confirmed_by: PERSON, confirmed_at: { type: 'date' }, was_correct: plain, label_source: BLANK }),
    };
    for (const [label, key, file] of caseFiles) {
      fileKey = key;
      const records = file.records.map((record, i) => shape(record, `${label}第 ${i + 1} 筆`, caseRules));
      out[key] = { rows: records.length, records, data: records.map(r => writeJson(r)).join(file.eol) + (records.length ? file.eol : '') };
    }
    // 設定檔：路徑改成這次輸出的固定位置，LLM 位址與集合名稱不帶出去；欄位名稱要是表頭，不是的送審
    fileKey = 'config';
    const fixed = text => () => text;
    const names = list(FEATURE);
    const partRules = { numerical: names, categorical: (v, w) => (isObject(v) ? Object.fromEntries(Object.entries(v).map(([k, items], i) => { knownKey('category', k, `${w}第 ${i + 1} 類`); return [k, names(items, `${w}第 ${i + 1} 類`)]; })) : (fail(w, '不是物件'), v)), target: FEATURE, id: FEATURE };
    // 日期設定的值：表頭的欄名原樣保留；只由百分號指令與分隔符號組成的格式字串依寫法保留；其他送審
    const dateSetting = (value, where) => {
      if (typeof value === 'string' && !headers.has(value) && DATE_FORMAT.test(value)) return apply({ type: 'keep', allow: DATE_FORMAT }, value, where);
      return apply(FEATURE, value, where);
    };
    const configData = shape(config, '設定檔', {
      data_source: (value, where) => shape(value, where, {
        current_data: (v, w) => shape(v, w, { descriptive: fixed(OUT.current) }),
        baseline_data: (v, w) => shape(v, w, { descriptive: fixed(OUT.baseline), diagnostic: fixed(OUT.diagnostic), prescriptive: fixed(OUT.prescriptive), topology: fixed(OUT.topology), rag_knowledge: fixed(OUT.sop), prompts: fixed(OUT.prompts), ng_code: fixed(OUT.ngCode) }),
        case_data: (v, w) => shape(v, w, { llm_records: fixed(OUT.records), llm_error_records: fixed(OUT.errorRecords) }),
        llm_setting: (v, w) => shape(v, w, { api_endpoint: fixed(OUT.endpoint) }),
        // 嵌入模型的名稱是公開模型的名字，但腳本分不出它與別的字串：送審
        rag_setting: (v, w) => shape(v, w, { builder_type: TEXT, db_path: fixed(OUT.vectorDb), collection_name: fixed(OUT.collection) }),
      }),
      method: choice('method'), mode: choice('mode'), serializer: choice('serializer'), observer: choice('observer'),
      feature: (value, where) => (isObject(value) ? Object.fromEntries(Object.entries(value).map(([station, part], i) => {
        if (!STATION_ID.test(station)) fail(`${where}第 ${i + 1} 段`, '站代號的寫法不符');
        return [station, shape(part, `${where}第 ${i + 1} 段`, partRules)];
      })) : (fail(where, '不是物件'), value)),
      datetime: list((item, w) => (isObject(item) ? Object.fromEntries(Object.entries(item).map(([k, v], i) => {
        knownKey('datetime', k, `${w}第 ${i + 1} 個鍵`);
        return [k, Array.isArray(v) ? list(dateSetting)(v, `${w}第 ${i + 1} 個鍵`) : dateSetting(v, `${w}第 ${i + 1} 個鍵`)];
      })) : dateSetting(item, w))),
    });
    out.config = { rows: 1, data: writeJson(configData, 2) + '\n' };
    return out;
  };

  walk();
  stopIfProblems('有些值無法處理，沒有寫出任何檔案');
  if (dates.length === 0) throw new Stop('輸入裡沒有任何日期，無法決定平移天數');
  // 日期應該集中在幾年之內。差了整整一百年的（年份的世紀寫錯）照樣平移、不修正；其他離群的日期代表寫法判讀錯了。
  const FIVE_YEARS = 5 * 366 * DAY, CENTURY = Date.UTC(2100, 0, 1) - Date.UTC(2000, 0, 1);
  const middle = [...dates].sort((a, b) => a - b)[dates.length >> 1];
  const usual = dates.filter(t => Math.abs(t - middle) <= FIVE_YEARS);
  const centuryOff = dates.length - usual.length;
  if (dates.some(t => Math.abs(t - middle) > FIVE_YEARS && Math.abs(Math.abs(t - middle) - CENTURY) > FIVE_YEARS)) throw new Stop('日期的範圍超過五年，可能是日期寫法判讀錯誤，沒有寫出任何檔案');
  // 不用 Math.min(...usual)：把十幾萬個日期展開成引數會超過引擎的上限
  const shiftDays = Math.round((Date.UTC(2099, 0, 5) - least(usual)) / DAY);
  // 六碼的日期寫不下世紀：平移後會超過 2099 年的，在產生審閱檔時就停下，不等到轉換
  if (sixDigitDates.some(t => new Date(t + shiftDays * DAY).getUTCFullYear() > 2099)) throw new Stop('六碼的日期平移後會超過 2099 年（六碼寫不下世紀），沒有寫出任何檔案');

  // 案例的八個類別值，原專案拿來與本次資料逐一比對相等。這裡數出原本就對不上寬表的有幾個（寫法不同等），轉換後再確認原本對得上的仍然對得上。
  const CASE_COLUMNS = {
    'Produce_No._or_Semi_produce_No.': ['Produce_No.', 'Semi_produce_No.', 'Semi_produce No.'], 'P1.Machine_No.': ['P1.Machine_No.'], Material: ['P1.Material', 'P2.Material'],
    'Slitting machine': ['Slitting machine'], 'Winder number': ['Winder number'], 'Quality inspection': ['Quality inspection', 'Qaulity inspection'],
    'Quality control': ['Quality control', 'Qaulity control'], 'P3.Machine_No.': ['P3.Machine_No.'],
  };
  const same = value => { const text = String(smallNumber(value) ?? '').trim(); return /^-?\d+\.0+$/.test(text) ? text.replace(/\.0+$/, '') : text; };
  const columnValues = tables => Object.fromEntries(Object.entries(CASE_COLUMNS).map(([key, columnNames]) => [key, new Set(tables.flatMap(t => columnNames.filter(n => t.header.includes(n)).flatMap(n => t.rows.map(r => same(r[t.header.indexOf(n)])))))]));
  const caseValues = lists => lists.flatMap(records => records.map(record => (isObject(record?.summary?.categorical) ? record.summary.categorical : {})));
  const before = columnValues([current, baseline]);
  const matched = caseValues(caseFiles.map(([, , file]) => file.records)).map(categorical => Object.fromEntries(Object.keys(CASE_COLUMNS).map(key => [key, categorical[key] != null && before[key].has(same(categorical[key]))])));
  const caseValuesNotInTables = matched.reduce((n, m, i) => n + Object.entries(m).filter(([key, found]) => !found && caseValues(caseFiles.map(([, , file]) => file.records))[i][key] != null).length, 0);

  // ---------- 對照表（只在記憶體） ----------
  const { factors, factorOf } = makeFactors(Boolean(options.keepValues));
  const lookups = {
    lot: numbered(lotBases, i => String(9900000 + i)),
    codes: new Map([...codes].map(([kind, values]) => [kind, numbered(values, i => PREFIX[kind] + pad(i))])),
    person: numbered(people, i => 'person' + pad(i)),
    shiftDays,
    // precision：這一欄在兩張寬表裡實際用到的小數位數（見 columnPrecision）。沒給就照這一格的寫法。
    scale: (value, group, precision) => {
      const parsed = readNumber(value);
      const digits = precision === undefined ? parsed.decimals : Math.min(parsed.decimals, precision);
      return writeNumber(Number((parsed.n * factorOf(group)).toFixed(digits)), parsed);
    },
  };
  // 同一個原始值出現在兩個以上的類別（規格與機台用了同一個代碼、人名與代碼相同）：資料表裡各欄照自己的類別換，
  // 但文字裡遇到它時分不出該換成哪一類的代號，換錯了就與資料表對不上，而原值已經不在、外洩檢查也看不出來。
  // 不由腳本依順序挑一個：在產生審閱檔時就停下，只講是哪幾類、幾個，不印值。
  const kindsOf = new Map();
  const noteKind = (value, kind) => { const key = squash(value); if (key !== '') kindsOf.set(key, (kindsOf.get(key) ?? new Set()).add(kind)); };
  for (const [kind, set] of codes) for (const value of set) noteKind(value, `代碼(${kind})`);
  for (const base of lotBases) noteKind(base, '批號');
  for (const name of people) noteKind(name, '人名');
  const sharedKinds = new Map();
  for (const kinds of kindsOf.values()) if (kinds.size > 1) { const id = [...kinds].sort().join('、'); sharedKinds.set(id, (sharedKinds.get(id) ?? 0) + 1); }
  if (sharedKinds.size) throw new Stop('同一個原始值出現在兩個以上的類別，文字裡遇到它時分不出該換成哪一類的代號，沒有寫出任何檔案（請回報，由人決定怎麼處理）', [...sharedKinds].map(([id, n]) => `${id}：${n} 個`));

  // 原始的值若剛好長得像這支腳本要寫出的代號（原始機台代碼就叫 M01），轉換後分不出哪個是原始值，外洩檢查也一定會擋。
  // 在產生審閱檔時就停下，只講是哪一類，不印值。
  const produced = new Map([...[...lookups.codes].flatMap(([kind, map]) => [...map.values()].map(to => [canon(to), `代碼(${kind})`])),
    ...[...lookups.lot.values()].map(to => [to, '批號']), ...[...lookups.person.values()].map(to => [canon(to), '人名'])]);
  const alike = new Set();
  for (const [kind, set] of codes) for (const value of set) if (produced.has(canon(value))) alike.add(`原始的代碼(${kind})裡有一個值，與輸出的${produced.get(canon(value))}代號同形`);
  for (const base of lotBases) if (produced.has(base)) alike.add(`原始的批號裡有一個值，與輸出的${produced.get(base)}代號同形`);
  for (const name of people) if (produced.has(canon(name))) alike.add(`原始的人名裡有一個值，與輸出的${produced.get(canon(name))}代號同形`);
  if (alike.size) throw new Stop('原始資料裡有值長得與這支腳本要寫出的代號一樣，轉換後分不出來，沒有寫出任何檔案（代號的前綴寫在 README；請先回報）', [...alike]);

  // 文字裡有千分位的數字：去掉逗號縮放，再把逗號放回去
  const scaleToken = (token, group) => {
    if (!token.includes(',')) return lookups.scale(token, group);
    const [whole, fraction] = lookups.scale(token.replaceAll(',', ''), group).split('.');
    return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction === undefined ? '' : '.' + fraction);
  };

  // ---------- 文字：先標出對照表裡的值（自動置換），其餘的數字各要一條規則 ----------
  // 文字裡的值與資料表用同一套規則認：代碼用 codePattern（與 codeKey 同一套），人名用 personPattern（與 personKey 同一套），
  // 批號前七碼前後不可接數字，產品編號整個比對後照資料表的做法各段轉換再組回去。比對前先把全形折成半形。
  const shiftDate = text => { const form = dateForm(text); const parsed = parseDate(form.core); return form.write(parsed.format(new Date(parsed.t + shiftDays * DAY))); };
  const finders = [
    ...[...produceValues].map(value => {
      const [date, machine, mold, roll] = value.split('_');
      return { re: new RegExp(`(?<![A-Za-z0-9_])${escapeRe(value)}(?![A-Za-z0-9_])`, 'gu'), to: [shiftDate(date), lookups.codes.get('machine').get(codeKey(machine)), lookups.codes.get('mold').get(codeKey(mold)), roll].join('_') };
    }),
    ...[...lookups.lot].map(([base, to]) => ({ re: new RegExp(`(?<!\\d)${base}(?!\\d)`, 'gu'), to })),
    ...[...lookups.codes].flatMap(([, map]) => [...map].map(([key, to]) => ({ re: new RegExp(codePattern(key), 'giu'), to }))),
    ...[...lookups.person].map(([name, to]) => ({ re: new RegExp(personPattern(name), 'giu'), to })),
  ];
  const analyse = text => {
    const hits = [];
    const folded = foldWidth(text);
    for (const { re, to } of finders) for (const m of folded.matchAll(re)) if (m[0] !== '') hits.push({ start: m.index, end: m.index + m[0].length, to });
    hits.sort((a, b) => a.start - b.start || b.end - a.end);
    const spans = [];
    for (const hit of hits) if (!spans.length || hit.start >= spans.at(-1).end) spans.push(hit);
    const numbers = [];
    for (const m of text.matchAll(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/g)) {
      const start = m.index, end = start + m[0].length;
      if (!spans.some(s => start < s.end && end > s.start)) numbers.push({ start, end, token: m[0] });
    }
    return { spans, numbers };
  };
  // 英文字母與數字混在一起的字（型號、料號、機台代號常是這種寫法）。對照表裡沒有的，腳本認不出來，只能數給審閱的人看。
  const MIXED = /(?<![A-Za-z0-9])(?=[A-Za-z0-9-]*[A-Za-z])(?=[A-Za-z0-9-]*\d)[A-Za-z0-9][A-Za-z0-9-]*/g;
  const UNIT = /^\s*(℃|°C|度|mm|μm|um|cm|psi|rpm|kg|M\/min|m\/min|%|公斤|公分|公尺|米)/i;
  const items = []; // 審閱檔的每一列
  for (const [text, entry] of texts) {
    const { spans, numbers } = analyse(text);
    entry.spans = spans; entry.numbers = numbers;
    items.push({ id: entry.id, type: '文字', parent: '', where: entry.where, fields: [...entry.fields].join('；'), count: entry.count, text, token: '', auto: spans.length,
      mixed: [...text.matchAll(MIXED)].filter(m => !spans.some(sp => m.index < sp.end && m.index + m[0].length > sp.start)).length,
      // 全形的數字不會被列成數字列，也不會被縮放：數給審閱的人看
      wide: [...text.matchAll(/[０-９]/g)].length, suggest: entry.suggest, check: check(text) });
    const column = entry.sopFeature ? featureGroup.get(entry.sopFeature) : null;
    numbers.forEach((n, k) => {
      const id = `${entry.id}#${k + 1}`;
      const unit = UNIT.test(text.slice(n.end));
      items.push({ id, type: '數字', parent: entry.id, where: entry.where, fields: '', count: entry.count, text: `${text.slice(Math.max(0, n.start - 20), n.start)}【${n.token}】${text.slice(n.end, n.end + 20)}`, token: n.token, auto: '', mixed: '', wide: '',
        suggest: unit && column?.group ? `scale:${column.group}` : 'keep', check: check(`${text}#${k + 1}#${n.token}`) });
    });
  }

  const readReview = (label, file) => {
    let rows;
    try { rows = parseCsv(decode(label, read(label, path.resolve(file))).replace(/^\uFEFF/, '')); } catch (error) {
      throw error instanceof Stop ? new Stop(`${error.message}（用 Excel 存檔時請選「CSV UTF-8」）`) : new Stop(`${label}：${error.message}`);
    }
    const head = rows[0] ?? [];
    const need = ['編號', '決定', '替換文字', '檢查碼'];
    if (need.some(n => !head.includes(n))) throw new Stop(`${label}缺少欄位：${need.filter(n => !head.includes(n)).join('、')}`);
    return rows.slice(1).map((row, index) => ({ line: index + 2, id: (row[head.indexOf('編號')] ?? '').trim(), decision: (row[head.indexOf('決定')] ?? '').trim(), replacement: row[head.indexOf('替換文字')] ?? '', check: (row[head.indexOf('檢查碼')] ?? '').trim(), count: head.includes('出現次數') ? (row[head.indexOf('出現次數')] ?? '').trim() : '' }))
      .filter(row => row.id !== '');
  };

  if (options.report) {
    // 來源或腳本改版後重新產生審閱檔時，把舊檔裡已經填的決定搬過來：以檢查碼對應（同一段文字、同一個數字），不看編號
    const carried = { filledInOld: 0, carried: 0, notFoundInNew: 0, conflicting: 0, carriedButNowInMoreOrFewerPlaces: 0 };
    const old = new Map();
    if (options.carry) {
      for (const row of readReview('舊的審閱檔', options.carry)) {
        if (row.decision === '' && row.replacement.trim() === '') continue;
        carried.filledInOld++;
        const seen = old.get(row.check);
        // 同一列在舊檔出現不只一次：只要有一次決定不同就是衝突，之後不管再出現幾次都維持衝突
        if (seen) { if (seen.decision !== row.decision || seen.replacement !== row.replacement) seen.conflict = true; continue; }
        old.set(row.check, { decision: row.decision, replacement: row.replacement, count: row.count, used: false, conflict: false });
      }
    }
    const lines = [REVIEW_HEADER, ...items.map(i => {
      const before = old.get(i.check);
      const take = before && !before.conflict ? before : null;
      // 決定是對「這段文字」下的；它現在出現的地方比當時多或少時，提醒審閱的人再看一次
      if (take) { take.used = true; carried.carried++; if (take.count !== '' && take.count !== String(i.count)) carried.carriedButNowInMoreOrFewerPlaces++; }
      return [i.id, i.type, i.parent, i.where, i.fields, String(i.count), i.text, i.token, String(i.auto), String(i.mixed), String(i.wide), i.suggest, take?.decision ?? '', take?.replacement ?? '', i.check];
    })];
    carried.conflicting = [...old.values()].filter(o => o.conflict).length;
    carried.notFoundInNew = [...old.values()].filter(o => !o.used && !o.conflict).length;
    mkdirSync(targetDir, { recursive: true });
    writeFileSync(path.join(targetDir, reviewName), '\uFEFF' + lines.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
    writeFileSync(path.join(targetDir, GROUPS_FILE), '\uFEFF數字的「決定」欄可以填 keep（不縮放）或 scale:<群組>。群組與它涵蓋的欄位：\r\n\r\n'
      + GROUPS.map(g => `${g}\r\n    ${groupColumns(g).join('、')}`).join('\r\n') + '\r\n');
    return { mode: 'report', file: path.join(targetDir, reviewName), counts: { texts: texts.size, numbers: items.filter(i => i.type === '數字').length, rows: items.length, datesACenturyOff: centuryOff, caseValuesNotInTables,
      caseMeasurements: { scaledOrDifference: measurementLinks.length, foundInTheTables: measurementLinks.filter(l => l.cells.length).length, onADifferenceColumn: measurementLinks.filter(l => l.difference).length },
      textsWithFullWidthDigits: items.filter(i => i.type === '文字' && i.wide > 0).length,
      // 每一類來源各有幾段不同的文字（同一段文字出現在兩類就各算一次）
      byFile: Object.fromEntries(['SOP 知識', '不良代碼表', '製程拓樸', '歷史案例', '錯誤案例', '設定檔'].map(label => [label, [...texts.values()].filter(e => [...e.fields].some(f => f.startsWith(label))).length])),
      ...(options.carry ? { carriedFromOldReview: carried } : {}) } };
  }

  // ---------- 規則檔：每段文字、每個留下來的數字都要有決定 ----------
  const rules = new Map();
  const known = new Set(items.map(i => i.id));
  let strangers = 0;
  for (const row of readReview('規則檔', options.rules)) {
    // 編號欄若因為欄位錯位而裝了別的內容，把它印出來就可能印出原文：只講第幾列
    if (rules.has(row.id)) { fail(`規則檔第 ${row.line} 列`, '編號與前面的列重複'); continue; }
    if (!known.has(row.id)) { strangers++; continue; }
    rules.set(row.id, row);
    if (row.decision !== 'replace' && row.replacement.trim() !== '') fail(`規則檔的 ${row.id}`, '「替換文字」有內容，但決定不是 replace（要換成那段文字請把決定填成 replace）');
    if (/[\r\n]/.test(row.replacement)) fail(`規則檔的 ${row.id}`, '「替換文字」不能有換行');
  }
  if (strangers) fail('規則檔', `有 ${strangers} 列的編號不在這次的審閱項目裡（規則檔是舊的或是別的來源的）；請重新產生審閱檔，舊的決定可用 --carry 搬過來`);
  const ruleFor = item => {
    const rule = rules.get(item.id);
    if (!rule) { fail(`規則檔的 ${item.id}`, '沒有這一列；請重新產生審閱檔'); return null; }
    if (rule.check !== item.check) { fail(`規則檔的 ${item.id}`, '檢查碼與來源不符（來源或對照表的範圍變了）；請重新產生審閱檔'); return null; }
    if (rule.decision === '') { fail(`規則檔的 ${item.id}`, '「決定」是空的'); return null; }
    return rule;
  };
  const byId = new Map(items.map(i => [i.id, i]));
  const counts = { textsKept: 0, textsBlanked: 0, textsReplaced: 0, numbersKept: 0, numbersScaled: 0, autoReplaced: 0 };
  textOut = new Map();
  for (const [text, entry] of texts) {
    const rule = ruleFor(byId.get(entry.id));
    if (!rule) continue;
    if (rule.decision === 'blank') { textOut.set(text, ''); counts.textsBlanked++; continue; }
    if (rule.decision === 'replace') {
      if (rule.replacement.trim() === '') { fail(`規則檔的 ${entry.id}`, '決定是 replace，但「替換文字」是空的'); continue; }
      textOut.set(text, rule.replacement.trim()); counts.textsReplaced++; continue;
    }
    if (rule.decision !== 'keep') { fail(`規則檔的 ${entry.id}`, '文字的「決定」只能是 keep、blank 或 replace'); continue; }
    const edits = entry.spans.map(s => ({ start: s.start, end: s.end, to: s.to }));
    counts.autoReplaced += edits.length;
    entry.numbers.forEach((n, k) => {
      const numberRule = ruleFor(byId.get(`${entry.id}#${k + 1}`));
      if (!numberRule) return;
      const m = /^scale:(.+)$/.exec(numberRule.decision);
      if (numberRule.decision === 'keep') { counts.numbersKept++; return; }
      if (!m || !GROUPS.includes(m[1])) { fail(`規則檔的 ${entry.id}#${k + 1}`, `數字的「決定」只能是 keep 或 scale:<群組>，群組見 ${GROUPS_FILE}`); return; }
      if (EXPONENT.test(n.token)) { fail(`規則檔的 ${entry.id}#${k + 1}`, '科學記號的數字不能縮放；要改寫請把所屬文字的決定填成 replace'); return; }
      edits.push({ start: n.start, end: n.end, to: scaleToken(n.token, m[1]) });
      counts.numbersScaled++;
    });
    edits.sort((a, b) => b.start - a.start);
    let done = text;
    for (const e of edits) done = done.slice(0, e.start) + e.to + done.slice(e.end);
    textOut.set(text, done);
    counts.textsKept++;
  }
  stopIfProblems('規則檔不完整，沒有寫出任何檔案');

  // ---------- 第二輪：轉換 ----------
  maps = lookups;
  marks.clear();
  const out = walk();
  stopIfProblems('轉換時有些值無法處理，沒有寫出任何檔案');
  // 原本與寬表對得上的案例類別值，轉換後也要對得上；否則原專案會找不到任何相似案例
  const after = columnValues([{ header: current.header, rows: out.current.cells }, { header: baseline.header, rows: out.baseline.cells }]);
  // 案例的量測值：轉換前等於寬表某一格的，轉換後也要等於那一格（同一筆有好幾列數值相同時，每一列都要）
  for (const where of brokenEqualities(convertedMeasurements.flatMap(m => m.cells.map(cell => ({ where: m.where, caseValue: m.done, cellValue: convertedTables[cell.table][cell.r][cell.c].trim() }))))) fail(where, '轉換前等於寬表的那一格，轉換後不相等');
  for (const [index, key] of lostMatches(matched, after, caseValues([out.records.records, out.errorRecords.records]), same)) fail(`第 ${index} 筆案例的「${key}」`, '轉換前與寬表對得上，轉換後對不上');
  stopIfProblems('轉換後案例與寬表對不上，沒有寫出任何檔案');
  const files = [['config', OUT.config], ['current', OUT.current], ['baseline', OUT.baseline], ['sop', OUT.sop], ['ngCode', OUT.ngCode], ['topology', OUT.topology], ['records', OUT.records], ['errorRecords', OUT.errorRecords]]
    .map(([key, name]) => ({ key, path: name, rows: out[key].rows, data: out[key].data }));

  // ---------- 外洩檢查：重新讀轉好的內容，逐格、逐鍵、逐段文字、逐個數字比對；沒過就不寫任何檔案 ----------
  // 每個單位：{ key, file, value, name, numeric, at }。name：是鍵或檔名，不是內容。numeric：量測欄與原樣保留數字欄的格子、JSON 的數字。
  // at：在輸出檔裡的位置（第幾列哪一欄、第幾行第幾個值），訊息用；不含值。
  const units = [];
  const tableOf = { current, baseline };
  for (const f of files) {
    const add = (value, at, more = {}) => { if (typeof value === 'string' && value !== '') units.push({ key: f.key, file: f.path, value, name: false, numeric: false, at, ...more }); };
    add(f.path, '檔名', { name: true });
    if (tableOf[f.key]) {
      const { header, columns } = tableOf[f.key];
      for (const [r, row] of parseCsv(f.data.replace(/^\uFEFF/, '')).entries()) row.forEach((cell, c) => {
        const type = r === 0 ? 'header' : columns.get(header[c])?.type;
        add(cell, r === 0 ? `表頭第 ${c + 1} 欄` : `第 ${r + 1} 列「${header[c]}」`, { numeric: ['scale', 'diff', 'keep'].includes(type) });
      });
    } else if (f.key === 'sop') {
      for (const [n, line] of f.data.replace(/^\uFEFF/, '').split(/\r?\n/).entries()) { if (line.trim() !== '') splitLine(line).forEach((c, k) => add(c.value, `第 ${n + 1} 行第 ${k + 1} 欄`)); }
    } else {
      const lines = f.path.endsWith('.jsonl') ? f.data.split(/\r?\n/).filter(l => l.trim() !== '') : [f.data];
      for (const [n, line] of lines.entries()) {
        let order = 0;
        const here = () => (f.path.endsWith('.jsonl') ? `第 ${n + 1} 行` : '') + `第 ${++order} 個值`;
        const visit = node => {
          if (typeof node === 'string') add(node, here());
          else if (node instanceof Num) { const at = here(); add(node.source, at, { numeric: true }); if (EXPONENT.test(node.source)) add(plainDecimal(node.source), at, { numeric: true }); } // JSON 的數字照它在檔案裡的寫法比對，科學記號另外比展開後的寫法
          else if (Array.isArray(node)) node.forEach(visit);
          else if (isObject(node)) for (const [k, v] of Object.entries(node)) { add(k, here() + '（鍵）', { name: true }); visit(v); }
        };
        visit(parseJson(line));
      }
    }
  }
  const endpoint = at(config, 'data_source', 'llm_setting', 'api_endpoint');
  const host = typeof endpoint === 'string' ? (/^[a-z]+:\/\/([^/]+)/i.exec(endpoint)?.[1] ?? endpoint) : '';
  const PATH_KEYS = ['current_data.descriptive', 'baseline_data.descriptive', 'baseline_data.diagnostic', 'baseline_data.prescriptive', 'baseline_data.topology', 'baseline_data.rag_knowledge', 'baseline_data.prompts', 'baseline_data.ng_code', 'case_data.llm_records', 'case_data.llm_error_records', 'rag_setting.db_path', 'rag_setting.collection_name'];
  const sourcePaths = PATH_KEYS.map(key => [key, at(config, 'data_source', ...key.split('.'))]).filter(([, v]) => typeof v === 'string' && v !== '');
  // 原本的資料夾與檔案名稱可能帶識別字。
  // 整條路徑：哪裡都不能出現（子字串）。
  // 路徑的各段（資料夾、檔名），以及每一段依連字號、底線、句點、空白拆開的各節：以整個字比對（前後不可再接英數），
  //   免得「table」這一節擋下「stable」。只比內容，不比鍵與表頭名稱；純數字的節不比數字格。
  // 英數的要四個字元以上才比；含中文等非英數字元的兩個字元就比，而且不需要字邊界。這次輸出自己也用的字（data、raw、config 這類）不算。
  const SPLIT = /[\s._\p{Pd}]+/u;
  const stemOf = part => part.replace(/\.[A-Za-z0-9]+$/, '');
  const ownWords = new Set(Object.values(OUT).flatMap(v => v.split(/[\\/]/).map(stemOf)).flatMap(part => [part, ...part.split(SPLIT)]).map(w => w.toLowerCase()));
  const pieces = new Map(); // 寫法 -> { re, numeric, label }
  for (const [key, value] of sourcePaths) {
    value.split(/[\\/]/).map(stemOf).forEach((part, index) => {
      for (const piece of [part, ...part.split(SPLIT)]) {
        const plainAscii = /^[\x00-\x7F]*$/.test(piece);
        const size = [...piece.normalize('NFKC')].filter(ch => !/[\s._\p{Pd}]/u.test(ch)).length;
        if (size < (plainAscii ? 4 : 2) || ownWords.has(piece.toLowerCase()) || pieces.has(piece.toLowerCase())) continue;
        const body = piece.normalize('NFKC').split(SPLIT).filter(Boolean).map(escapeRe).join('[\\s._\\p{Pd}]*');
        pieces.set(piece.toLowerCase(), { re: new RegExp(plainAscii ? WORD_EDGES[0] + body + WORD_EDGES[1] : body, 'iu'), numeric: /^\d+$/.test(piece), label: `原本的路徑「${key}」的第 ${index + 1} 段` });
      }
    });
  }
  const allCodes = [...codes].flatMap(([kind, set]) => [...set].map(v => ({ kind, code: v })));
  // 批號與四個字元以上的代碼：整個值的比對（全形、連字號的寫法、空白都先對齊）。
  // 不計連字號與底線的寫法：含英文字母的代碼一律再比一次；純數字與符號的代碼只在句子裡再比（否則 093-0 會與時分 09_30 相撞）。
  // 純數字的代碼不比數字格：四位數的代碼會與縮放後的量測值隨機相撞。它們仍然在代碼欄、文字與其他格子裡比。
  // 兩種比對都在「保留空白」的文字上做（full：全形折成半形，其餘照原樣），字邊界看的是原本的前後文：
  //   strict：照原本的寫法，字與字之間可以有空白（86 42）。
  //   spread：字與字之間還可以有連字號或底線（86-42、XY_1234）。含英文字母的代碼一律比；純數字的只在句子裡比。
  // 不在「去掉空白」的文字上比字邊界：英文句子去掉空白後整句連成一串英數，邊界永遠不成立，代碼就漏過去了。
  const SEPARATORS = '[\\s_\\p{Pd}]*';
  const withEdges = (body, key) => (/^\d+$/.test(key) ? digitCodeEdges(body) : digitEdges(body, key));
  const spreadOut = key => new RegExp(withEdges([...squash(key)].map(escapeRe).join(SEPARATORS), squash(key)), 'iu');
  const exact = [
    ...[...lotBases].map(v => ({ label: '批號', strict: new RegExp(digitEdges([...v].join('\\s*'), v), 'u'), spread: new RegExp(digitEdges([...v].join(SEPARATORS), v), 'u'), letters: false, digitsOnly: false })),
    ...[...produceValues].map(v => ({ label: '產品編號', strict: new RegExp(digitEdges(escapeRe(v.normalize('NFKC')), v), 'iu'), spread: spreadOut(v), letters: true, digitsOnly: false })),
    ...allCodes.filter(c => squash(c.code).length >= 4).map(c => ({ label: `代碼(${c.kind})`, strict: new RegExp(codePattern(c.code), 'iu'), spread: spreadOut(c.code), letters: /[A-Za-z]/.test(c.code), digitsOnly: /^\d+(\.\d+)?$/.test(canon(c.code)) })),
  ];
  const substrings = [
    ...(host ? [{ label: 'LLM 的連線位址', norm: canon(host) }] : []),
    ...sourcePaths.filter(([, v]) => [...v].length >= 4 && !Object.values(OUT).some(own => canon(own).includes(canon(v)))).map(([key, v]) => ({ label: `原本的路徑「${key}」（整條）`, norm: canon(v) })),
  ];
  const short = allCodes.filter(c => squash(c.code).length < 4 && squash(c.code).length > 0)
    .map(c => ({ label: `短代碼(${c.kind})`, re: new RegExp(WORD_EDGES[0] + [...squash(c.code)].map(escapeRe).join('[\\s_\\p{Pd}]*') + WORD_EDGES[1], 'iu') }));
  const names = [...people].map(v => ({ label: '人名', re: new RegExp(personPattern(v), 'iu') }));
  const leaks = new Map(); // 「檔案：類別」-> { at, count }
  const leak = (unit, label) => { const id = `${unit.file}：${label}`; const seen = leaks.get(id); if (!seen) leaks.set(id, { at: unit.at, count: 1, last: unit }); else if (seen.last !== unit) { seen.count++; seen.last = unit; } };
  const left = new Map([...marks].map(([key, map]) => [key, new Map([...map].map(([value, n]) => [value, { ...n }]))]));
  for (const unit of units) {
    const { key, value, name, numeric } = unit;
    const full = value.normalize('NFKC'), tight = canon(value), sentence = isSentence(value);
    // 文字裡以科學記號寫的數字，另外比它展開後的寫法（5.501001e6 就是 5501001）
    const spelledOut = [...full.matchAll(/\d+(?:\.\d+)?[eE][-+]?\d+/g)].map(m => plainDecimal(m[0]));
    for (const item of exact) {
      if (numeric && item.digitsOnly) continue;
      // spread 找得到 strict 找得到的每一種寫法，所以每個值只用其中一個比
      const pattern = sentence || item.letters ? item.spread : item.strict;
      if (pattern.test(full) || spelledOut.some(text => item.strict.test(text))) leak(unit, item.label);
    }
    for (const { label, norm } of substrings) if (tight.includes(norm)) leak(unit, label);
    for (const { label, re } of names) if (re.test(full)) leak(unit, label);
    // 這個位置是表頭名稱或依寫法保留的結構用字嗎（每個位置只抵一次）
    const entry = name ? null : left.get(key)?.get(value);
    const isHeader = Boolean(entry?.header) && Boolean(entry.header--);
    const isStructural = !isHeader && Boolean(entry?.structural) && Boolean(entry.structural--);
    if (!name && !isHeader) for (const piece of pieces.values()) if (!(numeric && piece.numeric) && piece.re.test(full)) leak(unit, piece.label);
    // 短代碼與量測值、判定值、結構用字分不出來：數字、鍵、表頭名稱與依寫法保留的結構用字不比（README 的限制一節）
    if (!name && !isHeader && !isStructural && !NUMBER.test(value)) for (const { label, re } of short) if (re.test(full)) leak(unit, label);
  }
  if (leaks.size) throw new Stop(`外洩檢查沒過，沒有寫出任何檔案（${leaks.size} 類）`, [...leaks].slice(0, 30).map(([id, seen]) => `${id}（${seen.at}${seen.count > 1 ? `，共 ${seen.count} 處` : ''}）`));

  // ---------- 寫出：先寫到旁邊的暫存資料夾，全部寫完才改名成輸出資料夾 ----------
  const partial = targetDir + '.partial';
  if (existsSync(partial)) throw new Stop('輸出資料夾旁邊有上一次沒寫完的暫存資料夾（名稱結尾是 .partial），請先刪掉');
  const summary = {
    method: 'tools/ut-deidentify/README.md',
    measurementsScaled: !options.keepValues,
    replaced: {
      lotNumbers: lookups.lot.size, dates: dates.length, datesACenturyOff: centuryOff, persons: lookups.person.size,
      codes: Object.fromEntries([...lookups.codes].map(([k, v]) => [k, v.size])),
      measurementGroups: factors.size, ...counts, caseValuesNotInTables,
    },
    files: files.map(f => ({ path: f.path, rows: f.rows, sha256: sha(f.data) })),
    notWritten: [
      { path: OUT.prescriptive, status: '待重新產生', how: '用轉好的本次資料，以原專案的建庫函式重新產生（README「重新產生的檔案」）' },
      { path: OUT.vectorDb, status: '待重新產生', how: '用轉好的 SOP 知識在新的空資料夾重建；不可沿用舊的資料夾' },
      { path: OUT.diagnostic, status: '不需要', how: '原專案的程式沒有讀這個檔；基準統計每次執行由基準資料現算' },
      { path: OUT.prompts, status: '不需要', how: '原專案的程式沒有讀這個檔' },
    ],
  };
  for (const f of files) {
    mkdirSync(path.dirname(path.join(partial, f.path)), { recursive: true });
    writeFileSync(path.join(partial, f.path), f.data);
  }
  writeFileSync(path.join(partial, 'manifest.json'), JSON.stringify(summary, null, 2) + '\n');
  try {
    if (existsSync(targetDir)) rmdirSync(targetDir);
    renameSync(partial, targetDir);
  } catch {
    throw new Stop('輸出已經完整寫好，但沒能改名成輸出資料夾。完整的輸出在名稱結尾是 .partial 的那個資料夾，請自行改名');
  }
  return { mode: 'convert', folder: targetDir, files: files.length, replaced: summary.replaced };
}
