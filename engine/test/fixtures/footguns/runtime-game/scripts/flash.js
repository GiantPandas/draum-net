import { Node3D } from 'draum';

export class Flash extends Node3D {
  ready() {
    const left = this.$('../Left');
    const right = this.$('../Right');
    this.tree.print(`materials: ${!!left.material} ${!!right.material} drawn ${left.material === left.object.material} own ${left.material !== right.material}`);
    this.after(1, () => left.material.color.set('red'));
  }
}
