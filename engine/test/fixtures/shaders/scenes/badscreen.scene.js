import { node, ScreenEffect } from 'draum';
import { stage, knight, Walker } from '../scripts/stage.js';

// A screen effect whose GLSL does not compile: the frame shows through a checker.
export default stage([
  node(Walker, { name: 'Plain', src: knight }),
  node(ScreenEffect, { name: 'Bad', shader: 'shaders/badscreen.shader.js' }),
]);
