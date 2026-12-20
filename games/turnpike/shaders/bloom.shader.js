// shaders/bloom.shader.js — neon bloom over the whole frame (a ScreenEffect).
// The original page used UnrealBloomPass; the engine owns the renderer, so
// this is the sanctioned equivalent: one screen pass that adds a bright-pass
// blur back onto the frame. Golden-angle spiral taps keep it a single pass.
import * as THREE from "three";

export const shader = { format: 1, kind: 'screen', name: 'Turnpike bloom', tags: ['neon', 'glow'] };
export const params = {
  strength: { type: 'number', default: 1.1, min: 0, max: 3, step: 0.05, label: 'Strength' },
  threshold: { type: 'number', default: 0.6, min: 0, max: 1, step: 0.02, label: 'Threshold' },
  radius: { type: 'number', default: 14, min: 2, max: 40, step: 1, label: 'Radius (px)' },
};

export default function pass(p, { resolution }) {
  return {
    uniforms: {
      uStrength: { value: p.strength },
      uThreshold: { value: p.threshold },
      uRadius: { value: p.radius },
      uResolution: resolution,
    },
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform float uStrength;
      uniform float uThreshold;
      uniform float uRadius;
      uniform vec2 uResolution;
      varying vec2 vUv;

      void main() {
        vec4 c = texture2D(tDiffuse, vUv);
        // bright-pass blur: accumulate taps above the threshold, golden-angle spiral
        vec3 acc = vec3(0.0);
        for (int i = 0; i < 20; i++) {
          float fi = float(i);
          float a = fi * 2.39996323;                 // golden angle
          float r = sqrt((fi + 0.5) / 20.0) * uRadius;
          vec2 off = vec2(cos(a), sin(a)) * r / max(uResolution, vec2(1.0));
          vec3 s = texture2D(tDiffuse, vUv + off).rgb;
          float l = dot(s, vec3(0.2126, 0.7152, 0.0722));
          acc += s * max(0.0, l - uThreshold);
        }
        acc /= 20.0;
        gl_FragColor = vec4(c.rgb + acc * uStrength, c.a);
      }`,
  };
}
