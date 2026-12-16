import { Node3D, print } from 'draum';
export class Probe extends Node3D {
  ready() {
    print('ready at', this.tree.time.toFixed(2), 'HUD #coins before set:', this.tree.ui.$('#coins').textContent,
      '#win display:', this.tree.ui.$('#win').style.display || '(shown)');
    if (this.tree.time === 0) {
      this.tree.ui.set('#coins', 7);
      this.tree.ui.show('#win', true);
      this.tree.after(1.0, () => { print('after(1) fired, this.tree is', this.tree === null ? 'null' : 'set'); this.tree.playSound('coin'); });
      this.tree.after(0.5, () => this.tree.reloadCurrentScene());
    }
  }
}
