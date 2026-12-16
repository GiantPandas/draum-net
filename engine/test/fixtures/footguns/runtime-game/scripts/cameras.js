import { Node3D } from 'draum';

export class Switcher extends Node3D {
  ready() {
    const a = this.$('../A');
    const b = this.$('../B');
    const show = (when) => this.tree.print(`${when}: a ${a.current} ${a.isCurrent()} b ${b.current} ${b.isCurrent()}`);
    show('start');
    this.after(1, () => {
      b.current = true;
      show('b set');
    });
    this.after(1.5, () => {
      b.current = false;
      show('b cleared');
    });
    this.after(1.7, () => a.queueFree());
    this.after(1.8, () => this.tree.print(`a freed: b ${b.current}`));
  }
}
