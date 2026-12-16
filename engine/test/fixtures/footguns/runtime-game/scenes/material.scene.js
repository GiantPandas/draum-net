import { node, Node3D, MeshInstance3D, Camera3D, DirectionalLight3D } from 'draum';
import { Flash } from '../scripts/flash.js';

// Two boxes with no material; at 1 s the left one flashes red through its own material.
export default node(Node3D, { name: 'Main' }, [
  node(MeshInstance3D, { name: 'Left', mesh: { shape: 'box', size: [1.5, 1.5, 1.5] }, position: [-1.5, 0, 0] }),
  node(MeshInstance3D, { name: 'Right', mesh: { shape: 'box', size: [1.5, 1.5, 1.5] }, position: [1.5, 0, 0] }),
  node(DirectionalLight3D, { name: 'Sun', shadows: false }),
  node(Camera3D, { position: [0, 0, 5] }),
  node(Flash, { name: 'Flash' }),
]);
