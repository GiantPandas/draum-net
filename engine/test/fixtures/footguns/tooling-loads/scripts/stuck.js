import { node, MeshInstance3D } from 'draum';

// Waits for a promise nothing resolves.
await new Promise(() => {});

class Ember extends MeshInstance3D {}

export const ember = () => node(Ember, { mesh: { shape: 'sphere', radius: 0.1 }, shader: 'shaders/flat.shader.js', params: { color: '#ff0000' } });
