import { node, Node3D, MeshInstance3D, Camera3D } from 'draum';
import { BadSpot, FieldSpot } from '../scripts/lights.js';

// Spot lights whose scripts declare their aim as a class field: one bad, one good.
export default node(Node3D, { name: 'Main' }, [
  node(Camera3D, { name: 'Cam', position: [0, 2, 8] }),
  node(MeshInstance3D, { name: 'Cube', mesh: { shape: 'box', size: [2, 2, 2] } }),
  node(BadSpot, { name: 'Bad', position: [3, 5, 0] }),
  node(FieldSpot, { name: 'Good', position: [-3, 5, 0] }),
]);
