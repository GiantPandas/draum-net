import { node, Node3D, MeshInstance3D, Camera3D } from 'draum';

const plane = { shape: 'plane', size: [1.8, 1.8] };
const textured = 'shaders/textured.shader.js';

// A texture param: its default, another image, none, an image through ctx.texture, and a file that is not there.
export default node(Node3D, { name: 'TexturesScene' }, [
  node(MeshInstance3D, { name: 'Default', mesh: plane, shader: textured, position: [-4, 0, 0] }),
  node(MeshInstance3D, { name: 'Stripes', mesh: plane, shader: textured, params: { map: 'textures/stripes.png' }, position: [-2, 0, 0] }),
  node(MeshInstance3D, { name: 'None', mesh: plane, shader: textured, params: { map: null, tint: '#d04020' }, position: [0, 0, 0] }),
  node(MeshInstance3D, { name: 'Grid', mesh: plane, shader: textured, params: { grid: true }, position: [2, 0, 0] }),
  node(MeshInstance3D, { name: 'Nope', mesh: plane, shader: textured, params: { map: 'textures/nope.png' }, position: [4, 0, 0] }),
  node(Camera3D, { name: 'Cam', position: [0, 5, 3], rotation: [-1.05, 0, 0] }),
]);
