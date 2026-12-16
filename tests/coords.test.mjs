// Stage/letterbox coordinate mapping — pure math, no browser. Proves the REQ-001 fix: client px are
// mapped through the canvas rect so a reticle/aim point never drifts by the letterbox bars, and the
// world→screen NDC mapping matches the formula rounds3d's `__screenOf` QA hook hand-rolled.
import test from 'node:test';
import assert from 'node:assert/strict';
import { canvasToView, viewToCanvas, ndcToCanvas } from '../packages/features/coords/index.js';

// A 1280×720 stage letterboxed into a 1600×720 window: it fits by height, so the canvas is centred
// with a 160px bar on each side. Client px therefore start 160 in from the stage's left edge.
const VIEW = [1280, 720];
const RECT = { left: 160, top: 0, width: 1280, height: 720 };

test('canvasToView maps client px through the rect (the letterbox bar is not view space)', () => {
  // the canvas's top-left corner is client (160, 0) — raw client px would read (160, 0), drift by the bar
  assert.deepEqual(canvasToView(160, 0, RECT, VIEW), [0, 0]);
  // canvas centre: client (160+640, 360) → view (640, 360)
  assert.deepEqual(canvasToView(800, 360, RECT, VIEW), [640, 360]);
  // far corner: client (160+1280, 720) → view (1280, 720)
  assert.deepEqual(canvasToView(1440, 720, RECT, VIEW), [1280, 720]);
});

test('viewToCanvas is the exact inverse of canvasToView', () => {
  assert.deepEqual(viewToCanvas(640, 360, RECT, VIEW), [800, 360]);
  assert.deepEqual(viewToCanvas(0, 0, RECT, VIEW), [160, 0]);
  assert.deepEqual(viewToCanvas(1280, 720, RECT, VIEW), [1440, 720]);
  // round-trip both ways
  for (const [cx, cy] of [[160, 0], [800, 360], [1440, 720], [900, 200]]) {
    const [vx, vy] = canvasToView(cx, cy, RECT, VIEW);
    const [bx, by] = viewToCanvas(vx, vy, RECT, VIEW);
    assert.ok(Math.abs(bx - cx) < 1e-9 && Math.abs(by - cy) < 1e-9, `round-trip drifted: ${cx},${cy} -> ${bx},${by}`);
  }
});

test('ndcToCanvas matches rounds3d __screenOf: r.left + ((x+1)/2)*w, r.top + ((1-y)/2)*h', () => {
  // NDC centre (0,0) → canvas centre in client px
  assert.deepEqual(ndcToCanvas(0, 0, RECT), [800, 360]);
  // NDC corners: (-1,-1) bottom-left, (1,1) top-right (y is up in NDC, down on screen)
  assert.deepEqual(ndcToCanvas(-1, -1, RECT), [160, 720]);
  assert.deepEqual(ndcToCanvas(1, 1, RECT), [1440, 0]);
  // an off-centre projected point lands where the hand-rolled formula put it
  const v = { x: 0.25, y: -0.5 };
  const expected = [RECT.left + ((v.x + 1) / 2) * RECT.width, RECT.top + ((1 - v.y) / 2) * RECT.height];
  assert.deepEqual(ndcToCanvas(v.x, v.y, RECT), expected);
});

test('a flush 16:9 canvas (no bars) maps 1:1 — the common case still works', () => {
  const flat = { left: 0, top: 0, width: 1280, height: 720 };
  assert.deepEqual(canvasToView(640, 360, flat, VIEW), [640, 360]);
  assert.deepEqual(ndcToCanvas(0, 0, flat), [640, 360]);
});