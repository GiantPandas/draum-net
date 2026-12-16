import { node, Node3D, Asset, Camera3D } from 'draum';

// Names two.asset.js, so it loads with the game.
export default node(Node3D, { name: 'Declared' }, [node(Asset, { name: 'Two', src: 'assets/two.asset.js' }), node(Camera3D, { position: [0, 2, 5] })]);
