// Analytical-Four 跑一次分析要的整組輸入，一次執行轉完（D246）。由 deidentify-analysis-inputs.mjs 呼叫。
// 方法見同資料夾的 README.md。對照表、日期平移的天數與倍率只存在於這次執行的記憶體，不寫到任何檔案。
// 錯誤訊息只列位置與原因，不印原始值。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DAY, NUMBER, csvCell, lotParts, makeFactors, normCode, numbered, pad, parseCsv, parseDate, readNumber, writeNumber } from './lib.mjs';

/** 停下而且不寫任何檔案；lines 只含位置與原因。 */
export class Stop extends Error {
  constructor(title, lines = []) { super(title); this.lines = lines; }
}

// ---------- 欄位分類：兩張寬表各一份，每一欄都要列出；多出或缺少的欄位會讓程式停下 ----------
const col = (rule, ...names) => names.map(name => [name, rule]);
const scale = group => ({ type: 'scale', group });
const KEEP = { type: 'keep', allow: NUMBER };
const code = kind => ({ type: 'code', kind });
const PERSON = { type: 'person' };
const temps = kind => Array.from({ length: 16 }, (_, i) => `${kind} Temp_C${i + 1}`);
const SHARED = [
  ...col({ type: 'lot' }, 'LOT NO.', 'Semi-finished No.'),
  ...col(KEEP, 'P1.Machine_No.', 'Slitting machine', 'Semi-finished impedance', 'Winder number', 'Appearance', 'rough edge', 'Striped Results'),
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
const PREFIX = { spec: 'SP', material: 'MA', tape: 'BT', machine: 'M', mold: 'D', ng: 'NG' };
export const GROUPS = [...new Set([...CURRENT_COLUMNS.values(), ...BASELINE_COLUMNS.values()].filter(r => r.group).map(r => r.group))].sort();
const groupColumns = group => [...new Set([...CURRENT_COLUMNS, ...BASELINE_COLUMNS].filter(([, r]) => r.group === group).map(([name]) => name))];

// 其他檔案的結構：每個鍵都要列出，沒列到的鍵會讓程式停下
const SOP_HEADER = ['Knowledge_ID', 'Station_ID', 'Feature_Target', 'Issue_Category', 'Root_Cause_Description', 'Recommended_Action', 'Source_Ref'];
const KNOWLEDGE_ID = /^[A-Za-z]{1,3}-[A-Za-z]\d-\d{1,4}$/;
const STATION_ID = /^[A-Za-z]\d$/;
const WORD = /^[A-Za-z][A-Za-z _-]*$/;
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9/_.-]*$/;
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
const REVIEW_HEADER = ['編號', '類型', '所屬文字', '第一次出現的位置', '出現的欄位', '出現次數', '原文', '數字', '自動置換的對照表值', '疑似代碼或型號', '建議', '決定', '替換文字', '檢查碼'];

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
const inside = (child, parent) => (path.resolve(child) + path.sep).startsWith(path.resolve(parent) + path.sep);

/**
 * @param {{ root: string, config: string, out?: string, report?: string, rules?: string, keepValues?: boolean, repo?: string }} options
 * root 是原專案的根目錄（只讀取）；config 是它的設定檔。report 與 out 二擇一：report 只寫審閱檔，out 要有 rules。
 */
