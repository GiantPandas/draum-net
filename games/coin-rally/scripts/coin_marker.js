import { Node3D } from 'draum';

/** A collectible. Spins in place; the authority decides collection and hides it, clients follow events. */
export class CoinMarker extends Node3D {
  coinId = 0;

  process(dt) {
    this.rotation.y += dt * 2.5;
  }
}