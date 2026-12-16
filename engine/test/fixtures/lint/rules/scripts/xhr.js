import { Node3D } from 'draum';

export class Level extends Node3D {
  async ready() {
    const req = new XMLHttpRequest();
    req.open('GET', 'data/level.json');
    this.level = await (await fetch('data/level.json')).json();
    // habit-ok: xhr
    this.req = new XMLHttpRequest();
  }
}
