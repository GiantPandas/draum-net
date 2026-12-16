import { Node3D } from 'draum';

// Module state: how many Counters this page has made.
let made = 0;

export class Counter extends Node3D {
  seen = 0;
  ready() {
    made++;
    this.seen = made;
    this.tree.print(`made ${made}`);
  }
}
