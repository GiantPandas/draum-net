import { node, MeshInstance3D } from 'draum';

// Waits a moment as the module loads.
await new Promise((r) => setTimeout(r, 200));

class Spark extends MeshInstance3D {}

export const spark = () => node(Spark, { mesh: { shape: 'sphere', radius: 0.1 }, shader: 'shaders/flat.shader.js', params: { color: '#0000ff' } });
