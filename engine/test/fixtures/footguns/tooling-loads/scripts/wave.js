import { node, MeshInstance3D } from 'draum';

// The wave's numbers, read once as the module loads (a later level imports this file).
const wave = await (await fetch('data/wave.json')).json();

class Shard extends MeshInstance3D {}

export function spawn(parent) {
  for (let i = 0; i < wave.count; i++) parent.addChild(node(Shard, { mesh: { shape: 'box', size: [0.2, 0.2, 0.2] }, shader: 'shaders/flat.shader.js', params: { color: '#00ff00' } }).instantiate());
}
