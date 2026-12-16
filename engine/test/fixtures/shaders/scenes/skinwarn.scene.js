import { node } from 'draum';
import { stage, knight, Walker, Crowd } from '../scripts/stage.js';

// A ShaderMaterial of its own (no skinning or instancing chunks) on a walking knight's steel and on a whole crowd:
// check warns that the parts will not animate and that the crowd draws in one place.
export default stage(
  [
    node(Walker, { name: 'Waved', src: knight, position: [-0.6, 0, 0], materials: { steel: { shader: 'shaders/wave.shader.js' } } }),
    node(Crowd, { name: 'WavedCrowd', src: knight, count: 4, position: [0, 0, -4], materials: { '*': { shader: 'shaders/wave.shader.js' } } }),
  ],
  { position: [0, 2, 5], rotation: [-0.25, 0, 0] },
);
