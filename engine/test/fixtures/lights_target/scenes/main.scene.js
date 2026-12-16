import { node, Node3D, MeshInstance3D, DirectionalLight3D } from 'draum';
import { LookAtOrigin } from '../scripts/cameras.js';

// A white cube lit straight from above: the Sun sits over it and aims at its centre. Its rotation is the default one,
// which would light the sides too. No other light, so a face the Sun does not reach is black.
export default node(Node3D, { name: 'Main' }, [
  node(LookAtOrigin, { name: 'Cam', position: [4, 4, 6] }),
  node(MeshInstance3D, { name: 'Cube', mesh: { shape: 'box', size: [2, 2, 2] }, material: { color: '#ffffff', roughness: 1 } }),
  node(DirectionalLight3D, { name: 'Sun', position: [0, 10, 0], target: [0, 0, 0], shadows: false }),
]);
