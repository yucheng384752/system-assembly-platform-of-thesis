import { isUnit, unitDim, type Dimension } from '../aov-core';
import { FORM_ID_PATTERN, KEY_PATTERN } from './formLibrary';
import { checkRequirement, type FormRequirement } from './formRequirement';

// What the canvas does not say: which material flows through a node and how the node touches the outside world.
// Kept apart from the canvas document, keyed by canvas node id, so the canvas format does not change.
export const MATERIAL_DIMENSIONS = ['count', 'mass', 'volume', 'length', 'area'] as const satisfies readonly Dimension[];
export type MaterialDimension = (typeof MATERIAL_DIMENSIONS)[number];
export interface MaterialType {
  /** English identifier; the type id in the project is `lot.<key>`. */
  key: string;
  name: string;
  dimension: MaterialDimension;
  /** The unit this material is counted in; must belong to the dimension. */
  baseUnit: string;
}

// D249: 'rework' is a stock-in into a rework warehouse (the flow ends there; a new work order later picks from the same location and
// material), 'scrap' is a ship-out to scrap. Neither is a line back on the canvas: the loop is cut at the warehouse boundary.
export type SinkDirection = 'stock-in' | 'rework' | 'ship-customer' | 'ship-external' | 'scrap';
export const SINK_DIRECTIONS: Record<SinkDirection, string> = {
  'stock-in': '入庫', rework: '入庫（回鍋）', 'ship-customer': '出庫（給客戶）', 'ship-external': '出庫（到外部）', scrap: '出庫（報廢）',
};
/** A kind of work done to a material (D249); the key is what the rework table and the process nodes refer to. */
export interface Operation { key: string; name: string }
/** Whether a material that went through an operation can still be taken back into stock for rework. Declared cell by cell, never defaulted. */
export interface ReworkRule { material: string; operation: string; reworkable: boolean }
export type NodeBehavior =
  /** 領料: material enters the flow from a warehouse, which is the flow's boundary. */
  | { kind: 'pick'; location: string; material: string }
  /** 入庫 / 出庫: material leaves the flow; the direction says to where. */
  | { kind: 'sink'; direction: SinkDirection | ''; location: string; material: string }
  /** 加工: the material is worked on in this node; which operation decides whether it can be reworked afterwards (D249). */
  | { kind: 'process'; material: string; operation: string }
  /** 填單: material passes through while a form is filled in (e.g. the stock-in slip before stocking in). Aov-core ends cannot carry a form, so this is its own step. */
  | { kind: 'fill'; material: string; form: string; requires: FormRequirement };
// '' (direction, and the empty location or material of a node being filled in) is a form not yet complete:
// checkProjectDetails reports it, and nothing converts a project while it is reported.

// Version 2 (D249) adds the operations and the rework table. A version 1 file loads as a version 2 with both empty (upgradeProjectDetails).
export interface ProjectDetails { format: 'composer-project-details'; version: 2; materials: MaterialType[]; operations: Operation[]; rework: ReworkRule[]; nodes: Record<string, NodeBehavior> }
export interface DetailIssue { code: string; message: string; nodeId?: string; field?: string }

export const emptyProjectDetails: ProjectDetails = { format: 'composer-project-details', version: 2, materials: [], operations: [], rework: [], nodes: {} };
// A flow that replaces the one on the canvas (an imported flow file, an example) brings its own nodes. Node settings are
// looked up by node identifier, and identifiers repeat from one flow to the next (node-1, node-2), so settings left
// behind would be applied to nodes they were never made for. Material types are not tied to a node and stay.
export const withoutNodeSettings = (details: ProjectDetails): ProjectDetails => ({ ...details, nodes: {} });
// An edit on the canvas that takes nodes away takes their settings with them: the next node made on the canvas is given
// the lowest free identifier, which is the one just freed, and would otherwise start with the deleted node's settings.
// Only identifiers that were on the canvas before the edit are touched; settings loaded from a file for nodes that are
// not there (orphanNodeIds) stay as they are.
export function withoutRemovedNodes(details: ProjectDetails, before: Iterable<string>, after: Iterable<string>): ProjectDetails {
  const kept = new Set(after);
  const removed = [...before].filter(id => !kept.has(id) && id in details.nodes);
  if (!removed.length) return details;
  return { ...details, nodes: Object.fromEntries(Object.entries(details.nodes).filter(([id]) => !removed.includes(id))) };
}
export const materialTypeId = (key: string) => `lot.${key}`;

// A location is an address in plans and orders, not prose; ASCII for the same reason field keys are (contract 5, no normalization).
export const LOCATION_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]*$/;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

