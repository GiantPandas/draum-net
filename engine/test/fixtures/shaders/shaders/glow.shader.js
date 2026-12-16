// Extends the material it replaces: the part keeps its lighting, shadows, skinning and instancing, and a band of
// light climbs it with game time.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Glow band' };
export const params = {
  color: { type: 'color', default: '#ff8a00' },
  height: { type: 'number', default: 2, min: 0.1, max: 10 },
  speed: { type: 'number', default: 1, min: 0, max: 10 },
  width: 0.2,
};

export default function material(p, { time, base }) {
  const m = base.clone();
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.uniforms.uGlow = { value: new THREE.Color(p.color) };
    s.uniforms.uHeight = { value: p.height };
    s.uniforms.uSpeed = { value: p.speed };
    s.uniforms.uWidth = { value: p.width };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vGlowY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvGlowY = position.y;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform vec3 uGlow;\nuniform float uHeight;\nuniform float uSpeed;\nuniform float uWidth;\nvarying float vGlowY;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\t{ float y = mod(uTime * uSpeed, uHeight); totalEmissiveRadiance += uGlow * 2.0 * smoothstep(uWidth, 0.0, abs(vGlowY - y)); }',
      );
  };
  return m;
}
