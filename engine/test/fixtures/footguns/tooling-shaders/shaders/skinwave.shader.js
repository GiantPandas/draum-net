// Tints each vertex by its first skin weight: it reads skinWeight, so it compiles only on a skinned part.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Skin weight' };
export const params = { color: { type: 'color', default: '#ff5ab4' } };

export default function material(p, { base }) {
  const m = base.clone();
  m.onBeforeCompile = (s) => {
    s.uniforms.uTint = { value: new THREE.Color(p.color) };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vWeight;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvWeight = skinWeight.x;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uTint;\nvarying float vWeight;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += uTint * vWeight;');
  };
  return m;
}
