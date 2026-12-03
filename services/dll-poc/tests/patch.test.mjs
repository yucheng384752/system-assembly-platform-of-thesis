// PoC-1 (D245), Composer side: a Recipe patch must say exactly what a new system package would have delivered, and name
// everything it cannot make take effect.
import assert from 'node:assert/strict';
import { constants, generateKeyPairSync, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { deliveredForms } from '../../package/delivered-forms.mjs';
import { canonical, diffFlows, formStamp, makePatch, patchBytes, signPatch } from '../patch/recipe-patch.mjs';
import { diffGraphs } from '../../../libs/kit-changelog/index.ts';

/** The root key's padding (scripts/security/lib.mjs). */
const PSS = { padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 };
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const v1Bytes = readFileSync(path.join(repository, 'fixtures/aov-merge/b/v5.valid.json'));
const v1 = JSON.parse(String(v1Bytes));

/** The AoV after an update: a field renamed and an option-free text field given options (form 1), a new optional field
 * (form 2), a new form, a removed form, a renamed node, a new edge, a node given an action, another node given params. */
function updated() {
  const doc = structuredClone(v1);
  doc.forms[0].fields[1].name = '工單編號';
  doc.forms[1].fields.push({ id: 'new-field', name: '備註', type: 'text', required: false, isKey: false });
  doc.forms.push({ id: 'new-form', name: '新表單', fields: [{ id: 'lot', name: '批號', type: 'text', required: true, isKey: true }] });
  doc.forms = doc.forms.filter((/** @type {{id: string}} */ f) => f.id !== 'example-form-5');
  const nodes = doc.graphs[0].nodes;
  nodes.find((/** @type {{id: string}} */ n) => n.id === 'example-node-2').name = '領料（含點收）';
  nodes.find((/** @type {{id: string}} */ n) => n.id === 'example-node-3').actionId = 'some-action';
  nodes.find((/** @type {{id: string}} */ n) => n.id === 'example-node-4').params = { speed: 3 };
  doc.graphs[0].edges.push({ id: 'new-edge', from: 'example-node', to: 'example-node-3' });
  for (const n of nodes) if (n.formId === 'example-form-5') n.formId = null;
  return doc;
}
const v2Bytes = Buffer.from(JSON.stringify(updated(), null, 2));

test('only forms whose delivered definition changes are in the patch, as add or update with the base they start from', async () => {
  const patch = await makePatch(v1Bytes, v2Bytes, { systemId: 'demo' });
  assert.deepEqual(patch.forms.map((/** @type {{op: string, code: string}} */ f) => `${f.op} ${f.code}`), ['update example-form', 'update example-form-2', 'add new-form']);
  const before = new Map([...deliveredForms(v1Bytes).entries].map(([, data]) => { const d = JSON.parse(String(data)); return [d.code, d]; }));
  const after = new Map([...deliveredForms(v2Bytes).entries].map(([, data]) => { const d = JSON.parse(String(data)); return [d.code, d]; }));
  for (const item of patch.forms) {
    // Exactly what a new system package would carry (D229), so the system cannot tell a patch from a re-installation.
    assert.deepEqual(item.definition, after.get(item.code));
    assert.equal(item.targetStamp, formStamp(after.get(item.code)));
    assert.equal(item.baseStamp, item.op === 'add' ? null : formStamp(before.get(item.code)));
  }
});

test('what a patch cannot make take effect is listed with its level, never dropped', async () => {
  const patch = await makePatch(v1Bytes, v2Bytes, { systemId: 'demo' });
  const levels = patch.notApplied.map((/** @type {{level: string, what: string}} */ n) => `${n.level} ${n.what}`);
  assert.ok(levels.some((/** @type {string} */ l) => l.startsWith('L3 刪除表單 example-form-5')), levels.join('\n'));
  assert.ok(levels.some((/** @type {string} */ l) => l.startsWith('L6 ') && l.includes('example-node-3')), levels.join('\n'));
  assert.ok(levels.some((/** @type {string} */ l) => l.startsWith('L4 ') && l.includes('example-node-4')), levels.join('\n'));
});

test('node changes keep the NodeChange shape and order of libs/kit-changelog, with the graph they belong to', async () => {
  const { nodes, edges } = diffFlows(v1, updated());
  assert.deepEqual(nodes.map(n => `${n.op} ${n.nodeId}`), ['edit example-node-2', 'edit example-node-3', 'edit example-node-4', 'edit example-node-6']);
  assert.deepEqual(nodes[0].fields, { name: { before: '領料', after: '領料（含點收）' } });
  assert.deepEqual(edges, [{ graphId: v1.graphs[0].id, op: 'add', from: 'example-node', to: 'example-node-3', kind: 'sequence' }]);
  // The same keys as kit-changelog's edit entry (op, nodeId, nodeName, fields), plus graphId.
  const reference = diffGraphs({ nodes: [{ id: 'a', name: 'x', capabilityIds: [] }], edges: [] }, { nodes: [{ id: 'a', name: 'y', capabilityIds: [] }], edges: [] }).nodes[0];
  assert.deepEqual(Object.keys(nodes[0]).filter(k => k !== 'graphId').sort(), Object.keys(reference).sort());
  const add = diffFlows({ graphs: [] }, { graphs: [{ id: 'g', nodes: [{ id: 'n', name: 'N' }], edges: [] }] }).nodes[0];
  const remove = diffFlows({ graphs: [{ id: 'g', nodes: [{ id: 'n', name: 'N' }], edges: [] }] }, { graphs: [] }).nodes[0];
  assert.deepEqual([add.op, 'after' in add, remove.op, 'before' in remove], ['add', true, 'remove', true]);
});

test('an unchanged AoV gives an empty patch, and the same inputs always give the same bytes', async () => {
  const empty = await makePatch(v1Bytes, v1Bytes, { systemId: 'demo' });
  assert.deepEqual([empty.forms, empty.nodes, empty.edges, empty.notApplied], [[], [], [], []]);
  assert.deepEqual(patchBytes(await makePatch(v1Bytes, v2Bytes, { systemId: 'demo' })), patchBytes(await makePatch(v1Bytes, v2Bytes, { systemId: 'demo' })));
});

test('a form the system cannot hold stops the patch the way it stops the assembler', async () => {
  const broken = updated();
  broken.forms[0].fields[0].validation = { maxLength: 10 };
  await assert.rejects(makePatch(v1Bytes, Buffer.from(JSON.stringify(broken)), { systemId: 'demo' }), /最大長度/);
});

test('the patch is signed as exact bytes', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });   // test key, never stored
  const bytes = patchBytes(await makePatch(v1Bytes, v2Bytes, { systemId: 'demo' }));
  const signature = Buffer.from(signPatch(bytes, /** @type {string} */ (privateKey.export({ type: 'pkcs8', format: 'pem' }))).trim(), 'base64');
  assert.ok(verify('sha256', bytes, { key: publicKey, ...PSS }, signature));
  assert.equal(verify('sha256', Buffer.from(String(bytes).replace('"demo"', '"other"')), { key: publicKey, ...PSS }, signature), false);
});

