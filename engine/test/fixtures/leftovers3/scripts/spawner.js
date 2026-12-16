import { Node3D } from 'draum';

// A node class a script makes with `new`: its `userData` field is three's.
export class Enemy extends Node3D {
  hp = 3;
  userData = { kind: 'enemy' };
}

export class Spawner extends Node3D {
  ready() {
    this.add(new Enemy());
  }
}

export class Adder extends Node3D {
  ready() {
    this.addChild(new Enemy());
  }
}
