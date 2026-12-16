import { node, Node3D, MeshInstance3D, DirectionalLight3D } from 'draum';
import { WindowCamera } from '../scripts/cameras.js';

// A raw camera made with window.innerWidth / window.innerHeight: the page's shape, not the game's.
export default node(Node3D, { name: 'Main' }, [
  node(MeshInstance3D, { name: 'Cube', mesh: { shape: 'box', size: [2, 2, 2] } }),
  node(DirectionalLight3D, { name: 'Sun' }),
  node(WindowCamera, { name: 'Viewer' }),
]);
