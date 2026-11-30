import { expect, test } from 'vitest';
import { coveredFrom, revealShift } from './canvasReveal';

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height, width, height }) as DOMRect;

// Why: the main screen must not move without need (D239). A node that is already clear of the details must leave the canvas
// where it is, or every click on a node would make the canvas jump.
test('a node clear of the node details does not move the canvas', () => {
  expect(revealShift(100, 64, 0, 600)).toBe(0);
  expect(revealShift(520, 64, 0, 600)).toBe(0); // right edge exactly at the margin
});

// Why: a node under the details cannot be seen while it is being edited (D240); the canvas slides just far enough, no further,
// so the rest of the flow stays as close as possible to where the user left it.
test('a node under the node details slides back by just the hidden amount plus the margin', () => {
  expect(revealShift(560, 64, 0, 600)).toBe(-40);
  expect(revealShift(900, 64, 0, 600)).toBe(-380); // wholly under, or beyond, the details
});

// Why: sliding a wide node until its right edge shows would push its left edge, where the name starts, out of the canvas.
test('a node wider than the free room is lined up on the left instead', () => {
  expect(revealShift(300, 400, 100, 400)).toBe(-184);
});

// Why: on narrow screens the details sit below the canvas, and on barely wide ones they cover nearly all of it; moving the
// canvas there would be movement with no gain.
test('the details count as covering only when they lie over the canvas and leave room', () => {
  const pane = rect(200, 100, 1000, 500);
  expect(coveredFrom(pane, rect(784, 100, 416, 600))).toBe(784);
  expect(coveredFrom(pane, undefined)).toBeUndefined();
  expect(coveredFrom(pane, rect(200, 700, 1000, 300))).toBeUndefined(); // below the canvas
  expect(coveredFrom(pane, rect(250, 100, 950, 600))).toBeUndefined(); // too little left free
});
