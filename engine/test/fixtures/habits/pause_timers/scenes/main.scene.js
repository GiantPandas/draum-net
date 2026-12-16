import { node, Node3D, Camera3D, MeshInstance3D } from 'draum';
import { Clocks, Pauser } from '../scripts/clocks.js';

export default node(Node3D, { name: 'World' }, [
  node(Camera3D, { name: 'Cam', position: [0, 2, 6] }),
  node(Pauser, { name: 'Pauser', processMode: 'always' }),
  node(Clocks, { name: 'Pausable', position: [-1, 0, 0] }, [
    node(MeshInstance3D, { mesh: { shape: 'box', size: [1, 1, 1] }, material: { color: '#d04a4a' } }),
  ]),
  node(Clocks, { name: 'Always', processMode: 'always', position: [1, 0, 0] }, [
    node(MeshInstance3D, { mesh: { shape: 'box', size: [1, 1, 1] }, material: { color: '#4a7ad0' } }),
  ]),
]);
