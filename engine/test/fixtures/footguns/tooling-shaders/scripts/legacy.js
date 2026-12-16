import { node, MeshInstance3D } from 'draum';

// An old script no scene imports: it reads a setting the game no longer makes, so importing it throws.
const speed = window.LEVEL_CONFIG.speed;

export class Shot extends MeshInstance3D {
  speed = speed;
}
export const shot = node(Shot, { name: 'Shot', mesh: { shape: 'sphere', radius: 0.1 }, shader: 'shaders/flat.shader.js' });
