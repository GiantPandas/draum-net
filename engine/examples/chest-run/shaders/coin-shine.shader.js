// The coins' gold, extended: the asset's own lit, metallic material, with a glint that sweeps across the face every
// couple of seconds and a soft glow that breathes, so coins read from far off. Coins further along the track glint
// a little later, so the shine runs down the level.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Coin shine', tags: ['glow', 'pickup'] };
export const params = {
  glow: { type: 'color', default: '#ffc94d', label: 'Glow' },
  pulse: { type: 'number', default: 0.3, min: 0, max: 2, step: 0.05, label: 'Glow strength' },
  glint: { type: 'number', default: 2.5, min: 0, max: 6, step: 0.1, label: 'Glint strength' },
  every: { type: 'number', default: 2.2, min: 0.5, max: 8, step: 0.1, label: 'Glint every (s)' },
  size: { type: 'number', default: 0.6, min: 0.1, max: 2, step: 0.05, label: 'Coin diameter (m)' },
};

export default function material(p, { time, base }) {
  const m = base.clone();
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.uniforms.uGlow = { value: new THREE.Color(p.glow) };
    s.uniforms.uPulse = { value: p.pulse };
    s.uniforms.uGlint = { value: p.glint };
    s.uniforms.uEvery = { value: p.every };
    s.uniforms.uSize = { value: p.size };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uSize;\nvarying float vAcross;\nvarying float vDelay;')
      .replace(
        '#include <begin_vertex>',
        // across the face on a diagonal, -0.7 to 0.7; the delay from where the coin stands along the track
        '#include <begin_vertex>\n\tvAcross = (position.x + position.y) / uSize;\n\tvDelay = modelMatrix[3].x * 0.08;',
      );
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uTime;\nuniform vec3 uGlow;\nuniform float uPulse;\nuniform float uGlint;\nuniform float uEvery;\nvarying float vAcross;\nvarying float vDelay;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
	{
		float since = fract(uTime / uEvery - vDelay) * uEvery; // seconds since this coin's last glint
		float band = smoothstep(0.2, 0.0, abs(vAcross - (since * 3.0 - 1.0)));
		float breathe = 0.5 + 0.5 * sin(uTime * 2.4 + vDelay * 6.28318);
		totalEmissiveRadiance += uGlow * (uPulse * breathe + uGlint * band);
	}`,
      );
  };
  return m;
}
