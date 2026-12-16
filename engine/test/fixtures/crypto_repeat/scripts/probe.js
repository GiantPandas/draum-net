import { Node3D } from 'draum';

/** Rolls a crypto number every tick: the one thing the harness does not seed. */
export class Probe extends Node3D {
  cryptoRoll = 0;

  process() {
    this.cryptoRoll = crypto.getRandomValues(new Uint32Array(1))[0] % 10000000;
  }
}
