import { MeshInstance3D, Node3D } from 'draum';

/** Hooks written as fields that hold functions. */
export class ArrowHooks extends Node3D {
  ticks = 0;
  steps = 0;
  ready = () => this.tree.print('arrow ready');
  physicsProcess = () => {
    if (++this.steps === 3) this.tree.print('arrow physicsProcess 3');
  };
  process = (dt) => {
    if (++this.ticks === 3) {
      this.tree.print(`arrow process 3 dt ${dt.toFixed(4)}`);
      this.queueFree();
    }
  };
  exitTree = () => this.tree.print('arrow exitTree');
}

/** Groups, position, rotation and scale given as class fields. */
export class Grouped extends Node3D {
  groups = ['enemy'];
}

export class Placed extends Node3D {
  position = [0, 2, 0];
}

export class PlacedXYZ extends Node3D {
  position = { x: 0, y: 3, z: 0 };
}

export class Turned extends MeshInstance3D {
  mesh = { shape: 'box' };
  rotation = [0, 1, 0];
  scale = 2;
}

/** Prints what the nodes above made of their fields, and adds one made with `new`. */
export class FieldCheck extends Node3D {
  ready() {
    const n = (name) => this.$(`../${name}`);
    const print = (s) => this.tree.print(s);
    const g = n('G');
    g.addToGroup('boss');
    print(`G in enemy ${g.inGroup('enemy')} boss ${g.inGroup('boss')} enemies ${this.tree.getNodesInGroup('enemy').length}`);
    const p = n('P').globalPosition;
    print(`P at ${p.x} ${p.y} ${p.z}`);
    const px = n('PX');
    print(`PX at ${px.globalPosition.toArray().join(' ')} own vector ${px.position.isVector3}`);
    const p2 = n('P2');
    print(`P2 at ${p2.position.toArray().join(' ')} groups ${[...p2.groups].join(' ')}`);
    const po = n('PO');
    print(`PO at ${po.position.toArray().join(' ')} rotation y ${po.rotation.y} scale ${po.scale.toArray().join(' ')}`);
    const t = n('T');
    const q = () => t.quaternion.y.toFixed(3);
    const before = q();
    t.rotation.y = 0.5;
    print(`T quaternion y ${before} then ${q()} scale ${t.scale.toArray().join(' ')}`);
    const made = new Grouped();
    made.name = 'Made';
    this.addChild(made);
    print(`new in enemy ${made.inGroup('enemy')} enemies ${this.tree.getNodesInGroup('enemy').length}`);
  }
}
