// A magic bolt the knight fires: a bright faceted crystal core with a fading comet tail behind it. Flies along +Z
// (its nose is at +Z), centred on its origin at the height it is fired at, so the game places it at chest height.
import * as THREE from 'three';

export const asset = {
  format: 1,
  type: 'effect',
  name: 'Magic bolt',
  tags: ['projectile', 'magic', 'glow'],
  budget: { triangles: 200, materials: 2 },
};

export const params = {
  length: { type: 'number', default: 0.9, min: 0.4, max: 1.6, step: 0.05, label: 'Length (m)' },
  color: { type: 'color', default: '#ffd166', label: 'Core colour' },
  tail: { type: 'color', default: '#ff7b2e', label: 'Tail colour' },
};

/** Faceted normals that survive export (glTF has no flat-shading flag). */
function facet(g) {
  const flat = g.index ? g.toNonIndexed() : g;
  flat.deleteAttribute('uv');
  flat.computeVertexNormals();
  return flat;
}

export default function build({ length, color, tail }) {
  const root = new THREE.Group();
  root.name = 'bolt';

  // The core: an octahedron stretched along Z, its nose a third of the length ahead of the origin.
  const coreMat = new THREE.MeshStandardMaterial({ name: 'core', color, emissive: color, emissiveIntensity: 2.2, roughness: 0.3 });
  const core = new THREE.Mesh(facet(new THREE.OctahedronGeometry(0.11, 0).scale(1, 1, (length * 0.45) / 0.11).translate(0, 0, length * 0.12)), coreMat);
  core.name = 'core';
  root.add(core);

  // The tail: a four-sided cone trailing behind (-Z), dimmer and wider at its root.
  const tailMat = new THREE.MeshStandardMaterial({ name: 'tail', color: tail, emissive: tail, emissiveIntensity: 1.4, roughness: 0.5, transparent: true, opacity: 0.85 });
  const cone = new THREE.ConeGeometry(0.085, length * 0.6, 6, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -length * 0.25);
  const trail = new THREE.Mesh(facet(cone), tailMat);
  trail.name = 'tail';
  root.add(trail);
  return root;
}
