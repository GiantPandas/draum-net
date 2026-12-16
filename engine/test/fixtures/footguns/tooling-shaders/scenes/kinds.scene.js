import { node, Node3D, MeshInstance3D, ScreenEffect, Asset, Camera3D } from 'draum';

// A screen shader on a mesh and on an asset's parts, and a material shader on a ScreenEffect.
export default node(Node3D, { name: 'Kinds' }, [
  node(MeshInstance3D, { name: 'Floor', mesh: { shape: 'plane', size: [4, 4] }, shader: 'shaders/scanlines.shader.js' }),
  node(ScreenEffect, { name: 'Tint', shader: 'shaders/flat.shader.js' }),
  node(Asset, { name: 'Crate', src: 'assets/block.asset.js', materials: { body: { shader: 'shaders/scanlines.shader.js' } } }),
  node(Camera3D, { name: 'Cam', position: [0, 2, 5], rotation: [-0.4, 0, 0] }),
]);
