// Each instance of a crowd glows at its own phase: it reads instanceMatrix, so it compiles only on an instanced part.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Instance phase' };
export const params = { color: { type: 'color', default: '#00e5ff' } };

export default function material(p, { time, base }) {
  const m = base.clone();
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.uniforms.uGlow = { value: new THREE.Color(p.color) };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vPhase;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvPhase = instanceMatrix[3].x;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform vec3 uGlow;\nvarying float vPhase;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += uGlow * (0.5 + 0.5 * sin(uTime * 3.0 + vPhase));');
  };
  return m;
}