test('canonical JSON matches what the system hashes: sorted keys, no spaces, characters unescaped', () => {
  assert.equal(canonical({ b: [1, true, null], a: '批號 "x"' }), '{"a":"批號 \\"x\\"","b":[1,true,null]}');
});

test('a node may hold a fraction (durationMin, params): the flow comparison takes it, the form fingerprint still refuses one', async () => {
  const withFraction = structuredClone(v1);
  withFraction.graphs[0].nodes[0].durationMin = 1.5;
  const before = Buffer.from(JSON.stringify(withFraction));
  // The same document twice: nothing changed, so the patch is empty, not an error about form definitions.
  const unchanged = await makePatch(before, before, { systemId: 'demo' });
  assert.deepEqual([unchanged.forms, unchanged.nodes, unchanged.edges], [[], [], []]);
  const later = structuredClone(withFraction);
  later.graphs[0].nodes[0].durationMin = 2.25;
  const changed = await makePatch(before, Buffer.from(JSON.stringify(later)), { systemId: 'demo' });
  assert.deepEqual(changed.nodes.map((/** @type {any} */ c) => c.fields), [{ durationMin: { before: 1.5, after: 2.25 } }]);
  // Key order alone is not a change.
  assert.deepEqual(diffFlows({ graphs: [{ id: 'g', nodes: [{ id: 'n', params: { a: 1, b: 0.5 } }] }] },
    { graphs: [{ id: 'g', nodes: [{ id: 'n', params: { b: 0.5, a: 1 } }] }] }).nodes, []);
  assert.throws(() => canonical({ max: 1.5 }), /非整數/);
});
