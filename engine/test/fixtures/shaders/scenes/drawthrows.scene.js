import { node, Node3D, MeshInstance3D, DirectionalLight3D, Camera3D, ScreenEffect } from 'draum';

const box = { shape: 'box', size: [0.8, 0.8, 0.8] };

// Shaders three throws on when it draws them, and GLSL with a missing semicolon, beside one that works.
export default node(Node3D, { name: 'DrawThrows' }, [
  node(DirectionalLight3D, { name: 'Sun' }),
  node(MeshInstance3D, { name: 'NoValue', mesh: box, shader: 'shaders/undef.shader.js', position: [-2.4, 0, 0] }),
  node(MeshInstance3D, { name: 'NoLights', mesh: box, shader: 'shaders/unlit.shader.js', position: [-0.8, 0, 0] }),
  node(MeshInstance3D, { name: 'Semicolon', mesh: box, shader: 'shaders/semicolon.shader.js', position: [0.8, 0, 0] }),
  node(MeshInstance3D, { name: 'Fine', mesh: box, shader: 'shaders/wave.shader.js', position: [2.4, 0, 0] }),
  node(ScreenEffect, { name: 'Tint', shader: 'shaders/screenundef.shader.js' }),
  node(Camera3D, { name: 'Cam', position: [0, 1.2, 5], rotation: [-0.2, 0, 0] }),
]);
