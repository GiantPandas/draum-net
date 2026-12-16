import { node, Node3D, Asset, Camera3D, DirectionalLight3D } from 'draum';

// One asset whose src a playtest swaps, one whose params it changes. three.asset.js is in no scene: it loads when
// a script names it.
export default node(Node3D, { name: 'Assets' }, [
  node(Asset, { name: 'Prop', src: 'assets/one.asset.js', position: [-1, 0, 0] }),
  node(Asset, { name: 'Rows', src: 'assets/rows.asset.js', params: { rows: 2 }, position: [1.5, 0, 0] }),
  node(DirectionalLight3D, { name: 'Sun' }),
  node(Camera3D, { position: [0, 2, 5], rotation: [-0.3, 0, 0] }),
]);
