// PoC-1 (D245), Composer side: the difference between two versions of a flow document as a signed Recipe patch that a
// deployed system can apply without re-assembly. Forms are converted by the same deliveredForms() the assembler uses (D229),
// so a patch carries exactly the definitions a new system package would. Not wired into the Composer screens.
// See docs/dll-adaptation.md section 4 and services/dll-poc/schemas/recipe-patch.schema.json.
import { constants, createHash, createPrivateKey, sign as signBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { DELIVERED_DIR, deliveredForms } from '../../package/delivered-forms.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
/** @param {Buffer | string} data */
const sha256 = data => createHash('sha256').update(data).digest('hex');

/** JSON as Python's json.dumps(sort_keys=True, separators=(",", ":"), ensure_ascii=False) writes it, for the values a form
 * definition holds (strings, booleans, null, arrays, objects). @param {unknown} value @returns {string} */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const object = /** @type {Record<string, unknown>} */ (value);
    return `{${Object.keys(object).sort().map(key => `${JSON.stringify(key)}:${canonical(object[key])}`).join(',')}}`;
  }
  if (typeof value === 'number' && !Number.isInteger(value)) throw new Error('表單定義不應含非整數的數字（上下限是文字）');
  return JSON.stringify(value);
}

/** The fingerprint a delivered version records (platform-core-kit form_data/delivered.py stamp()); the patch's base and target
 * are compared with it on the system. @param {{name: string, recordFields: unknown, itemFields: unknown, uniqueKeyFields: unknown}} form */
export function formStamp(form) {
  const picked = { name: form.name, recordFields: form.recordFields, itemFields: form.itemFields, uniqueKeyFields: form.uniqueKeyFields };
  return 'delivery sha256:' + sha256(Buffer.from(canonical(picked), 'utf8'));
}

/** @param {Buffer | string} bytes @returns {Map<string, any>} code -> definition */
function formsOf(bytes) {
  const { entries } = deliveredForms(bytes);
  const out = new Map();
  for (const [name, data] of entries) out.set(path.posix.basename(name, '.json'), JSON.parse(String(data)));
  if ([...entries.keys()].some(name => !name.startsWith(`${DELIVERED_DIR}/`))) throw new Error('表單定義的位置不符');
  return out;
}

const NODE_FIELDS = ['kind', 'name', 'when', 'owner', 'actionId', 'params', 'formId', 'childGraphId', 'durationMin'];
/** What identifies an edge, and what only places it on the canvas; every other key of an edge is content (transferMin,
 * the form a data flow carries, and whatever a later flow format adds), so a change to it is an edit. */
const EDGE_IDENTITY = ['id', 'from', 'to', 'kind'];
/** A graph's own content besides its nodes and edges (its name, and whatever a later flow format adds). */
const GRAPH_PARTS = ['id', 'nodes', 'edges'];
/** The parts of a flow document compared one by one, and the two that are not content of a patch: version is in base and
 * target, layout only places nodes on the canvas and is not delivered to a system. Any other part that differs is named. */
const DOCUMENT_PARTS = ['format', 'graphs', 'forms', 'factories', 'relations', 'version', 'layout'];
/** Flow documents before version 5 keep their flow elsewhere (steps, rootGraphId); a patch from one would look empty. */
const FIRST_VERSION = 5;
/** @param {any} a @param {any} b @param {string[]} skip @returns {Record<string, {before: unknown, after: unknown}>} */
function changedFields(a, b, skip) {
  /** @type {Record<string, {before: unknown, after: unknown}>} */
  const fields = {};
  for (const key of [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].sort()) {
    if (!skip.includes(key) && !same(a?.[key], b?.[key])) fields[key] = { before: a?.[key] ?? null, after: b?.[key] ?? null };
  }
  return fields;
}
/** Key-sorted JSON of any flow value, only to compare two of them. Not canonical(): that one is the fingerprint of a form
 * definition and refuses fractions, which a node may hold (durationMin, params). @param {unknown} value @returns {string} */
