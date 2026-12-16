// The arena floor, extended: the flagstone material keeps its texture, lighting, shadows and fog, and embers glow in
// the dark joints between the slabs. A wave of heat runs out from the centre with game time, and a ring of light
// turns slowly round the middle, where the knight starts.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'material', name: 'Ember flagstones', tags: ['ground', 'glow'] };
export const params = {
  ember: { type: 'color', default: '#ff5a1f', label: 'Ember' },
  embers: { type: 'number', default: 0.6, min: 0, max: 3, step: 0.05, label: 'Ember glow' },
  wave: { type: 'number', default: 2.5, min: 0, max: 6, step: 0.1, label: 'Heat wave' },
  speed: { type: 'number', default: 1, min: 0, max: 4, step: 0.1, label: 'Wave speed' },
  ring: { type: 'number', default: 5, min: 0, max: 30, step: 0.5, label: 'Ring radius (m)' },
  ringColor: { type: 'color', default: '#ffb347', label: 'Ring' },
};

export default function material(p, { time, base }) {
  const m = base.clone();
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.uniforms.uEmber = { value: new THREE.Color(p.ember) };
    s.uniforms.uEmbers = { value: p.embers };
    s.uniforms.uWave = { value: p.wave };
    s.uniforms.uSpeed = { value: p.speed };
    s.uniforms.uRing = { value: p.ring };
    s.uniforms.uRingColor = { value: new THREE.Color(p.ringColor) };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vArena;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvArena = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uTime;\nuniform vec3 uEmber;\nuniform float uEmbers;\nuniform float uWave;\nuniform float uSpeed;\nuniform float uRing;\nuniform vec3 uRingColor;\nvarying vec3 vArena;\nfloat arenaJoint;',
      )
      // the joints are the near-black lines of the flagstone texture
      .replace('#include <map_fragment>', '#include <map_fragment>\n\tarenaJoint = smoothstep(0.06, 0.025, dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)));')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
	{
		float d = length(vArena.xz);
		float heat = pow(0.5 + 0.5 * sin(d * 0.3 - uTime * uSpeed * 2.0), 6.0);
		totalEmissiveRadiance += uEmber * arenaJoint * uEmbers * (1.0 + uWave * heat);
		// two thin rings and twelve marks between them, turning
		float a = atan(vArena.z, vArena.x) / 6.28318 + uTime * 0.02;
		float rings = smoothstep(0.1, 0.0, abs(d - uRing)) + smoothstep(0.06, 0.0, abs(d - uRing * 0.86));
		float marks = step(0.92, fract(a * 12.0)) * step(abs(d - uRing * 0.93), uRing * 0.04);
		totalEmissiveRadiance += uRingColor * (rings + marks) * (0.45 + 0.2 * sin(uTime * 1.5));
	}`,
      );
  };
  return m;
}