function checkMaterial(raw: unknown, index: number): DetailIssue[] {
  if (!isObject(raw)) return [{ code: 'material-shape', message: `第 ${index + 1} 個物料型別必須是一個物件。` }];
  const label = isText(raw.name) ? `物料型別「${raw.name}」` : `第 ${index + 1} 個物料型別`;
  const issues: DetailIssue[] = [];
  const add = (code: string, message: string) => issues.push({ code, message: `${label}${message}` });
  if (typeof raw.key !== 'string' || !KEY_PATTERN.test(raw.key)) add('material-key', '的識別碼只能用英文字母、數字與底線，且不可以數字開頭。');
  if (!isText(raw.name)) add('material-name', '沒有名稱。');
  if (!MATERIAL_DIMENSIONS.includes(raw.dimension as MaterialDimension)) { add('material-dimension', '的量綱不明。'); return issues; }
  if (typeof raw.baseUnit !== 'string' || !isUnit(raw.baseUnit)) add('material-unit', `的單位「${String(raw.baseUnit)}」不是已知的單位。`);
  else if (unitDim(raw.baseUnit) !== raw.dimension) add('material-unit', `的單位「${raw.baseUnit}」與所選的量綱不符。`);
  return issues;
}

// label: what the person reading the message calls the node (its name on the canvas); the identifier when no name is known.
function checkBehavior(nodeId: string, raw: unknown, materials: Set<string>, operations: Set<string>, label: string): DetailIssue[] {
  if (!isObject(raw)) return [{ code: 'behavior-shape', message: `節點「${label}」的物料流設定必須是一個物件。`, nodeId }];
  const issues: DetailIssue[] = [];
  const add = (code: string, message: string, field?: string) => issues.push({ code, message: `節點「${label}」${message}`, nodeId, field });
  if (raw.kind !== 'pick' && raw.kind !== 'sink' && raw.kind !== 'fill' && raw.kind !== 'process') return [{ code: 'behavior-kind', message: `節點「${label}」的物料流類別不明。`, nodeId }];
  if (raw.kind === 'sink' && !(typeof raw.direction === 'string' && Object.hasOwn(SINK_DIRECTIONS, raw.direction))) add('behavior-direction', '尚未選擇入庫或出庫的方向。', 'direction');
  if (raw.kind !== 'fill' && raw.kind !== 'process' && (typeof raw.location !== 'string' || !LOCATION_PATTERN.test(raw.location))) add('behavior-location', '的倉位代碼只能用英文字母開頭，含英文、數字、底線、句點與連字號。', 'location');
  if (typeof raw.material !== 'string' || !materials.has(raw.material)) add('behavior-material', '選擇的物料型別不存在。', 'material');
  if (raw.kind === 'process' && (typeof raw.operation !== 'string' || !operations.has(raw.operation))) add('behavior-operation', '尚未選擇加工操作，或選擇的加工操作不存在。', 'operation');
  if (raw.kind === 'fill') {
    if (typeof raw.form !== 'string' || !FORM_ID_PATTERN.test(raw.form)) add('behavior-form', '尚未選擇要填的表單。', 'form');
    issues.push(...checkRequirement(raw.requires, { nodeId: label }).map(i => ({ code: i.code, message: i.message, nodeId, field: i.field })));
  }
  return issues;
}

