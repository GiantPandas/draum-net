import { Node3D, print } from 'draum';
import * as THREE from 'three';

let gen = 0;
let levelPings = 0;

// Connects to its own signal as it is made, before it is in the tree: the connection has no owner and comes in with
// the scene.
export class Echo extends Node3D {
  heard = 0;
  constructor() {
    super();
    this.on('ping', () => this.heard++);
  }
}

// The scene: what it writes, adds and starts goes at each reload, except a data-keep element.
export class Level extends Node3D {
  ready() {
    const ui = this.tree.ui;
    const keeper = this.tree.find('Keeper');
    window.addEventListener('lifetime-ping', () => levelPings++);
    window.dispatchEvent(new Event('lifetime-ping'));
    const echo = this.$('Echo');
    echo.emit('ping');
    const count = (name) => {
      let n = 0;
      this.tree.scene.traverse((o) => {
        if (o.name === name) n++;
      });
      return n;
    };
    print(
      [
        `ready ${gen} at ${this.tree.time.toFixed(2)}:`,
        `#coins ${ui.$('#coins').textContent}`,
        `#best ${ui.$('#best').textContent}`,
        `#win ${ui.$('#win').style.display}`,
        `#music ${ui.$('#music').textContent}`,
        `panel ${!!document.querySelector('#panel')}`,
        `keep ${document.querySelectorAll('#keep').length}`,
        `scratch ${!!document.querySelector('#scratch')}`,
        `badge ${!!document.querySelector('#badge')}`,
        `toasts ${document.querySelectorAll('.toast').length}`,
        `Halo ${count('Halo')}`,
        `Spark ${count('Spark')}`,
        `pings ${keeper.pings}/${levelPings}`,
        `held ${keeper.coins === ui.$('#coins')}`,
        `echo ${echo.heard}`,
      ].join(' '),
    );
    gen++;
    if (gen > 2) return;
    ui.set('#coins', 7 * gen);
    ui.set('#best', 9);
    ui.show('#win', true);
    ui.set('#music', 'on');
    if (gen === 1) {
      const keep = document.createElement('div');
      keep.id = 'keep';
      keep.dataset.keep = '';
      keep.textContent = 'kept';
      ui.root.appendChild(keep);
    }
    const scratch = document.createElement('div');
    scratch.id = 'scratch';
    ui.root.appendChild(scratch);
    const toast = document.createElement('div');
    toast.className = 'toast';
    document.body.appendChild(toast);
    const spark = new THREE.Object3D();
    spark.name = 'Spark';
    this.tree.scene.add(spark);
    this.tree.after(0.5, () => this.tree.reloadCurrentScene());
  }
}
