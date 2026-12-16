import { node, Node3D, MeshInstance3D, Camera3D, DirectionalLight3D } from 'draum';
import { Switcher } from '../scripts/cameras.js';

// A looks at the red box from the front; B, at the ground's edge, looks the other way at the blue post. The
// switcher makes B current at 1 s, clears it at 1.5 s, and frees A at 1.7 s.
export default node(Node3D, { name: 'Main' }, [
  node(MeshInstance3D, { name: 'Ground', mesh: { shape: 'box', size: [30, 0.2, 30] }, material: { color: '#406040' }, position: [0, -0.1, 0] }),
  node(MeshInstance3D, { name: 'Red', mesh: { shape: 'box', size: [2, 2, 2] }, material: { color: '#d02020' }, position: [0, 1, 0] }),
  node(MeshInstance3D, { name: 'Blue', mesh: { shape: 'box', size: [1, 4, 1] }, material: { color: '#2040d0' }, position: [15, 2, 0] }),
  node(DirectionalLight3D, { name: 'Sun' }),
  node(Camera3D, { name: 'A', position: [0, 3, 10] }),
  node(Camera3D, { name: 'B', position: [12, 3, 0], rotation: [0, -Math.PI / 2, 0] }),
  node(Switcher, { name: 'Switch' }),
]);