// names: node identifier to the name shown on the canvas. A screen that has the flow passes it so messages name the node the
// way the person sees it; a file checked on its own has no flow, and the identifier is all there is.
export function checkProjectDetails(raw: unknown, names?: ReadonlyMap<string, string>): DetailIssue[] {
  if (!isObject(raw)) return [{ code: 'details-shape', message: '專案細項檔必須是一個物件。' }];
  if (raw.format !== 'composer-project-details') return [{ code: 'details-format', message: '這不是專案細項檔。' }];
  if (raw.version !== 1 && raw.version !== 2) return [{ code: 'details-version', message: `不支援的專案細項檔版本：${String(raw.version)}。` }];
  // A version 1 file has no operations or rework table, so it is the same as a version 2 with both empty. One that carries
  // something version 2 introduced says it is the wrong version; reading it as 1 would drop that without a word.
  if (raw.version === 1) {
    const newer = Object.values(isObject(raw.nodes) ? raw.nodes : {}).some(b => isObject(b) && (b.kind === 'process' || b.direction === 'rework' || b.direction === 'scrap'));
    if ('operations' in raw || 'rework' in raw || newer) return [{ code: 'details-version', message: '這份專案細項檔標示為第 1 版，卻含有第 2 版才有的加工操作、可重工對照表、加工節點或回鍋與報廢方向；請把版本改為 2。' }];
  }
  const file: Record<string, unknown> = raw.version === 1 ? { ...raw, operations: [], rework: [] } : raw;
  if (!Array.isArray(file.materials) || !isObject(file.nodes)) return [{ code: 'details-shape', message: '專案細項檔缺少物料型別或節點的清單。' }];
  if (!Array.isArray(file.operations) || !Array.isArray(file.rework)) return [{ code: 'details-shape', message: '專案細項檔缺少加工操作或可重工對照表的清單。' }];
  const issues = file.materials.flatMap(checkMaterial);
  const keys = new Set<string>();
  for (const material of file.materials) {
    const key = isObject(material) ? material.key : undefined;
    if (typeof key !== 'string') continue;
    if (keys.has(key)) issues.push({ code: 'material-duplicate', message: `物料型別識別碼「${key}」重複，無法決定使用哪一個。` });
    keys.add(key);
  }
  const operationKeys = new Set<string>();
  const shownName = (list: unknown[], key: unknown) => { const hit = list.find(x => isObject(x) && x.key === key); return isObject(hit) && isText(hit.name) ? hit.name : String(key); };
  file.operations.forEach((operation, index) => {
    if (!isObject(operation)) { issues.push({ code: 'operation-shape', message: `第 ${index + 1} 個加工操作必須是一個物件。` }); return; }
    const label = isText(operation.name) ? `加工操作「${operation.name}」` : `第 ${index + 1} 個加工操作`;
    if (typeof operation.key !== 'string' || !KEY_PATTERN.test(operation.key)) issues.push({ code: 'operation-key', message: `${label}的識別碼只能用英文字母、數字與底線，且不可以數字開頭。` });
    else if (operationKeys.has(operation.key)) issues.push({ code: 'operation-duplicate', message: `加工操作識別碼「${operation.key}」重複，無法決定使用哪一個。` });
    else operationKeys.add(operation.key);
    if (!isText(operation.name)) issues.push({ code: 'operation-name', message: `${label}沒有名稱。` });
  });
  const cells = new Set<string>();
  file.rework.forEach((rule, index) => {
    if (!isObject(rule)) { issues.push({ code: 'rework-shape', message: `可重工對照表的第 ${index + 1} 格必須是一個物件。` }); return; }
    const label = `可重工對照表（物料「${shownName(file.materials as unknown[], rule.material)}」、加工「${shownName(file.operations as unknown[], rule.operation)}」）`;
    if (typeof rule.material !== 'string' || !keys.has(rule.material)) issues.push({ code: 'rework-material', message: `${label}選擇的物料型別不存在。` });
    if (typeof rule.operation !== 'string' || !operationKeys.has(rule.operation)) issues.push({ code: 'rework-operation', message: `${label}選擇的加工操作不存在。` });
    if (typeof rule.reworkable !== 'boolean') issues.push({ code: 'rework-value', message: `${label}必須明確標示可重工或不可重工，不採預設值。` });
    const cell = `${String(rule.material)}\u0000${String(rule.operation)}`;
    if (cells.has(cell)) issues.push({ code: 'rework-duplicate', message: `${label}重複宣告，無法決定使用哪一個。` });
    cells.add(cell);
  });
  for (const [nodeId, behavior] of Object.entries(file.nodes)) issues.push(...checkBehavior(nodeId, behavior, keys, operationKeys, names?.get(nodeId) || nodeId));
  return issues;
}

export const PROJECT_DETAILS_FILE = 'project-details.json';
export const isEmptyProjectDetails = (details: ProjectDetails) => !details.materials.length && !details.operations.length && !details.rework.length && !Object.keys(details.nodes).length;
/** A checked file of version 1 or 2, as a version 2 (a version 1 file has no operations or rework table). */
export const upgradeProjectDetails = (raw: ProjectDetails | (Omit<ProjectDetails, 'version' | 'operations' | 'rework'> & { version: 1 })): ProjectDetails => raw.version === 2 ? raw : { ...raw, version: 2, operations: [], rework: [] };
export const exportProjectDetails = (details: ProjectDetails) => JSON.stringify(details, null, 2) + '\n';

export type DetailsParse = { ok: true; details: ProjectDetails } | { ok: false; errors: string[] };
/** A candidate only: the caller keeps what it has until the whole file passes. */
export function parseProjectDetails(text: string): DetailsParse {
  let raw: unknown;
  try { raw = JSON.parse(text.replace(/^﻿/, '')); } catch { return { ok: false, errors: ['專案細項檔必須是有效的 JSON。'] }; }
  const issues = checkProjectDetails(raw);
  return issues.length ? { ok: false, errors: issues.map(i => i.message) } : { ok: true, details: upgradeProjectDetails(raw as Parameters<typeof upgradeProjectDetails>[0]) };
}

/** Settings whose node is no longer on the canvas: kept in the file, but they describe nothing. */
export function orphanNodeIds(details: ProjectDetails, nodeIds: Set<string>): string[] {
  return Object.keys(details.nodes).filter(id => !nodeIds.has(id)).sort();
}
