import { MultiMesh3D, SpatialGrid } from 'draum';

/**
 * The horde: count knights in one MultiMesh3D that walk at the player, keep apart from their neighbours (SpatialGrid),
 * slide round the pillars and stay inside the arena. A killed one hides and comes back at the arena edge a moment
 * later, so the count stays high. All per-instance state is in typed arrays; a tick allocates nothing.
 */
export class Horde extends MultiMesh3D {
  half = 39.2; // the arena's inner half-size (walls at ±40)
  minSpeed = 1.4;
  maxSpeed = 2.4;
  radius = 0.42; // body radius: neighbours are kept 2 × radius apart
  push = 6; // how hard neighbours push apart
  touch = 1.05; // centre distance at which an enemy touches the player
  dps = 2.5; // health per second each touching enemy drains
  maxDps = 20;
  clearRadius = 18; // nobody starts this close to the player
  respawnDelay = 1.2;
  tint = [1, 0.42, 0.36];

  ready() {
    const n = this.count;
    this._grid = new SpatialGrid(1);
    this.vel = new Float32Array(n * 2); // x, z velocity per instance (for aiming)
    this.speedOf = new Float32Array(n);
    this.respawnAt = new Float32Array(n);
    this.alive = 0;
    this._player = this.tree.find('Player');
    this._pillars = this.tree.getNodesInGroup('pillar').map((p) => [p.position.x, p.position.z, p.radius + this.radius]);
    // the neighbour callback is made once; it reads and writes these fields instead of closing over locals
    this._qi = 0;
    this._qx = 0;
    this._qz = 0;
    this._sx = 0;
    this._sz = 0;
    this._sep = (j, d2) => this._separate(j, d2);
    this._walk = this.clips.indexOf('walk');
    this._walkLen = this.durations[this._walk];

    const r = this.tree.random;
    const px = this._player.position.x, pz = this._player.position.z;
    for (let i = 0; i < n; i++) {
      let x, z;
      do {
        x = r.randfRange(-this.half, this.half);
        z = r.randfRange(-this.half, this.half);
      } while ((x - px) ** 2 + (z - pz) ** 2 < this.clearRadius ** 2 || this._inPillar(x, z));
      this._spawn(i, x, z);
    }
    this._rebuildGrid();
  }

  _inPillar(x, z) {
    for (const [cx, cz, cr] of this._pillars) if ((x - cx) ** 2 + (z - cz) ** 2 < cr * cr) return true;
    return false;
  }

  _spawn(i, x, z) {
    // written straight into the instance arrays (what set() does, without building an object per respawn)
    const r = this.tree.random;
    const ix = i * 3;
    this.speedOf[i] = r.randfRange(this.minSpeed, this.maxSpeed);
    const shade = r.randfRange(0.75, 1.05);
    const k = r.randfRange(-0.08, 0.08);
    const size = r.randfRange(0.92, 1.1);
    this.positions[ix] = x;
    this.positions[ix + 1] = 0;
    this.positions[ix + 2] = z;
    this.rotations[ix] = 0;
    this.rotations[ix + 1] = r.randfRange(-Math.PI, Math.PI);
    this.rotations[ix + 2] = 0;
    this.scales[ix] = this.scales[ix + 1] = this.scales[ix + 2] = size;
    this.colors[ix] = this.tint[0] * shade;
    this.colors[ix + 1] = (this.tint[1] + k) * shade;
    this.colors[ix + 2] = (this.tint[2] + k) * shade;
    this.play(i, 'walk', r.randf() * this._walkLen);
    // the walk clip is 1 m/s: play it a little slower than the enemy walks so the legs do not blur
    this.speed[i] = this.speedOf[i] * 0.8;
    this.vel[i * 2] = 0;
    this.vel[i * 2 + 1] = 0;
    this.active[i] = 1;
  }


  /** Hide enemy i; it comes back at the arena edge after respawnDelay (plus a little). */
  kill(i) {
    this.active[i] = 0;
    this.respawnAt[i] = this.tree.time + this.respawnDelay + this.tree.random.randf() * 0.8;
  }