export function run(options) {
  const root = path.resolve(options.root);
  const repo = options.repo ? path.resolve(options.repo) : null;
  const target = options.report ?? options.out;
  if (!target || (options.report && options.out)) throw new Stop('要給 --report 或 --out 其中一個');
  if (options.out && !options.rules) throw new Stop('正式轉換一定要給 --rules（審閱後的審閱檔）');
  const targetDir = path.resolve(target);
  if (inside(targetDir, root) || targetDir === root) throw new Stop('輸出位置不能在來源資料夾裡面');
  if (repo && (inside(targetDir, repo) || targetDir === repo)) throw new Stop('輸出位置不能在這個 repo 裡面');
  if (options.out && existsSync(targetDir) && readdirSync(targetDir).length > 0) throw new Stop('輸出資料夾不是空的');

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
  const config = parseJson(decode('設定檔', read('設定檔', configFile)));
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
    const [header, ...rows] = parsed;
    const unknown = header.filter(h => !columns.has(h));
    const missing = [...columns.keys()].filter(h => !header.includes(h));
    const twice = header.filter((h, i) => header.indexOf(h) !== i);
    // 欄名是表頭，不是資料值，可以列出
    if (unknown.length || missing.length || twice.length) throw new Stop(`${label}的欄位與預期不同`, [`多出 ${JSON.stringify(unknown)}`, `缺少 ${JSON.stringify(missing)}`, `重複 ${JSON.stringify(twice)}`]);
    const ragged = rows.findIndex(r => r.length !== header.length);
    if (ragged >= 0) throw new Stop(`${label}第 ${ragged + 2} 列的欄數與表頭不同`);
    return { ...file, header, rows, columns };
  };
  const current = table('本次資料', CURRENT_COLUMNS, 'current_data', 'descriptive');
  const baseline = table('基準資料', BASELINE_COLUMNS, 'baseline_data', 'descriptive');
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

  // 特徵名稱：兩張表的表頭、設定檔的欄位清單、拓樸的 id 與 name。這些原樣保留（README「原樣保留的名稱」）。
  const topologyFeatures = [];
  for (const [station, part] of Object.entries(isObject(topology.data?.topology) ? topology.data.topology : {})) {
    if (!isObject(part) || !Array.isArray(part.feature)) throw new Stop('製程拓樸的結構與預期不同', [`topology.${STATION_ID.test(station) ? station : '（鍵）'}`]);
    for (const f of part.feature) topologyFeatures.push(f);
  }
  const featureNames = new Set([...current.header, ...baseline.header]);
  const featureGroup = new Map(); // 特徵的 id 或 name -> 寬表的規則
  for (const [name, rule] of [...BASELINE_COLUMNS, ...CURRENT_COLUMNS]) featureGroup.set(name, rule);
  for (const f of topologyFeatures) {
    if (!isObject(f) || typeof f.id !== 'string' || typeof f.name !== 'string') throw new Stop('製程拓樸的特徵缺少 id 或 name');
    featureNames.add(f.id); featureNames.add(f.name);
    if (featureGroup.has(f.name) && !featureGroup.has(f.id)) featureGroup.set(f.id, featureGroup.get(f.name));
  }

  // ---------- 一次走完所有輸入；第一輪收集、第二輪轉換，走的路徑完全相同 ----------
  const lotBases = new Set();
  const codes = new Map(Object.keys(PREFIX).map(kind => [kind, new Set()]));
  const people = new Set();
  const dates = [];
  const texts = new Map(); // 文字 -> { id, where, count, suggest, sopFeature }
  const exempt = new Set(); // 依寫法檢查後原樣保留的結構用字（站代號、知識編號、選項、特徵名稱）：短代碼的整格比對不看它們
  let maps = null; // 第二輪才有
  let textOut = null; // 第二輪：文字 -> 轉換後的文字

  // 同一段文字可能出現在好幾種欄位（SOP 的一格、案例裡的副本、人填的原因）；它只有一個決定，所以把欄位都列給審閱的人看。
  // 只要有一處是程式會讀的，就不建議清空。
  const field = where => where.replace(/第 \d+ (行|項|筆|列)/g, '').replace(/\[\d+\]/g, '');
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
  const number = v => (v instanceof Num ? v.source : v);
  // 每一個值都經過這裡。回傳轉換後的值（第一輪回傳原值）。
  const apply = (rule, raw, where, row) => {
    const isNum = raw instanceof Num;
    const value = isNum ? raw.source : raw;
    const back = text => (isNum ? new Num(text) : text);
    if (value === '' || value === null || value === undefined) return raw;
    if (typeof value !== 'string') { fail(where, '不是文字也不是數字'); return raw; }
    try {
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
          if (!maps) { dates.push(parsed.t); return raw; }
          return form.write(parsed.format(new Date(parsed.t + maps.shiftDays * DAY)));
        }
        case 'code': {
          if (!maps) { codes.get(rule.kind).add(normCode(value)); return raw; }
          return maps.codes.get(rule.kind).get(normCode(value));
        }
        case 'person': {
          if (!maps) { people.add(value.toLowerCase()); return raw; }
          return maps.person.get(value.toLowerCase());
        }
        case 'scale': {
          if (!/^-?\d+([.-]\d+)?$/.test(value)) throw new Error('不是數字');
          return maps ? back(maps.scale(value, rule.group)) : raw;
        }
        case 'diff': {
          if (!/^-?\d+([.-]\d+)?$/.test(value)) throw new Error('不是數字');
          if (!maps) return raw;
          // 差值欄：原本等於兩欄相減時，用轉換後的兩欄重算，否則照倍率縮放
          const a = row(rule.minuend), b = row(rule.subtrahend);
          if (a !== '' && b !== '' && Math.abs(readNumber(a).n - readNumber(b).n - readNumber(value).n) < 1e-9) {
            return writeNumber(readNumber(maps.scale(a, rule.group)).n - readNumber(maps.scale(b, rule.group)).n, readNumber(value));
          }
          return maps.scale(value, rule.group);
        }
        case 'keep': {
          if (!rule.allow.test(value)) throw new Error('原樣保留的位置出現不在允許寫法內的值');
          if (!isNum && !NUMBER.test(value)) exempt.add(value);
          return raw;
        }
        case 'produce': {
          // 產品編號是「日期_機台_模具_卷號」：各段照自己的規則轉，再組回去，轉換後仍與各欄對得上
          const parts = value.split('_');
          if (parts.length !== 4 || !NUMBER.test(parts[3])) throw new Error('產品編號不是「日期_機台_模具_卷號」');
          const done = [apply({ type: 'date' }, parts[0], where), apply(code('machine'), parts[1], where), apply(code('mold'), parts[2], where), parts[3]];
          return maps ? done.join('_') : raw;
        }
        case 'produceOrLot':
          return apply(lotParts(value) ? { type: 'lot' } : { type: 'produce' }, value, where);
        case 'feature':
          if (featureNames.has(value)) { exempt.add(value); return raw; }
          return apply({ type: 'text', suggest: 'keep' }, value, where);
        case 'measurement': {
          // 案例裡的量測值：依它所屬特徵在寬表的規則處理
          const column = featureGroup.get(rule.feature);
          if (!column) throw new Error('量測值所屬的特徵對不到寬表的欄位，無法決定倍率');
          if (!NUMBER.test(value)) throw new Error('不是數字');
          if (column.type !== 'scale' && column.type !== 'diff') return raw;
          return maps ? back(maps.scale(value, column.group)) : raw;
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
    } catch (error) { fail(where, error.message); return raw; }
  };
  // 物件的鍵要全部認得；回傳依規則轉換後的新物件，鍵的順序不變
  const shape = (object, where, rules) => {
    if (!isObject(object)) { fail(where, '不是物件'); return object; }
    const out = {};
    for (const [key, value] of Object.entries(object)) {
      const rule = rules[key];
      if (!rule) { fail(where, `有一個沒列在規則裡的鍵（第 ${Object.keys(object).indexOf(key) + 1} 個）`); out[key] = value; continue; }
      out[key] = typeof rule === 'function' ? rule(value, `${where}.${key}`) : apply(rule, value, `${where}.${key}`);
    }
    return out;
  };
  const list = (rule, min = 0) => (value, where) => {
    if (!Array.isArray(value)) { fail(where, '不是清單'); return value; }
    return value.map((item, i) => (typeof rule === 'function' ? rule(item, `${where}[${i + 1}]`) : apply(rule, item, `${where}[${i + 1}]`)));
  };
  const plain = (value, where) => {
    if (!(value instanceof Num) && typeof value !== 'boolean' && value !== null) fail(where, '預期是數字、布林或空值');
    return value;
  };
  const word = { type: 'keep', allow: WORD };
  const emptyList = (value, where) => { if (!Array.isArray(value) || value.length) fail(where, '預期是空的清單'); return value; };

  const walk = () => {
    const out = {};
    // 兩張寬表
    for (const [key, file] of [['current', current], ['baseline', baseline]]) {
      const rows = file.rows.map((row, r) => row.map((value, c) => {
        const cell = value.trim();
        return apply(file.columns.get(file.header[c]), cell, `${file.label}第 ${r + 2} 列「${file.header[c]}」`, name => row[file.header.indexOf(name)].trim());
      }));
      out[key] = { rows: rows.length, data: (file.bom ? '\uFEFF' : '') + [file.header, ...rows].map(r => r.map(csvCell).join(',')).join(file.eol) + file.eol };
    }
    // SOP：逐行處理，逗號數、引號與行數不變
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
        return line;
      }
      if (cells.length !== SOP_HEADER.length) { fail(where, `不是 ${SOP_HEADER.length} 欄`); return line; }
      const feature = cells[2].value.trim();
      const rules = [{ type: 'keep', allow: KNOWLEDGE_ID }, { type: 'keep', allow: STATION_ID }, { type: 'feature' },
        ...SOP_HEADER.slice(3).map(() => ({ type: 'text', suggest: 'keep', sopFeature: feature }))];
      const done = cells.map((c, i) => {
        // 知識編號與站代號照寫法檢查（不計前後空白），其餘欄位保留前後空白
        const value = i < 2 ? c.value.trim() : c.value;
        const next = apply(rules[i], value, `${where}「${SOP_HEADER[i]}」`);
        const text = i < 2 ? c.value.replace(value, () => next) : next;
        if (!c.quoted && /[",\r\n]/.test(text)) { fail(`${where}「${SOP_HEADER[i]}」`, '轉換後的文字含逗號或引號，但這一格原本沒有引號'); return c.value; }
        return c.quoted ? `"${text.replaceAll('"', '""')}"` : text;
      }).join(',');
      if (commas(done) !== commas(line)) fail(where, '轉換後這一行的逗號數與原本不同（替換文字多了或少了逗號）');
      return done;
    });
    out.sop = { rows: outLines.filter(l => l.trim() !== '').length, data: (sop.bom ? '\uFEFF' : '') + outLines.join(sop.eol) };
    // 不良代碼表
    const ngText = suggest => ({ type: 'text', suggest });
    const ngData = !Array.isArray(ngCode.data) ? (fail('不良代碼表', '不是清單'), ngCode.data) : ngCode.data.map((item, i) => shape(item, `不良代碼表第 ${i + 1} 項`, {
      category: code('ng'),
      details: list((detail, where) => shape(detail, where, { machine: ngText('keep'), process: ngText('blank'), phenomenon: ngText('blank'), cause: ngText('keep'), action: ngText('keep') })),
    }));
    out.ngCode = { rows: Array.isArray(ngData) ? ngData.length : 0, data: writeJson(ngData, 2) + '\n' };
    // 製程拓樸：特徵的 id 與 name 原樣保留
    const keepName = (value, where) => { if (typeof value !== 'string') fail(where, '不是文字'); else exempt.add(value); return value; };
    const topologyData = shape(topology.data, '製程拓樸', {
      process: (value, where) => shape(value, where, { stations: list((station, w) => shape(station, w, { id: { type: 'keep', allow: STATION_ID }, order: plain, name: { type: 'text', suggest: 'keep' } })) }),
      roles: (value, where) => (isObject(value) ? Object.fromEntries(Object.entries(value).map(([role, body], i) => {
        if (!WORD.test(role)) fail(`${where}第 ${i + 1} 個角色`, '角色名稱不是英文單字');
        return [role, shape(body, `${where}第 ${i + 1} 個角色`, { direction: word, level: plain })];
      })) : (fail(where, '不是物件'), value)),
      topology: (value, where) => (isObject(value) ? Object.fromEntries(Object.entries(value).map(([station, part], i) => {
        if (!STATION_ID.test(station)) fail(`${where}第 ${i + 1} 段`, '站代號的寫法不符');
        return [station, shape(part, `${where}第 ${i + 1} 段`, { feature: list((f, w) => shape(f, w, { id: keepName, name: keepName, role: word, level: plain })) })];
      })) : (fail(where, '不是物件'), value)),
    });
    out.topology = { rows: topologyFeatures.length, data: writeJson(topologyData, 2) + '\n' };
    // 案例：結構化欄位照對照表換；程式沒有讀的自由文字清空；會被讀到的文字與內嵌的 SOP、代碼表文字走審閱規則
    const BLANK = { type: 'blank' };
    const caseRules = {
      schema_version: { type: 'keep', allow: /^\d+(\.\d+)*$/ },
      event_id: { type: 'keep', allow: /^[0-9a-fA-F-]{8,40}$/ },
      generated_at: { type: 'date' },
      mode: word,
      summary: (value, where) => shape(value, where, {
        categorical: (v, w) => shape(v, w, CASE_CATEGORICAL),
        anomaly_count: plain,
        anomaly_features: list({ type: 'keep', allow: { test: v => featureNames.has(v) } }),
        anomaly_measurements: (v, w) => (isObject(v) ? Object.fromEntries(Object.entries(v).map(([feature, body], i) => {
          if (!featureNames.has(feature)) fail(`${w}第 ${i + 1} 個特徵`, '不是已知的特徵名稱');
          return [feature, shape(body, `${w}第 ${i + 1} 個特徵`, { T2_score: plain, SPE_score: plain, csv_measurement: { type: 'measurement', feature } })];
        })) : (fail(w, '不是物件'), v)),
        sop_keys: list({ type: 'keep', allow: KNOWLEDGE_ID }),
        sop_details: (v, w) => (isObject(v) ? Object.fromEntries(Object.entries(v).map(([key, body], i) => {
          if (!KNOWLEDGE_ID.test(key)) fail(`${w}第 ${i + 1} 筆`, '知識編號的寫法不符');
          const text = { type: 'text', suggest: 'keep', sopFeature: isObject(body) && typeof body.feature === 'string' ? body.feature : undefined };
          return [key, shape(body, `${w}第 ${i + 1} 筆`, { feature: { type: 'feature' }, issue: text, suggestion: text, sop_source: text })];
        })) : (fail(w, '不是物件'), v)),
      }),
      diagnosis_results: (value, where) => shape(value, where, {
        suggested_ng_code: code('ng'), confidence_score: plain,
        score_breakdown: (v, w) => shape(v, w, { anomaly: plain, metrics: plain, env: plain }),
        suggested_actions: list({ type: 'text', suggest: 'keep' }),
        root_cause: (v, w) => shape(v, w, { machine: { type: 'text', suggest: 'keep' }, cause: { type: 'text', suggest: 'keep' } }),
      }),
      llm_analysis: (value, where) => shape(value, where, { evidence_for: list(BLANK), evidence_against: list(BLANK), uncertainty: BLANK, similar_cases: emptyList, case_agreement: plain }),
      conclusion: (value, where) => shape(value, where, { final_ng: code('ng'), source: BLANK, confidence: word, action: BLANK, needs_human: plain }),
      error_analysis: (value, where) => shape(value, where, {
        was_correct: plain, error_reasons: list({ type: 'text', suggest: 'keep' }),
        delta: (v, w) => shape(v, w, {
          distance_to_final_ng: plain, distance_to_confirmed_ng: plain, closer_to: code('ng'), distance_difference: plain, stability: word, interpretation: BLANK,
          consistency_warning: (x, y) => shape(x, y, { level: word, message: BLANK }),
        }),
      }),
      feedback: (value, where) => shape(value, where, { confirmed_ng: code('ng'), actual_cause: { type: 'text', suggest: 'keep' }, confirmed_by: PERSON, confirmed_at: { type: 'date' }, was_correct: plain, label_source: BLANK }),
    };
    for (const [label, key, file] of caseFiles) {
      const records = file.records.map((record, i) => shape(record, `${label}第 ${i + 1} 筆`, caseRules));
      out[key] = { rows: records.length, data: records.map(r => writeJson(r)).join(file.eol) + (records.length ? file.eol : '') };
    }
    // 設定檔：路徑改成這次輸出的固定位置，LLM 位址與集合名稱不帶出去
    const fixed = text => () => text;
    const names = (value, where) => { if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) fail(where, '不是欄位名稱的清單'); else value.forEach(v => exempt.add(v)); return value; };
    const column = (value, where) => { if (typeof value !== 'string') fail(where, '不是文字'); else exempt.add(value); return value; };
    const partRules = { numerical: names, categorical: (v, w) => (isObject(v) ? Object.fromEntries(Object.entries(v).map(([k, items], i) => { if (!WORD.test(k)) fail(`${w}第 ${i + 1} 類`, '類別名稱不是英文單字'); return [k, names(items, `${w}第 ${i + 1} 類`)]; })) : (fail(w, '不是物件'), v)), target: column, id: column };
    const configData = shape(config, '設定檔', {
      data_source: (value, where) => shape(value, where, {
        current_data: (v, w) => shape(v, w, { descriptive: fixed(OUT.current) }),
        baseline_data: (v, w) => shape(v, w, { descriptive: fixed(OUT.baseline), diagnostic: fixed(OUT.diagnostic), prescriptive: fixed(OUT.prescriptive), topology: fixed(OUT.topology), rag_knowledge: fixed(OUT.sop), prompts: fixed(OUT.prompts), ng_code: fixed(OUT.ngCode) }),
        case_data: (v, w) => shape(v, w, { llm_records: fixed(OUT.records), llm_error_records: fixed(OUT.errorRecords) }),
        llm_setting: (v, w) => shape(v, w, { api_endpoint: fixed(OUT.endpoint) }),
        rag_setting: (v, w) => shape(v, w, { builder_type: { type: 'keep', allow: MODEL_NAME }, db_path: fixed(OUT.vectorDb), collection_name: fixed(OUT.collection) }),
      }),
      method: word, mode: word, serializer: word, observer: word,
      feature: (value, where) => (isObject(value) ? Object.fromEntries(Object.entries(value).map(([station, part], i) => {
        if (!STATION_ID.test(station)) fail(`${where}第 ${i + 1} 段`, '站代號的寫法不符');
        return [station, shape(part, `${where}第 ${i + 1} 段`, partRules)];
      })) : (fail(where, '不是物件'), value)),
      datetime: list((item, w) => (isObject(item) ? Object.fromEntries(Object.entries(item).map(([k, v], i) => {
        // 欄位名稱、日期格式，或「要取出哪些部分」的英文單字清單；主流程沒有讀這一段
        const plainText = x => typeof x === 'string' && /^[\x20-\x7E]*$/.test(x);
        if (!WORD.test(k) || !(plainText(v) || (Array.isArray(v) && v.every(x => typeof x === 'string' && WORD.test(x))))) fail(`${w}第 ${i + 1} 個鍵`, '預期是欄位名稱、日期格式或英文單字的清單');
        else for (const x of [v].flat()) exempt.add(x);
        return [k, v];
      })) : (typeof item === 'string' ? column(item, w) : (fail(w, '預期是文字或物件'), item)))),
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

  // ---------- 對照表（只在記憶體） ----------
  const { factors, factorOf } = makeFactors(Boolean(options.keepValues));
  const lookups = {
    lot: numbered(lotBases, i => String(9900000 + i)),
    codes: new Map([...codes].map(([kind, values]) => [kind, numbered(values, i => PREFIX[kind] + pad(i))])),
    person: numbered(people, i => 'person' + pad(i)),
    shiftDays: Math.round((Date.UTC(2099, 0, 5) - Math.min(...usual)) / DAY),
    scale: (value, group) => { const parsed = readNumber(value); return writeNumber(parsed.n * factorOf(group), parsed); },
  };

  // ---------- 文字：先標出對照表裡的值（自動置換），其餘的數字各要一條規則 ----------
  const bounded = text => `(?<![A-Za-z0-9])${text}(?![A-Za-z0-9])`;
  const loose = norm => [...norm].map(escapeRe).join('\\s*');
  const finders = [
    ...[...lookups.lot].map(([base, to]) => ({ re: new RegExp(`(?<!\\d)${base}(?!\\d)`, 'g'), to })),
    ...[...lookups.codes].flatMap(([, map]) => [...map].map(([norm, to]) => ({ re: new RegExp(norm.length >= 4 ? loose(norm) : bounded(loose(norm)), 'gi'), to }))),
    ...[...lookups.person].map(([name, to]) => ({ re: new RegExp(`(?<![A-Za-z])${escapeRe(name)}(?![A-Za-z])`, 'gi'), to })),
  ];
  const analyse = text => {
    const hits = [];
    for (const { re, to } of finders) for (const m of text.matchAll(re)) if (m[0] !== '') hits.push({ start: m.index, end: m.index + m[0].length, to });
    hits.sort((a, b) => a.start - b.start || b.end - a.end);
    const spans = [];
    for (const hit of hits) if (!spans.length || hit.start >= spans.at(-1).end) spans.push(hit);
    const numbers = [];
    for (const m of text.matchAll(/\d+(?:\.\d+)?/g)) {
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
      mixed: [...text.matchAll(MIXED)].filter(m => !spans.some(sp => m.index < sp.end && m.index + m[0].length > sp.start)).length, suggest: entry.suggest, check: check(text) });
    const column = entry.sopFeature ? featureGroup.get(entry.sopFeature) : null;
    numbers.forEach((n, k) => {
      const id = `${entry.id}#${k + 1}`;
      const unit = UNIT.test(text.slice(n.end));
      items.push({ id, type: '數字', parent: entry.id, where: entry.where, fields: '', count: entry.count, text: `${text.slice(Math.max(0, n.start - 20), n.start)}【${n.token}】${text.slice(n.end, n.end + 20)}`, token: n.token, auto: '', mixed: '',
        suggest: unit && column?.group ? `scale:${column.group}` : 'keep', check: check(`${text}#${k + 1}#${n.token}`) });
    });
  }

  if (options.report) {
    mkdirSync(targetDir, { recursive: true });
    const lines = [REVIEW_HEADER, ...items.map(i => [i.id, i.type, i.parent, i.where, i.fields, String(i.count), i.text, i.token, String(i.auto), String(i.mixed), i.suggest, '', '', i.check])];
    writeFileSync(path.join(targetDir, REVIEW_FILE), '\uFEFF' + lines.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
    writeFileSync(path.join(targetDir, GROUPS_FILE), '\uFEFF數字的「決定」欄可以填 keep（不縮放）或 scale:<群組>。群組與它涵蓋的欄位：\r\n\r\n'
      + GROUPS.map(g => `${g}\r\n    ${groupColumns(g).join('、')}`).join('\r\n') + '\r\n');
    return { mode: 'report', folder: targetDir, counts: { texts: texts.size, numbers: items.filter(i => i.type === '數字').length, rows: items.length, datesACenturyOff: centuryOff,
      // 每一類來源各有幾段不同的文字（同一段文字出現在兩類就各算一次）
      byFile: Object.fromEntries(['SOP 知識', '不良代碼表', '製程拓樸', '歷史案例', '錯誤案例'].map(label => [label, [...texts.values()].filter(e => [...e.fields].some(f => f.startsWith(label))).length])) } };
  }

  // ---------- 規則檔：每段文字、每個留下來的數字都要有決定 ----------
  let ruleRows;
  try { ruleRows = parseCsv(decode('規則檔', read('規則檔', path.resolve(options.rules))).replace(/^\uFEFF/, '')); } catch (error) {
    throw error instanceof Stop ? new Stop(`${error.message}（用 Excel 存檔時請選「CSV UTF-8」）`) : new Stop(`規則檔：${error.message}`);
  }
  const head = ruleRows[0] ?? [];
  const need = ['編號', '決定', '替換文字', '檢查碼'];
  if (need.some(n => !head.includes(n))) throw new Stop(`規則檔缺少欄位：${need.filter(n => !head.includes(n)).join('、')}`);
  const rules = new Map();
  for (const row of ruleRows.slice(1)) {
    const get = name => (row[head.indexOf(name)] ?? '').trim();
    if (get('編號') === '') continue;
    if (rules.has(get('編號'))) fail(`規則檔的 ${get('編號')}`, '出現兩次');
    rules.set(get('編號'), { decision: get('決定'), replacement: row[head.indexOf('替換文字')] ?? '', check: get('檢查碼') });
  }
  const ruleFor = item => {
    const rule = rules.get(item.id);
    if (!rule) { fail(`規則檔的 ${item.id}`, '沒有這一列；請重新產生審閱檔'); return null; }
    if (rule.check !== item.check) { fail(`規則檔的 ${item.id}`, '檢查碼與來源不符（來源或對照表的範圍變了）；請重新產生審閱檔'); return null; }
    if (rule.decision === '') { fail(`規則檔的 ${item.id}`, '「決定」是空的'); return null; }
    return rule;
  };
  const counts = { textsKept: 0, textsBlanked: 0, textsReplaced: 0, numbersKept: 0, numbersScaled: 0, autoReplaced: 0 };
  textOut = new Map();
  for (const [text, entry] of texts) {
    const rule = ruleFor(items.find(i => i.id === entry.id));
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
      const numberRule = ruleFor(items.find(i => i.id === `${entry.id}#${k + 1}`));
      if (!numberRule) return;
      const m = /^scale:(.+)$/.exec(numberRule.decision);
      if (numberRule.decision === 'keep') { counts.numbersKept++; return; }
      if (!m || !GROUPS.includes(m[1])) { fail(`規則檔的 ${entry.id}#${k + 1}`, `數字的「決定」只能是 keep 或 scale:<群組>，群組見 ${GROUPS_FILE}`); return; }
      edits.push({ start: n.start, end: n.end, to: lookups.scale(n.token, m[1]) });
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
  const out = walk();
  stopIfProblems('轉換時有些值無法處理，沒有寫出任何檔案');
  const files = [['config', OUT.config], ['current', OUT.current], ['baseline', OUT.baseline], ['sop', OUT.sop], ['ngCode', OUT.ngCode], ['topology', OUT.topology], ['records', OUT.records], ['errorRecords', OUT.errorRecords]]
    .map(([key, name]) => ({ key, path: name, rows: out[key].rows, data: out[key].data }));

  // ---------- 外洩檢查：重新讀轉好的內容，逐格、逐鍵、逐段文字比對；沒過就不寫任何檔案 ----------
  const units = []; // { file, value, name }；name：這個值是鍵或檔名，不是內容
  for (const header of [current.header, baseline.header, SOP_HEADER]) for (const name of header) exempt.add(name);
  for (const f of files) {
    const add = (value, name = false) => { if (typeof value === 'string' && value !== '') units.push({ file: f.path, value, name }); };
    add(f.path, true);
    if (f.path.endsWith('.csv') && f.key !== 'sop') for (const row of parseCsv(f.data.replace(/^\uFEFF/, ''))) row.forEach(add);
    else if (f.key === 'sop') for (const line of f.data.replace(/^\uFEFF/, '').split(/\r?\n/)) { if (line.trim() !== '') splitLine(line).forEach(c => add(c.value)); }
    else {
      const visit = node => {
        if (typeof node === 'string') add(node);
        else if (Array.isArray(node)) node.forEach(visit);
        else if (isObject(node)) for (const [k, v] of Object.entries(node)) { add(k, true); visit(v); }
      };
      for (const line of f.path.endsWith('.jsonl') ? f.data.split(/\r?\n/).filter(l => l.trim() !== '') : [f.data]) visit(parseJson(line));
    }
  }
  const endpoint = at(config, 'data_source', 'llm_setting', 'api_endpoint');
  const host = typeof endpoint === 'string' ? (/^[a-z]+:\/\/([^/]+)/i.exec(endpoint)?.[1] ?? endpoint) : '';
  const vocabulary = normCode(Object.values(OUT).join('\n'));
  const sourcePaths = ['current_data.descriptive', 'baseline_data.descriptive', 'baseline_data.diagnostic', 'baseline_data.prescriptive', 'baseline_data.topology', 'baseline_data.rag_knowledge', 'baseline_data.prompts', 'baseline_data.ng_code', 'case_data.llm_records', 'case_data.llm_error_records', 'rag_setting.db_path', 'rag_setting.collection_name']
    .map(key => at(config, 'data_source', ...key.split('.'))).filter(v => typeof v === 'string' && v !== '');
  // 原本的資料夾與檔案名稱可能帶識別字。整條路徑哪裡都不能出現；路徑的各段只比內容，不比鍵、表頭與結構用字
  // （「cases」這種檔名會與鍵名相同），這次輸出自己也用的通用字（data、raw、config 這類）不算。
  const stems = sourcePaths.flatMap(v => v.split(/[\\/]/).map(part => part.replace(/\.[A-Za-z0-9]+$/, '')))
    .filter(part => part.length >= 4 && !vocabulary.includes(normCode(part)));
  const long = [
    ...[...lotBases].map(v => ({ label: '批號', norm: v })),
    ...[...codes].flatMap(([kind, set]) => [...set].filter(v => v.length >= 4).map(v => ({ label: `代碼(${kind})`, norm: v }))),
    ...(host ? [{ label: 'LLM 的連線位址', norm: normCode(host) }] : []),
    ...[...new Set(sourcePaths)].filter(v => v.length >= 4 && !vocabulary.includes(normCode(v))).map(v => ({ label: '原本的路徑', norm: normCode(v) })),
  ];
  const parts = [...new Set(stems)].map(v => normCode(v));
  const short = [...codes].flatMap(([kind, set]) => [...set].filter(v => v.length < 4).map(v => ({ label: `短代碼(${kind})`, re: new RegExp(bounded(loose(v)), 'i') })));
  const names = [...people].map(v => ({ label: '人名', re: new RegExp(`(?<![A-Za-z])${escapeRe(v)}(?![A-Za-z])`, 'i') }));
  const leaks = new Set();
  for (const { file, value, name } of units) {
    const norm = normCode(value);
    for (const { label, norm: original } of long) if (norm.includes(original)) leaks.add(`${file}：${label}`);
    if (!name && !exempt.has(value) && parts.some(part => norm.includes(part))) leaks.add(`${file}：原本的資料夾或檔案名稱`);
    for (const { label, re } of names) if (re.test(value)) leaks.add(`${file}：${label}`);
    // 短代碼與量測值、判定值、結構用字分不出來：數字與依寫法保留的結構用字不比（README 的限制一節）
    if (!NUMBER.test(value) && !exempt.has(value)) for (const { label, re } of short) if (re.test(value)) leaks.add(`${file}：${label}`);
  }
  if (leaks.size) throw new Stop(`外洩檢查沒過，沒有寫出任何檔案（${leaks.size} 類）`, [...leaks].slice(0, 30));

  // ---------- 寫出 ----------
  for (const f of files) {
    mkdirSync(path.dirname(path.join(targetDir, f.path)), { recursive: true });
    writeFileSync(path.join(targetDir, f.path), f.data);
  }
  const summary = {
    method: 'tools/ut-deidentify/README.md',
    measurementsScaled: !options.keepValues,
    replaced: {
      lotNumbers: lookups.lot.size, dates: dates.length, datesACenturyOff: centuryOff, persons: lookups.person.size,
      codes: Object.fromEntries([...lookups.codes].map(([k, v]) => [k, v.size])),
      measurementGroups: factors.size, ...counts,
    },
    files: files.map(f => ({ path: f.path, rows: f.rows, sha256: sha(f.data) })),
    notWritten: [
      { path: OUT.prescriptive, status: '待重新產生', how: '用轉好的本次資料，以原專案的建庫函式重新產生（README「重新產生的檔案」）' },
      { path: OUT.vectorDb, status: '待重新產生', how: '用轉好的 SOP 知識在新的空資料夾重建；不可沿用舊的資料夾' },
      { path: OUT.diagnostic, status: '不需要', how: '原專案的程式沒有讀這個檔；基準統計每次執行由基準資料現算' },
      { path: OUT.prompts, status: '不需要', how: '原專案的程式沒有讀這個檔' },
    ],
  };
  writeFileSync(path.join(targetDir, 'manifest.json'), JSON.stringify(summary, null, 2) + '\n');
  return { mode: 'convert', folder: targetDir, files: files.length, replaced: summary.replaced };
}
