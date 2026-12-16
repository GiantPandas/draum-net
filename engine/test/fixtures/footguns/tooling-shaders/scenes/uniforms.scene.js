import { node, Node3D, MeshInstance3D, DirectionalLight3D, Camera3D } from 'draum';

const box = { shape: 'box', size: [0.6, 0.6, 0.6] };

// Uniforms with no value, lights: true with no light uniforms and an update() that throws, beside a null texture.
export default node(Node3D, { name: 'Uniforms' }, [
  node(DirectionalLight3D, { name: 'Sun' }),
  node(MeshInstance3D, { name: 'Bare', mesh: box, shader: 'shaders/bare.shader.js', position: [-2, 0, 0] }),
  node(MeshInstance3D, { name: 'Misspelt', mesh: box, shader: 'shaders/misspelt.shader.js', position: [-1, 0, 0] }),
  node(MeshInstance3D, { name: 'NullTex', mesh: box, shader: 'shaders/nulltex.shader.js', position: [0, 0, 0] }),
  node(MeshInstance3D, { name: 'Unlit', mesh: box, shader: 'shaders/unlit.shader.js', position: [1, 0, 0] }),
  node(MeshInstance3D, { name: 'Pulse', mesh: box, shader: 'shaders/pulse.shader.js', position: [2, 0, 0] }),
  node(MeshInstance3D, { name: 'ExtBare', mesh: box, shader: 'shaders/extbare.shader.js', position: [0, -1, 0] }),
  node(Camera3D, { name: 'Cam', position: [0, 1, 5] }),
]);