  /** The nearest active enemy to (x, z) within range, or -1. */
  nearest(x, z, range) {
    const P = this.positions, A = this.active;
    let best = -1, bestD = range * range;
    for (let i = 0, n = this.count; i < n; i++) {
      if (!A[i]) continue;
      const dx = P[i * 3] - x, dz = P[i * 3 + 2] - z;
      const d = dx * dx + dz * dz;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  // j is within 2 × radius of the enemy being moved (the grid checks the distance); d2 is the squared distance
  _separate(j, d2) {
    if (j === this._qi) return;
    const P = this.positions;
    const dx = this._qx - P[j * 3], dz = this._qz - P[j * 3 + 2];
    const min = 2 * this.radius;
    if (d2 < 1e-8) { // exactly on top of each other: split them by index
      this._sx += this._qi < j ? 0.5 : -0.5;
      return;
    }
    const d = Math.sqrt(d2);
    const f = (min - d) / (min * d); // 0 at the edge, growing as they overlap
    this._sx += dx * f;
    this._sz += dz * f;
  }

  physicsProcess(dt) {
    const P = this.positions, R = this.rotations, A = this.active, V = this.vel;
    const n = this.count;
    const px = this._player.position.x, pz = this._player.position.z;
    const half = this.half, push = this.push, touch2 = this.touch * this.touch;
    const now = this.tree.time;
    const pillars = this._pillars;
    let touching = 0;
    let alive = 0;

    for (let i = 0; i < n; i++) {
      if (!A[i]) {
        if (now >= this.respawnAt[i]) this._respawn(i, px, pz);
        else continue;
      }
      alive++;
      const ix = i * 3;
      let x = P[ix], z = P[ix + 2];
      // seek the player
      let tx = px - x, tz = pz - z;
      const dist = Math.hypot(tx, tz) || 1;
      const s = this.speedOf[i];
      tx = (tx / dist) * s;
      tz = (tz / dist) * s;
      // keep apart from neighbours
      this._qi = i; this._qx = x; this._qz = z; this._sx = 0; this._sz = 0;
      this._grid.query(x, z, 2 * this.radius, this._sep);
      let vx = tx + this._sx * push;
      let vz = tz + this._sz * push;
      const vl = Math.hypot(vx, vz);
      const vmax = s * 1.6;
      if (vl > vmax) { vx *= vmax / vl; vz *= vmax / vl; }
      x += vx * dt;
      z += vz * dt;
      // not inside the player, the pillars or the walls
      let dx = x - px, dz = z - pz, d2 = dx * dx + dz * dz;
      const keep = this.touch - 0.15;
      if (d2 < keep * keep && d2 > 1e-8) { const d = Math.sqrt(d2); x = px + (dx / d) * keep; z = pz + (dz / d) * keep; d2 = keep * keep; }
      if (d2 < touch2) touching++;
      for (let k = 0; k < pillars.length; k++) {
        const pl = pillars[k];
        dx = x - pl[0]; dz = z - pl[1];
        const pd2 = dx * dx + dz * dz;
        if (pd2 < pl[2] * pl[2]) {
          const d = Math.sqrt(pd2) || 1;
          x = pl[0] + (dx / d) * pl[2];
          z = pl[1] + (dz / d) * pl[2];
        }
      }
      x = x < -half ? -half : x > half ? half : x;
      z = z < -half ? -half : z > half ? half : z;
      V[i * 2] = (x - P[ix]) / dt;
      V[i * 2 + 1] = (z - P[ix + 2]) / dt;
      P[ix] = x;
      P[ix + 2] = z;
      // face the player (smoothly)
      let dr = Math.atan2(tx, tz) - R[ix + 1];
      dr = Math.atan2(Math.sin(dr), Math.cos(dr));
      R[ix + 1] += dr * Math.min(1, 8 * dt);
    }
    this.alive = alive;
    this._rebuildGrid();
    if (touching > 0) this._player.damage(Math.min(this.maxDps, touching * this.dps) * dt);
  }

  _respawn(i, px, pz) {
    const r = this.tree.random;
    const h = this.half;
    let x, z;
    do {
      const side = r.randiRange(0, 3);
      const along = r.randfRange(-h, h);
      x = side === 0 ? -h : side === 1 ? h : along;
      z = side === 2 ? -h : side === 3 ? h : along;
    } while ((x - px) ** 2 + (z - pz) ** 2 < 144);
    this._spawn(i, x, z);
  }

  _rebuildGrid() {
    const P = this.positions, A = this.active, g = this._grid;
    g.clear();
    for (let i = 0, n = this.count; i < n; i++) if (A[i]) g.insert(i, P[i * 3], P[i * 3 + 2]);
  }
}
