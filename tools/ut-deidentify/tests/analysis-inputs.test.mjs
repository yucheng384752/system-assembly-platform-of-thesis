// node --test tools/ut-deidentify/tests/analysis-inputs.test.mjs
// Every input here is made up on the spot (lots 55010xx, people alfa and bravo, codes ZZ11, Q7, Z91...). No real data.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BASELINE_COLUMNS, CURRENT_COLUMNS, GROUPS_FILE, OUT, REVIEW_FILE, brokenEqualities, lostMatches } from '../analysis-inputs.mjs';
import { least, parseCsv } from '../lib.mjs';

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'deidentify-analysis-inputs.mjs');
const made = [];
after(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });
const temp = () => { const dir = mkdtempSync(path.join(os.tmpdir(), 'deid-inputs-')); made.push(dir); return dir; };

// What must never be in an output: the made-up identifiers, the address of the model, the names of the folders and files.
const SECRETS = ['5501001', '5501002', '5501003', 'alfa', 'bravo', 'carol', 'ZZ11', '0.99zz', 'XY1234', '777-1', '777-2', 'QQ-A', 'QQ-B2', 'NO QQ',
  '10.9.8.7', 'ACME', 'line7', 'acme_sop', 'customer-kb'];
const SHORT_CODES = ['Q7', 'Z91', 'Z92']; // too short for a substring search: whole cells and whole words only

