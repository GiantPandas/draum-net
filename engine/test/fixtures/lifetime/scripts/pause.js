import { Node3D, print } from 'draum';

// Pauses the game 15 ticks in.
export class Pauser extends Node3D {
  process() {
    if (this.tree.tick === 15) this.tree.paused = true;
  }
}

// Runs while paused: after a second it shows how far Radio's interval (set in its fields; Radio runs while paused) and
// Keeper's (set in ready; Keeper stops) went.
export class Watch extends Node3D {
  processMode = 'always';
  process() {
    const t = this.tree;
    const radio = t.find('Radio');
    const keeper = t.find('Keeper');
    if (t.tick === 16) this.from = [radio.beats, keeper.beats];
    if (t.tick === 76) print(`paused 1 s: Radio +${radio.beats - this.from[0]} Keeper +${keeper.beats - this.from[1]}`);
  }
}
