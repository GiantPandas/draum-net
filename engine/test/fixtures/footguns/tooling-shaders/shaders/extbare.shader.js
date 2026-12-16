// An extended material whose onBeforeCompile assigns a bare value to a uniform: three uploads it as NaN.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Extended bare' };
export const params = { speed: 2 };

export default function material(p, { time }) {
  const m = new THREE.MeshStandardMaterial({ color: '#888888' });
  m.onBeforeCompile = (s) => {
    s.uniforms.uSpeed = p.speed;
    s.uniforms.uTime = time;
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSpeed;\nuniform float uTime;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vec3(fract(uTime * uSpeed));');
  };
  return m;
}
