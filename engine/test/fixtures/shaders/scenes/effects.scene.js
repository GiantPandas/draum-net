import { node, ScreenEffect } from 'draum';
import { stage, knight, Walker } from '../scripts/stage.js';

// The knights through two screen effects: pixelate runs first (order 0), then the vignette darkens the corners.
export default stage([
  node(Walker, { name: 'Glowing', src: knight, position: [-0.6, 0, 0], materials: { steel: { shader: 'shaders/glow.shader.js' } } }),
  node(Walker, { name: 'Plain', src: knight, position: [0.6, 0, 0] }),
  node(ScreenEffect, { name: 'Vignette', shader: 'shaders/vignette.shader.js', order: 1 }),
  node(ScreenEffect, { name: 'Pixelate', shader: 'shaders/pixelate.shader.js', params: { size: 6 }, order: 0 }),
]);
