import { node, Node3D, MeshInstance3D } from 'draum';
import { LeavingCamera, RawCamera } from '../scripts/cameras.js';

// A Camera3D that is freed at 0.5 s, and a raw camera in a node that takes over. No light: the default lights draw.
export default node(Node3D, { name: 'Main' }, [
  node(LeavingCamera, { name: 'Cam', position: [0, 2, 8] }),
  node(MeshInstance3D, { name: 'Cube', mesh: { shape: 'box', size: [2, 2, 2] } }),
  node(RawCamera, { name: 'Holder' }),
]);
