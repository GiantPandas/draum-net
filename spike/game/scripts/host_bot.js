import { Node3D } from 'draum';
import { net, role, send } from './net.js';

/**
 * The host marker. Authority: patrols on sine curves (game time, seeded) and broadcasts snapshots of
 * both markers at 20 Hz — the authority is the only side that sends state. Client: mirrors the
 * authority's patrol point from snapshots; it simulates nothing.
 */
export class HostBot extends Node3D {
  t = 0;
  acc = 0;

  process(dt) {
    if (role === 'authority') {
      this.t += dt;
      this.position.x = Math.sin(this.t * 0.8) * 3;
      this.position.z = Math.cos(this.t * 0.5) * 2;
      net.hostPos = [this.position.x, this.position.z];
      this.acc += dt;
      if (this.acc >= 0.05) {
        this.acc -= 0.05;
        send({ t: 'snap', seq: ++net.snapSeq, host: net.hostPos, guest: net.guestPos });
      }
    } else {
      const s = net.lastSnap;
      if (s?.host) {
        this.position.x = s.host[0];
        this.position.z = s.host[1];
        net.hostRange = [Math.min(net.hostRange[0], s.host[0]), Math.max(net.hostRange[1], s.host[0])];
      }
    }
  }
}