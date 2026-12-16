import { node, Node3D, MeshInstance3D, DirectionalLight3D, Camera3D } from 'draum';

const plane = { shape: 'plane', size: [1.8, 1.8] };
const wave = 'shaders/wave.shader.js';

// One shader with params per node: A as the shader and its params.json say, B its own colours, C the same values as
// A written out (so it shares A's material), D a param the shader does not have.
export default node(Node3D, { name: 'ParamsScene' }, [
  node(DirectionalLight3D, { name: 'Sun' }),
  node(MeshInstance3D, { name: 'A', mesh: plane, shader: wave, position: [-3, 0, 0] }),
  node(MeshInstance3D, { name: 'B', mesh: plane, shader: wave, params: { deep: '#3d0a0a', shallow: '#ffcc33' }, position: [-1, 0, 0] }),
  node(MeshInstance3D, { name: 'C', mesh: plane, shader: wave, params: { bands: 8 }, position: [1, 0, 0] }),
  node(MeshInstance3D, { name: 'D', mesh: plane, shader: wave, params: { speeed: 2 }, position: [3, 0, 0] }),
  node(Camera3D, { name: 'Cam', position: [0, 4, 3.5], rotation: [-0.85, 0, 0] }),
]);
