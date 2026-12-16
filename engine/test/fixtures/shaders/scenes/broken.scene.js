import { node, Node3D, MeshInstance3D, DirectionalLight3D, Camera3D } from 'draum';

const box = { shape: 'box', size: [0.8, 0.8, 0.8] };

// Every way a shader can break, side by side, and one that works on the right.
export default node(Node3D, { name: 'BrokenScene' }, [
  node(DirectionalLight3D, { name: 'Sun' }),
  node(MeshInstance3D, { name: 'Throws', mesh: box, shader: 'shaders/throws.shader.js', position: [-4, 0, 0] }),
  node(MeshInstance3D, { name: 'WrongType', mesh: box, shader: 'shaders/wrongtype.shader.js', position: [-2.4, 0, 0] }),
  node(MeshInstance3D, { name: 'BadGlsl', mesh: box, shader: 'shaders/badglsl.shader.js', position: [-0.8, 0, 0] }),
  node(MeshInstance3D, { name: 'Missing', mesh: box, shader: 'shaders/missing.shader.js', position: [0.8, 0, 0] }),
  node(MeshInstance3D, { name: 'Screen', mesh: box, shader: 'shaders/vignette.shader.js', position: [2.4, 0, 0] }),
  node(MeshInstance3D, { name: 'Fine', mesh: box, shader: 'shaders/wave.shader.js', position: [4, 0, 0] }),
  node(Camera3D, { name: 'Cam', position: [0, 2.2, 6], rotation: [-0.32, 0, 0] }),
]);
