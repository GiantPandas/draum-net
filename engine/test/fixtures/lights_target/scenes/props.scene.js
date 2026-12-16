import { node, Node3D, MeshInstance3D, Asset } from 'draum';
import { Mirror, RawCamera } from '../scripts/cameras.js';

// Cameras and a light that are not the game's, before the player's raw camera: a CubeCamera for reflections, and an
// asset whose model holds a camera and a bulb. No light node, so the default lights draw.
export default node(Node3D, { name: 'Main' }, [
  node(Mirror, { name: 'Mirror', position: [0, 3, 0] }),
  node(Asset, { name: 'Kiosk', src: 'assets/kiosk.asset.js', position: [-4, -1, -4] }),
  node(MeshInstance3D, { name: 'Cube', mesh: { shape: 'box', size: [2, 2, 2] }, material: { color: '#ffffff', roughness: 1 } }),
  node(RawCamera, { name: 'Player' }),
]);
