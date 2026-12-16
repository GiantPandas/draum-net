// Bloom plugin — the single-pass post-process glow from `bloom.shader.js`, mounted as a scene node
// so a game gets juice with one line and no engine surgery.
//
// Why a node and not an attach function: a screen effect is scene content, like `Vfx`. The engine
// draws every visible `ScreenEffect` in the tree through its EffectStack, lowest `order` first, so
// bloom composes with any other screen pass a game adds (a vignette under it, say). Purely visual —
// nothing here crosses the wire (AGENTS.md invariant 5); the game decides nothing, it just shines.
//
// Mount it in `main.scene.js`:
//
//   import { Bloom } from '../vendor/features/bloom/index.js';
//   …
//   node(Bloom, { order: 10, params: { threshold: 0.72, intensity: 0.7, radius: 1.3 } })
//
// `order` puts it above/below other screen effects; `params` are the shader's dials (threshold,
// intensity, radius, taps) with sane defaults — omit `params` for the shipped look. Toggle it at
// runtime with `visible = false` (the engine skips hidden passes). The bundled shader path is
// stable (`vendor/features/bloom/bloom.shader.js`, where `npm run sync` puts this folder), so the
// node fills it in for you; pass `shader` only to point at a custom one.
//
// Imports bare 'draum', resolved by the page import map inside vendor/ — so this cannot run under
// node:test; it is gate-proven in the browser (the shader compiles headless and the pass mounts
// without page errors).

import { ScreenEffect } from 'draum';

// Where `npm run sync` vendors this folder, and where the shader lives beside index.js.
const SHADER = 'vendor/features/bloom/bloom.shader.js';

export class Bloom extends ScreenEffect {
  // The engine calls the class's `declare` with the scene's props to know which shader files to
  // preload before the game starts. Fill in the bundled path when the game did not name one, so a
  // bare `node(Bloom, …)` still loads its shader.
  static declare(props) {
    const p = props && props.shader !== undefined ? props : { ...props, shader: SHADER };
    return super.declare(p);
  }

  constructor() {
    super();
    // Default the instance's shader so `build()` (on tree entry) finds it. A `shader` prop from the
    // game is assigned after construction and wins.
    this.shader = SHADER;
  }
}