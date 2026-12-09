import type { BoundaryDef, NodeCategory, PortDef } from '../aov-core';
import { materialTypeId, SINK_DIRECTIONS, type NodeBehavior, type SinkDirection } from './projectDetails';

// What a business setting becomes in aov-core terms. Pick is the flow's source and a stock-in or ship-out is its sink;
// the directions are one category that differ only in what lies beyond the boundary: a warehouse, a rework warehouse (the 'exception'
// boundary, which is how a rework stock-in is told apart from an ordinary one in the project file), a customer, the outside, or scrap.
export const SINK_BOUNDARY: Record<SinkDirection, BoundaryDef['kind']> = {
  'stock-in': 'warehouse', rework: 'exception', 'ship-customer': 'customer', 'ship-external': 'external', scrap: 'scrap',
};

export interface NodeShape { category: Extract<NodeCategory, 'source' | 'sink' | 'measure' | 'transform'>; boundary?: BoundaryDef; inputs: PortDef[]; outputs: PortDef[] }

// A process node is a transform in the project file, which has no place for the operation; it goes into the node's description so the
// project reads back the same. The operation's name and the rework table stay in the details (a project file cannot hold them).
const OPERATION_NOTE = '加工操作：';
export const operationNote = (operation: string) => `${OPERATION_NOTE}${operation}`;
export const operationOfNote = (description: string | undefined): string | undefined => description?.startsWith(OPERATION_NOTE) ? description.slice(OPERATION_NOTE.length) : undefined;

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
