import { Node3D } from 'draum';

// at the top level the module arrives before the game starts
const { SimplexNoise } = await import('three/addons/math/SimplexNoise.js');

export class Late extends Node3D {
  async ready() {
    const { ImprovedNoise } = await import('three/addons/math/ImprovedNoise.js');
    this.noise = new ImprovedNoise();
    this.simplex = new SimplexNoise();
    // habit-ok: dynamic-import
    this.extra = import('three/addons/math/Capsule.js');
  }
}
