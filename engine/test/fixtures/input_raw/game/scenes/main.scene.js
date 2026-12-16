import { node, Node3D, Camera3D, DirectionalLight3D, MeshInstance3D } from 'draum';
import { Mover, Probe } from '../scripts/probe.js';

// The camera looks down -Z at the cube: the cube is at the centre of the view (320, 180).
export default node(Node3D, { name: 'World' }, [
  node(DirectionalLight3D, { energy: 2, rotation: [-0.8, 0.4, 0] }),
  node(Camera3D, { name: 'Cam', position: [0, 1, 6] }),
  node(MeshInstance3D, { name: 'Cube', position: [0, 1, 0], mesh: { shape: 'box', size: [1, 1, 1] }, material: { color: '#d04a4a' } }),
  node(Probe, { name: 'Probe' }),
  node(Mover, { name: 'Mover' }),
]);
