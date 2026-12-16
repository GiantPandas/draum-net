import { node, Node3D, MeshInstance3D, DirectionalLight3D, Camera3D } from 'draum';

const box = { shape: 'box', size: [0.8, 0.8, 0.8] };

// GLSL that does not compile (glowLevel is not declared), beside a shader that works.
export default node(Node3D, { name: 'Main' }, [
  node(DirectionalLight3D, { name: 'Sun' }),
  node(MeshInstance3D, { name: 'Glow', mesh: box, shader: 'shaders/badglsl.shader.js', position: [-1, 0, 0] }),
  node(MeshInstance3D, { name: 'Fine', mesh: box, shader: 'shaders/flat.shader.js', position: [1, 0, 0] }),
  node(Camera3D, { name: 'Cam', position: [0, 1.2, 5], rotation: [-0.2, 0, 0] }),
]);
