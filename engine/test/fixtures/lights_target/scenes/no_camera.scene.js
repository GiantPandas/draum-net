import { node, Node3D, MeshInstance3D, DirectionalLight3D } from 'draum';

// No camera of any kind: the default camera draws, and the run warns once.
export default node(Node3D, { name: 'Main' }, [
  node(MeshInstance3D, { name: 'Cube', mesh: { shape: 'box', size: [2, 2, 2] } }),
  node(DirectionalLight3D, { name: 'Sun' }),
]);
