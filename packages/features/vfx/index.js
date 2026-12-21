// Vfx plugin — pooled combat cosmetics: additive glow sparks, ground shockwave rings and
// floating world-space numbers. Lifted from RaverRounds3D's proven rig (pool discipline, text
// caching and the drop-rather-than-grow rule are bug-free as shipped there).
//
// Purely local juice (AGENTS.md invariant 5): every call site feeds authoritative facts — positions
// the sim knows, deltas read from snapshots — and nothing here ever crosses the wire. The game
// decides WHEN (from its own authority events); this only renders.
//
// Mount it like any scene content: pre-place `node(Vfx, { groups: ['vfx'] })` in main.scene.js and
// fetch it with `tree.getNodesInGroup('vfx')[0]`. Pool sizes are scene props (sparkCount etc.) —
// tune per game, never per tick. When a pool is exhausted the spawn silently drops and counts in
// `diag.exhausted`: decoration never blocks gameplay.
//
// Imports bare 'three' + 'draum', resolved by the page import map inside vendor/ — so this feature
// cannot run under node:test; it is gate-proven through the browser e2e instead (a diag counter on
// the game side proves the calls fire headless).

import * as THREE from 'three';
import { Node3D } from 'draum';

const DEFAULT_SPARKS = 140;   // additive glow sprites in rotation
const DEFAULT_RINGS = 10;     // flat shockwave rings
const DEFAULT_NUMBERS = 28;   // floating damage-number sprites
const TEXT_CACHE_MAX = 96;    // short-lived texts: bound the canvas cache

let sharedGlow = null;
function glowTexture() {
  if (sharedGlow) return sharedGlow;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.5)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  sharedGlow = new THREE.CanvasTexture(c);
  return sharedGlow;
}

/** One label rendered to a cached canvas sprite (shared per exact string+color). */
const textCache = new Map();
function numberTexture(text, color) {
  const key = `${text}|${color}`;
  let tex = textCache.get(key);
  if (tex) return tex;
  const c = document.createElement('canvas');
  c.width = 160; c.height = 80;
  const ctx = c.getContext('2d');
  ctx.font = 'bold 52px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 8;
  ctx.strokeStyle = 'rgba(12,14,18,0.9)';
  ctx.strokeText(text, 80, 42);
  ctx.fillStyle = color;
  ctx.fillText(text, 80, 42);
  tex = new THREE.CanvasTexture(c);
  if (textCache.size >= TEXT_CACHE_MAX) textCache.clear(); // blunt but bounded; regenerating is cheap
  textCache.set(key, tex);
  return tex;
}

export class Vfx extends Node3D {
  sparkCount = DEFAULT_SPARKS;
  ringCount = DEFAULT_RINGS;
  numberCount = DEFAULT_NUMBERS;

  diag = { exhausted: 0 }; // spawns dropped because a pool was full — harnesses read it

