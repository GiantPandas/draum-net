import { node } from 'draum';
import { stage, knight, Walker } from '../scripts/stage.js';

// Two walking knights: the left one's steel drawn with a shader that extends it, the right one as it is.
export default stage([
  node(Walker, { name: 'Glowing', src: knight, position: [-0.6, 0, 0], materials: { steel: { shader: 'shaders/glow.shader.js' } } }),
  node(Walker, { name: 'Plain', src: knight, position: [0.6, 0, 0] }),
]);
