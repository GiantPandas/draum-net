import { node, Node3D, MeshInstance3D, SpotLight3D } from 'draum';
import { LookAtOrigin } from '../scripts/cameras.js';

// A spot light to the side and above, aimed at the cube's centre.
export default node(Node3D, { name: 'Main' }, [
  node(LookAtOrigin, { name: 'Cam', position: [4, 4, 6] }),
  node(MeshInstance3D, { name: 'Cube', mesh: { shape: 'box', size: [2, 2, 2] }, material: { color: '#ffffff', roughness: 1 } }),
  node(SpotLight3D, { name: 'Spot', position: [3, 5, 0], target: [0, 0, 0] }),
]);
