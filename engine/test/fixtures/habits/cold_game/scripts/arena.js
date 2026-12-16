import { Node3D } from 'draum';
import * as THREE from 'three';
import enemyScene from '../scenes/enemy.scene.js';
import debrisScene from '../scenes/debris.scene.js';
import portalScene from '../scenes/portal.scene.js';

/** Runs the waves, keeps the HUD in step and handles game over. */
export class Arena extends Node3D {
  edge = 13;            // enemies appear this far from the centre, on one of the four sides
  spawnInterval = 0.7;
  waveDelay = 2.5;
  wave = 0;
  kills = 0;
  over = false;

  ready() {
    this.player = this.$('Player');
    this.enemies = this.$('Enemies');
    this.player.on('hpChanged', () => {
      this.updateHud();
      this.$('Camera').shake(0.35);
    });
    this.player.on('died', () => this.gameOver());
    this._cancels = [];    // tree.after callbacks outlive this node, so they are cancelled in exitTree
    this._toSpawn = 0;
    this._pending = 0;     // portals open but not yet an enemy
    this._spawnTimer = 0;
    this._waiting = true;
    this.later(1, () => this.startWave(1));
    // the HUD is the page's, not the scene's: a restart keeps whatever it showed, so reset it here
    this.tree.ui.show('#gameover', false);
    this.tree.ui.show('#banner', false);
    this.updateHud();
  }

  later(seconds, fn) {
    this._cancels.push(this.tree.after(seconds, fn));
  }

  exitTree() {
    for (const cancel of this._cancels) cancel();
  }

  startWave(n) {
    this.wave = n;
    this._toSpawn = 6 + 4 * (n - 1);
    this._pending = 0;
    this._spawnTimer = 0;
    this._waiting = false;
    this.tree.playSound('wave');
    this.tree.ui.set('#banner', `WAVE ${n}`);
    this.tree.ui.show('#banner', true);
    this.later(1.6, () => this.tree.ui.show('#banner', false));
    this.updateHud();
  }

  physicsProcess(dt) {
    if (this.over || this._waiting) return;
    if (this._toSpawn > 0) {
      this._spawnTimer -= dt;
      if (this._spawnTimer <= 0) {
        this._spawnTimer = Math.max(0.3, this.spawnInterval - 0.07 * this.wave);
        // from wave 2 on they come in pairs, from two different sides
        const n = Math.min(this._toSpawn, this.wave >= 2 ? 2 : 1);
        for (let i = 0; i < n; i++) this.openPortal();
      }
    } else if (this._pending === 0 && this.tree.getNodesInGroup('enemy').length === 0) {
      this._waiting = true;
      this.later(this.waveDelay, () => { if (!this.over) this.startWave(this.wave + 1); });
    }
  }

  openPortal() {
    const r = this.tree.random;
    const side = r.randiRange(0, 3);
    const along = r.randfRange(-this.edge + 1, this.edge - 1);
    const x = side === 0 ? -this.edge : side === 1 ? this.edge : along;
    const z = side === 2 ? -this.edge : side === 3 ? this.edge : along;
    this._toSpawn--;
    this._pending++;
    const portal = portalScene.instantiate({ position: [x, 0, z] });
    portal.on('open', () => {
      this._pending--;
      if (!this.over) this.spawnEnemy(x, z);
    });
    this.addChild(portal);
  }

  spawnEnemy(x, z) {
    const r = this.tree.random;
    const roll = r.randf();
    const w = this.wave;
    let props;
    if (w >= 3 && roll < 0.15) {
      props = { position: [x, 0.9, z], speed: 1.9, hp: 7 + w, damage: 25, color: '#ff9a3c', scale: 1.4, shove: 120, points: 3 };
    } else if (w >= 2 && roll < 0.5) {
      props = { position: [x, 0.55, z], speed: 4.6 + 0.15 * w, hp: 1, damage: 8, color: '#b45cff', scale: 0.75 };
    } else {
      props = { position: [x, 0.7, z], speed: 2.6 + 0.25 * w, hp: 2 + Math.floor(w / 2), color: '#e0484f' };
    }
    const e = enemyScene.instantiate(props);
    e.on('died', (en) => this.onEnemyDied(en));
    this.enemies.addChild(e);
    this.updateHud();
  }

  onEnemyDied(enemy) {
    this.kills++;
    this.$('Camera').shake(0.12);
    const p = enemy.globalPosition;
    const r = this.tree.random;
    for (let i = 0; i < 6; i++) {
      const d = debrisScene.instantiate({
        position: [p.x + r.randfRange(-0.3, 0.3), p.y + r.randfRange(0, 0.5), p.z + r.randfRange(-0.3, 0.3)],
        color: enemy.color,
      });
      this.addChild(d);
      d.applyCentralImpulse(new THREE.Vector3(r.randfRange(-1.2, 1.2), r.randfRange(1, 2.2), r.randfRange(-1.2, 1.2)));
    }
    this.updateHud();
  }

  updateHud() {
    const ui = this.tree.ui;
    const p = this.player;
    ui.set('#hp', Math.ceil(p.hp));
    ui.style('#hpfill', 'width', `${(100 * p.hp) / p.maxHp}%`);
    ui.style('#hpfill', 'background', p.hp / p.maxHp > 0.35 ? 'linear-gradient(#7ef08a, #2fb44a)' : 'linear-gradient(#ff8a7a, #d43a3a)');
    ui.set('#wave', Math.max(1, this.wave));
    ui.set('#left', this._toSpawn + this._pending + this.tree.getNodesInGroup('enemy').length);
    ui.set('#kills', this.kills);
  }

  gameOver() {
    if (this.over) return;
    this.over = true;
    this.tree.playSound('gameOver');
    const state = this.tree.find('GameState');
    state.record(this.wave, this.kills);
    this.tree.ui.set('#summary', `You reached wave ${this.wave} with ${this.kills} kills`);
    this.tree.ui.set('#best', `Best: wave ${state.bestWave}, ${state.bestKills} kills`);
    this.tree.ui.show('#gameover', true);
    this.tree.ui.show('#banner', false);
    this.tree.paused = true;
  }
}
