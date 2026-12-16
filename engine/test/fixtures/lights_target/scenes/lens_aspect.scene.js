import { node, Node3D, MeshInstance3D, DirectionalLight3D } from 'draum';
import { LensProbe } from '../scripts/cameras.js';

// A Camera3D whose script projects a point through its own lens each tick.
export default node(Node3D, { name: 'Main' }, [
  node(MeshInstance3D, { name: 'Cube', position: [4, 0, 0], mesh: { shape: 'box', size: [1, 1, 1] } }),
  node(DirectionalLight3D, { name: 'Sun' }),
  node(LensProbe, { name: 'Lens', position: [0, 0, 8] }),
]);