const csv = (rows, eol) => rows.map(r => r.map(c => (/[",\r\n]/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join(',')).join(eol) + eol;

/** One row of a wide table. variant 'baseline' writes whole numbers as 1.0, as the real baseline does. */
function wideRow(columns, r, variant) {
  const lot = `550100${1 + (r % 3)}_0${1 + (r % 2)}`;
  const winder = String(7 + r);
  const d = r % 6; // the day of the dates, so that a table may have any number of rows
  const machine = r % 2 ? 'Z92' : 'Z91', mold = r % 2 ? '777-2' : '777-1', dateY = `2031031${d}`, lot3 = String(100 + r);
  const float = variant === 'baseline';
  const out = {};
  for (const [name, rule] of columns) {
    let v;
    if (name === 'LOT NO.' || name === 'Semi-finished No.') v = lot;
    else if (rule.type === 'lot') v = `${lot}_${winder}`;
    else if (name === 'Production Date') v = '';
    else if (name === 'Production Date_x') v = `31030${1 + d}` + (float ? '.0' : '');
    else if (name === 'Production Date_y') v = dateY + (float ? '.0' : '');
    else if (name === 'Slitting date') v = `203103${String(5 + d).padStart(2, '0')}_09_3${d}`;
    else if (rule.type === 'code') v = { spec: name === 'P1.Specification' ? '0.99zz' : 'ZZ11', material: 'Q7', tape: 'XY1234', machine, mold, ng: name === 'P2.NG_code' ? 'NO QQ' : r % 2 ? 'QQ-B2' : 'QQ-A' }[rule.kind];
    else if (rule.type === 'person') v = name === 'operator' ? 'carol' : /control/.test(name) ? 'bravo' : 'alfa';
    else if (rule.type === 'produce') v = `${dateY}_${machine}_${mold}_${lot3}`;
    else if (name === 'Winder number') v = winder;
    else if (name === 'lot') v = lot3 + (float ? '.0' : '');
    else if (name === 'Semi-finished impedance') v = '10000000000';
    else if (rule.type === 'keep') v = (name === 'Finish' ? '0' : String(r % 2)) + (float ? '.0' : '');
    else if (/Temp_C(9|1[0-6])$/.test(name) || /Pressure|Output|Pad/.test(name)) v = ''; // columns that are empty in every row
    else if (name.startsWith('Thicknessss High')) v = String(300 + 7 * r);
    else if (name.startsWith('Thicknessss Low')) v = String(280 + 3 * r);
    else if (rule.type === 'diff') v = r === 3 ? '99' : String(20 + 4 * r); // row 3: not the difference of the two columns
    else if (/Temp_C/.test(name)) v = String(2000 + 10 * r);
    else if (name === 'Weight(Kg)') v = r === 2 ? '' : float ? `15${r}.5` : `15${r}`;
    else if (name === 'Board Width(mm)') v = `8.${100 + r}`;
    else if (name === 'Slitting speed') v = String(8000 + r);
    else if (name === 'Line Speed(M/min)') v = r % 2 ? '12.5' : '12';
    else v = float ? `10${r}.25` : `10${r}`;
    out[name] = v;
  }
  return out;
}
const wide = (columns, count, variant) => {
  const header = [...columns.keys()];
  const rows = Array.from({ length: count }, (_, r) => wideRow(columns, r, variant));
  return { header, rows, text: csv([header, ...rows.map(row => header.map(h => row[h]))], '\r\n') };
};

const SOP_LINES = [
  'Knowledge_ID,Station_ID,Feature_Target,Issue_Category,Root_Cause_Description,Recommended_Action,Source_Ref',
  'K-P1-001,P1,Actual Temp_C3,Process,溫度超過 250.5℃ 會焦化，機台 Z91 要停機,第 2 步降溫,P1作業標準',
  'K-P2-001,P2,Slitting speed,Process,"速度過快, 超過 80 M/min",由 alfa 確認批號 5501001 並調整,P2作業標準',
  'K-P3-001,P3,Not A Feature 7,Equipment,模具 777-1 磨損,更換模具,P3作業標準',
];

function caseRecord(row, index) {
  return {
    schema_version: '2.0', event_id: `0000aaaa-1111-2222-3333-44445555666${index}`, generated_at: '2031-03-20T10:00:00.123456+00:00', mode: 'complain',
    summary: {
      categorical: { 'Produce_No._or_Semi_produce_No.': row['Produce_No.'], 'P1.Machine_No.': row['P1.Machine_No.'], Material: row['P1.Material'], 'Slitting machine': row['Slitting machine'],
        'Winder number': Number(row['Winder number']), 'Quality inspection': row['Quality inspection'], 'Quality control': row['Quality control'], 'P3.Machine_No.': row['P3.Machine_No.'] },
      anomaly_count: 2, anomaly_features: ['actual_temp_c3', 'Burr'],
      anomaly_measurements: { actual_temp_c3: { T2_score: 3, SPE_score: 1.5, csv_measurement: 2000 }, Burr: { T2_score: 1, SPE_score: null, csv_measurement: 1 } },
      sop_keys: ['K-P1-001'],
      sop_details: { 'K-P1-001': { feature: 'Actual Temp_C3', issue: '溫度超過 250.5℃ 會焦化，機台 Z91 要停機', suggestion: '第 2 步降溫', sop_source: 'P1作業標準' } },
    },
    diagnosis_results: { suggested_ng_code: 'QQ-A', confidence_score: 0.75, score_breakdown: { anomaly: 1.0, metrics: 0.5, env: 0.25 }, suggested_actions: ['降溫'], root_cause: { machine: '押出機', cause: 'QQ 溫度 250.5 過高' } },
    llm_analysis: { evidence_for: ['批號 5501001 的 Actual Temp_C3 是 2000', 'alfa 當班'], evidence_against: ['機台 Z91 正常'], uncertainty: '資料不足', similar_cases: [], case_agreement: null },
    conclusion: { final_ng: 'QQ-A', source: '系統判斷 QQ-A', confidence: 'medium', action: '請 alfa 複查', needs_human: true },
    error_analysis: { was_correct: index === 0, error_reasons: [], delta: { distance_to_final_ng: 0.1, distance_to_confirmed_ng: 0.2, closer_to: 'QQ-A', distance_difference: 0.1, stability: 'low',
      interpretation: '量測值偏向 QQ-A', consistency_warning: { level: 'info', message: '兩個代碼 QQ-A / QQ-B2 距離過小' } } },
    feedback: { confirmed_ng: index === 0 ? 'QQ-A' : 'QQ-B2', actual_cause: '溫度設定錯誤', confirmed_by: 'alfa', confirmed_at: '2031-03-21T08:30:00', was_correct: index === 0, label_source: '品管 alfa 確認' },
  };
}

/** A made-up copy of the original project's inputs. change(files) may edit the text of any file before it is written. */
function makeSource(change = () => {}, baselineRows = 6) {
  const root = temp();
  const current = wide(CURRENT_COLUMNS, 4, 'current'), baseline = wide(BASELINE_COLUMNS, baselineRows, 'baseline');
  const paths = {
    current: 'data/raw/ut/ACME-line7/cur_Z91_x.csv', baseline: 'data/raw/ut/ACME-line7/base.csv', diagnostic: 'data/raw/ut/ACME-line7/stats.json',
    prescriptive: 'outputs/known_base.json', topology: 'data/raw/topology/ACME_topology.json', sop: 'data/raw/knowledge/customer-kb.csv',
    prompts: 'data/raw/ut/ACME-line7/prompts.csv', ngCode: 'data/raw/ut/ACME-line7/codes.json', records: 'data/raw/ut/ACME-line7/cases.jsonl', errors: 'data/raw/ut/ACME-line7/errs.jsonl',
  };
  const topologyFeature = (id, name, role) => ({ id, name, role, level: role === 'parameter' ? 1 : 2 });
  const files = {
    [paths.current]: '\uFEFF' + current.text,
    [paths.baseline]: baseline.text,
    [paths.sop]: SOP_LINES.join('\r\n'), // no newline after the last line, as the real file
    [paths.ngCode]: JSON.stringify([
      { category: 'QQ-A', details: [{ machine: '押出機', process: 'P1', phenomenon: '表面刮傷', cause: 'QQ 溫度 250.5 過高', action: '降溫' }] },
      { category: 'QQ-B2', details: [{ machine: '分條機', process: 'P2', phenomenon: '毛邊', cause: '刀具磨損', action: '換刀' }, { machine: '分條機', process: 'P2', phenomenon: '毛邊', cause: '速度過快', action: '降速' }] },
    ], null, 1),
    [paths.topology]: JSON.stringify({
      process: { stations: [{ id: 'P1', order: 1, name: 'Extrusion' }, { id: 'P2', order: 2, name: 'Slitting' }, { id: 'P3', order: 3, name: 'Punching' }] },
      roles: { parameter: { direction: 'cause', level: 1 }, outcome: { direction: 'effect', level: 2 } },
      topology: { P1: { feature: [topologyFeature('actual_temp_c3', 'Actual Temp_C3', 'parameter')] }, P2: { feature: [topologyFeature('slitting_speed', 'Slitting speed', 'parameter')] },
        P3: { feature: [topologyFeature('Burr', 'Burr', 'outcome'), topologyFeature('not_in_table', 'Something Else', 'outcome')] } },
    }),
    [paths.records]: [0, 1].map(i => JSON.stringify(caseRecord(current.rows[i], i)).replace('"anomaly":1,', '"anomaly":1.0,')).join('\r\n') + '\r\n',
    [paths.errors]: JSON.stringify(caseRecord(current.rows[1], 1)) + '\r\n',
    'data/raw/config/ut_config_v7.json': JSON.stringify({
      data_source: {
        current_data: { descriptive: paths.current },
        baseline_data: { descriptive: paths.baseline, diagnostic: paths.diagnostic, prescriptive: paths.prescriptive, topology: paths.topology, rag_knowledge: paths.sop, prompts: paths.prompts, ng_code: paths.ngCode },
        case_data: { llm_records: paths.records, llm_error_records: paths.errors },
        llm_setting: { api_endpoint: 'http://10.9.8.7:8000/diagnose' },
        rag_setting: { builder_type: 'intfloat/some-model-e5', db_path: './db_ACME_v2', collection_name: 'acme_sop' },
      },
      method: 'IQR Thresholds', mode: 'complain', serializer: 'UT', observer: 'All',
      feature: { P1: { numerical: ['Actual Temp_C3'], categorical: { Man: [], Machine: ['P1.Machine_No.'] }, target: '', id: 'LOT NO.' },
        P3: { numerical: ['Burr'], categorical: { Man: ['operator'] }, target: 'Finish', id: 'Produce_No.' } },
      datetime: [{ name: 'Slitting date', format: '%Y%m%d_%H_%M' }],
    }, null, 2),
  };
  change(files, paths);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  return { root, current, baseline, paths };
}

const cli = (...args) => {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { code: result.status, out: result.stdout, err: result.stderr };
};
const readReview = dir => {
  const [header, ...rows] = parseCsv(readFileSync(path.join(dir, REVIEW_FILE), 'utf8').replace(/^\uFEFF/, ''));
  return rows.map(row => Object.fromEntries(header.map((h, i) => [h, row[i]])));
};
/** Runs the report, fills in the decisions (decide(item) returns [decision, replacement]) and writes the rules beside it. */
function review(root, decide = item => [item['建議'], '']) {
  const dir = temp();
  const report = cli(root, '--report', dir);
  assert.equal(report.code, 0, report.err);
  const items = readReview(dir);
  const header = Object.keys(items[0]);
  const rows = items.map(item => { const [decision, replacement = ''] = decide(item) ?? []; return { ...item, 決定: decision ?? '', 替換文字: replacement }; });
  const file = path.join(dir, 'rules.csv');
  writeFileSync(file, '\uFEFF' + csv([header, ...rows.map(r => header.map(h => r[h]))], '\r\n'));
  return { dir, items, file, report };
}
// The decisions a careful reader of the made-up SOP would make: the two process values are scaled with their columns.
const careful = item => {
  if (item['類型'] === '數字' && item['原文'].includes('【250.5】℃')) return ['scale:p1-temp-c'];
  if (item['類型'] === '數字' && item['原文'].includes('【80】 M/min')) return ['scale:p2-speed'];
  return [item['建議']];
};
const convert = (root, rules, ...more) => { const out = path.join(temp(), 'out'); return { ...cli(root, '--rules', rules, '--out', out, ...more), out }; };
const filesUnder = dir => (existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => path.join(e.parentPath, e.name)) : []);
const table = file => { const [header, ...rows] = parseCsv(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); return { header, rows, get: (r, name) => rows[r][header.indexOf(name)] }; };
const decimals = v => (v.includes('.') ? v.length - v.indexOf('.') - 1 : 0);
const jsonl = file => readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
function converted(more = [], decide = careful, baselineRows = 6) {
  const source = makeSource(() => {}, baselineRows);
  const { file } = review(source.root, decide);
  const result = convert(source.root, file, ...more);
  assert.equal(result.code, 0, result.err);
  const at = name => path.join(result.out, name);
  return { source, out: result.out, at, current: table(at(OUT.current)), baseline: table(at(OUT.baseline)), records: jsonl(at(OUT.records)), errors: jsonl(at(OUT.errorRecords)),
    sop: readFileSync(at(OUT.sop), 'utf8'), ng: JSON.parse(readFileSync(at(OUT.ngCode), 'utf8')), config: JSON.parse(readFileSync(at(OUT.config), 'utf8')) };
}
const refusedWithoutOutput = (result, pattern) => {
  assert.equal(result.code, 1, result.out + result.err);
  assert.match(result.err, pattern);
  assert.deepEqual(filesUnder(result.out), [], 'a refused run must not leave any file');
  for (const secret of [...SECRETS, ...SHORT_CODES]) assert.ok(!result.err.includes(secret), `the message shows a value of the data: ${secret}`);
};

test('the report writes only the review files and lists every text once and every number in it', () => {
  const source = makeSource();
  const { dir, items, report } = review(source.root);
  assert.deepEqual(readdirSync(dir).sort(), [REVIEW_FILE, GROUPS_FILE, 'rules.csv'].sort());
  assert.ok(!report.out.includes('5501001') && !report.out.includes('alfa'), 'the report prints counts, not values');
  const texts = items.filter(i => i['類型'] === '文字'), numbers = items.filter(i => i['類型'] === '數字');
  // The issue of K-P1-001 is in the SOP, and again inside three cases: one text, counted four times.
  const issue = texts.filter(t => t['原文'] === '溫度超過 250.5℃ 會焦化，機台 Z91 要停機');
  assert.equal(issue.length, 1);
  assert.equal(issue[0]['出現次數'], '4');
  assert.equal(issue[0]['自動置換的對照表值'], '1', 'the machine code in it is found');
  assert.deepEqual(numbers.filter(n => n['所屬文字'] === issue[0]['編號']).map(n => [n['數字'], n['建議']]), [['250.5', 'scale:p1-temp-c']]);
  // A lot number or a person in a text is replaced from the tables, so its digits are not asked about as a number.
  const action = texts.find(t => t['原文'].includes('確認批號'));
  assert.equal(action['自動置換的對照表值'], '2');
  assert.deepEqual(numbers.filter(n => n['所屬文字'] === action['編號']), []);
  // Every decision is left for the reader; the unread texts of the code table are suggested to be emptied.
  assert.ok(items.every(i => i['決定'] === ''));
  assert.equal(texts.find(t => t['原文'] === '表面刮傷')['建議'], 'blank');
  assert.equal(texts.find(t => t['原文'] === '降溫')['建議'], 'keep');
  // A feature target that is not a feature name is a text to review, with its number; one that is a name is not listed.
  assert.ok(texts.some(t => t['原文'] === 'Not A Feature 7'));
  assert.ok(!texts.some(t => t['原文'] === 'Actual Temp_C3'));
  assert.ok(texts.some(t => t['原文'] === 'Extrusion'), 'the names of the stations are reviewed');
  assert.ok(texts.some(t => t['原文'] === '溫度設定錯誤'), 'the cause a person entered is reviewed');
  assert.ok(!texts.some(t => t['原文'].includes('當班')), 'texts the program never reads are emptied, not reviewed');
  // A model or part number the tables do not know cannot be replaced by the script: it is counted, for the reader to look at.
  assert.equal(issue[0]['疑似代碼或型號'], '0', 'the machine code is in the tables, so it is not counted again');
  assert.equal(texts.find(t => t['原文'] === 'P1作業標準')['疑似代碼或型號'], '1');
  assert.equal(issue[0]['出現的欄位'], 'SOP 知識「Root_Cause_Description」；歷史案例.summary.sop_details.issue；錯誤案例.summary.sop_details.issue');

  // One text has one decision. Where the program reads it in one place, emptying it is not suggested because of another place.
  const shared = makeSource(files => { for (const name of Object.keys(files)) files[name] = files[name].replaceAll('溫度設定錯誤', '表面刮傷'); });
  const both = review(shared.root).items.find(i => i['原文'] === '表面刮傷');
  assert.equal(both['建議'], 'keep');
  assert.equal(both['出現的欄位'], '不良代碼表.details.phenomenon；歷史案例.feedback.actual_cause；錯誤案例.feedback.actual_cause');
});

test('without rules, with a decision missing, or with rules of another source, nothing is written', () => {
  const source = makeSource();
  const out = path.join(temp(), 'out');
  const none = cli(source.root, '--out', out);
  assert.equal(none.code, 1);
  assert.match(none.err, /--rules/);
  assert.deepEqual(filesUnder(out), []);

  const blankOne = review(source.root, item => (item['數字'] === '80' ? [''] : careful(item)));
  refusedWithoutOutput(convert(source.root, blankOne.file), /規則檔不完整[\s\S]*「決定」是空的/);
  const dropped = review(source.root, careful);
  const gone = dropped.items.find(i => i['數字'] === '80')['編號'];
  writeFileSync(dropped.file, readFileSync(dropped.file, 'utf8').split('\r\n').filter(line => !line.startsWith(gone + ',')).join('\r\n'));
  refusedWithoutOutput(convert(source.root, dropped.file), new RegExp(`${gone}：沒有這一列`));
  refusedWithoutOutput(convert(source.root, review(source.root, item => (item['數字'] === '80' ? ['scale:no-such-group'] : careful(item))).file), /只能是 keep 或 scale:<群組>/);
  refusedWithoutOutput(convert(source.root, review(source.root, item => (item['類型'] === '文字' ? ['delete'] : careful(item))).file), /只能是 keep、blank 或 replace/);

  // Rules made from one source do not fit another: the text they decided about is not the text that is there now.
  const other = makeSource(files => { for (const name of Object.keys(files)) files[name] = files[name].replaceAll('會焦化', '會變色'); });
  refusedWithoutOutput(convert(other.root, review(source.root, careful).file), /檢查碼與來源不符/);
});

test('the two wide tables keep their headers, their blanks and the number of decimals of every cell', () => {
  const { source, current, baseline } = converted();
  for (const [got, was] of [[current, source.current], [baseline, source.baseline]]) {
    assert.deepEqual(got.header, was.header, 'headers are kept as they are, the misspelt and the garbled ones too');
    assert.equal(got.rows.length, was.rows.length);
    for (const [r, row] of got.rows.entries()) for (const [c, value] of row.entries()) {
      const before = was.rows[r][was.header[c]];
      assert.equal(value === '', before === '', `row ${r} ${was.header[c]}: a blank stays a blank and nothing else becomes one`);
      // The original program only checks a column for outliers when it reads as whole numbers or as decimals throughout.
      if (/^-?\d+(\.\d+)?$/.test(before)) assert.equal(decimals(value), decimals(before), `row ${r} ${was.header[c]}: ${before} keeps its decimals`);
    }
  }
  assert.ok(current.header.includes('Thicknessss High(\u5f2em)') && baseline.header.includes('Thicknessss High(μm)'));
  assert.ok(current.header.includes('Quality inspection') && baseline.header.includes('Qaulity inspection'));
});

test('a column written 150 in one table and 150.0 in the other is rounded alike, so equal values stay equal', () => {
  // The original program takes the bounds of a column from the baseline table and holds the current rows against them.
  // A set point that is the same in both tables must still be the same after scaling. Rounded each to its own writing
  // (150 to a whole number, 150.0 to one decimal), the two differ and every current row turns into an outlier.
  const values = ['150', '163', '171', '188'];
  for (let run = 0; run < 2; run += 1) {
    const source = makeSource((files, paths) => {
      files[paths.current] = editTable(files[paths.current], (rows, column) => { values.forEach((v, r) => { rows[r][column('Slitting speed')] = v; }); });
      files[paths.baseline] = editTable(files[paths.baseline], (rows, column) => {
        rows.forEach((row, r) => { row[column('Slitting speed')] = `${values[r % values.length]}.0`; });
        // A column that does hold decimals keeps them: only the zeros written after the point are not counted.
        rows.forEach((row, r) => { row[column('Actual Temp_C1')] = ['250.5', '263.3', '271.7', '288.0'][r % 4]; });
      });
    });
    const result = convert(source.root, review(source.root, careful).file);
    assert.equal(result.code, 0, result.err);
    const current = table(path.join(result.out, OUT.current)), baseline = table(path.join(result.out, OUT.baseline));
    for (const [r] of baseline.rows.entries()) {
      const cell = baseline.get(r, 'Slitting speed');
      assert.equal(decimals(cell), 1, 'the baseline cell is still written with one decimal');
      assert.equal(Number(cell), Number(current.get(r % values.length, 'Slitting speed')), `baseline row ${r} equals the current row with the same value`);
    }
    const ratio = Number(baseline.get(3, 'Actual Temp_C1')) / 288;
    for (const [r, before] of [[0, 250.5], [1, 263.3], [2, 271.7]]) {
      assert.ok(Math.abs(Number(baseline.get(r, 'Actual Temp_C1')) - before * ratio) < 0.2, `row ${r}: a column with decimals is not rounded to whole numbers`);
    }
  }
});

test('a measurement of a case that no cell of the tables holds keeps its own decimals, whatever the column holds', () => {
  // The column holds whole numbers only; the case holds 24.5, which is in neither table. The decimals to round to are those of the
  // case's own writing: taking the column's would turn 24.5 into 25 even when nothing is scaled.
  const source = makeSource((files, paths) => {
    files[paths.records] = editCases(files[paths.records], records => { records[0].summary.anomaly_measurements['Slitting speed'] = { T2_score: 1, SPE_score: 1, csv_measurement: 24.5 }; });
  });
  const result = convert(source.root, review(source.root, careful).file, '--keep-values');
  assert.equal(result.code, 0, result.err);
  assert.equal(jsonl(path.join(result.out, OUT.records))[0].summary.anomaly_measurements['Slitting speed'].csv_measurement, 24.5);
});

test('the byte order mark and the line ends of each file are those of its source', () => {
  const { at } = converted();
  const bytes = name => readFileSync(at(name));
  assert.deepEqual([...bytes(OUT.current).subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.notEqual(bytes(OUT.baseline)[0], 0xef);
  assert.ok(bytes(OUT.current).includes('\r\n') && bytes(OUT.sop).includes('\r\n'));
});

test('measurements of one group share one ratio, in both tables, in the SOP and in the cases', () => {
  const { current, baseline, sop, records, source } = converted();
  const ratio = (t, was, r, name) => Number(t.get(r, name)) / Number(was.rows[r][name]);
  const temp1 = ratio(current, source.current, 0, 'Actual Temp_C1');
  assert.ok((temp1 >= 0.795 && temp1 <= 0.955) || (temp1 >= 1.045 && temp1 <= 1.205), `scaled, not kept: ${temp1}`);
  for (const [t, was] of [[current, source.current], [baseline, source.baseline]]) for (const name of ['Actual Temp_C1', 'Set Temp_C8', 'Actual Temp_C3']) {
    for (const r of [0, 1, 2]) assert.ok(Math.abs(ratio(t, was, r, name) - temp1) < 1e-3, `${name} row ${r}`);
  }
  // The value the SOP names for that feature moves with the column, or the SOP and the data would contradict each other.
  const inSop = Number(/溫度超過 ([\d.]+)℃/.exec(sop)[1]);
  assert.ok(Math.abs(inSop / 250.5 - temp1) < 1e-3, `SOP ${inSop}`);
  assert.equal(decimals(String(/溫度超過 ([\d.]+)℃/.exec(sop)[1])), 1);
  const speed = ratio(current, source.current, 0, 'Slitting speed');
  assert.ok(Math.abs(Number(/超過 ([\d.]+) M\/min/.exec(sop)[1]) / 80 - speed) < 0.01);
  // The measurement kept in a case is the one of the table, so it takes the ratio of its feature's column.
  assert.equal(records[0].summary.anomaly_measurements.actual_temp_c3.csv_measurement, Number(current.get(0, 'Actual Temp_C3')));
  assert.equal(records[0].summary.anomaly_measurements.Burr.csv_measurement, 1, 'a judgement is not a measurement');
});

test('a difference column is still the difference of its two columns after scaling, where it was one before', () => {
  // Scaling the three cells one by one rounds each on its own, and the difference is then off by one in many rows.
  // Sixty rows, so that a run that only scales cannot pass by luck.
  const { baseline } = converted([], careful, 60);
  const high = baseline.header.find(h => h.startsWith('Thicknessss High')), low = baseline.header.find(h => h.startsWith('Thicknessss Low'));
  for (const r of baseline.rows.keys()) {
    if (r === 3) assert.notEqual(Number(baseline.get(r, 'Thickness diff')), Number(baseline.get(r, high)) - Number(baseline.get(r, low)), 'row 3 was not a difference: scaled as a value');
    else assert.equal(Number(baseline.get(r, 'Thickness diff')), Number(baseline.get(r, high)) - Number(baseline.get(r, low)), `row ${r}`);
  }
});

test('what was equal across columns and files is still equal: lots, product numbers, the eight fields a similar case must match', () => {
  const { current, baseline, records, errors, source } = converted();
  for (const t of [current, baseline]) for (const r of t.rows.keys()) {
    assert.match(t.get(r, 'LOT NO.'), /^99000\d\d_0\d$/);
    assert.equal(t.get(r, 'Semi-finished No.'), t.get(r, 'LOT NO.'));
    const semi = t.header.includes('Semi_produce_No.') ? 'Semi_produce_No.' : 'Semi_produce No.';
    assert.equal(t.get(r, semi), `${t.get(r, 'LOT NO.')}_${t.get(r, 'Winder number')}`, 'the semi-finished number still starts with the lot and ends with the winder');
    // The product number is rebuilt from its converted parts, so it can still be joined to the columns it came from.
    assert.equal(t.get(r, 'Produce_No.'), [t.get(r, 'Production Date_y').replace('.0', ''), t.get(r, 'P3.Machine_No.'), t.get(r, 'Mold No.'), t.get(r, 'lot').replace('.0', '')].join('_'));
    assert.match(t.get(r, 'Production Date_y'), /^2099/);
    assert.equal(t.get(r, 'Finish'), source[t === current ? 'current' : 'baseline'].rows[r].Finish, 'the target column is kept');
  }
  // The same lot gets the same number in both tables.
  assert.equal(new Set([...current.rows.keys()].map(r => current.get(r, 'LOT NO.'))).size, new Set(source.current.rows.map(r => r['LOT NO.'])).size);
  assert.equal(current.get(0, 'LOT NO.'), baseline.get(0, 'LOT NO.'));
  // similar_searcher requires all eight to be equal to those of the event: with any of them converted differently, no case is ever similar.
  for (const [record, r] of [[records[0], 0], [records[1], 1], [errors[0], 1]]) {
    assert.deepEqual(record.summary.categorical, {
      'Produce_No._or_Semi_produce_No.': current.get(r, 'Produce_No.'), 'P1.Machine_No.': current.get(r, 'P1.Machine_No.'), Material: current.get(r, 'P1.Material'),
      'Slitting machine': current.get(r, 'Slitting machine'), 'Winder number': Number(current.get(r, 'Winder number')), 'Quality inspection': current.get(r, 'Quality inspection'),
      'Quality control': current.get(r, 'Quality control'), 'P3.Machine_No.': current.get(r, 'P3.Machine_No.'),
    });
  }
  assert.equal(records[0].feedback.confirmed_by, current.get(0, 'Quality inspection'), 'one person has one name everywhere');
});

test('defect codes are one table for the wide table, the code table and the cases, and none is a word the program reads as "no code"', () => {
  const { current, ng, records } = converted();
  const codes = ng.map(item => item.category);
  assert.ok(codes.every(c => /^NG\d\d$/.test(c)) && new Set(codes).size === 2);
  assert.ok(codes.includes(current.get(0, 'P3.NG_code')) && codes.includes(current.get(1, 'P3.NG_code')));
  assert.notEqual(current.get(0, 'P3.NG_code'), current.get(1, 'P3.NG_code'));
  assert.match(current.get(0, 'P2.NG_code'), /^NG\d\d$/);
  assert.ok(!codes.includes(current.get(0, 'P2.NG_code')), 'the code that is not in the table stays outside it');
  assert.equal(records[0].diagnosis_results.suggested_ng_code, current.get(0, 'P3.NG_code'));
  assert.equal(records[0].conclusion.final_ng, current.get(0, 'P3.NG_code'));
  assert.equal(records[1].feedback.confirmed_ng, current.get(1, 'P3.NG_code'));
  assert.equal(records[0].error_analysis.delta.closer_to, current.get(0, 'P3.NG_code'));
  for (const value of [...codes, current.get(0, 'P2.NG_code')]) assert.ok(!['0', 'None', 'null', ''].includes(value));
});

test('the SOP keeps its lines, its commas and its quotes, because the program cuts it at commas instead of reading it as CSV', () => {
  const { sop } = converted();
  const lines = sop.split('\r\n');
  assert.equal(lines.length, SOP_LINES.length, 'no line more or less, and no newline added at the end');
  assert.deepEqual(lines.map(l => l.split(',').length), SOP_LINES.map(l => l.split(',').length));
  assert.equal(lines[0], SOP_LINES[0]);
  assert.match(lines[2], /^K-P2-001,P2,Slitting speed,Process,"速度過快, 超過 [\d.]+ M\/min",由 person\d\d 確認批號 99000\d\d 並調整,P2作業標準$/);
  assert.match(lines[1], /機台 M\d\d 要停機,第 2 步降溫,P1作業標準$/, 'a number decided as kept is kept');
  assert.match(lines[3], /^K-P3-001,P3,Not A Feature 7,Equipment,模具 D\d\d 磨損/);

  // A replacement that brings a comma into a cell without quotes would shift every later field of that line.
  const source = makeSource();
  const withComma = review(source.root, item => (item['原文'] === '更換模具' ? ['replace', '更換, 再檢查'] : careful(item)));
  refusedWithoutOutput(convert(source.root, withComma.file), /含逗號或引號/);
});

test('texts follow their decision everywhere they occur; texts the program never reads are emptied', () => {
  // The number inside a text that is replaced as a whole needs no decision of its own.
  const decide = item => (item['原文'] === '第 2 步降溫' ? ['replace', '依規定降溫'] : item['原文'] === '第 【2】 步降溫' ? [''] : item['原文'] === '押出機' ? ['blank'] : careful(item));
  const { sop, records, ng } = converted([], decide);
  const issue = sop.split('\r\n')[1].split(',')[4];
  assert.equal(records[0].summary.sop_details['K-P1-001'].issue, issue, 'the copy of the SOP inside a case is converted as the SOP is');
  assert.equal(records[0].summary.sop_details['K-P1-001'].suggestion, '依規定降溫');
  assert.equal(sop.split('\r\n')[1].split(',')[5], '依規定降溫');
  assert.equal(ng[0].details[0].machine, '');
  assert.equal(records[0].diagnosis_results.root_cause.machine, '', 'the text of the code table inside a case follows the code table');
  assert.deepEqual(ng[0].details[0], { machine: '', process: '', phenomenon: '', cause: 'QQ 溫度 250.5 過高', action: '降溫' });
  assert.deepEqual(records[0].llm_analysis, { evidence_for: ['', ''], evidence_against: [''], uncertainty: '', similar_cases: [], case_agreement: null });
  assert.deepEqual([records[0].conclusion.source, records[0].conclusion.action, records[0].feedback.label_source, records[0].error_analysis.delta.interpretation, records[0].error_analysis.delta.consistency_warning.message], ['', '', '', '', '']);
  assert.equal(records[0].feedback.actual_cause, '溫度設定錯誤');
  assert.deepEqual(records[0].summary.anomaly_features, ['actual_temp_c3', 'Burr'], 'feature ids are what similar cases are matched on');
  assert.match(records[0].generated_at, /^2099-\d\d-\d\dT10:00:00\.123456\+00:00$/);
});

test('numbers in JSON keep their spelling: a whole number stays whole and 1.0 stays 1.0', () => {
  const { at } = converted();
  const first = readFileSync(at(OUT.records), 'utf8').split('\r\n')[0];
  assert.match(first, /"anomaly":1\.0,/);
  assert.match(first, /"Winder number":7,/);
  assert.match(first, /"csv_measurement":\d+[,}]/, 'the whole-number measurement is still a whole number after scaling');
});

test('the settings point at the fixed names of this output; the address of the model and the names of the source stay behind', () => {
  const { config, out, at } = converted();
  assert.equal(config.data_source.llm_setting.api_endpoint, OUT.endpoint);
  assert.deepEqual(config.data_source.rag_setting, { builder_type: 'intfloat/some-model-e5', db_path: OUT.vectorDb, collection_name: OUT.collection });
  assert.equal(config.data_source.current_data.descriptive, OUT.current);
  assert.equal(config.data_source.baseline_data.ng_code, OUT.ngCode);
  assert.deepEqual(config.feature.P3, { numerical: ['Burr'], categorical: { Man: ['operator'] }, target: 'Finish', id: 'Produce_No.' });
  for (const key of ['current', 'baseline', 'sop', 'ngCode', 'topology', 'records', 'errorRecords', 'config']) assert.ok(existsSync(at(OUT[key])), OUT[key]);
  // The ids and names of the features are column names: the program matches on them, and cases are compared by the ids.
  const topology = JSON.parse(readFileSync(at(OUT.topology), 'utf8'));
  assert.deepEqual(topology.topology.P3.feature, [{ id: 'Burr', name: 'Burr', role: 'outcome', level: 2 }, { id: 'not_in_table', name: 'Something Else', role: 'outcome', level: 2 }]);
  assert.deepEqual(topology.process.stations, [{ id: 'P1', order: 1, name: 'Extrusion' }, { id: 'P2', order: 2, name: 'Slitting' }, { id: 'P3', order: 3, name: 'Punching' }]);
  assert.deepEqual(topology.roles, { parameter: { direction: 'cause', level: 1 }, outcome: { direction: 'effect', level: 2 } });
  // An independent search of everything written, file names included.
  for (const file of filesUnder(out)) {
    const text = path.relative(out, file) + '\n' + readFileSync(file, 'utf8');
    for (const secret of SECRETS) assert.ok(!text.toLowerCase().includes(secret.toLowerCase()), `${path.relative(out, file)} holds ${secret}`);
    for (const short of SHORT_CODES) assert.ok(!new RegExp(`(?<![A-Za-z0-9])${short}(?![A-Za-z0-9])`).test(text), `${path.relative(out, file)} holds ${short}`);
  }
});

test('the manifest lists what was written and what must be made again, and holds neither the tables nor the ratios', () => {
  const { out, at } = converted();
  const manifest = JSON.parse(readFileSync(at('manifest.json'), 'utf8'));
  assert.deepEqual(manifest.files.map(f => f.path).sort(), [OUT.config, OUT.current, OUT.baseline, OUT.sop, OUT.ngCode, OUT.topology, OUT.records, OUT.errorRecords].sort());
  for (const f of manifest.files) assert.equal(f.sha256, createHash('sha256').update(readFileSync(at(f.path))).digest('hex'));
  assert.deepEqual(manifest.files.find(f => f.path === OUT.current).rows, 4);
  assert.deepEqual(manifest.notWritten.map(n => [n.path, n.status]), [[OUT.prescriptive, '待重新產生'], [OUT.vectorDb, '待重新產生'], [OUT.diagnostic, '不需要'], [OUT.prompts, '不需要']]);
  assert.deepEqual(manifest.replaced.codes, { spec: 2, material: 1, tape: 1, machine: 2, mold: 2, ng: 3, event: 2 });
  assert.equal(manifest.replaced.caseValuesNotInTables, 0);
  assert.equal(manifest.replaced.lotNumbers, 3);
  assert.equal(manifest.replaced.persons, 3);
  const text = JSON.stringify(manifest);
  assert.ok(!/0\.[89]\d*|1\.[012]\d+/.test(text.replace(/"sha256":"[0-9a-f]+"/g, '')), 'no ratio');
  assert.ok(!/person01|9900001|NG01/.test(text), 'no entry of a table');
  assert.deepEqual(filesUnder(out).length, manifest.files.length + 1);
});

test('the check on what leaves stops a run whose decisions let an identifier through', () => {
  const source = makeSource();
  for (const [replacement, label] of [['見批號 5501002 的紀錄', /批號/], ['問 Bravo', /人名/], ['用 xy1234 膠帶', /代碼\(tape\)/], ['連到 10.9.8.7:8000', /LLM 的連線位址/], ['見 ACME-line7 資料夾', /原本的路徑「/], ['材料 Q7', /短代碼\(material\)/]]) {
    const rules = review(source.root, item => (item['原文'] === '更換模具' ? ['replace', replacement] : careful(item)));
    refusedWithoutOutput(convert(source.root, rules.file), new RegExp(`外洩檢查沒過[\\s\\S]*${label.source}`));
  }
});

test('a column, a key or a spelling the tables do not list stops the run before anything is written', () => {
  const refused = (change, pattern) => {
    const source = makeSource(change);
    const dir = temp();
    const report = cli(source.root, '--report', dir);
    assert.equal(report.code, 1, 'the report already refuses: ' + report.out);
    assert.match(report.err, pattern);
    assert.deepEqual(readdirSync(dir), []);
    for (const secret of SECRETS) assert.ok(!report.err.includes(secret), `the message shows ${secret}`);
  };
  refused((f, p) => { f[p.current] = f[p.current].replace('Finish,', 'Finish,Customer,'); }, /本次資料的欄位與預期不同/);
  refused((f, p) => { f[p.baseline] = f[p.baseline].replace('Qaulity control', 'Quality control'); }, /基準資料的欄位與預期不同/);
  refused((f, p) => { f[p.records] = f[p.records].replace('"mode":', '"customer":"ACME","mode":'); }, /歷史案例第 1 筆：有一個沒列在規則裡的鍵/);
  refused((f, p) => { f[p.ngCode] = f[p.ngCode].replace('"machine"', '"vendor"'); }, /不良代碼表第 1 項.*沒列在規則裡的鍵/);
  refused((f, p) => { f[p.topology] = f[p.topology].replace('"order":1', '"order":1,"site":"ACME"'); }, /製程拓樸.*沒列在規則裡的鍵/);
  refused((f, p) => { f[p.current] = f[p.current].replace('5501001_01,', 'ACME-0001,'); }, /批號寫法不符/);
  refused((f, p) => { f[p.current] = f[p.current].replace(',10000000000,', ',ACME,'); }, /原樣保留的位置出現不在允許寫法內的值/);
  refused((f, p) => { f[p.sop] = f[p.sop].replace('K-P3-001,P3,', 'ACME-KB-3,P3,'); }, /SOP 知識第 4 行「Knowledge_ID」/);
  refused((f, p) => { f[p.sop] = f[p.sop].replace(',P3作業標準', ',P3作業標準,extra'); }, /SOP 知識第 4 行：不是 7 欄/);
  refused(f => { f['data/raw/config/ut_config_v7.json'] = f['data/raw/config/ut_config_v7.json'].replace('"mode"', '"customer": "ACME",\n  "mode"'); }, /設定檔：有一個沒列在規則裡的鍵/);
});

test('nothing is written into the source, into this repository, or into a folder that already holds files', () => {
  const source = makeSource();
  const { file } = review(source.root, careful);
  const before = filesUnder(source.root).length;
  assert.match(cli(source.root, '--rules', file, '--out', path.join(source.root, 'out')).err, /不能在來源資料夾裡面/);
  assert.match(cli(source.root, '--report', path.join(source.root, 'review')).err, /不能在來源資料夾裡面/);
  const repo = path.resolve(path.dirname(CLI), '..', '..');
  // If the rule is ever broken this run does write there: whatever it made is removed again, so a failing test leaves nothing in the repository.
  const inRepo = path.join(repo, 'Claude outputs', 'never-made');
  made.push(inRepo, inRepo + '.partial');
  assert.match(cli(source.root, '--rules', file, '--out', inRepo).err, /不能在這個 repo 裡面/);
  assert.ok(!existsSync(inRepo));
  const full = temp();
  writeFileSync(path.join(full, 'x.txt'), 'x');
  assert.match(cli(source.root, '--rules', file, '--out', full).err, /不是空的/);
  assert.equal(filesUnder(source.root).length, before, 'the source is only read');
});

test('a date whose century is wrong moves with the others and stays a century off; any other stray date stops the run', () => {
  // The column is read as a category, so the odd value has to stay a value of its own.
  const source = makeSource((files, paths) => { files[paths.current] = files[paths.current].replace(',20310306_09_31,', ',19310306_09_31,'); });
  const { file, report } = review(source.root, careful);
  assert.match(report.out, /"datesACenturyOff": 1/);
  const result = convert(source.root, file);
  assert.equal(result.code, 0, result.err);
  const current = table(path.join(result.out, OUT.current));
  assert.match(current.get(0, 'Slitting date'), /^2099\d{4}_09_30$/);
  assert.match(current.get(1, 'Slitting date'), /^1999\d{4}_09_31$/);
  assert.equal(Number(current.get(1, 'Slitting date').slice(4, 8)) - Number(current.get(0, 'Slitting date').slice(4, 8)), 1, 'one day after row 0, as before');
  assert.match(current.get(1, 'Production Date_x'), /^99\d{4}$/, 'the six-digit dates still fit');

  const stray = makeSource((files, paths) => { files[paths.current] = files[paths.current].replace(',20310306_09_31,', ',20170306_09_31,'); });
  const dir = temp();
  const refused = cli(stray.root, '--report', dir);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /日期的範圍超過五年/);
  assert.deepEqual(readdirSync(dir), []);
});

test('with --keep-values the measurements are those of the source and everything else is still replaced', () => {
  const { current, source, sop } = converted(['--keep-values']);
  for (const name of ['Actual Temp_C1', 'Board Width(mm)', 'Thickness diff', 'Weight(Kg)']) for (const r of [0, 1, 2, 3]) assert.equal(current.get(r, name), source.current.rows[r][name]);
  assert.match(sop, /溫度超過 250\.5℃/);
  assert.match(current.get(0, 'LOT NO.'), /^99000/);
});

// ---------- helpers for the tests below ----------
/** Edits a wide table kept as text: change(rows, column) alters cells in place; column(name) is the index of a header. */
const editTable = (text, change) => {
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  const [header, ...rows] = parseCsv(text.replace(/^\uFEFF/, ''));
  change(rows, name => header.indexOf(name), header);
  return bom + csv([header, ...rows], '\r\n');
};
const editCases = (text, change) => { const records = text.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)); change(records); return records.map(r => JSON.stringify(r)).join('\r\n') + '\r\n'; };
const refusedReport = (change, pattern) => {
  const source = makeSource(change);
  const dir = temp();
  const report = cli(source.root, '--report', dir);
  assert.equal(report.code, 1, 'the report already refuses: ' + report.out);
  assert.match(report.err, pattern);
  assert.deepEqual(readdirSync(dir), []);
  for (const secret of SECRETS) assert.ok(!report.err.includes(secret), `the message shows ${secret}`);
};
const replacing = (target, replacement) => item => (item['原文'] === target ? ['replace', replacement] : careful(item));
const HYPHEN = String.fromCharCode(0x2010); // a hyphen that is not the ASCII one
const fullWidth = text => [...text].map(ch => (/[0-9A-Za-z]/.test(ch) ? String.fromCharCode(ch.charCodeAt(0) + 0xfee0) : ch)).join(''); // full-width letters and digits

test('a measurement kept in a case follows the rule of the column it belongs to, not only when that column is scaled', () => {
  // The original program stores "the value of the feature" there; a feature that is a date or a code column holds a date or a code.
  const withFeatures = (files, paths) => {
    for (const name of [paths.records, paths.errors]) files[name] = editCases(files[name], records => {
      for (const r of records) {
        r.summary.anomaly_measurements['Production Date_y'] = { T2_score: 1, SPE_score: 1, csv_measurement: 20310310 };
        r.summary.anomaly_measurements['P3.Machine_No.'] = { T2_score: 1, SPE_score: 1, csv_measurement: 'Z91' };
      }
    });
  };
  const source = makeSource(withFeatures);
  const result = convert(source.root, review(source.root, careful).file);
  assert.equal(result.code, 0, result.err);
  const record = jsonl(path.join(result.out, OUT.records))[0];
  const current = table(path.join(result.out, OUT.current));
  assert.equal(String(record.summary.anomaly_measurements['Production Date_y'].csv_measurement), current.get(0, 'Production Date_y'), 'shifted with the column, and still a number');
  assert.equal(record.summary.anomaly_measurements['P3.Machine_No.'].csv_measurement, current.get(0, 'P3.Machine_No.'));

  // A judgement column is kept as it is, so what is kept must look like a judgement: a seven-digit number does not.
  refusedReport((files, paths) => { files[paths.records] = editCases(files[paths.records], records => { records[0].summary.anomaly_measurements.Burr.csv_measurement = 5501002; }); }, /csv_measurement：原樣保留的位置出現不在允許寫法內的值/);
});

test('a name that is not a header of the two tables is not kept on trust: it is reviewed, and checked where it lands', () => {
  const source = makeSource((files, paths) => {
    const config = JSON.parse(files['data/raw/config/ut_config_v7.json']);
    config.feature.P1.numerical.push('ACME 7 column');
    config.datetime[0].components = ['weekday', 'ACME'];
    files['data/raw/config/ut_config_v7.json'] = JSON.stringify(config);
    files[paths.topology] = files[paths.topology].replace('"id":"not_in_table"', '"id":"line7_secret"');
  });
  const { items, file } = review(source.root, careful);
  const texts = items.filter(i => i['類型'] === '文字').map(i => i['原文']);
  for (const name of ['ACME 7 column', 'ACME', 'weekday', 'line7_secret', 'actual_temp_c3', 'Something Else', 'intfloat/some-model-e5']) assert.ok(texts.includes(name), `${name} is in the review file`);
  assert.ok(!texts.includes('Slitting date') && !texts.includes('%Y%m%d_%H_%M') && !texts.includes('Burr'), 'headers and date formats are kept without review');
  // Kept as suggested, these still carry the folder name of the source: the run stops.
  const kept = convert(source.root, file);
  refusedWithoutOutput(kept, /外洩檢查沒過/);
  assert.match(kept.err, /ut_config_v7\.json：原本的路徑「/);
  assert.match(kept.err, /topology\.json：原本的路徑「/);

  // An id of the topology that is replaced is replaced wherever cases use it, as a value and as a key.
  const renamed = makeSource();
  const done = convert(renamed.root, review(renamed.root, replacing('actual_temp_c3', 'temp_zone_3')).file);
  assert.equal(done.code, 0, done.err);
  const record = jsonl(path.join(done.out, OUT.records))[0];
  assert.deepEqual(record.summary.anomaly_features, ['temp_zone_3', 'Burr']);
  assert.deepEqual(Object.keys(record.summary.anomaly_measurements), ['temp_zone_3', 'Burr']);
  assert.equal(JSON.parse(readFileSync(path.join(done.out, OUT.topology), 'utf8')).topology.P1.feature[0].id, 'temp_zone_3');
  assert.equal(record.summary.anomaly_measurements.temp_zone_3.csv_measurement, Number(table(path.join(done.out, OUT.current)).get(0, 'Actual Temp_C3')), 'still scaled with its column');
});

test('a word is let through only in the place where its spelling was checked, not wherever the same word turns up', () => {
  // The material code here is "P1", which is also the id of a station. The station id stays; the same two characters as a text do not.
  const asP1 = (files, paths) => { for (const name of [paths.current, paths.baseline]) files[name] = editTable(files[name], (rows, column) => { for (const row of rows) { row[column('P1.Material')] = 'P1'; row[column('P2.Material')] = 'P1'; } }); };
  const source = makeSource((files, paths) => {
    asP1(files, paths);
    for (const name of [paths.records, paths.errors]) files[name] = editCases(files[name], records => { for (const r of records) r.summary.categorical.Material = 'P1'; });
  });
  const fine = convert(source.root, review(source.root, careful).file);
  assert.equal(fine.code, 0, fine.err);
  assert.match(readFileSync(path.join(fine.out, OUT.sop), 'utf8'), /^K-P1-001,P1,/m);
  const inTable = convert(source.root, review(source.root, replacing('換刀', 'P1')).file);
  refusedWithoutOutput(inTable, /ng_code\.json：短代碼\(material\)/);
  const inSop = convert(source.root, review(source.root, replacing('更換模具', 'P1')).file);
  refusedWithoutOutput(inSop, /sop_knowledge\.csv：短代碼\(material\)/);
});

test('the id of an event is replaced by a running number, the same one in both case files', () => {
  const { records, errors, at } = converted();
  assert.match(records[0].event_id, /^EVT\d\d$/);
  assert.notEqual(records[0].event_id, records[1].event_id);
  assert.equal(errors[0].event_id, records[1].event_id);
  assert.ok(!readFileSync(at(OUT.records), 'utf8').includes('0000aaaa'));
});

test('the dates of a case are shifted with the dates of the tables', () => {
  const { records } = converted();
  assert.match(records[0].feedback.confirmed_at, /^2099-\d\d-\d\dT08:30:00$/);
  assert.match(records[0].generated_at, /^2099-/);
});

test('the check on what leaves reads every kind of output: the two tables, the SOP, the JSON files and their keys', () => {
  // The collection of the source is named like one of the replacements this run writes: after the run the tables show that name.
  const clash = makeSource(files => { files['data/raw/config/ut_config_v7.json'] = files['data/raw/config/ut_config_v7.json'].replace('"acme_sop"', '"SP01"'); });
  const tables = convert(clash.root, review(clash.root, careful).file);
  refusedWithoutOutput(tables, /current\.csv：原本的路徑「rag_setting\.collection_name」的第 1 段（第 2 列「/);
  assert.match(tables.err, /baseline\.csv：原本的路徑「rag_setting\.collection_name」/);

  const source = makeSource();
  refusedWithoutOutput(convert(source.root, review(source.root, replacing('換刀', '見 5501002')).file), /ng_code\.json：批號/);
  refusedWithoutOutput(convert(source.root, review(source.root, replacing('溫度設定錯誤', '見 5501002')).file), /llm_records\.jsonl：批號/);
  refusedWithoutOutput(convert(source.root, review(source.root, replacing('Extrusion', 'Extrusion 5501002')).file), /topology\.json：批號/);
  // A key: a feature that cases measure but do not list. Its name is in the topology too, so only the key shows it in the case file.
  const keyed = makeSource((files, paths) => { files[paths.records] = editCases(files[paths.records], records => { records[0].summary.anomaly_measurements.not_in_table = { T2_score: 1, SPE_score: 1, csv_measurement: null }; }); });
  const byKey = convert(keyed.root, review(keyed.root, replacing('not_in_table', 'f5501002')).file);
  refusedWithoutOutput(byKey, /llm_records\.jsonl：批號/);
});

test('another spelling of the same identifier does not get past the check: full-width, another hyphen, spaces, a short folder name', () => {
  const source = makeSource((files, paths) => {
    // The SOP of this source is in a folder with a two-character name.
    files['data/raw/甲廠/kb.csv'] = files[paths.sop];
    delete files[paths.sop];
    files['data/raw/config/ut_config_v7.json'] = files['data/raw/config/ut_config_v7.json'].replace(paths.sop, 'data/raw/甲廠/kb.csv');
  });
  const cases = [[`見批號 ${fullWidth('5501002')}`, /批號/], [`用 ${fullWidth('XY1234')} 膠帶`, /代碼\(tape\)/], [`模具 777${HYPHEN}2`, /代碼\(mold\)/], ['模具 777 - 2 號', /代碼\(mold\)/], ['模具 777_2 號', /代碼\(mold\)/],
    ['送甲廠處理', /原本的路徑「/], [`問 ${fullWidth('Bravo')}`, /人名/], [`連到 ${fullWidth('10.9.8.7')}:8000`, /LLM 的連線位址/], [`機台 ${fullWidth('Z92')} 停機`, /短代碼\(machine\)/]];
  for (const [replacement, label] of cases) {
    const result = convert(source.root, review(source.root, replacing('更換模具', replacement)).file);
    refusedWithoutOutput(result, new RegExp(`外洩檢查沒過[\\s\\S]*${label.source}`));
  }
  // The time of a slitting date holds digits that run on like a code would; they are not taken for one.
  const numeric = makeSource((files, paths) => { for (const name of [paths.current, paths.baseline]) files[name] = editTable(files[name], (rows, column) => { for (const row of rows) { row[column('Mold No.')] = '093-0'; row[column('Produce_No.')] = row[column('Produce_No.')].replace(/777-\d/, '093-0'); } }); });
  const fine = convert(numeric.root, review(numeric.root, careful).file);
  assert.equal(fine.code, 0, fine.err);
});

test('a decision that would be read differently from how it was meant stops the run', () => {
  const source = makeSource();
  const refuse = (decide, pattern) => refusedWithoutOutput(convert(source.root, review(source.root, decide).file), pattern);
  // Text typed into the replacement column while the decision still says keep: the reader meant to replace.
  refuse(item => (item['原文'] === '更換模具' ? ['keep', '請洽主管'] : careful(item)), /「替換文字」有內容，但決定不是 replace/);
  refuse(item => (item['原文'] === '更換模具' ? ['replace', '   '] : careful(item)), /決定是 replace，但「替換文字」是空的/);
  refuse(item => (item['原文'] === '速度過快, 超過 80 M/min' ? ['replace', '速度\n過快'] : careful(item)), /「替換文字」不能有換行/);

  // The same row twice, or rows of an older review file: the file is not the one this run asks about.
  const twice = review(source.root, careful);
  const lines = readFileSync(twice.file, 'utf8').split('\r\n');
  writeFileSync(twice.file, [...lines.slice(0, 3), lines[2], ...lines.slice(3)].join('\r\n'));
  const doubled = convert(source.root, twice.file);
  refusedWithoutOutput(doubled, /規則檔第 4 列：編號與前面的列重複/);
  const stale = review(source.root, careful);
  writeFileSync(stale.file, readFileSync(stale.file, 'utf8') + 'T999,文字,,x,x,1,舊的文字,,0,0,0,keep,keep,,h0000000000\r\n');
  refusedWithoutOutput(convert(source.root, stale.file), /有 1 列的編號不在這次的審閱項目裡/);
});

test('a review file a person has filled in is not written over; its decisions can be carried into a new one', () => {
  const source = makeSource();
  const dir = temp();
  assert.equal(cli(source.root, '--report', dir).code, 0);
  const first = path.join(dir, REVIEW_FILE);
  const filled = readFileSync(first, 'utf8');
  const again = cli(source.root, '--report', dir);
  assert.equal(again.code, 1);
  assert.match(again.err, /已經有同名的審閱檔，沒有覆寫/);
  assert.equal(readFileSync(first, 'utf8'), filled);
  assert.equal(cli(source.root, '--report', dir, '--overwrite').code, 0);
  assert.match(cli(source.root, '--report', dir, '--review-name', path.join('..', 'x.csv')).err, /--review-name 要是一個 \.csv 檔名/);

  // The reader decided three rows of the first file. A new file made later takes them over by what each row is about, not by its number.
  const items = readReview(dir);
  const header = Object.keys(items[0]);
  const decided = items.map(item => (item['原文'] === '更換模具' ? { ...item, 決定: 'replace', 替換文字: '更換' } : item['原文'] === '降溫' ? { ...item, 決定: 'keep' } : item['數字'] === '250.5' && item['原文'].includes('℃') ? { ...item, 決定: 'scale:p1-temp-c' } : item));
  writeFileSync(first, '\uFEFF' + csv([header, ...decided.map(r => header.map(h => r[h]))], '\r\n'));
  // The source gets one more SOP line before the others, so every number of a row moves.
  const grown = makeSource((files, paths) => { files[paths.sop] = files[paths.sop].replace('\r\nK-P1-001', '\r\nK-P1-000,P1,Burr,Process,新增的原因,新增的對策,P1作業標準\r\nK-P1-001'); });
  const carried = cli(grown.root, '--report', dir, '--review-name', '審閱檔-v2.csv', '--carry', first);
  assert.equal(carried.code, 0, carried.err);
  assert.match(carried.out, /"filledInOld": 3,\s+"carried": 3,\s+"notFoundInNew": 0,\s+"conflicting": 0/);
  assert.ok(!carried.out.includes('更換'), 'counts only');
  const [, ...rows] = parseCsv(readFileSync(path.join(dir, '審閱檔-v2.csv'), 'utf8').replace(/^\uFEFF/, ''));
  const v2 = rows.map(row => Object.fromEntries(header.map((h, i) => [h, row[i]])));
  assert.deepEqual([v2.find(i => i['原文'] === '更換模具')['決定'], v2.find(i => i['原文'] === '更換模具')['替換文字']], ['replace', '更換']);
  assert.equal(v2.find(i => i['原文'] === '降溫')['決定'], 'keep');
  assert.notEqual(v2.find(i => i['原文'] === '降溫')['編號'], decided.find(i => i['原文'] === '降溫')['編號'], 'the numbers of the rows did move');
  assert.equal(v2.find(i => i['數字'] === '250.5' && i['原文'].includes('℃'))['決定'], 'scale:p1-temp-c');
  assert.equal(v2.filter(i => i['決定'] !== '').length, 3);
  assert.equal(readFileSync(first, 'utf8').length > 0, true);
});

test('the place to write is compared as the file system sees it', { skip: process.platform !== 'win32' && 'paths differ by case on this system' }, () => {
  const source = makeSource();
  const { file } = review(source.root, careful);
  const shouting = source.root.toUpperCase() === source.root ? source.root.toLowerCase() : source.root.toUpperCase();
  assert.match(cli(source.root, '--rules', file, '--out', path.join(shouting, 'out')).err, /不能在來源資料夾裡面/);
  assert.match(cli(source.root, '--report', path.join(shouting, 'sub', '..', 'review')).err, /不能在來源資料夾裡面/);
  assert.ok(!existsSync(path.join(source.root, 'out')) && !existsSync(path.join(source.root, 'review')));
});

test('one person and one code stay one when a file writes them a little differently', () => {
  // A trailing blank after a name, 8642.0 for the code 8642: the original compares these fields of a case with the table.
  const source = makeSource((files, paths) => {
    for (const name of [paths.current, paths.baseline]) files[name] = editTable(files[name], (rows, column) => { for (const row of rows) { row[column('P3.Machine_No.')] = '8642'; row[column('Produce_No.')] = row[column('Produce_No.')].replace(/Z9\d/, '8642'); } });
    for (const name of [paths.records, paths.errors]) files[name] = editCases(files[name], records => { for (const r of records) { r.summary.categorical['P3.Machine_No.'] = '8642.0'; r.summary.categorical['Quality inspection'] = 'alfa '; r.summary.categorical['Produce_No._or_Semi_produce_No.'] = r.summary.categorical['Produce_No._or_Semi_produce_No.'].replace(/Z9\d/, '8642'); } });
  });
  const { file, report } = review(source.root, careful);
  assert.match(report.out, /"caseValuesNotInTables": 0/, 'read without the blank and without the .0, every field of the cases is in the tables');
  const result = convert(source.root, file);
  assert.equal(result.code, 0, result.err);
  const current = table(path.join(result.out, OUT.current)), record = jsonl(path.join(result.out, OUT.records))[0];
  assert.equal(record.summary.categorical['P3.Machine_No.'], current.get(0, 'P3.Machine_No.'));
  assert.equal(record.summary.categorical['Quality inspection'], current.get(0, 'Quality inspection'));
  assert.equal(record.summary.categorical['Produce_No._or_Semi_produce_No.'], current.get(0, 'Produce_No.'));
});

test('a number with thousands separators is one number; full-width digits are pointed out, since they are not listed', () => {
  const source = makeSource((files, paths) => { files[paths.ngCode] = files[paths.ngCode].replace('換刀', `超過 1,234.5 公斤要換刀，每 ${fullWidth('30')} 分鐘檢查`); });
  const { items, file } = review(source.root, item => (item['數字'] === '1,234.5' ? ['scale:p1-weight'] : careful(item)));
  const text = items.find(i => i['類型'] === '文字' && i['原文'].startsWith('超過 1,234.5'));
  assert.deepEqual(items.filter(i => i['所屬文字'] === text['編號']).map(i => i['數字']), ['1,234.5']);
  assert.equal(text['全形數字'], '2');
  const result = convert(source.root, file);
  assert.equal(result.code, 0, result.err);
  const action = JSON.parse(readFileSync(path.join(result.out, OUT.ngCode), 'utf8'))[1].details[0].action;
  const scaled = /^超過 ([\d,]+\.\d) 公斤/.exec(action)[1];
  assert.match(scaled, /^(\d,\d{3}|\d{3})\.\d$/, 'the separator is put back where the scaled number needs one');
  const weight = Number(table(path.join(result.out, OUT.current)).get(0, 'Weight(Kg)')) / 150;
  assert.ok(Math.abs(Number(scaled.replace(',', '')) / 1234.5 - weight) < 0.01);
});

test('what can only fail at the conversion is found when the review file is made', () => {
  // Six-digit dates cannot write a century: a year of dates cannot all be moved to 2099.
  refusedReport((files, paths) => { files[paths.current] = editTable(files[paths.current], (rows, column) => { rows[3][column('Production Date_x')] = '320330'; }); }, /六碼的日期平移後會超過 2099 年/);
});

test('a column that is kept as it is takes small numbers only: something shaped like a lot or a date is not a judgement', () => {
  for (const [name, value] of [['Winder number', '5501002'], ['Burr', '20310310'], ['lot', '310310'], ['Finish', 'ok']]) {
    refusedReport((files, paths) => { files[paths.current] = editTable(files[paths.current], (rows, column) => { rows[1][column(name)] = value; rows[1][column('Produce_No.')] = '20310311_Z92_777-2_101'; }); }, /原樣保留的位置出現不在允許寫法內的值|產品編號不是/);
  }
});

test('rows, headers and cells of a table that are not as expected stop the run, and the message shows no cell', () => {
  // A first line that is data, not a header: printing "the unknown headers" would print a row of the data.
  refusedReport((files, paths) => { files[paths.current] = files[paths.current].split('\r\n').slice(1).join('\r\n'); }, /本次資料的欄位與預期不同\s+不在分類表裡的欄：\d+ 個/);
  refusedReport((files, paths) => { files[paths.baseline] = files[paths.baseline].replace('\r\n', '\r\nextra,'); }, /基準資料第 2 列的欄數與表頭不同/);
  refusedReport((files, paths) => { files[paths.sop] = files[paths.sop].replace('Knowledge_ID,Station_ID', 'Station_ID,Knowledge_ID'); }, /SOP 知識第 1 行：表頭不是預期的 7 欄/);
});

test('the header line, blank cells and the blanks around a cell are written back as they were', () => {
  const source = makeSource((files, paths) => {
    const lines = files[paths.current].split('\r\n');
    lines[0] = lines[0].replace('LOT NO.,', '"LOT NO.",');          // quotes a reader of CSV does not need
    const cells = lines[1].split(',');
    cells[0] = ` ${cells[0]} `;                                       // blanks around the lot number
    lines[1] = cells.join(',');
    files[paths.current] = lines.join('\r\n').replace(',,', ', ,');   // one cell of blanks only
  });
  const before = readFileSync(path.join(source.root, source.paths.current), 'utf8').split('\r\n');
  const result = convert(source.root, review(source.root, careful).file);
  assert.equal(result.code, 0, result.err);
  const lines = readFileSync(path.join(result.out, OUT.current), 'utf8').split('\r\n');
  assert.equal(lines[0], before[0], 'the header line, byte for byte');
  assert.match(lines[1], /^ 99000\d\d_0\d ,/, 'converted, with its blanks');
  assert.equal(lines.join('\n').split(', ,').length, before.join('\n').split(', ,').length, 'the original program drops rows by empty cells: a cell of blanks is not an empty cell');
});

test('reasons of an error that a person wrote are reviewed and converted like any text the program reads', () => {
  const source = makeSource((files, paths) => { files[paths.errors] = editCases(files[paths.errors], records => { records[0].error_analysis.error_reasons = ['操作員 alfa 看錯批號 5501002']; }); });
  const { items, file } = review(source.root, careful);
  assert.equal(items.find(i => i['原文'] === '操作員 alfa 看錯批號 5501002')['出現的欄位'], '錯誤案例.error_analysis.error_reasons');
  const result = convert(source.root, file);
  assert.equal(result.code, 0, result.err);
  assert.match(jsonl(path.join(result.out, OUT.errorRecords))[0].error_analysis.error_reasons[0], /^操作員 person\d\d 看錯批號 99000\d\d$/);
});

test('the output folder appears only when it is complete', () => {
  const source = makeSource();
  const { file } = review(source.root, careful);
  const parent = temp(), out = path.join(parent, 'out');
  mkdirSync(out);
  assert.equal(cli(source.root, '--rules', file, '--out', out).code, 0);
  assert.deepEqual(readdirSync(parent).sort(), ['out']);
  assert.ok(existsSync(path.join(out, 'manifest.json')));
  // What an interrupted run leaves is beside the folder, not in it, and the next run says so instead of mixing two runs.
  const other = path.join(parent, 'other');
  mkdirSync(other + '.partial');
  const blocked = cli(source.root, '--rules', file, '--out', other);
  assert.equal(blocked.code, 1);
  assert.match(blocked.err, /沒寫完的暫存資料夾/);
  assert.ok(!existsSync(other));
});

// ---------- third round ----------
const SPACE = String.fromCharCode(0x3000);
const BSLASH = String.fromCharCode(92); // the full-width blank

test('a key is known only if the rules list it: names every object answers to are not rules', () => {
  // rules[key] finds a function for "constructor" on any object; taken for a rule, the whole subtree would be written as it is.
  for (const key of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__']) {
    refusedReport((files, paths) => { files[paths.records] = files[paths.records].replace('"mode":', `"${key}":{"note":"ACME 5501002"},"mode":`); }, /歷史案例第 1 筆：有一個沒列在規則裡的鍵/);
    refusedReport((files, paths) => { files[paths.topology] = files[paths.topology].replace('"order":1', `"order":1,"${key}":"ACME"`); }, /製程拓樸.*沒列在規則裡的鍵/);
  }
  refusedReport(files => { files['data/raw/config/ut_config_v7.json'] = files['data/raw/config/ut_config_v7.json'].replace('"mode"', '"constructor": "ACME",\n  "mode"'); }, /設定檔：有一個沒列在規則裡的鍵/);
});

test('a code written in digits is not looked for in cells that hold measurements, where it would be found by chance', () => {
  // The machine code is 8642, and one measurement is 8642 too. Scaled values hit a four-digit code at random; here it is certain.
  const numeric = (files, paths) => {
    for (const name of [paths.current, paths.baseline]) files[name] = editTable(files[name], (rows, column) => { for (const row of rows) { row[column('P3.Machine_No.')] = '8642'; row[column('Produce_No.')] = row[column('Produce_No.')].replace(/Z9\d/, '8642'); } rows[0][column('Slitting speed')] = '8642'; rows[1][column('Winder number')] = '8642'; });
    for (const name of [paths.records, paths.errors]) files[name] = editCases(files[name], records => { for (const r of records) { r.summary.categorical['P3.Machine_No.'] = '8642'; r.summary.categorical['Produce_No._or_Semi_produce_No.'] = r.summary.categorical['Produce_No._or_Semi_produce_No.'].replace(/Z9\d/, '8642'); r.summary.anomaly_count = 8642; } });
  };
  const source = makeSource(numeric);
  const fine = convert(source.root, review(source.root, careful).file, '--keep-values');
  assert.equal(fine.code, 0, fine.err);
  assert.equal(table(path.join(fine.out, OUT.current)).get(0, 'Slitting speed'), '8642');
  // In a text it is still the code, and the message says where without showing it.
  const inText = convert(source.root, review(source.root, replacing('更換模具', '機台 8642 停機')).file, '--keep-values');
  refusedWithoutOutput(inText, /sop_knowledge\.csv：代碼\(machine\)（第 4 行第 6 欄）/);
});

test('a part of a source path is looked for as a whole word, and a part in digits not among the measurements', () => {
  const source = makeSource((files, paths) => {
    files['data/raw/ut/port-2010/base.csv'] = editTable(files[paths.baseline], (rows, column) => { rows[1][column('Slitting speed')] = '2010'; });
    delete files[paths.baseline];
    files['data/raw/config/ut_config_v7.json'] = files['data/raw/config/ut_config_v7.json'].replace(paths.baseline, 'data/raw/ut/port-2010/base.csv');
  });
  // "export" holds "port", and one measurement is 2010: neither is the folder name.
  const fine = convert(source.root, review(source.root, replacing('更換模具', 'export 時更換')).file, '--keep-values');
  assert.equal(fine.code, 0, fine.err);
  for (const [replacement, part] of [['see port 3', 4], ['型號 2010 的模具', 4], ['Port-2010 資料', 4]]) {
    const result = convert(source.root, review(source.root, replacing('更換模具', replacement)).file, '--keep-values');
    refusedWithoutOutput(result, new RegExp(`sop_knowledge\\.csv：原本的路徑「baseline_data\\.descriptive」的第 ${part} 段（第 4 行第 6 欄）`));
  }
});

test('a value of the source that is spelt like a replacement stops the run when the review file is made', () => {
  // After the run nobody could tell this M01 from the M01 the script writes, and the check on what leaves would always stop it.
  refusedReport((files, paths) => { for (const name of [paths.current, paths.baseline]) files[name] = editTable(files[name], (rows, column) => { for (const row of rows) { row[column('P3.Machine_No.')] = row[column('P3.Machine_No.')].replace('Z91', 'M01'); row[column('Produce_No.')] = row[column('Produce_No.')].replace('Z91', 'M01'); } }); },
    /長得與這支腳本要寫出的代號一樣[\s\S]*原始的代碼\(machine\)裡有一個值，與輸出的代碼\(machine\)代號同形/);
  refusedReport((files, paths) => { files[paths.ngCode] = files[paths.ngCode].replace('QQ-B2', 'ng01'); }, /原始的代碼\(ng\)裡有一個值，與輸出的代碼\(ng\)代號同形/);
});

test('a person is found in a text whatever blanks are written inside the name, and without word edges when the name is not in letters', () => {
  const source = makeSource();
  for (const replacement of ['問 al fa', `問 bra${SPACE}vo`, `問 ${fullWidth('Car')} ${fullWidth('ol')}`]) {
    refusedWithoutOutput(convert(source.root, review(source.root, replacing('更換模具', replacement)).file), /外洩檢查沒過[\s\S]*人名/);
  }
  // A name in Chinese inside a sentence has no blank around it; here it is even written with a full-width blank inside.
  const named = makeSource((files, paths) => {
    for (const name of [paths.current, paths.baseline]) files[name] = editTable(files[name], (rows, column, header) => { const qc = header.findIndex(h => /control$/.test(h)); for (const row of rows) row[qc] = '王小明'; });
    for (const name of [paths.records, paths.errors]) files[name] = editCases(files[name], records => { for (const r of records) r.summary.categorical['Quality control'] = '王小明'; });
    files[paths.sop] = files[paths.sop].replace('更換模具', `請王${SPACE}小明更換模具`);
  });
  const { items, file } = review(named.root, careful);
  assert.equal(items.find(i => i['原文'].startsWith('請王'))['自動置換的對照表值'], '1');
  const result = convert(named.root, file);
  assert.equal(result.code, 0, result.err);
  assert.match(readFileSync(path.join(result.out, OUT.sop), 'utf8'), /,請person\d\d更換模具,/);
});

test('an option is kept only when it is one the original program knows; anything else is reviewed, and an unknown key stops the run', () => {
  const source = makeSource((files, paths) => {
    const config = JSON.parse(files['data/raw/config/ut_config_v7.json']);
    Object.assign(config, { method: 'ACME method', mode: 'Acme', serializer: 'ACME', observer: 'Line' });
    config.datetime[0].format = 'ACME %Y';
    files['data/raw/config/ut_config_v7.json'] = JSON.stringify(config);
    files[paths.records] = editCases(files[paths.records], records => { records[0].conclusion.confidence = 'Secret'; records[0].error_analysis.delta.stability = 'Stable'; records[0].error_analysis.delta.consistency_warning.level = 'Private'; records[0].mode = 'Hidden'; });
    files[paths.topology] = files[paths.topology].replace('"role":"outcome"', '"role":"Partner"');
  });
  const texts = review(source.root).items.filter(i => i['類型'] === '文字').map(i => i['原文']);
  for (const value of ['ACME method', 'Acme', 'ACME', 'Line', 'ACME %Y', 'Secret', 'Stable', 'Private', 'Hidden', 'Partner', 'cause', 'effect']) assert.ok(texts.includes(value), `${value} is reviewed`);
  for (const value of ['complain', 'medium', 'low', 'info', 'parameter', 'outcome', '%Y%m%d_%H_%M', 'UT', 'All', 'IQR Thresholds']) assert.ok(!texts.includes(value), `${value} is a known option`);

  refusedReport((files, paths) => { files[paths.topology] = files[paths.topology].replace('"outcome":{"direction"', '"vendor":{"direction"'); }, /製程拓樸\.roles第 2 個角色：鍵不在已知的清單裡/);
  refusedReport(files => { files['data/raw/config/ut_config_v7.json'] = files['data/raw/config/ut_config_v7.json'].replace('"Machine"', '"Vendor"'); }, /第 2 類：鍵不在已知的清單裡/);
  refusedReport(files => { files['data/raw/config/ut_config_v7.json'] = files['data/raw/config/ut_config_v7.json'].replace('"name": "Slitting date"', '"customer": "Slitting date"'); }, /設定檔\.datetime\[1\]第 1 個鍵：鍵不在已知的清單裡/);
});

test('a code with letters is found with or without its hyphen, in any value; a count or a score is a short number', () => {
  const source = makeSource();
  for (const replacement of ['XY-1234', 'xy_1234', 'ZZ-11']) {
    refusedWithoutOutput(convert(source.root, review(source.root, replacing('更換模具', replacement)).file), /外洩檢查沒過[\s\S]*代碼\((tape|spec)\)/);
  }
  refusedReport((files, paths) => { files[paths.records] = editCases(files[paths.records], records => { records[0].summary.anomaly_count = 5501002; }); }, /anomaly_count：數字的位數超過預期/);
  refusedReport((files, paths) => { files[paths.records] = editCases(files[paths.records], records => { records[0].diagnosis_results.score_breakdown.env = 20310310; }); }, /score_breakdown\.env：數字的位數超過預期/);
});

test('the place to write has to be a folder, outside every working copy of this repository', () => {
  const source = makeSource();
  const { file } = review(source.root, careful);
  const plainFile = path.join(temp(), 'out.txt');
  writeFileSync(plainFile, 'x');
  assert.match(cli(source.root, '--rules', file, '--out', plainFile).err, /--out 指到的是一個檔案/);
  assert.match(cli(source.root, '--report', plainFile).err, /--report 指到的是一個檔案/);
  assert.equal(readFileSync(plainFile, 'utf8'), 'x');
});

test('the main repository and its other working copies are closed to the output too', { skip: !existsSync(path.resolve(path.dirname(CLI), '..', '..', '.git')) || statSync(path.resolve(path.dirname(CLI), '..', '..', '.git')).isDirectory() ? 'this copy is not a linked working copy' : false }, () => {
  const here = path.resolve(path.dirname(CLI), '..', '..');
  const gitdir = path.resolve(here, /^gitdir:\s*(.+)$/m.exec(readFileSync(path.join(here, '.git'), 'utf8'))[1].trim());
  const main = path.dirname(path.resolve(gitdir, readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim()));
  const source = makeSource();
  const { file } = review(source.root, careful);
  const target = path.join(main, 'Claude outputs', 'never-made-by-the-test');
  made.push(target, target + '.partial'); // removed after the tests even when the rule is broken and the run did write there
  assert.match(cli(source.root, '--rules', file, '--out', target).err, /不能在這個 repo 裡面/);
  assert.match(cli(source.root, '--report', target).err, /不能在這個 repo 裡面/);
  assert.ok(!existsSync(target));
});

test('carrying decisions over: two different decisions for one row are not carried, and a text now found in more places is pointed out', () => {
  const source = makeSource();
  const dir = temp();
  assert.equal(cli(source.root, '--report', dir).code, 0);
  const items = readReview(dir);
  const header = Object.keys(items[0]);
  const once = items.find(i => i['原文'] === '更換模具'), shared = items.find(i => i['原文'] === '降溫');
  // The old file answers one row twice, differently; and it decided "降溫" when that text stood in fewer places than now.
  // The conflict stays one when the first decision comes back a third time, and when the same row is repeated after it.
  const old = [{ ...once, 決定: 'keep' }, { ...once, 決定: 'blank' }, { ...once, 決定: 'keep' }, { ...once, 決定: 'keep' }, { ...shared, 決定: 'keep', 出現次數: '1' }, { ...items.find(i => i['原文'] === '換刀'), 決定: 'blank' }];
  const oldFile = path.join(dir, 'old.csv');
  writeFileSync(oldFile, '\uFEFF' + csv([header, ...old.map(r => header.map(h => r[h]))], '\r\n'));
  const carried = cli(source.root, '--report', dir, '--review-name', 'new.csv', '--carry', oldFile);
  assert.equal(carried.code, 0, carried.err);
  assert.match(carried.out, /"filledInOld": 6,\s+"carried": 2,\s+"notFoundInNew": 0,\s+"conflicting": 1,\s+"carriedButNowInMoreOrFewerPlaces": 1/);
  const [, ...rows] = parseCsv(readFileSync(path.join(dir, 'new.csv'), 'utf8').replace(/^\uFEFF/, ''));
  const fresh = rows.map(row => Object.fromEntries(header.map((h, i) => [h, row[i]])));
  assert.equal(fresh.find(i => i['原文'] === '更換模具')['決定'], '', 'the reader has to decide that row again');
  assert.equal(fresh.find(i => i['原文'] === '換刀')['決定'], 'blank');
});

test('lostMatches names the fields of a case that the tables answered before the run and no longer answer after it', () => {
  // similar_searcher asks for all eight fields to be equal. If one is converted apart from its column, no case is ever similar again.
  const same = v => String(v ?? '');
  const matched = [{ Material: true, 'Winder number': true }, { Material: false, 'Winder number': true }];
  const after = { Material: new Set(['MA01']), 'Winder number': new Set(['7', '8']) };
  assert.deepEqual(lostMatches(matched, after, [{ Material: 'MA01', 'Winder number': 7 }, { Material: 'gone', 'Winder number': 8 }], same), []);
  assert.deepEqual(lostMatches(matched, after, [{ Material: 'MA02', 'Winder number': 7 }, { Material: 'gone', 'Winder number': 9 }], same), [[1, 'Material'], [2, 'Winder number']]);
});

test('one value of the source in two kinds of codes stops the run: in a text nobody can tell which replacement is meant', () => {
  // The machine and the specification share a code. In the tables each column knows its kind; a sentence that names the code does not.
  // Picking the first kind would write the replacement of the wrong one, and nothing afterwards would show it.
  const twoKinds = change => refusedReport(change, /同一個原始值出現在兩個以上的類別[\s\S]*代碼\(machine\)、代碼\(spec\)：1 個/);
  twoKinds((files, paths) => { for (const name of [paths.current, paths.baseline]) files[name] = editTable(files[name], (rows, column) => { for (const row of rows) { row[column('P3.Machine_No.')] = row[column('P3.Machine_No.')].replace('Z91', 'ZZ11'); row[column('Produce_No.')] = row[column('Produce_No.')].replace('Z91', 'ZZ11'); } }); });
  // Written a little differently, it is the same value in a text.
  twoKinds((files, paths) => { for (const name of [paths.current, paths.baseline]) files[name] = editTable(files[name], (rows, column) => { for (const row of rows) { row[column('P3.Machine_No.')] = row[column('P3.Machine_No.')].replace('Z91', 'zz-11'); row[column('Produce_No.')] = row[column('Produce_No.')].replace('Z91', 'zz-11'); } }); });
  refusedReport((files, paths) => { for (const name of [paths.current, paths.baseline]) files[name] = editTable(files[name], (rows, column) => { for (const row of rows) row[column('operator')] = 'XY1234'; }); }, /人名、代碼\(tape\)：1 個/);
});

test('a number is taken only in plain decimal writing: in scientific notation its length and its kind cannot be read off', () => {
  // 5.501002e6 has one digit before the point and is a seven-digit lot number; 2.0310310e7 is a date.
  const inCase = change => (files, paths) => { files[paths.records] = files[paths.records].replace(...change); };
  refusedReport(inCase(['"anomaly_count":2', '"anomaly_count":5.501002e6']), /anomaly_count：數字用了科學記號/);
  refusedReport(inCase(['"env":0.25', '"env":2.031031E+7']), /score_breakdown\.env：數字用了科學記號/);
  refusedReport(inCase(['"csv_measurement":2000', '"csv_measurement":5.501002e6']), /csv_measurement：數字用了科學記號/);
  refusedReport(inCase(['"csv_measurement":1}', '"csv_measurement":1e0}']), /csv_measurement：數字用了科學記號/);
  refusedReport(inCase(['"Winder number":7', '"Winder number":7e0']), /Winder number：數字用了科學記號/);
  refusedReport((files, paths) => { files[paths.topology] = files[paths.topology].replace('"order":1', '"order":5.501002e6'); }, /order：數字用了科學記號/);
  // The same in the tables, with the other ways a number can be written that are not plain decimal.
  for (const [name, value, reason] of [['Winder number', '5.501002e6', /原樣保留的位置/], ['Burr', '+1', /原樣保留的位置/], ['Burr', '0x1F', /原樣保留的位置/], ['lot', '0005501002', /原樣保留的位置|產品編號不是/],
    ['Slitting speed', '8.0e3', /不是數字/], ['Slitting speed', '+8000', /不是數字/], ['Semi-finished impedance', '5501002', /原樣保留的位置/], ['Semi-finished impedance', '20310310', /原樣保留的位置/], ['Semi-finished impedance', '1e10', /原樣保留的位置/],
    ['Production Date_y', '2.031031e7', /看不懂的日期寫法|產品編號不是/]]) {
    refusedReport((files, paths) => { files[paths.current] = editTable(files[paths.current], (rows, column) => { rows[1][column(name)] = value; }); }, reason);
  }
});

test('a number in scientific notation inside a text is shown whole, cannot be scaled, and is checked by what it stands for', () => {
  const source = makeSource((files, paths) => { files[paths.ngCode] = files[paths.ngCode].replace('換刀', '超過 2.5e3 轉要換刀'); });
  const { items } = review(source.root);
  const text = items.find(i => i['原文'] === '超過 2.5e3 轉要換刀');
  assert.deepEqual(items.filter(i => i['所屬文字'] === text['編號']).map(i => i['數字']), ['2.5e3']);
  refusedWithoutOutput(convert(source.root, review(source.root, item => (item['數字'] === '2.5e3' ? ['scale:p2-speed'] : careful(item))).file), /科學記號的數字不能縮放/);
  const kept = convert(source.root, review(source.root, careful).file);
  assert.equal(kept.code, 0, kept.err);
  // A lot number or a code spelt this way is still that lot number.
  const plain = makeSource();
  for (const [replacement, label] of [['見批號 5.501002e6', /批號/], ['見批號 55010.02E+2 的紀錄', /批號/]]) {
    refusedWithoutOutput(convert(plain.root, review(plain.root, replacing('更換模具', replacement)).file), new RegExp(`外洩檢查沒過[${BSLASH}s${BSLASH}S]*${label.source}`));
  }
});

test('a value is recognised in a text by the same rule as in a column: 8642.0, full-width letters, another hyphen, a whole product number', () => {
  // The columns take 8642.0 for the code 8642, a full-width spelling for the plain one, any hyphen for a hyphen.
  // A sentence that names the same things has to end up with the same replacements, or the text and the table part ways.
  const source = makeSource((files, paths) => {
    for (const name of [paths.current, paths.baseline]) files[name] = editTable(files[name], (rows, column) => {
      for (const row of rows) { row[column('P3.Machine_No.')] = '8642'; row[column('Produce_No.')] = row[column('Produce_No.')].replace(/Z9\d/, '8642'); }
      if (name === paths.baseline) { rows[0][column('Mold No.')] = `777${HYPHEN}1`; rows[0][column('format')] = `${fullWidth('ZZ')}11`; rows[0][column('BottomTape')] = 'xy 1234'; }
    });
    for (const name of [paths.records, paths.errors]) files[name] = editCases(files[name], records => { for (const r of records) { r.summary.categorical['P3.Machine_No.'] = '8642.0'; r.summary.categorical['Produce_No._or_Semi_produce_No.'] = r.summary.categorical['Produce_No._or_Semi_produce_No.'].replace(/Z9\d/, '8642'); } });
    files[paths.sop] = files[paths.sop].replace('更換模具', `機台 8642.0 與 8642.00 停機，轉速 8642.5，膠帶 ${fullWidth('XY1234')}，模具 777${HYPHEN}1，見 20310310_8642_777-1_100`);
  });
  const result = convert(source.root, review(source.root, careful).file);
  assert.equal(result.code, 0, result.err);
  const current = table(path.join(result.out, OUT.current)), baseline = table(path.join(result.out, OUT.baseline));
  const text = readFileSync(path.join(result.out, OUT.sop), 'utf8').split('\r\n')[3].split(',')[5];
  const m = /^機台 (M\d\d) 與 (M\d\d) 停機，轉速 8642\.5，膠帶 (BT\d\d)，模具 (D\d\d)，見 (\S+)$/.exec(text);
  assert.ok(m, `the sentence after the run: ${text}`);
  assert.deepEqual([m[1], m[2]], [current.get(0, 'P3.Machine_No.'), current.get(0, 'P3.Machine_No.')], 'no ".0" is left behind the replacement');
  assert.equal(m[3], current.get(0, 'BottomTape'));
  assert.equal(m[4], current.get(0, 'Mold No.'));
  assert.equal(m[5], current.get(0, 'Produce_No.'), 'the product number is converted whole, its date shifted with the dates of the table');
  // The other spellings in the baseline are the same codes as in the current table.
  assert.equal(baseline.get(0, 'Mold No.'), current.get(0, 'Mold No.'));
  assert.equal(baseline.get(0, 'format'), current.get(0, 'format'));
  assert.equal(baseline.get(0, 'BottomTape'), current.get(0, 'BottomTape'));
  assert.equal(jsonl(path.join(result.out, OUT.records))[0].summary.categorical['P3.Machine_No.'], current.get(0, 'P3.Machine_No.'));
  const codes = JSON.parse(readFileSync(path.join(result.out, 'manifest.json'), 'utf8')).replaced.codes;
  assert.deepEqual([codes.mold, codes.spec, codes.tape, codes.machine], [2, 2, 1, 1]);
});

test('a code or a lot number is found in a sentence whatever is around it: English words, Chinese, blanks inside it', () => {
  // The sentences are typed by the reader as replacements, which nothing converts: the check on what leaves is all there is.
  // With the blanks taken out first, an English sentence is one run of letters and digits, and no word edge is left to find the code by.
  const numeric = (files, paths) => {
    for (const name of [paths.current, paths.baseline]) files[name] = editTable(files[name], (rows, column) => { for (const row of rows) { row[column('P3.Machine_No.')] = '8642'; row[column('Produce_No.')] = row[column('Produce_No.')].replace(/Z9\d/, '8642'); } });
    for (const name of [paths.records, paths.errors]) files[name] = editCases(files[name], records => { for (const r of records) { r.summary.categorical['P3.Machine_No.'] = '8642'; r.summary.categorical['Produce_No._or_Semi_produce_No.'] = r.summary.categorical['Produce_No._or_Semi_produce_No.'].replace(/Z9\d/, '8642'); } });
  };
  const source = makeSource(numeric);
  const caught = [
    ['machine 8642 stopped', /代碼\(machine\)/], ['No.8642 stopped', /代碼\(machine\)/], ['machine 8642.0 stopped', /代碼\(machine\)/],   // a code in digits among English words
    ['tape XY1234 ok', /代碼\(tape\)/], ['use the xy1234 tape', /代碼\(tape\)/],                                          // a code in letters and digits among English words
    ['machine 86 42 stopped', /代碼\(machine\)/], ['機台 86 42 停機', /代碼\(machine\)/], ['machine 86-42 stopped', /代碼\(machine\)/], ['tape XY 12 34', /代碼\(tape\)/], // written apart
    ['機台8642停機', /代碼\(machine\)/], ['膠帶XY1234用完', /代碼\(tape\)/],                                                     // inside a Chinese sentence
    ['lot 5501002 3 pcs', /批號/], ['批號 5501 002', /批號/], ['lot5501002x', /批號/],
    ['see 20310310_8642_777-1_100 9 times', /產品編號/],
  ];
  for (const [replacement, label] of caught) {
    const result = convert(source.root, review(source.root, replacing('更換模具', replacement)).file);
    refusedWithoutOutput(result, new RegExp(`外洩檢查沒過[${BSLASH}s${BSLASH}S]*sop_knowledge${BSLASH}.csv：${label.source}`));
  }
  // What only looks like it: the digits inside a longer number, and another decimal.
  for (const replacement of ['speed 18642 rpm', 'speed 8642.5 rpm', 'ratio 1.8642', '共 86420 件']) {
    const result = convert(source.root, review(source.root, replacing('更換模具', replacement)).file);
    assert.equal(result.code, 0, `${replacement}: ${result.err}`);
  }
});

test('the earliest of very many dates is found without handing them all to one call', () => {
  // Math.min(...dates) throws a RangeError from about a hundred and fifty thousand values on: a large table could not even get its review file.
  const many = Array.from({ length: 400000 }, (_, i) => 1000 + ((i * 7919) % 399989));
  many[123456] = 7;
  assert.equal(least(many), 7);
  assert.equal(least([]), Infinity);
  assert.throws(() => Math.min(...many), RangeError, 'the reason this function exists');
  for (const name of ['analysis-inputs.mjs', 'deidentify.mjs', 'lib.mjs']) {
    const code = readFileSync(path.resolve(path.dirname(CLI), name), 'utf8').split('\n').filter(line => !line.trim().startsWith('//')).join('\n');
    assert.ok(!/Math\.(min|max)\(\.\.\.|\.push\(\.\.\.|\.apply\(/.test(code), `${name} spreads an array into the arguments of a call`);
  }
});

test('a measurement kept in a case is the cell of the table it was copied from, after the run as before it', () => {
  // The difference column is computed again from the two converted columns of its row; a value written 8001 in the case and 8001.0
  // in the table is rounded to another number of decimals. Converted on its own, the case would be one off the table.
  // Sixty rows, each with a case that holds the difference of its row, so that converting on its own cannot pass by luck.
  const source = makeSource((files, paths) => {
    files[paths.baseline] = editTable(files[paths.baseline], (rows, column) => { rows[0][column('Slitting speed')] = '8001.0'; });
    const [header, ...rows] = parseCsv(files[paths.baseline]);
    const template = JSON.parse(files[paths.records].split('\r\n')[0]);
    const records = rows.map((row, r) => {
      const record = structuredClone(template);
      record.event_id = `0000aaaa-1111-2222-3333-${String(r).padStart(12, '0')}`;
      record.summary.categorical['Produce_No._or_Semi_produce_No.'] = row[header.indexOf('Produce_No.')];
      record.summary.anomaly_features = ['Thickness diff'];
      record.summary.anomaly_measurements = { 'Thickness diff': { T2_score: 1, SPE_score: 1, csv_measurement: Number(row[header.indexOf('Thickness diff')]) } };
      if (r === 0) record.summary.anomaly_measurements['Slitting speed'] = { T2_score: 1, SPE_score: 1, csv_measurement: 8001 };
      return record;
    });
    files[paths.records] = records.map(r => JSON.stringify(r)).join('\r\n') + '\r\n';
  }, 60);
  const { file, report } = review(source.root, careful);
  // 61 measurements of the cases above and one of the error case; that last one is not the value of its row.
  assert.match(report.out, /"scaledOrDifference": 62,\s+"foundInTheTables": 61,\s+"onADifferenceColumn": 60/);
  const result = convert(source.root, file);
  assert.equal(result.code, 0, result.err);
  const baseline = table(path.join(result.out, OUT.baseline)), records = jsonl(path.join(result.out, OUT.records));
  for (const [r, record] of records.entries()) assert.equal(record.summary.anomaly_measurements['Thickness diff'].csv_measurement, Number(baseline.get(r, 'Thickness diff')), `row ${r}`);
  assert.equal(records[0].summary.anomaly_measurements['Slitting speed'].csv_measurement, Number(baseline.get(0, 'Slitting speed')));

  // A difference that is in no row of the tables: nothing says whether it was a difference, and there are no two columns to compute it from.
  refusedReport((files, paths) => { files[paths.records] = editCases(files[paths.records], records => { records[0].summary.anomaly_measurements['Thickness diff'] = { T2_score: 1, SPE_score: 1, csv_measurement: 12345 }; }); },
    /csv_measurement：差值欄的量測值在寬表找不到同一筆、數值相同的那一格/);
});

test('brokenEqualities names the measurements that equalled their cell before the run and do not after it', () => {
  assert.deepEqual(brokenEqualities([{ where: 'a', caseValue: '19.2', cellValue: '19.20' }, { where: 'b', caseValue: '19', cellValue: '20' }, { where: 'c', caseValue: '7', cellValue: '7.0' }]), ['b']);
});

test('a case takes the difference of its own row, not of another row that happens to hold the same difference', () => {
  // Forty pairs of rows. The two rows of a pair have the same difference from different upper and lower values, so after the run,
  // where the difference is computed again from the two rounded columns, the two rows often differ by one.
  // Each row has a case. A case that took the first row with an equal value, whatever its product number, would get its neighbour's.
  const source = makeSource((files, paths) => {
    files[paths.baseline] = editTable(files[paths.baseline], (rows, column, header) => {
      const high = header.findIndex(h => h.startsWith('Thicknessss High')), low = header.findIndex(h => h.startsWith('Thicknessss Low'));
      for (const [r, row] of rows.entries()) {
        const pair = Math.floor(r / 2), difference = 200 + pair, upper = r % 2 ? 911 + 13 * pair : 300 + 7 * pair;
        row[high] = String(upper); row[low] = String(upper - difference); row[column('Thickness diff')] = String(difference);
      }
    });
    const [header, ...rows] = parseCsv(files[paths.baseline]);
    const template = JSON.parse(files[paths.records].split('\r\n')[0]);
    files[paths.records] = rows.map((row, r) => {
      const record = structuredClone(template);
      record.event_id = `0000bbbb-1111-2222-3333-${String(r).padStart(12, '0')}`;
      record.summary.categorical['Produce_No._or_Semi_produce_No.'] = row[header.indexOf('Produce_No.')];
      record.summary.anomaly_features = ['Thickness diff'];
      record.summary.anomaly_measurements = { 'Thickness diff': { T2_score: 1, SPE_score: 1, csv_measurement: Number(row[header.indexOf('Thickness diff')]) } };
      return JSON.stringify(record);
    }).join('\r\n') + '\r\n';
  }, 80);
  const result = convert(source.root, review(source.root, careful).file);
  assert.equal(result.code, 0, result.err);
  const baseline = table(path.join(result.out, OUT.baseline)), records = jsonl(path.join(result.out, OUT.records));
  assert.equal(records.length, 80);
  for (const [r, record] of records.entries()) assert.equal(record.summary.anomaly_measurements['Thickness diff'].csv_measurement, Number(baseline.get(r, 'Thickness diff')), `row ${r}`);
  // The data does tell the two readings apart: in some pair the two rows ended with different differences.
  const apart = [...Array(40).keys()].filter(pair => baseline.get(2 * pair, 'Thickness diff') !== baseline.get(2 * pair + 1, 'Thickness diff')).length;
  assert.ok(apart > 0, 'no pair of rows differs after this run, so this run could not have shown a case taking the wrong row');
});
