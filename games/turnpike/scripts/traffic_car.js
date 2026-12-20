// scripts/traffic_car.js — one traffic car: an Area3D whose shape is its crash
// hitbox. The scene sizes the box per kind so its overlap with the Truck's
// collider ([2.4, 2.6, 3.0]) reproduces the original crash window exactly:
// centres within 1.95 m across and (halfLen + 2.7 − 1.2) m along z
// (sedan/van 5.0 m long, semi 11.2 m). The Traffic director (scripts/traffic.js)
// moves and recycles it; the engine detects the Truck inside it. Idle cars park
// below the world — the collider is never switched off (toggling `disabled`
// births it at the body's stale place; AGENT_FRUSTRATIONS 2026-12-12).
import * as THREE from 'three';
import { Area3D } from 'draum';

export function buildCarBody(kind, color) {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color, metalness: 0.8, roughness: 0.35 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x060612, metalness: 1, roughness: 0.1 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.9 });

  const box = (w, h, d, mat, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    g.add(m);
    return m;
  };

  if (kind === 'van') {
    box(2.2, 1.5, 5.4, bodyMat, 0, 1.15, 0);
    box(2.24, 0.5, 1.2, glassMat, 0, 1.55, 2.0);
  } else if (kind === 'semi') {
    box(2.4, 1.7, 2.4, bodyMat, 0, 1.35, 1.8); // cab
    box(2.5, 1.9, 6.4, new THREE.MeshStandardMaterial({ color: 0x181828, metalness: 0.6, roughness: 0.5 }), 0, 1.45, -2.4); // trailer
  } else {
    box(2.1, 0.55, 4.6, bodyMat, 0, 0.62, 0);
    box(1.9, 0.6, 2.2, bodyMat, 0, 1.15, -0.2);
    box(1.96, 0.42, 1.8, glassMat, 0, 1.2, -0.2);
  }

  // Wheels
  const tireGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.3, 14);
  tireGeo.rotateZ(Math.PI / 2);
  const wheels = [];
  const wz = kind === 'semi' ? [1.6, -1.2, -2.6, -3.6] : [1.5, -1.5];
  for (const z of wz) {
    for (const x of [-1.05, 1.05]) {
      const w = new THREE.Mesh(tireGeo, darkMat);
      w.position.set(x, 0.4, z);
      g.add(w);
      wheels.push(w);
    }
  }

  // Glowing tail lights (facing the player) and faint headlights ahead
  const tailMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.22, 0.32), toneMapped: false });
  const headMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 1.42, 1.1), toneMapped: false });
  box(0.4, 0.16, 0.06, tailMat, -0.75, kind === 'van' ? 1.0 : 0.75, kind === 'semi' ? 3.02 : -2.32);
  box(0.4, 0.16, 0.06, tailMat, 0.75, kind === 'van' ? 1.0 : 0.75, kind === 'semi' ? 3.02 : -2.32);
  // (semi's tail lights go on the trailer rear; cab faces player only via trailer)
  if (kind === 'semi') {
    g.children[g.children.length - 1].position.z = -5.62;
    g.children[g.children.length - 2].position.z = -5.62;
    box(0.4, 0.16, 0.06, headMat, -0.8, 0.9, 3.02);
    box(0.4, 0.16, 0.06, headMat, 0.8, 0.9, 3.02);
  } else {
    box(0.36, 0.14, 0.06, headMat, -0.7, 0.72, 2.32);
    box(0.36, 0.14, 0.06, headMat, 0.7, 0.72, 2.32);
  }

  return { group: g, wheels };
}

export class TrafficCar extends Area3D {
  kind = 'sedan';
  color = '#00b3ff';
  lane = 0;
  speed = 0;
  active = false;
  nearDone = false;   // near-miss already scored for this pass
  mask = 4;           // only the Truck (layer 4) trips this area

  group = null;
  wheels = [];
  parkSpot = null;    // the scene-declared parked slot, remembered at ready()

  ready() {
    const { group, wheels } = buildCarBody(this.kind, this.color);
    this.group = group;
    this.wheels = wheels;
    this.add(group);
    this.parkSpot = this.position.clone();
    this.visible = false; // parked below the world until the director spawns it
  }

  /** Back to the parked slot: hidden, and out of reach of everything. */
  park() {
    this.active = false;
    this.visible = false;
    this.position.copy(this.parkSpot);
  }
}