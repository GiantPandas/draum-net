import { Node3D } from 'draum';
import { net, role } from './net.js';

/**
 * The guest marker — the architectural heart of the spike. Authority: the single source of truth;
 * it integrates the guest's position from the inputs it receives (clients send actions, never
 * positions) and clamps to the field. Client: mirrors the authority's guest from snapshots.
 */
export class GuestSim extends Node3D {
  process(dt) {
    if (role === 'authority') {
      const inp = net.lastInput;
      if (inp && Array.isArray(inp.move)) {
        this.position.x += inp.move[0] * 4 * dt;
        this.position.z += inp.move[1] * 4 * dt;
        this.position.x = Math.max(-10, Math.min(10, this.position.x));
        this.position.z = Math.max(-10, Math.min(10, this.position.z));
      }
      net.guestPos = [this.position.x, this.position.z];
    } else {
      const s = net.lastSnap;
      if (s?.guest) {
        this.position.x = s.guest[0];
        this.position.z = s.guest[1];
        net.guestRange = [Math.min(net.guestRange[0], s.guest[0]), Math.max(net.guestRange[1], s.guest[0])];
      }
    }
  }
}