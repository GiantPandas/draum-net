import { node, ScreenEffect } from 'draum';
import { stage, knight, Walker } from '../scripts/stage.js';

// The knights through an effect that changes nothing: with it shown or hidden, the frame must look the same.
export default stage([
  node(Walker, { name: 'Glowing', src: knight, position: [-0.6, 0, 0], materials: { steel: { shader: 'shaders/glow.shader.js' } } }),
  node(Walker, { name: 'Plain', src: knight, position: [0.6, 0, 0] }),
  node(ScreenEffect, { name: 'Identity', shader: 'shaders/identity.shader.js' }),
]);
