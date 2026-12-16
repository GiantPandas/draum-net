import { node } from 'draum';
import { stage, knight, Walker, Crowd } from '../scripts/stage.js';

// A walking knight and a small crowd, every part drawn with a shader whose GLSL is a constant of its module.
export default stage([
  node(Walker, { name: 'Hero', src: knight, position: [-0.8, 0, 0], materials: { '*': { shader: 'shaders/rim.shader.js' } } }),
  node(Crowd, { name: 'Horde', src: knight, count: 4, position: [1.2, 0, -1], scale: [0.6, 0.6, 0.6], materials: { '*': { shader: 'shaders/rim.shader.js' } } }),
]);
