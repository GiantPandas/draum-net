import { Area3D, Camera3D, DirectionalLight3D, MeshInstance3D, Node3D, RigidBody3D } from 'draum';

/** Its `id` is three's. */
export class Coin extends Area3D {
  value = 1;
  id = 5;
}

/** Its `type` is three's, and the engine's. */
export class Gem extends Node3D {
  sparkle = true;
  type = 'gem';
}

/** A constructor of its own, and three's `children` after it. */
export class Shard extends Node3D {
  glow = 1;
  constructor() {
    super();
    this.made = true;
  }
  children = [];
}

/** Its `tree` is the engine's. */
export class Keeper extends Node3D {
  tree = null;
}

// Fields that are builtin props, and fields of their own: all fine.
export class Fine extends MeshInstance3D {
  name = 'fine';
  visible = true;
  mesh = { shape: 'box', size: [1, 1, 1] };
  shadows = false;
  coinId = 3;
  onHit = () => this.coinId++;
  ready() {
    this.onHit();
    this.tree.print(`fine ${this.name} ${this.coinId}`);
  }
}

export class Eye extends Camera3D {
  current = true;
  fov = 50;
}

export class Sun extends DirectionalLight3D {
  energy = 3;
  target = [0, 0, 0];
}

export class Ball extends RigidBody3D {
  mass = 2;
  gravityScale = 0.5;
  contactMonitor = true;
}
