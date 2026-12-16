import { Input, Node3D } from 'draum';

export class Names extends Node3D {
  flip = false;
  other = 'jmpu';
  left = 'lfet';
  right = 'rigth';
  process() {
    this.flip = !this.flip;
    // two misspelt names at one call site, one each tick
    Input.isActionPressed(this.flip ? 'jmup' : 'jupm');
    this.tree.playSound(this.flip ? 'jmup' : 'jupm');
    // one misspelt name asked every tick
    Input.isActionPressed(this.other);
    this.tree.playSound(this.other);
    // two misspelt names in one call
    Input.getAxis(this.left, this.right);
  }
}
