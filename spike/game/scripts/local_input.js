import { Node3D } from 'draum';
import { net, role, send } from './net.js';

/**
 * Client only: a scripted input source at 30 Hz — movement vectors and sequence numbers, actions
 * rather than positions, exactly what real players' key states would produce. The authority
 * integrates them into the guest; nothing here moves anything locally.
 */
export class InputBot extends Node3D {
  t = 0;
  acc = 0;

  process(dt) {
    if (role !== 'client') return;
    this.t += dt;
    this.acc += dt;
    if (this.acc >= 1 / 30) {
      this.acc -= 1 / 30;
      send({ t: 'input', seq: ++net.inSeq, move: [Math.cos(this.t * 0.7), Math.sin(this.t * 0.9)] });
    }
  }
}