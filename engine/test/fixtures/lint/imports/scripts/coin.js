import { Area3D } from 'draum';

export class Coin extends Area3D {
  process(dt) {
    spin(this, dt);
  }
}

export function spin(node, dt) {
  node.rotation.y += dt * VALUE;
}

export const VALUE = 2.5;