  ready() {
    this.group = new THREE.Group();
    this.add(this.group);

    this.sparks = [];
    for (let i = 0; i < this.sparkCount; i++) {
      const mat = new THREE.SpriteMaterial({ map: glowTexture(), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
      const spr = new THREE.Sprite(mat);
      spr.visible = false;
      this.group.add(spr);
      this.sparks.push({ spr, mat, live: false, t: 0, life: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, grav: 0, drag: 0, s0: 1, s1: 0.2, o0: 1 });
    }
    this.rings = [];
    const ringGeo = new THREE.RingGeometry(0.8, 1, 40).rotateX(-Math.PI / 2);
    for (let i = 0; i < this.ringCount; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.rings.push({ mesh, mat, live: false, t: 0, life: 1, s0: 1, s1: 4, o0: 0.8 });
    }
    this.numbers = [];
    for (let i = 0; i < this.numberCount; i++) {
      const mat = new THREE.SpriteMaterial({ transparent: true, opacity: 0, depthWrite: false });
      const spr = new THREE.Sprite(mat);
      spr.visible = false;
      this.group.add(spr);
      this.numbers.push({ spr, mat, live: false, t: 0, life: 1, x: 0, y: 0, z: 0 });
    }
  }

  _spark(x, y, z, vx, vy, vz, color, { life = 0.4, grav = -9, drag = 2.5, s0 = 0.5, s1 = 0.05, o0 = 1 } = {}) {
    const p = this.sparks.find((s) => !s.live);
    if (!p) { this.diag.exhausted += 1; return; } // pool exhausted — decoration drops, gameplay never waits
    p.live = true;
    p.t = 0; p.life = life; p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.grav = grav; p.drag = drag; p.s0 = s0; p.s1 = s1; p.o0 = o0;
    p.mat.color.set(color);
    p.mat.opacity = o0;
    p.spr.scale.setScalar(s0);
    p.spr.position.set(x, y, z);
    p.spr.visible = true;
  }

  _ring(x, y, z, color, { life = 0.45, s0 = 0.6, s1 = 5, o0 = 0.85 } = {}) {
    const r = this.rings.find((q) => !q.live);
    if (!r) { this.diag.exhausted += 1; return; }
    r.live = true;
    r.t = 0; r.life = life; r.s0 = s0; r.s1 = s1; r.o0 = o0;
    r.mat.color.set(color);
    r.mat.opacity = o0;
    r.mesh.position.set(x, y + 0.06, z); // just above the deck: no z-fight with the floor
    r.mesh.scale.setScalar(s0);
    r.mesh.visible = true;
  }

  /** Hot pop along a shot line: one bloom + a few sparks in the firing direction. */
  muzzle(x, y, z, dx, dz, color) {
    this._spark(x, y, z, dx * 2, 0.5, dz * 2, '#ffffff', { life: 0.1, grav: 0, drag: 6, s0: 1.1, s1: 0.4, o0: 1 });
    for (let i = 0; i < 3; i++) {
      const a = (Math.random() - 0.5) * 0.7;
      const ca = Math.cos(a), sa = Math.sin(a);
      const fx = dx * ca - dz * sa, fz = dx * sa + dz * ca;
      this._spark(x, y, z, fx * 9, (Math.random() - 0.3) * 2, fz * 9, color, { life: 0.16, grav: -4, drag: 4, s0: 0.42, s1: 0.05 });
    }
  }

  /** Small burst where something stopped or was collected — the default "event happened here" cue. */
  impact(x, y, z, color, n = 5) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 3 + Math.random() * 4;
      this._spark(x, y, z, Math.cos(a) * sp, 2 + Math.random() * 3, Math.sin(a) * sp, color, { life: 0.3 + Math.random() * 0.15, s0: 0.4, s1: 0.04 });
    }
    this._spark(x, y, z, 0, 0.6, 0, '#ffffff', { life: 0.12, grav: 0, drag: 6, s0: 0.8, s1: 0.2 });
  }

