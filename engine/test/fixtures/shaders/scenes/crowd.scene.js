import { node } from 'draum';
import { stage, knight, Crowd } from '../scripts/stage.js';

// A crowd drawn with the shader (every material), and a smaller one behind it without, from the same asset.
export default stage(
  [
    node(Crowd, { name: 'Crowd', src: knight, count: 9, materials: { '*': { shader: 'shaders/glow.shader.js', params: { color: '#00e5ff' } } } }),
    node(Crowd, { name: 'PlainCrowd', src: knight, count: 4, position: [0, 0, -4] }),
  ],
  { position: [0, 3.2, 6], rotation: [-0.42, 0, 0] },
);
