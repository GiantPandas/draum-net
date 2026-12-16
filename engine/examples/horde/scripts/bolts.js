import { MultiMesh3D } from 'draum';

/**
 * The knight's bolts: a pool of count instances in one MultiMesh3D. A bolt flies straight and kills the enemies it
 * touches (found through the horde's grid), up to pierce of them, and fades out after life seconds or at a pillar or
 * wall.
 */
export class Bolts extends MultiMesh3D {
  flySpeed = 30; // m/s
  life = 1.1;
  hitRadius = 0.55; // bolt-to-enemy centre distance that counts as a hit (in the ground plane)
  pierce = 3; // enemies one bolt can kill
  hitSoundGap = 0.08; // at most one hit sound this often

  ready() {
    const n = this.count;
    this.dir = new Float32Array(n * 2);
    this.age = new Float32Array(n);
    this.hits = new Uint8Array(n);
    this._next = 0;
    this._hitSoundAt = 0;
    this._horde = this.tree.find('Horde');
    this._player = this.tree.find('Player');
    this._pillars = this.tree.getNodesInGroup('pillar').map((p) => [p.position.x, p.position.z, p.radius]);
    this._hit = -1;
    this._best = 0;
    this._check = (j, d2) => this._consider(j, d2);
    for (let i = 0; i < n; i++) this.active[i] = 0;
  }

  /** Fire a bolt from (x, y, z) along the ground-plane direction (dx, dz), which must be unit length. */
  fire(x, y, z, dx, dz) {
    const i = this._next;
    this._next = (i + 1) % this.count; // the oldest bolt is reused when the pool is full
    const ix = i * 3;
    this.positions[ix] = x;
    this.positions[ix + 1] = y;
    this.positions[ix + 2] = z;
    this.rotations[ix + 1] = Math.atan2(dx, dz);
    this.dir[i * 2] = dx;
    this.dir[i * 2 + 1] = dz;
    this.age[i] = 0;
    this.hits[i] = 0;
    this.active[i] = 1;
  }

  // j is an enemy within hitRadius of the bolt (the grid checks the distance); keep the nearest one still alive
  _consider(j, d2) {
    if (!this._horde.active[j]) return;
    if (d2 < this._best) { this._best = d2; this._hit = j; }
  }

  physicsProcess(dt) {
    const P = this.positions, A = this.active, D = this.dir;
    const horde = this._horde;
    const step = this.flySpeed * dt;
    const r2 = this.hitRadius * this.hitRadius;
    const half = horde.half + 0.6;
    for (let i = 0, n = this.count; i < n; i++) {
      if (!A[i]) continue;
      const ix = i * 3;
      const age = (this.age[i] += dt);
      // move in two half steps so a bolt cannot skip over an enemy between ticks
      for (let h = 0; h < 2 && A[i]; h++) {
        const x = (P[ix] += D[i * 2] * step * 0.5);
        const z = (P[ix + 2] += D[i * 2 + 1] * step * 0.5);
        if (age > this.life || x < -half || x > half || z < -half || z > half || this._inPillar(x, z)) {
          A[i] = 0;
          break;
        }
        this._hit = -1;
        this._best = r2;
        horde._grid.query(x, z, this.hitRadius, this._check);
        if (this._hit >= 0) {
          const j = this._hit;
          horde.kill(j);
          if (++this.hits[i] >= this.pierce) A[i] = 0;
          this._player.addKill();
          if (this.tree.time >= this._hitSoundAt) {
            this._hitSoundAt = this.tree.time + this.hitSoundGap;
            this.tree.playSound('hit', { at: { x, y: 1, z }, volume: 0.8 });
          }
        }
      }
    }
  }

  _inPillar(x, z) {
    const pl = this._pillars;
    for (let k = 0; k < pl.length; k++) {
      const dx = x - pl[k][0], dz = z - pl[k][1];
      if (dx * dx + dz * dz < pl[k][2] * pl[k][2]) return true;
    }
    return false;
  }
}
