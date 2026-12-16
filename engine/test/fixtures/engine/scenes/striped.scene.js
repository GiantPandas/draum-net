import { node, Node3D, DirectionalLight3D, Camera3D } from 'draum';
import { Striped } from '../scripts/looks.js';

// A map that only a script field names.
export default node(Node3D, { name: 'StripedScene' }, [
  node(DirectionalLight3D, { name: 'Sun', energy: 2.4, rotation: [-0.9, 0.5, 0] }),
  node(Striped, { name: 'Striped' }),
  node(Camera3D, { name: 'Cam', position: [0, 1.5, 3], rotation: [-0.4, 0, 0] }),
]);
