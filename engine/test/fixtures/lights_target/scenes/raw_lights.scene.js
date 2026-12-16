import { node, Node3D, MeshInstance3D } from 'draum';
import { RawLights } from '../scripts/cameras.js';

// A raw red hemisphere light and no light node: it lights the scene alone, without the default lights.
export default node(Node3D, { name: 'Main' }, [
  node(MeshInstance3D, { name: 'Cube', mesh: { shape: 'box', size: [2, 2, 2] }, material: { color: '#ffffff', roughness: 1 } }),
  node(RawLights, { name: 'Rig' }),
]);
