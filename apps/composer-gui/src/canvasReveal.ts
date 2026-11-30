// The node details lie over the right side of the canvas (D239), so a node picked there would open its details and vanish under
// them. These two answer how the canvas has to move so the picked node stays in the part nothing covers (D240).
// All numbers are screen pixels along one axis: left/width describe the node, from/to the uncovered part of the canvas.

// The gap kept between a revealed node and the edge of the uncovered part.
export const REVEAL_MARGIN = 16;

// How far to slide the canvas sideways. Zero while the node's right edge is clear of the details: the canvas moves only when it
// has to. A node wider than the room is lined up on the left, since its name starts there.
export function revealShift(left: number, width: number, from: number, to: number, margin = REVEAL_MARGIN): number {
  if (left + width <= to - margin) return 0;
  return Math.max(to - margin - left - width, from + margin - left);
}

// Where the details start over the canvas, or undefined when they do not lie over it (narrow screens put them below) or leave
// too little of it free to be worth moving to.
export function coveredFrom(pane: DOMRect, cover: DOMRect | undefined, least = 96): number | undefined {
  if (!cover || cover.left >= pane.right || cover.right <= pane.left || cover.top >= pane.bottom || cover.bottom <= pane.top) return undefined;
  return cover.left - pane.left >= least ? cover.left : undefined;
}
