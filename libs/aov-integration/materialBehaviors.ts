import type { BoundaryDef, NodeCategory, PortDef } from '../aov-core';
import { materialTypeId, SINK_DIRECTIONS, type NodeBehavior, type SinkDirection } from './projectDetails';

// What a business setting becomes in aov-core terms. Pick is the flow's source and a stock-in or ship-out is its sink;
// the directions are one category that differ only in what lies beyond the boundary: a warehouse (an ordinary stock-in and a rework
// stock-in share it; the node note below tells them apart), a customer, the outside, or scrap.
export const SINK_BOUNDARY: Record<SinkDirection, BoundaryDef['kind']> = {
  'stock-in': 'warehouse', rework: 'warehouse', 'ship-customer': 'customer', 'ship-external': 'external', scrap: 'scrap',
};

export interface NodeShape { category: Extract<NodeCategory, 'source' | 'sink' | 'measure' | 'transform'>; boundary?: BoundaryDef; inputs: PortDef[]; outputs: PortDef[] }

// What the project file has no place for goes into the node's description, in one convention for both cases (D249):
//  - a process node is a transform; the note carries its operation key ("加工操作：<key>");
//  - a rework stock-in is an ordinary warehouse sink; the note marks it ("回鍋入庫").
// Reading is the same code: only a note of the right shape on the right kind of node counts, so a project from elsewhere, which has no
// such note, reads back as it is (an 'exception' end is not taken for rework, a plain warehouse end stays an ordinary stock-in). Take
// the note off and a rework stock-in reads back as an ordinary one: the rework check no longer applies to it, and nothing says so.
// The operation's name and the rework table stay in the details (a project file cannot hold them).
export type NodeNote = { kind: 'process'; operation: string } | { kind: 'rework' };
const OPERATION_NOTE = '加工操作：';
const REWORK_NOTE = '回鍋入庫';
/** The note a behavior needs in the project file, if any. */
export function noteOf(behavior: NodeBehavior): string | undefined {
  if (behavior.kind === 'process') return `${OPERATION_NOTE}${behavior.operation}`;
  if (behavior.kind === 'sink' && behavior.direction === 'rework') return REWORK_NOTE;
  return undefined;
}
/** The note read back from a node's description; text that is not exactly one of the two shapes is not a note. */
export function readNote(description: string | undefined): NodeNote | undefined {
  if (description === REWORK_NOTE) return { kind: 'rework' };
  if (description?.startsWith(OPERATION_NOTE) && description.length > OPERATION_NOTE.length) return { kind: 'process', operation: description.slice(OPERATION_NOTE.length) };
  return undefined;
}

export const PICK_OUT_PORT = 'out';
export const SINK_IN_PORT = 'in';

export function shapeOf(behavior: NodeBehavior): NodeShape {
  const type = materialTypeId(behavior.material);
  if (behavior.kind === 'pick') {
    return { category: 'source', boundary: { kind: 'warehouse', location: behavior.location }, inputs: [], outputs: [{ id: PICK_OUT_PORT, type, role: 'main' }] };
  }
  if (behavior.kind === 'process') {
    // Transform is the aov-core category for work done to the material. The operation itself stays in the details (the project file has no place for it).
    return { category: 'transform', inputs: [{ id: SINK_IN_PORT, type }], outputs: [{ id: PICK_OUT_PORT, type, role: 'main' }] };
  }
  if (behavior.kind === 'fill') {
    // Measure is the aov-core category for "material passes through while information is recorded": the form is the record.
    return { category: 'measure', inputs: [{ id: SINK_IN_PORT, type }], outputs: [{ id: PICK_OUT_PORT, type, role: 'main' }] };
  }
  if (behavior.direction === '') throw new Error('shapeOf needs a checked behavior: the stock-in or ship-out direction is not chosen');
  return { category: 'sink', boundary: { kind: SINK_BOUNDARY[behavior.direction], location: behavior.location }, inputs: [{ id: SINK_IN_PORT, type }], outputs: [] };
}

export function behaviorLabel(behavior: NodeBehavior): string {
  if (behavior.kind === 'pick') return '領料';
  if (behavior.kind === 'fill') return '填單';
  if (behavior.kind === 'process') return '加工';
  return behavior.direction === '' ? '入庫或出庫' : SINK_DIRECTIONS[behavior.direction];
}
