// A tint picked with Math.random as the program compiles.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Speck' };

export default function material() {
  const m = new THREE.MeshStandardMaterial({ color: '#888888' });
  m.onBeforeCompile = (s) => {
    s.uniforms.uTint = { value: new THREE.Color(Math.random(), Math.random(), Math.random()) };
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uTint;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += uTint;');
  };
  return m;
}
