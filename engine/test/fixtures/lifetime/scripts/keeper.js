import { Node3D } from 'draum';
import * as THREE from 'three';

// The autoload: what it starts, builds and writes lasts as long as the tree.
export class Keeper extends Node3D {
  beats = 0;
  pings = 0;
  ready() {
    // a reference to a HUD element, held across reloads
    this.coins = this.tree.ui.$('#coins');
    setInterval(() => this.beats++, 100);
    window.addEventListener('lifetime-ping', () => this.pings++);
    const panel = document.createElement('div');
    panel.id = 'panel';
    panel.textContent = 'built by the autoload';
    this.tree.ui.root.appendChild(panel);
    const badge = document.createElement('div');
    badge.id = 'badge';
    document.body.appendChild(badge);
    const halo = new THREE.Object3D();
    halo.name = 'Halo';
    this.tree.scene.add(halo);
    this.tree.ui.set('#best', 5);
  }
  process() {
    // after the last reload, through the reference it holds
    if (this.tree.tick === 75) this.coins.textContent = 'held';
  }
}
