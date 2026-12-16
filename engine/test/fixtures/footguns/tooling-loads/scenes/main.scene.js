import { node, Node3D, MeshInstance3D, Camera3D } from 'draum';

export default node(Node3D, { name: 'World' }, [
  node(MeshInstance3D, { name: 'Box', mesh: { shape: 'box', size: [1, 1, 1] }, shader: 'shaders/flat.shader.js' }),
  node(Camera3D, { name: 'Cam', position: [0, 0, 5] }),
]);
