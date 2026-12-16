import { node, Node3D, MeshInstance3D, Camera3D, DirectionalLight3D } from 'draum';

// tiles.scene.js with the ground's image stretched once over it.
export default node(Node3D, { name: 'Main' }, [
  node(MeshInstance3D, { name: 'Ground', mesh: { shape: 'plane', size: [40, 40] }, material: { map: 'textures/grass.png' } }),
  node(MeshInstance3D, { name: 'Crate', mesh: { shape: 'box', size: [2, 2, 2] }, material: { map: 'textures/grass.png' }, position: [0, 1, 0] }),
  node(DirectionalLight3D, { name: 'Sun', shadows: false }),
  node(Camera3D, { position: [0, 6, 9], rotation: [-0.6, 0, 0] }),
]);
