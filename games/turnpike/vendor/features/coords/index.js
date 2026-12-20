// Coords plugin — the stage/letterbox coordinate mapping every HUD and e2e aim hook otherwise
// hand-rolls (REQ-001). Pure math, no browser imports: fully unit-tested (tests/coords.test.mjs).
//
// The problem: the engine letterboxes the fixed-size view stage (e.g. 1280×720) and transform-scales
// it to fit any window, so **client pixels are not view/HUD units** in any window that isn't exactly
// the stage's aspect ratio. A reticle positioned in raw client px drifts by the letterbox bars; an
// e2e harness that wants to put the REAL cursor on a world target has to map a projected point back
// through the canvas rect. rounds3d re-derived this math twice (its pointermove reticle and its
// `__screenOf` QA hook), and every game that draws a cursor or aims from the HUD will re-derive it a
// third time. These three functions are that math, once, tested.
//
// The split is deliberate: 3D projection stays three's job (`Vector3.project(camera)` — one line,
// the engine's live camera), and everything *letterbox* — the error-prone rect arithmetic — lives
// here. Supply the canvas rect (`canvas.getBoundingClientRect()`) and the game's view size
// (`game.view`, a `[w, h]` array). Callers ensure the rect is visible (width/height > 0) before
// mapping, as a hidden or zero-size canvas has no meaningful coordinate space.

/**
 * Client pixels → view/HUD units (0..view[0], 0..view[1]). This is the reticle mapping: where on the
 * stage a pointer at (clientX, clientY) actually is. `rect` is the canvas's bounding rect; `view` is
 * the game's `[viewW, viewH]`. Inverse of `viewToCanvas`.
 *
 *   const [vx, vy] = canvasToView(e.clientX, e.clientY, canvas.getBoundingClientRect(), game.view);
 */
export function canvasToView(clientX, clientY, rect, view) {
  const [vw, vh] = view;
  return [((clientX - rect.left) / rect.width) * vw, ((clientY - rect.top) / rect.height) * vh];
}

/**
 * View/HUD units → client pixels. Inverse of `canvasToView` — place a HUD element (or anything drawn
 * in view units) at the client position that corresponds to a stage coordinate.
 *
 *   const [cx, cy] = viewToCanvas(vx, vy, canvas.getBoundingClientRect(), game.view);
 */
export function viewToCanvas(viewX, viewY, rect, view) {
  const [vw, vh] = view;
  return [rect.left + (viewX / vw) * rect.width, rect.top + (viewY / vh) * rect.height];
}

/**
 * Normalized device coordinates → client pixels. `Vector3.project(camera)` returns NDC in [-1, 1]
 * (x right, y up); this maps it onto the canvas rect, which is the letterbox half of world→screen.
 * The full world→screen is therefore project-then-map:
 *
 *   const v = new THREE.Vector3(x, y, z).project(camera);          // three's job, live camera
 *   const [cx, cy] = ndcToCanvas(v.x, v.y, canvas.getBoundingClientRect());
 *
 * That is exactly rounds3d's `__screenOf` QA hook, with the rect math retired into one tested place.
 */
export function ndcToCanvas(ndcX, ndcY, rect) {
  return [rect.left + ((ndcX + 1) / 2) * rect.width, rect.top + ((1 - ndcY) / 2) * rect.height];
}