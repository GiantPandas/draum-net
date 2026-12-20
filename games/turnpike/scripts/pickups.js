// scripts/pickups.js — the pickup pool director over the scene's Pickup nodes.
// Teleports them between parked slots below the world and the road, rains and
// animates; collection itself is each node's Area3D signal ('collected'),
// queued here and drained by update().
import * as THREE from 'three';
import { LANES } from './world.js';
import { Pickup, KINDS, KIND_WEIGHTS, KIND_COLORS } from './pickup.js';

export class Pickups {
  constructor(container, curveX = null) {
    this.container = container;
    this.curveX = curveX || ((z) => 0);
    const kids = container.getChildren();
    this.items = kids.filter((k) => k instanceof Pickup && !k.rain);
    this.rain = kids.filter((k) => k instanceof Pickup && k.rain);
    this.time = 0;
    this._collected = [];
    this._rainUntil = 0;
    this._rainNext = 0;
    this._rainZ = 0;

    // Collection signal from every pickup node (fires during the physics step)
    for (const it of [...this.items, ...this.rain]) {
      it.on('collected', (kind, x, z) => {
        this._collected.push(kind);
        this._burst(x, z, KIND_COLORS[kind]);
      });
    }

    // Particle burst pool
    this.bursts = [];
    const burstMat = new THREE.SpriteMaterial({
      color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    for (let i = 0; i < 10; i++) {
      const s = new THREE.Sprite(burstMat.clone());
      s.visible = false;
      container.add(s);
      this.bursts.push({ sprite: s, life: 0 });
    }
  }

  _pickKind() {
    const r = Math.random();
    let acc = 0;
    for (const k of KINDS) {
      acc += KIND_WEIGHTS[k];
      if (r < acc) return k;
    }
    return 'biscuit';
  }

  _spawn(item, z) {
    item.setKind(this._pickKind());
    item.phase = Math.random() * 6;
    item.spawn(LANES[(Math.random() * LANES.length) | 0] + this.curveX(z), 0, z);
  }

  reset(truckZ) {
    for (const it of this.items) it.despawn();
    for (let i = 0; i < 6; i++) this._spawn(this.items[i], truckZ + 160 + i * 70);
    this._nextSpawnZ = truckZ + 640;
    for (const it of this.rain) it.despawn();
    this._rainUntil = 0;
    this._collected.length = 0;
  }

  coffeeRain(truckZ) {
    this._rainUntil = this.time + 12;
    this._rainNext = this.time;
    this._rainZ = truckZ;
  }

  _spawnRain() {
    const it = this.rain.find((x) => !x.active);
    if (!it) return;
    it.setKind(Math.random() < 0.75 ? 'coffee' : 'burger');
    it.phase = Math.random() * 6;
    const z = this._rainZ + 60 + Math.random() * 260;
    it.spawn(
      LANES[(Math.random() * LANES.length) | 0] + this.curveX(this._rainZ + 120),
      14 + Math.random() * 6,
      z
    );
    it.vy = -6 - Math.random() * 4;
  }

  /** Returns collected kinds this frame (queued by the nodes' Area3D signals). */
  update(dt, truckZ, maxZ) {
    this.time += dt;
    const collected = this._collected;
    this._collected = [];

    // Biscuit-rain event
    if (this.time < this._rainUntil && this.time > this._rainNext) {
      this._rainNext = this.time + 0.3;
      this._rainZ = truckZ;
      this._spawnRain();
    }

    for (const it of this.rain) {
      if (!it.active) continue;
      it.vy = Math.max(it.vy - 6 * dt, -16);
      it.position.y += it.vy * dt;
      if (it.position.y <= 0) { it.position.y = 0; it.vy = 0; }
      it.item.rotation.y += dt * 4;
      // Scale the visual only — node scale would scale the collider box too
      it.item.scale.setScalar(1 + Math.sin(this.time * 5 + it.phase) * 0.1);
      if (it.position.z < truckZ - 60) it.despawn();
    }

    // Distance-based spawning keeps pickups flowing at a steady rate
    if (truckZ + 380 > this._nextSpawnZ) {
      const slot = this.items.find((it) => !it.active);
      if (slot) this._spawn(slot, this._nextSpawnZ);
      this._nextSpawnZ += 48 + Math.random() * 42;
    }

    for (const it of this.items) {
      if (!it.active) continue;
      it.item.rotation.y += dt * 1.6;
      it.item.position.y = 1.05 + Math.sin(this.time * 2.2 + it.phase) * 0.14;
      it.ring.scale.setScalar(1 + Math.sin(this.time * 3 + it.phase) * 0.12);
      if (it.position.z < truckZ - 60 || it.position.z > maxZ + 200) it.despawn();
    }

    // Update bursts
    for (const b of this.bursts) {
      if (b.life <= 0) continue;
      b.life -= dt;
      const t = 1 - Math.max(b.life, 0) / 0.6;
      b.sprite.scale.setScalar(0.5 + t * 4.5);
      b.sprite.material.opacity = 1 - t;
      if (b.life <= 0) b.sprite.visible = false;
    }

    return collected;
  }

  _burst(x, z, color) {
    const b = this.bursts.find((bb) => bb.life <= 0) || this.bursts[0];
    b.life = 0.6;
    b.sprite.visible = true;
    b.sprite.material.color.setHex(color);
    b.sprite.material.opacity = 1;
    b.sprite.position.set(x, 1.1, z);
  }
}