// A screen effect over the whole frame: the corners darken towards a cold tint, which keeps the eye on the knight
// in the middle of the horde.
import * as THREE from 'three';

export const shader = { format: 1, kind: 'screen', name: 'Vignette', tags: ['post'] };
export const params = {
  strength: { type: 'number', default: 0.55, min: 0, max: 1, step: 0.05, label: 'Strength' },
  radius: { type: 'number', default: 0.85, min: 0.2, max: 1.5, step: 0.05, label: 'Clear radius' },
  softness: { type: 'number', default: 0.55, min: 0.05, max: 1, step: 0.05, label: 'Softness' },
  tint: { type: 'color', default: '#0b1020', label: 'Corner tint' },
};

export default function pass(p) {
  return {
    uniforms: {
      tDiffuse: { value: null },
      uStrength: { value: p.strength },
      uRadius: { value: p.radius },
      uSoftness: { value: p.softness },
      // the frame a pass reads is already sRGB, so the tint is given in sRGB too
      uTint: { value: new THREE.Color(p.tint).convertLinearToSRGB() },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform float uStrength;
      uniform float uRadius;
      uniform float uSoftness;
      uniform vec3 uTint;
      varying vec2 vUv;
      void main() {
        vec4 c = texture2D(tDiffuse, vUv);
        float d = length((vUv - 0.5) * vec2(1.6, 1.0)) * 1.2;
        float k = uStrength * smoothstep(uRadius - uSoftness * 0.5, uRadius + uSoftness * 0.5, d);
        gl_FragColor = vec4(mix(c.rgb, uTint, k), c.a);
      }`,
  };
}
