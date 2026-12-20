// scripts/pickup.js — one food/gas pickup: an Area3D trigger on the Truck's
// layer. The shape is sized so its overlap with the Truck's collider box
// ([2.4, 2.6, 3.0], half-width 1.2, half-length 1.5) reproduces the original
// page's pickup window exactly: centres within 1.7 m across, 2.1 m along z,
// and for rain items, below 2.6 m (the box top meets the truck's top there).
// The pool director (scripts/pickups.js) teleports it between a parked slot
// below the world and the road, and animates it; touching the truck collects
// it and emits 'collected'. The collider is never switched off — toggling
// `disabled` births it at the body's stale place and fires a false
// bodyEntered (see AGENT_FRUSTRATIONS 2026-12-12), so idle slots park far
// below instead. The scene declares the parked spot; ready() remembers it.
import * as THREE from 'three';
import { Area3D } from 'draum';

export const KINDS = ['biscuit', 'burger', 'coffee', 'gas'];
export const KIND_COLORS = {
  biscuit: 0xffc400,
  burger: 0xff7a1a,
  coffee: 0x00e5ff,
  gas: 0x39ff88,
};
export const KIND_WEIGHTS = { biscuit: 0.34, burger: 0.2, coffee: 0.16, gas: 0.3 };

const ringGeo = new THREE.TorusGeometry(0.55, 0.045, 8, 24);

export function buildItem(kind) {
  const g = new THREE.Group();
  const mat = (color, emissive = 0x000000, ei = 0.5) =>
    new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: ei, roughness: 0.5 });

  if (kind === 'biscuit') {
    const bunMat = mat(0xd9a066, 0x552b00, 0.55);
    for (let i = 0; i < 3; i++) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.3 - i * 0.02, 0.32 - i * 0.02, 0.13, 14), bunMat);
      b.position.y = i * 0.14;
      g.add(b);
    }
    const butter = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.07, 0.14), mat(0xfff0a0, 0x886600, 0.8));
    butter.position.y = 0.42;
    butter.rotation.y = 0.6;
    g.add(butter);
  } else if (kind === 'burger') {
    const bottom = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.3, 0.12, 14), mat(0xe0a35c, 0x442200, 0.5));
    bottom.position.y = -0.18;
    g.add(bottom);
    const patty = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.11, 14), mat(0x5b3220, 0x220e00, 0.5));
    patty.position.y = -0.06;
    g.add(patty);
    const cheese = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.035, 0.62), mat(0xffc400, 0x664400, 0.8));
    cheese.position.y = 0.02;
    cheese.rotation.y = Math.PI / 4;
    g.add(cheese);
    const lettuce = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.37, 0.05, 14), mat(0x3fae4a, 0x0a3311, 0.7));
    lettuce.position.y = 0.08;
    g.add(lettuce);
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.32, 14, 10), mat(0xe0a35c, 0x442200, 0.5));
    top.scale.y = 0.62;
    top.position.y = 0.22;
    g.add(top);
  } else if (kind === 'coffee') {
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.16, 0.42, 14), mat(0xf5f0e8, 0x222222, 0.3));
    g.add(cup);
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.185, 0.15, 14), mat(0x8a5a33, 0x331a00, 0.5));
    sleeve.position.y = -0.02;
    g.add(sleeve);
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.23, 0.06, 14), mat(0x241a12, 0x000000, 0.3));
    lid.position.y = 0.24;
    g.add(lid);
  } else {
    // Gas can
    const can = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.52, 0.3), mat(0xdd2233, 0x440008, 0.7));
    g.add(can);
    const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.16, 8), mat(0x888899, 0x111111, 0.3));
    spout.position.set(0.12, 0.32, 0);
    g.add(spout);
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.025, 8, 12, Math.PI), mat(0x888899, 0x111111, 0.3));
    handle.position.set(-0.05, 0.28, 0);
    g.add(handle);
  }
  return g;
}

export class Pickup extends Area3D {
  kind = 'biscuit';
  rain = false;      // rain items fall from the sky; the director drives the fall
  active = false;
  mask = 4;          // only the Truck (layer 4) trips this area
  phase = 0;         // bob phase, set on spawn
  vy = 0;            // rain fall speed, set on spawn

  item = null;
  ring = null;
  parkSpot = null;   // the scene-declared parked slot, remembered at ready()

  ready() {
    this.parkSpot = this.position.clone();
    this.item = buildItem(this.kind);
    this.item.position.y = 1.05;
    this.add(this.item);
    this.ring = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: KIND_COLORS[this.kind], toneMapped: false })
    );
    this.ring.rotation.x = Math.PI / 2;
    this.ring.position.y = 0.25;
    this.add(this.ring);
    this.visible = false; // parked below the world until the director spawns it
    this.on('bodyEntered', (body) => {
      if (this.active && body.name === 'Truck') this.collect();
    });
  }

  /** Swap the visual model when the director picks a different kind. */
  setKind(kind) {
    if (kind === this.kind) return;
    this.kind = kind;
    this.remove(this.item);
    this.item = buildItem(kind);
    this.item.position.y = 1.05;
    this.add(this.item);
    this.ring.material.color.setHex(KIND_COLORS[kind]);
  }

  /** Back to the parked slot: hidden, and out of reach of everything. */
  park() {
    this.active = false;
    this.visible = false;
    this.position.copy(this.parkSpot);
    this.scale.setScalar(1);
  }

  spawn(x, y, z) {
    this.position.set(x, y, z);
    this.scale.setScalar(1);
    this.active = true;
    this.visible = true;
  }

  despawn() {
    this.park();
  }

  collect() {
    // Read the spot before parking moves the node back below the world
    const x = this.position.x;
    const z = this.position.z;
    this.despawn();
    this.emit('collected', this.kind, x, z);
  }
}