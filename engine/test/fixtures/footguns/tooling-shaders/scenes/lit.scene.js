import { node, Node3D, MeshInstance3D, MultiMesh3D, Asset, OmniLight3D, WorldEnvironment, Camera3D } from 'draum';

const box = { shape: 'box', size: [0.8, 0.8, 0.8] };

// Shaders that compile only in this game: with its point light, its fog, on an instanced part and on a skinned one.
export default node(Node3D, { name: 'Lit' }, [
  node(WorldEnvironment, { name: 'Env', background: '#204060', fog: { color: '#204060', near: 1, far: 30 } }),
  node(OmniLight3D, { name: 'Torch', position: [0, 2, 2], color: '#ff8040' }),
  node(MeshInstance3D, { name: 'Lamp', mesh: box, shader: 'shaders/torch.shader.js', position: [-1.5, 0, 0] }),
  node(MeshInstance3D, { name: 'Misty', mesh: box, shader: 'shaders/mist.shader.js', position: [-0.5, 0, 0] }),
  node(MultiMesh3D, { name: 'Row', src: 'assets/block.asset.js', count: 3, position: [0.5, 0, 0], materials: { '*': { shader: 'shaders/instphase.shader.js' } } }),
  node(Asset, { name: 'Stick', src: 'assets/stick.asset.js', position: [1.5, -0.6, 0], materials: { '*': { shader: 'shaders/skinwave.shader.js' } } }),
  node(Camera3D, { name: 'Cam', position: [0, 0.5, 5] }),
]);
