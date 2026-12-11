// Reads a composer-aov-list document of version 5 to 10 into the one small structure the test generator needs.
// Written apart from Composer's own reader on purpose: expectations derived here must not share code with the code under test.

export const MIN_VERSION = 5;
export const MAX_VERSION = 10;

/** @typedef {{id: string, name: string, type: string, required: boolean, isKey: boolean, layer: 'record' | 'item', sourceName: string | null, validation: Record<string, any>}} FlowField */
/** @typedef {{id: string, name: string, fields: FlowField[]}} FlowForm */
/** @typedef {{declaration: string, reasonCode: string}} FlowUnsupported */
/** @typedef {{version: number, actionIds: string[], forms: FlowForm[], relations: {id: string, from: any, to: any}[], unsupported: FlowUnsupported[]}} Flow */

/** @param {unknown} value @returns {value is Record<string, any>} */
const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);

/** @param {unknown} doc @returns {Flow} */
export function normalizeFlow(doc) {
  if (!isObject(doc) || doc.format !== 'composer-aov-list') throw new Error('不是流程文件（format 必須是 composer-aov-list）');
  const version = doc.version;
  if (!Number.isInteger(version) || version < MIN_VERSION || version > MAX_VERSION) {
    throw new Error(`不支援的流程文件版本：${String(version)}（支援 ${MIN_VERSION} 至 ${MAX_VERSION}）`);
  }
  if (!Array.isArray(doc.graphs) || !Array.isArray(doc.forms) || !Array.isArray(doc.relations)) throw new Error('流程文件缺少 graphs、forms 或 relations');

  /** @type {Set<string>} */
  const actions = new Set();
  /** @type {FlowUnsupported[]} */
  const unsupported = [];
  for (const graph of doc.graphs) {
    for (const node of graph.nodes ?? []) {
      if (node.actionId) actions.add(node.actionId);
      if (node.actionId && isObject(node.params) && Object.keys(node.params).length) {
        unsupported.push({ declaration: `graph[${graph.id}].node[${node.id}].params`, reasonCode: 'action-params' });
      }
      if (isObject(node.childGraphByLine) && Object.keys(node.childGraphByLine).length) {
        unsupported.push({ declaration: `graph[${graph.id}].node[${node.id}].childGraphByLine`, reasonCode: 'flow-v9-pending' });
      }
      if (node.allowConcession) unsupported.push({ declaration: `graph[${graph.id}].node[${node.id}].allowConcession`, reasonCode: 'flow-v9-pending' });
    }
    for (const edge of graph.edges ?? []) {
      if (edge.condition) unsupported.push({ declaration: `graph[${graph.id}].edge[${edge.id}].condition`, reasonCode: 'flow-v9-pending' });
    }
  }
  if (Array.isArray(doc.lines) && doc.lines.length) unsupported.push({ declaration: 'flow.lines', reasonCode: 'flow-v9-pending' });

  const forms = doc.forms.map(/** @param {any} form */ form => ({
    id: form.id, name: form.name,
    fields: (form.fields ?? []).map(/** @param {any} field */ field => ({
      id: field.id, name: field.name, type: field.type, required: field.required === true, isKey: field.isKey === true,
      layer: field.layer === 'item' ? 'item' : 'record', sourceName: typeof field.sourceName === 'string' ? field.sourceName : null,
      validation: isObject(field.validation) ? field.validation : {},
    })),
  }));
  const relations = doc.relations.map(/** @param {any} relation */ relation => ({ id: relation.id, from: relation.from, to: relation.to }));
  return { version, actionIds: [...actions].sort(), forms, relations, unsupported };
}
