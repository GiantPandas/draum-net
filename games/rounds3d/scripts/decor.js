// Ambient decoration only — clouds drifting below the island and rock shards floating around it.
// Purely cosmetic (local to each tab, never synced): the arena truth is the scene's walkable discs
// and pillars. Built with raw three in ready() so cloud placement stays one file, like the avatar.
import * as THREE from 'three';
import { Node3D } from 'draum';

const CLOUD_N = 9;
const SHARD_N = 5;

export class Decor extends Node3D {
  _clouds = []; // { obj, radius, angle, speed, bobAmp, bobRate, phase, baseY }
  _shards = []; // { obj, baseY, bobAmp, bobRate, phase, spin }
  _t = 0;

  ready() {
    this.group = new THREE.Group();
    this.add(this.group);

    const cloudMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, flatShading: true });
    // puff clusters: 3-5 spheres each, flattened — reads as a stylized cumulus from above
    for (let i = 0; i < CLOUD_N; i++) {
      const cluster = new THREE.Group();
      const puffs = 3 + (i % 3);
      for (let p = 0; p < puffs; p++) {
        const r = 1.6 + ((i * 7 + p * 3) % 5) * 0.45;
        const m = new THREE.Mesh(new THREE.SphereGeometry(r, 7, 5), cloudMat);
        m.position.set((p - (puffs - 1) / 2) * r * 1.15, ((p * 5 + i) % 3) * 0.35, ((p * 3 + i * 2) % 3 - 1) * r * 0.6);
        m.scale.y = 0.55; // flattened: clouds from an overhead camera should read as drifts, not balls
        cluster.add(m);
      }
      const radius = 26 + (i % 4) * 7;         // ring around the arena — inside the fog band
      const angle = (i / CLOUD_N) * Math.PI * 2 + (i % 3) * 0.4;
      const baseY = -7 - (i % 5) * 2.2;        // below the island, above the shard zone
      cluster.position.set(Math.cos(angle) * radius, baseY, Math.sin(angle) * radius);
      this.group.add(cluster);
      this._clouds.push({ obj: cluster, angle, radius, speed: 0.014 + (i % 3) * 0.006, bobAmp: 0.5, bobRate: 0.25, phase: i * 1.7, baseY });
    }

    // rock shards under the island: inverted cones, faceted — the classic floating-island skirt
    for (let i = 0; i < SHARD_N; i++) {
      const r = 1 + (i % 3) * 0.8;
      const m = new THREE.Mesh(new THREE.ConeGeometry(r, r * 2.6, 6), new THREE.MeshStandardMaterial({ color: '#5f5142', roughness: 1, flatShading: true }));
      m.rotation.x = Math.PI; // point down
      const angle = (i / SHARD_N) * Math.PI * 2 + 0.9;
      const radius = 8 + (i % 3) * 5;
      const baseY = -9.5 - (i % 4) * 1.6;
      m.position.set(Math.cos(angle) * radius, baseY, Math.sin(angle) * radius);
      this.group.add(m);
      this._shards.push({ obj: m, baseY, bobAmp: 0.35, bobRate: 0.3 + (i % 3) * 0.12, phase: i * 2.3, spin: (i % 2 ? 1 : -1) * 0.05 });
    }
  }

  process(dt) {
    this._t += dt;
    const t = this._t;
    for (const c of this._clouds) {
      c.angle += c.speed * dt;
      c.obj.position.x = Math.cos(c.angle) * c.radius;
      c.obj.position.z = Math.sin(c.angle) * c.radius;
      c.obj.position.y = c.baseY + Math.sin(t * c.bobRate + c.phase) * c.bobAmp;
    }
    for (const s of this._shards) {
      s.obj.position.y = s.baseY + Math.sin(t * s.bobRate + s.phase) * s.bobAmp;
      s.obj.rotation.z += s.spin * dt;
    }
  }
}