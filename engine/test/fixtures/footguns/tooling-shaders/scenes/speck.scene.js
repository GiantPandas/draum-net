import { node, Node3D, MeshInstance3D, Camera3D } from 'draum';

// One box whose shader picks its tint as it compiles.
export default node(Node3D, { name: 'Speck' }, [
  node(MeshInstance3D, { name: 'Box', mesh: { shape: 'box', size: [2, 2, 2] }, shader: 'shaders/speck.shader.js' }),
  node(Camera3D, { name: 'Cam', position: [0, 0, 5] }),
]);
