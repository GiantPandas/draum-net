import { node } from 'draum';
import { stage, knight, Walker, Crowd } from '../scripts/stage.js';

// An extended shader whose GLSL does not compile, on a skinned asset's steel and on a whole crowd: both draw the
// placeholder; the knight's other parts and the plain knight draw as they are.
export default stage(
  [
    node(Walker, { name: 'Bad', src: knight, position: [-0.6, 0, 0], materials: { steel: { shader: 'shaders/badglow.shader.js' } } }),
    node(Walker, { name: 'Plain', src: knight, position: [0.6, 0, 0] }),
    node(Crowd, { name: 'BadCrowd', src: knight, count: 4, position: [0, 0, -4], materials: { '*': { shader: 'shaders/badglow.shader.js' } } }),
  ],
  { position: [0, 2, 5], rotation: [-0.25, 0, 0] },
);
