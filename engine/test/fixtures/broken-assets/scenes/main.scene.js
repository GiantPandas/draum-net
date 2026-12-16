import { node, Node3D, Asset } from 'draum';

export default node(Node3D, { name: 'Main' }, [
  node(Asset, { name: 'Throws', src: 'assets/throws.asset.js' }),
  node(Asset, { name: 'Missing', src: 'assets/missing.asset.js' }),
  node(Asset, { name: 'Outside', src: 'assets/outside.asset.js' }),
  node(Asset, { name: 'Good', src: 'assets/good.asset.js' }),
]);