const sorted = value => JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]])) : v);
/** @param {unknown} a @param {unknown} b */
const same = (a, b) => sorted(a ?? null) === sorted(b ?? null);
/** @param {any} edge */
const edgeKind = edge => edge.kind === 'dataflow' ? 'dataflow' : 'sequence';
/** @param {[string, unknown]} a @param {[string, unknown]} b */
const byKey = (a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;

/**
 * Node and edge differences per graph. The shape follows libs/kit-changelog NodeChange and EdgeChange (op, nodeId, nodeName,
 * before/after/fields; the same order: additions and edits, then removals), plus graphId, with the fields of a flow node.
 * An edge that stays but whose content changes is an edit with the fields that changed; a graph whose own content changes
 * (its name) is in graphs.
 * @param {any} before @param {any} after
 */
export function diffFlows(before, after) {
  const nodes = [], edges = [], graphList = [];
  const graphs = (/** @type {any} */ doc) => new Map((doc.graphs ?? []).map((/** @type {any} */ g) => [g.id, g]));
  const was = graphs(before), is = graphs(after);
  for (const graphId of [...new Set([...is.keys(), ...was.keys()])].sort()) {
    const a = new Map((was.get(graphId)?.nodes ?? []).map((/** @type {any} */ n) => [n.id, n]));
    const b = new Map((is.get(graphId)?.nodes ?? []).map((/** @type {any} */ n) => [n.id, n]));
    for (const id of [...b.keys()].sort()) {
      const node = b.get(id), old = a.get(id);
      if (!old) { nodes.push({ graphId, op: 'add', nodeId: id, nodeName: node.name, after: node }); continue; }
      /** @type {Record<string, {before: unknown, after: unknown}>} */
      const fields = {};
      for (const key of NODE_FIELDS) if (!same(old[key], node[key])) fields[key] = { before: old[key] ?? null, after: node[key] ?? null };
      if (Object.keys(fields).length) nodes.push({ graphId, op: 'edit', nodeId: id, nodeName: node.name, fields });
    }
    for (const id of [...a.keys()].sort()) if (!b.has(id)) nodes.push({ graphId, op: 'remove', nodeId: id, nodeName: a.get(id).name, before: a.get(id) });
    const key = (/** @type {any} */ e) => `${e.from}\0${e.to}\0${edgeKind(e)}`;
    // Edges are matched by their ends and kind. Two of them alike in one graph cannot be told apart that way, and the
    // second would hide a change to the first, so such a document is refused instead of compared wrongly.
    const keyed = (/** @type {any[]} */ list) => {
      const map = new Map();
      for (const e of list) {
        if (map.has(key(e))) throw new Error(`流程圖 ${graphId} 有兩條起點、終點與種類都相同的連線（${e.from} 到 ${e.to}），差異包無法分辨，請先合併成一條`);
        map.set(key(e), e);
      }
      return map;
    };
    const had = keyed(was.get(graphId)?.edges ?? []);
    const has = keyed(is.get(graphId)?.edges ?? []);
    for (const [k, e] of [...has].sort(byKey)) {
      if (!had.has(k)) { edges.push({ graphId, op: 'add', from: e.from, to: e.to, kind: edgeKind(e) }); continue; }
      const fields = changedFields(had.get(k), e, EDGE_IDENTITY);
      if (Object.keys(fields).length) edges.push({ graphId, op: 'edit', from: e.from, to: e.to, kind: edgeKind(e), fields });
    }
    for (const [k, e] of [...had].sort(byKey)) if (!has.has(k)) edges.push({ graphId, op: 'remove', from: e.from, to: e.to, kind: edgeKind(e) });
    if (was.has(graphId) && is.has(graphId)) {
      const fields = changedFields(was.get(graphId), is.get(graphId), GRAPH_PARTS);
      if (Object.keys(fields).length) graphList.push({ graphId, op: 'edit', fields });
    }
  }
  return { nodes, edges, graphs: graphList };
}

/** What a patch cannot make take effect, named with its level (section 2) so nothing is dropped silently.
 * @param {any} before @param {any} after @param {any[]} nodes @param {string[]} removedForms */
function notApplied(before, after, nodes, removedForms) {
  const out = [];
  for (const code of removedForms) out.push({ level: 'L3', what: `刪除表單 ${code}`, reason: '升級只增不改（D213），刪除表單需要工程師處理' });
  for (const change of nodes) {
    const actions = change.op === 'edit' ? change.fields.actionId : (change.after ?? change.before)?.actionId ? { before: change.before?.actionId ?? null, after: change.after?.actionId ?? null } : null;
    if (actions) out.push({ level: 'L6', what: `節點「${change.nodeName}」（${change.nodeId}）的動作：${actions.before ?? '無'} 改為 ${actions.after ?? '無'}`,
      reason: '動作由 Kit 提供，增減或換動作需要模組替換或完整升級，差異包不處理' });
    if (change.op === 'edit' && change.fields.params) out.push({ level: 'L4', what: `節點「${change.nodeName}」（${change.nodeId}）的動作參數`,
      reason: '動作參數目前組裝與 Kit 都不讀，套用後也不會生效' });
  }
  if (!same(before.factories, after.factories)) out.push({ level: 'L4', what: '工廠與生產邏輯', reason: '工廠計畫有自己的上傳與核准流程，差異包不繞過它' });
  if (!same(before.relations, after.relations)) out.push({ level: 'L5', what: '表單關聯', reason: '表單關聯由完整升級帶入系統（D256），差異包不處理' });
  // Any other part of the document that differs is named as a whole: a patch never looks empty while the content differs.
  for (const key of Object.keys(changedFields(before, after, DOCUMENT_PARTS))) {
    out.push({ level: 'L4', what: `流程文件的「${key}」`, reason: '差異包不認得這一部分，沒有逐項比對，套用後也不會生效' });
  }
  return out;
}

let validate;
async function schema() {
  if (!validate) validate = new Ajv2020({ allErrors: true }).compile(JSON.parse(await readFile(path.join(here, '../schemas/recipe-patch.schema.json'), 'utf8')));
  return validate;
}

/**
 * The patch from the flow document a system was delivered with (base) to a newer one (target).
 * @param {Buffer | string} baseBytes @param {Buffer | string} targetBytes @param {{systemId: string}} options
 */
export async function makePatch(baseBytes, targetBytes, { systemId }) {
  const parse = (/** @type {Buffer | string} */ bytes) => JSON.parse(String(bytes).replace(/^﻿/, ''));
  const before = parse(baseBytes), after = parse(targetBytes);
  for (const [name, doc] of [['已交付的', before], ['新的', after]]) {
    if (!Number.isInteger(doc.version) || doc.version < FIRST_VERSION) throw new Error(`${name}流程文件是第 ${doc.version} 版；差異包只處理第 ${FIRST_VERSION} 版以上的流程文件，請先以 Composer 開啟並另存成目前的版本`);
  }
  const was = formsOf(baseBytes), is = formsOf(targetBytes);
  const forms = [];
  for (const code of [...is.keys()].sort()) {
    const definition = is.get(code), old = was.get(code);
    const targetStamp = formStamp(definition);
    if (old && formStamp(old) === targetStamp) continue;
    forms.push({ op: old ? 'update' : 'add', code, name: definition.name, baseStamp: old ? formStamp(old) : null, targetStamp, definition });
  }
  const { nodes, edges, graphs } = diffFlows(before, after);
  const patch = {
    format: 'composer-recipe-patch', formatVersion: 1, systemId,
    base: { sha256: sha256(baseBytes), version: before.version }, target: { sha256: sha256(targetBytes), version: after.version },
    forms, nodes, edges, graphs, notApplied: notApplied(before, after, nodes, [...was.keys()].filter(code => !is.has(code)).sort()),
  };
  const check = await schema();
  if (!check(patch)) throw new Error(`差異包不符合格式：${JSON.stringify(check.errors)}`);
  return patch;
}

/** @param {unknown} patch */
export const patchBytes = patch => Buffer.from(JSON.stringify(patch, null, 2) + '\n');
/** RSA-PSS-SHA256 with a 32-byte salt, the root key's algorithm (scripts/security/lib.mjs), over the exact bytes, base64.
 * @param {Buffer} bytes @param {string} privateKeyPem */
export const signPatch = (bytes, privateKeyPem) =>
  signBytes('sha256', bytes, { key: createPrivateKey(privateKeyPem), padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }).toString('base64') + '\n';

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [, , base, target, flag, out, systemFlag, systemId, keyFlag, key, ...extra] = process.argv;
    if (!base || !target || flag !== '--out' || !out || systemFlag !== '--system' || !systemId || extra.length
        || (keyFlag !== undefined && (keyFlag !== '--key' || !key))) {
      throw new Error('用法：node services/dll-poc/patch/recipe-patch.mjs <已交付的流程文件> <新的流程文件> --out <差異包.json> --system <systemId> [--key <私鑰 PEM>]'
        + '\n（不給 --key 只寫出未簽章的差異包，到持有私鑰的機器上簽，例如 services/dll-poc/vm/dll.sh sign）');
    }
    const bytes = patchBytes(await makePatch(await readFile(base), await readFile(target), { systemId }));
    await writeFile(out, bytes);
    if (key) await writeFile(`${out}.sig`, signPatch(bytes, await readFile(key, 'utf8')));
    else console.log(`未簽章：${out}.sig 要在持有根私鑰的機器上產生`);
    const patch = JSON.parse(String(bytes));
    console.log(`差異包：表單 ${patch.forms.length} 張、節點變更 ${patch.nodes.length} 筆、連線變更 ${patch.edges.length} 筆、流程圖變更 ${patch.graphs.length} 筆、不套用 ${patch.notApplied.length} 項`);
  } catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
}
