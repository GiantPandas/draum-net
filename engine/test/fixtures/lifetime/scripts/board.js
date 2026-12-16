import { Node3D } from 'draum';

// Steps into the current scene by itself while it is the autoload's (once: it processes again this tick in its new place).
class Pooled extends Node3D {
  moved = false;
  process() {
    if (this.moved || this.tree.tick !== 3 || this.tree.currentPath !== 'scenes/claims.scene.js') return;
    this.moved = true;
    this.tree.current.addChild(this);
  }
}

// The scene's code: its ready runs when the autoload adds it.
class Winner extends Node3D {
  ready() {
    this.tree.ui.show('#win', true);
  }
}

// An autoload that keeps the score and tells the scene when the run is over, in the claims scene only.
export class Board extends Node3D {
  ready() {
    this.addChild(new Pooled());
  }
  process() {
    const t = this.tree;
    if (t.currentPath !== 'scenes/claims.scene.js') return;
    const ui = t.ui;
    if (t.tick === 2) {
      ui.set('#top', 5);
      ui.set('#sum2', 10);
    }
    if (t.tick === 10) {
      ui.set('#total', 10);
      // into the #sum the scene emptied
      ui.set('#sum', 10);
      ui.$('#vol').value = '0.3';
      ui.$('#mute').checked = true;
      ui.$('#score').classList.add('muted');
      ui.$('#banner').style.color = 'red';
      const tip = document.createElement('div');
      tip.id = 'tip';
      ui.root.appendChild(tip);
    }
    if (t.tick === 12) {
      this.emit('over');
      window.dispatchEvent(new Event('board-over'));
      t.current.addChild(new Winner());
    }
    if (t.tick === 15) {
      ui.set('#top', 6);
      // into the #sum2 the scene emptied after Board's first write
      ui.set('#sum2', 15);
    }
  }
}
