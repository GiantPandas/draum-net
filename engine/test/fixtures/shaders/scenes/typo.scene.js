import { node } from 'draum';
import { stage, knight, Walker, Crowd } from '../scripts/stage.js';

// materials keys that name nothing in the asset: a warning each, and the parts draw as they are.
export default stage([
  node(Walker, { name: 'Knight', src: knight, materials: { stel: { shader: 'shaders/glow.shader.js' } } }),
  node(Crowd, { name: 'Few', src: knight, count: 2, position: [0, 0, -3], materials: { helmett: { shader: 'shaders/glow.shader.js' } } }),
]);
