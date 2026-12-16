// Fine at its defaults, throws at its max: the check builds each number param at its min and max.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Rings' };
export const params = {
  rings: { type: 'int', default: 4, min: 1, max: 12 },
  color: '#e0b040',
};

export default function material(p) {
  if (p.rings > 10) throw new Error(`at most 10 rings, got ${p.rings}`);
  return new THREE.MeshStandardMaterial({ color: p.color, roughness: 1 - p.rings / 12 });
}