  /** Impact burst that scales with the round's damage threat (t = damage ÷ base − 1, clamped to ×3):
   *  heavier rounds scatter more sparks, faster and fatter, bloom a wider white core, and once the
   *  hit is clearly above base (t ≥ 0.4) add a ground shockwave ring — big hits LOOK like big hits.
   *  The crit multiplier rides in through the caller's threat value, so crits pop harder too. */
  hitPop(x, y, z, color, threat = 1) {
    const t = Math.min(2, Math.max(0, threat - 1));
    const n = Math.round(6 + 7 * t);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (3.5 + Math.random() * 4.5) * (1 + 0.35 * t);
      this._spark(x, y, z, Math.cos(a) * sp, 2 + Math.random() * 3.5, Math.sin(a) * sp, color,
        { life: 0.32 + Math.random() * 0.2, s0: 0.4 + 0.18 * t, s1: 0.04 });
    }
    this._spark(x, y, z, 0, 0.6, 0, '#ffffff', { life: 0.14, grav: 0, drag: 6, s0: 0.8 + 0.7 * t, s1: 0.2 });
    if (t >= 0.4) this._ring(x, 0, z, color, { life: 0.4, s0: 0.5, s1: 2.6 + 2 * t, o0: 0.7 });
  }

  /**
   * Detonation: bloom, an ACCURATE ground shockwave, hot debris and rising embers.
   * `r` is the blast's damage radius in world units — the shockwave ring expands to exactly `r`
   * (the ring geometry's outer radius is 1, so scale == world radius), so what players see is what
   * hurts. REQ-045 (author: "more accurately reflect the aoe"): the old fixed 6.4u ring was more
   * than double the real EXPLODE_R (3.0) and misinformed the blast boundary. Juice: a bright core
   * flash, a white-hot instant centre pop, the accurate ring, ~18 debris sparks thrown past the
   * blast and ~5 embers that drift up and fade. Render-only local cosmetic (invariant 5).
   */
  explosion(x, y, z, r = 3) {
    // core flash — the light blooms just past the blast radius (light, not the boundary)
    this._spark(x, y, z, 0, 0, 0, '#fff3c0', { life: 0.2, grav: 0, drag: 0, s0: r * 0.6, s1: r * 1.15, o0: 1 });
    // white-hot centre pop — the instant detonation frame
    this._spark(x, y, z, 0, 0.4, 0, '#ffffff', { life: 0.12, grav: 0, drag: 5, s0: r * 0.45, s1: r * 0.1, o0: 1 });
    // the accurate AoE shockwave: expands to exactly the damage radius, then fades
    this._ring(x, Math.max(0, y - 1), z, '#ff9a3c', { life: 0.45, s0: r * 0.2, s1: r, o0: 0.95 });
    // hot debris scatter — thrown past the blast, gravity pulls it back down
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (0.45 + Math.random()) * r * 2.4;
      const hot = Math.random();
      this._spark(x, y, z, Math.cos(a) * sp, 2.5 + Math.random() * 6, Math.sin(a) * sp,
        hot > 0.66 ? '#ffe08a' : hot > 0.33 ? '#ff9a3c' : '#ff5a2e',
        { life: 0.5 + Math.random() * 0.3, s0: 0.5, s1: 0.05 });
    }
    // rising embers — the lingering heat, drifting up and fading out
    for (let i = 0; i < 5; i++) {
      const a = Math.random() * Math.PI * 2;
      const rr = r * (0.2 + Math.random() * 0.5);
      this._spark(x + Math.cos(a) * rr, y, z + Math.sin(a) * rr,
        Math.cos(a) * 0.5, 2.2 + Math.random() * 1.8, Math.sin(a) * 0.5,
        '#ffb347', { life: 0.7 + Math.random() * 0.4, grav: 0.8, drag: 1.1, s0: 0.3, s1: 0.06 });
    }
  }

  /** A player died: burst in their slot colour; hot and wide for explosions, restrained otherwise. */
  deathBurst(x, y, z, color, big = false) {
    const n = big ? 18 : 12;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (big ? 7 : 5) * (0.4 + Math.random());
      this._spark(x, y + 0.8, z, Math.cos(a) * sp, 2 + Math.random() * (big ? 7 : 5), Math.sin(a) * sp, color, { life: 0.55 + Math.random() * 0.3, s0: big ? 0.6 : 0.45, s1: 0.05 });
    }
    this._spark(x, y + 0.8, z, 0, 1, 0, '#ffffff', { life: 0.18, grav: 0, drag: 6, s0: big ? 2.4 : 1.4, s1: 0.5 });
    if (big) this._ring(x, Math.max(0, y - 1), z, color, { life: 0.5, s0: 0.6, s1: 4.5 });
  }

  /** Slow droplet falling off a subject (poison ticks and similar sustained drips). */
  drip(x, y, z) {
    this._spark(x + (Math.random() - 0.5) * 0.4, y + 1.2, z + (Math.random() - 0.5) * 0.4, 0, -1.5, 0, '#59e07c', { life: 0.7, grav: -6, drag: 0.5, s0: 0.3, s1: 0.08 });
  }

  /** World-anchored label drifting up — the fight's readable feedback channel (damage, +score). */
  number(x, y, z, text, color = '#ffffff') {
    const p = this.numbers.find((q) => !q.live);
    if (!p) { this.diag.exhausted += 1; return; }
    p.live = true;
    p.t = 0; p.life = 0.9;
    p.x = x + (Math.random() - 0.5) * 0.5; p.y = y; p.z = z;
    p.mat.map = numberTexture(String(text), color);
    p.mat.opacity = 1;
    p.spr.scale.set(1.6, 0.8, 1);
    p.spr.position.set(p.x, p.y, p.z);
    p.spr.visible = true;
  }

  process(dt) {
    for (const p of this.sparks) {
      if (!p.live) continue;
      p.t += dt;
      const f = p.t / p.life;
      if (f >= 1) { p.live = false; p.spr.visible = false; continue; }
      const drag = Math.max(0, 1 - p.drag * dt);
      p.vx *= drag; p.vz *= drag;
      p.vy = p.vy * drag + p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.spr.position.set(p.x, p.y, p.z);
      const s = p.s0 + (p.s1 - p.s0) * f;
      p.spr.scale.setScalar(s);
      p.mat.opacity = p.o0 * (1 - f * f); // hold bright, then vanish — additive trails read as sparks
    }
    for (const r of this.rings) {
      if (!r.live) continue;
      r.t += dt;
      const f = r.t / r.life;
      if (f >= 1) { r.live = false; r.mesh.visible = false; continue; }
      const ease = 1 - (1 - f) * (1 - f); // fast out, slow finish
      r.mesh.scale.setScalar(r.s0 + (r.s1 - r.s0) * ease);
      r.mat.opacity = r.o0 * (1 - f);
    }
    for (const p of this.numbers) {
      if (!p.live) continue;
      p.t += dt;
      const f = p.t / p.life;
      if (f >= 1) { p.live = false; p.spr.visible = false; continue; }
      p.y += 0.9 * dt; // gentle rise, no physics — these are UI anchored to the world
      p.spr.position.set(p.x, p.y, p.z);
      p.mat.opacity = f < 0.6 ? 1 : 1 - (f - 0.6) / 0.4;
    }
  }
}