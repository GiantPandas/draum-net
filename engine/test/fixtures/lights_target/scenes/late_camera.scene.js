import { node, Node3D, MeshInstance3D, DirectionalLight3D } from 'draum';
import { LateCamera } from '../scripts/cameras.js';

// The camera comes after ready() awaits a load.
export default node(Node3D, { name: 'Main' }, [
  node(MeshInstance3D, { name: 'Cube', mesh: { shape: 'box', size: [1, 1, 1] } }),
  node(DirectionalLight3D, { name: 'Sun' }),
  node(LateCamera, { name: 'Loader' }),
]);
